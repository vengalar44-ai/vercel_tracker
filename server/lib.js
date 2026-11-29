import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';

export const COOKIE_NAME = 'placement_session';
export const GOOGLE_COOKIE_NAME = 'placement_google_rt';
const SESSION_SECONDS = 60 * 60 * 24 * 7;

export function json(res, status, body) {
  res.status(status).setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  return res.send(JSON.stringify(body));
}

export function readCookie(req, name) {
  const raw = req.headers.cookie || '';
  const part = raw.split(';').map(v => v.trim()).find(v => v.startsWith(`${name}=`));
  return part ? decodeURIComponent(part.slice(name.length + 1)) : '';
}

function sign(payload, secret) {
  return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
}

export function createSession(secret) {
  const payload = Buffer.from(JSON.stringify({ sub: 'placement-user', exp: Date.now() + SESSION_SECONDS * 1000 })).toString('base64url');
  return `${payload}.${sign(payload, secret)}`;
}

export function verifySession(token, secret) {
  if (!token || !secret) return false;
  const [payload, signature] = token.split('.');
  if (!payload || !signature) return false;
  const expected = sign(payload, secret);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return data.sub === 'placement-user' && Number(data.exp) > Date.now();
  } catch {
    return false;
  }
}

export function setSessionCookie(res, token) {
  const secure = process.env.NODE_ENV === 'production' || process.env.VERCEL === '1';
  const cookie = `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}${secure ? '; Secure' : ''}`;
  appendSetCookie(res, cookie);
}

