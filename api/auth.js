import crypto from 'node:crypto';
import { json, getBody, createSession, verifySession, readCookie, setSessionCookie, clearSessionCookie, clearGoogleTokenCookie, COOKIE_NAME } from '../server/lib.js';

const attempts = new Map();

function allowLogin(ip) {
  const now = Date.now();
  const entry = attempts.get(ip) || { start: now, count: 0 };
  if (now - entry.start > 10 * 60_000) { entry.start = now; entry.count = 0; }
  entry.count += 1;
  attempts.set(ip, entry);
  if (attempts.size > 500) for (const [key, value] of attempts) if (now - value.start > 20 * 60_000) attempts.delete(key);
  return entry.count <= 10;
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

export default async function handler(req, res) {
  if (req.method === 'GET') {
    const ok = verifySession(readCookie(req, COOKIE_NAME), process.env.APP_SESSION_SECRET);
    const googleLoginEnabled = Boolean(
      String(process.env.GOOGLE_CLIENT_ID || '').trim() &&
      String(process.env.GOOGLE_CLIENT_SECRET || '').trim()
    );
    const passwordLoginEnabled = Boolean(process.env.APP_PASSWORD);
    return json(res, 200, { authenticated: ok, googleLoginEnabled, passwordLoginEnabled });
  }
  if (req.method === 'DELETE') {
    clearSessionCookie(res);
    clearGoogleTokenCookie(res);
    return json(res, 200, { success: true });
  }
  if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed.' });
  if (!process.env.APP_PASSWORD || !process.env.APP_SESSION_SECRET || process.env.APP_SESSION_SECRET.length < 32) {
    return json(res, 503, { error: 'Authentication is not configured. Set APP_PASSWORD and APP_SESSION_SECRET in Vercel, then redeploy.' });
  }
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
  if (!allowLogin(ip)) return json(res, 429, { error: 'Too many sign-in attempts. Wait ten minutes and try again.' });
  const { password } = getBody(req);
  if (!safeEqual(password, process.env.APP_PASSWORD)) {
    await new Promise(resolve => setTimeout(resolve, 350));
    return json(res, 401, { error: 'Incorrect password.' });
  }
  setSessionCookie(res, createSession(process.env.APP_SESSION_SECRET));
  return json(res, 200, { success: true });
}