export function clearSessionCookie(res) {
  const secure = process.env.NODE_ENV === 'production' || process.env.VERCEL === '1';
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`);
}

export function appendSetCookie(res, cookieValue) {
  const prev = res.getHeader('Set-Cookie');
  if (!prev) {
    res.setHeader('Set-Cookie', cookieValue);
  } else if (Array.isArray(prev)) {
    res.setHeader('Set-Cookie', [...prev, cookieValue]);
  } else {
    res.setHeader('Set-Cookie', [prev, cookieValue]);
  }
}

export function encryptSecretToken(plaintext, secret) {
  if (!plaintext || !secret) return '';
  const key = crypto.createHash('sha256').update(String(secret)).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptSecretToken(token, secret) {
  if (!token || !secret) return '';
  const parts = String(token).split('.');
  if (parts.length !== 3) return '';
  try {
    const key = crypto.createHash('sha256').update(String(secret)).digest();
    const iv = Buffer.from(parts[0], 'base64url');
    const tag = Buffer.from(parts[1], 'base64url');
    const encrypted = Buffer.from(parts[2], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

export function setGoogleTokenCookie(res, refreshToken, secret) {
  const encrypted = encryptSecretToken(refreshToken, secret);
  if (!encrypted) return;
  const secure = process.env.NODE_ENV === 'production' || process.env.VERCEL === '1';
  const cookie = `${GOOGLE_COOKIE_NAME}=${encodeURIComponent(encrypted)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}${secure ? '; Secure' : ''}`;
  appendSetCookie(res, cookie);
}

export function clearGoogleTokenCookie(res) {
  const secure = process.env.NODE_ENV === 'production' || process.env.VERCEL === '1';
  appendSetCookie(res, `${GOOGLE_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`);
}

export function requireAuth(req, res) {
  const secret = process.env.APP_SESSION_SECRET;
  const token = readCookie(req, COOKIE_NAME);
  if (!verifySession(token, secret)) {
    json(res, 401, { error: 'Your session has expired. Sign in again.' });
    return false;
  }
  return true;
}

export function getBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch { return {}; }
  }
  return {};
}

export function cleanString(value, max = 5000) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
}

export function normalizeUrl(value) {
  const text = cleanString(value, 2000);
  if (!text) return '';
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    url.hash = '';
    return url.toString();
  } catch {
    return '';
  }
}

function isPrivateAddress(address) {
  const version = net.isIP(address);
  if (version === 4) {
    const [a, b] = address.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  if (version === 6) {
    const v = address.toLowerCase();
    return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80:') || v.startsWith('::ffff:127.');
  }
  return true;
}

async function assertPublicHost(url) {
  const host = url.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localhost')) {
    throw new Error('That URL is not a public job-post URL. Paste the job description or upload a screenshot instead.');
  }
  if (net.isIP(host)) {
    if (isPrivateAddress(host)) throw new Error('Private-network URLs are not allowed.');
    return;
  }
  const records = await dns.lookup(host, { all: true, verbatim: true });
  if (!records.length || records.some(record => isPrivateAddress(record.address))) {
    throw new Error('That URL does not resolve to a public address.');
  }
}

export async function fetchPublicJobText(rawUrl) {
  let current;
  try { current = new URL(rawUrl); } catch { throw new Error('Enter a valid public URL.'); }
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (!['http:', 'https:'].includes(current.protocol)) throw new Error('Only HTTP and HTTPS job URLs are supported.');
    if (current.username || current.password) throw new Error('URLs containing credentials are not allowed.');
    await assertPublicHost(current);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    let response;
    try {
      response = await fetch(current, {
        redirect: 'manual', signal: controller.signal,
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; PlacementCopilot/1.0)', 'Accept': 'text/html,text/plain;q=0.9,*/*;q=0.5' }
      });
    } catch (error) {
      if (error.name === 'AbortError') throw new Error('The job page took too long to respond. Paste the description or upload a screenshot.');
      throw new Error('The public job page could not be reached. Paste the description or upload a screenshot.');
    } finally { clearTimeout(timer); }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location) break;
      current = new URL(location, current);
      continue;
    }
    if (!response.ok) throw new Error(`The job page returned HTTP ${response.status}. Paste the description or upload a screenshot.`);
    const contentType = response.headers.get('content-type') || '';
    if (!/(text\/html|text\/plain|application\/xhtml\+xml)/i.test(contentType)) {
      throw new Error('That page is not readable HTML/text. Paste the description or upload a screenshot.');
    }
    const declaredLength = Number(response.headers.get('content-length') || 0);
    if (declaredLength > 1_200_000) throw new Error('That job page is too large to read automatically. Paste the description or upload a screenshot.');
    const reader = response.body?.getReader();
    if (!reader) throw new Error('The public job page returned no readable body.');
    const chunks = [];
    let totalBytes = 0;
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      totalBytes += part.value.byteLength;
      if (totalBytes > 1_200_000) { await reader.cancel(); throw new Error('That job page is too large to read automatically. Paste the description or upload a screenshot.'); }
      chunks.push(part.value);
    }
    const joined = new Uint8Array(totalBytes);
    let cursor = 0;
    for (const chunk of chunks) { joined.set(chunk, cursor); cursor += chunk.byteLength; }
    const text = new TextDecoder('utf-8', { fatal: false }).decode(joined);
    const plain = text
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
      .replace(/\s+/g, ' ').trim();
    if (plain.length < 100) throw new Error('The page returned too little readable text. It may require login or JavaScript. Paste the description or upload a screenshot.');
    return plain.slice(0, 14000);
  }
  throw new Error('Too many redirects while reading the job page. Paste the description or upload a screenshot.');
}

export function formatGroqError(status, body) {
  let detail = '';
  try {
    const parsed = JSON.parse(body);
    detail = parsed?.error?.message || parsed?.message || '';
  } catch { detail = String(body || '').slice(0, 200); }
  if (status === 401 || status === 403) return 'Groq rejected the server API key. Replace GROQ_API_KEY in Vercel Environment Variables, then redeploy.';
  if (status === 429) return 'Groq rate limit reached. Wait briefly and retry. You can still create an instant draft from pasted text.';
  if (status === 413) return 'The request is too large. Use a smaller screenshot or paste the job description.';
  return `Groq request failed (${status})${detail ? `: ${detail}` : '.'}`;
}
