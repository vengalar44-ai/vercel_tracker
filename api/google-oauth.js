import crypto from 'node:crypto';
import { json, createSession, setSessionCookie } from '../server/lib.js';

const SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive.file'
].join(' ');

function cleanEnv(name) {
  return String(process.env[name] || '').trim().replace(/^["']|["']$/g, '').trim();
}

function getOrigin(req) {
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (!host) throw new Error('Could not determine request host.');
  return `${proto}://${host}`;
}

function signState(secret) {
  const payload = Buffer.from(JSON.stringify({
    nonce: crypto.randomBytes(16).toString('hex'),
    exp: Date.now() + 10 * 60_000
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyState(state, secret) {
  if (!state || !secret) return false;
  const [payload, sig] = String(state).split('.');
  if (!payload || !sig) return false;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return Number(data.exp) > Date.now();
  } catch {
    return false;
  }
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function htmlPage(res, status, title, bodyHtml) {
  res.status(status);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  return res.send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0b1020; color: #e6ecf8; margin: 0; padding: 32px 16px; }
    .card { max-width: 680px; margin: 0 auto; background: #131a2e; border: 1px solid #26314f; border-radius: 14px; padding: 24px; }
    h1 { margin-top: 0; font-size: 20px; }
    pre, code { background: #0a0f1d; border: 1px solid #2a3659; border-radius: 8px; padding: 12px; display: block; overflow-x: auto; word-break: break-all; white-space: pre-wrap; color: #86efac; }
    p { line-height: 1.55; color: #b7c3db; }
    a.btn { display: inline-block; background: #3b82f6; color: #fff; text-decoration: none; padding: 10px 16px; border-radius: 8px; font-weight: 600; margin-top: 8px; }
    a { color: #7dd3fc; }
  </style>
</head>
<body><div class="card"><h1>${escapeHtml(title)}</h1>${bodyHtml}</div></body>
</html>`);
}

function extractSpreadsheetId(raw) {
  const text = String(raw || '').trim();
  const match = text.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  return match ? match[1] : text;
}

async function verifyAuthorizedGoogleUser(accessToken) {
  const allowedEmail = cleanEnv('ALLOWED_GOOGLE_EMAIL').toLowerCase();
  const spreadsheetId = extractSpreadsheetId(cleanEnv('GOOGLE_SPREADSHEET_ID'));

  const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  const userInfo = await userRes.json().catch(() => ({}));
  const email = String(userInfo.email || '').trim().toLowerCase();

  if (allowedEmail) {
    if (!email || email !== allowedEmail || !userInfo.verified_email) {
      return { ok: false, email, reason: `This Google account (${email || 'unknown'}) is not authorized for this private workspace.` };
    }
    return { ok: true, email };
  }

  if (!spreadsheetId) {
    return { ok: false, email, reason: 'Set GOOGLE_SPREADSHEET_ID or ALLOWED_GOOGLE_EMAIL in Vercel Environment Variables to authorize Google Sign-In.' };
  }

  const sheetRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=properties.title`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!sheetRes.ok) {
    const errBody = await sheetRes.json().catch(() => ({}));
    const detail = errBody?.error?.message || `HTTP ${sheetRes.status}`;
    return {
      ok: false,
      email,
      reason: `Google Sheets check failed for ${email || 'unknown'} (ID: ${spreadsheetId}): ${detail}`
    };
  }
  return { ok: true, email };
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed.' });

  const sessionSecret = cleanEnv('APP_SESSION_SECRET');
  if (!sessionSecret || sessionSecret.length < 32) {
    return htmlPage(
      res,
      503,
      'Session secret not configured',
      '<p>Set <code>APP_SESSION_SECRET</code> (at least 32 characters) in Vercel Environment Variables and redeploy.</p><p><a href="/">Return to Placement Copilot</a></p>'
    );
  }

  const clientId = cleanEnv('GOOGLE_CLIENT_ID');
  const clientSecret = cleanEnv('GOOGLE_CLIENT_SECRET');
  if (!clientId || !clientSecret) {
    return htmlPage(
      res,
      503,
      'Google OAuth not configured',
      '<p>Set <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> in Vercel Environment Variables and redeploy.</p><p><a href="/">Return to Placement Copilot</a></p>'
    );
  }

  if (/\s/.test(clientId) || !clientId.endsWith('.apps.googleusercontent.com')) {
    return htmlPage(
      res,
      400,
      'Invalid GOOGLE_CLIENT_ID format',
      `<p>Your <code>GOOGLE_CLIENT_ID</code> in Vercel does not look like a valid Google OAuth Web Client ID (it should end with <code>.apps.googleusercontent.com</code> and contain no spaces or newlines).</p>
       <p>Current value prefix: <code>${escapeHtml(clientId.slice(0, 20))}…</code></p>
       <p>Re-copy the exact Client ID from Google Cloud Console → Clients, update <code>GOOGLE_CLIENT_ID</code> in Vercel, and redeploy.</p>
       <p><a href="/">Return to Placement Copilot</a></p>`
    );
  }

  let redirectUri;
  try {
    redirectUri = cleanEnv('GOOGLE_REDIRECT_URI') || `${getOrigin(req)}/api/google-oauth`;
  } catch (error) {
    return json(res, 400, { error: error.message });
  }

  const url = new URL(req.url, redirectUri);
  const action = url.searchParams.get('action');
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const oauthError = url.searchParams.get('error');

  if (action === 'start') {
    const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authUrl.searchParams.set('client_id', clientId);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('scope', SCOPES);
    authUrl.searchParams.set('access_type', 'offline');
    authUrl.searchParams.set('prompt', 'consent');
    authUrl.searchParams.set('state', signState(sessionSecret));
    res.status(302).setHeader('Location', authUrl.toString());
    return res.end();
  }

  if (oauthError) {
    return htmlPage(res, 400, 'Google Sign-In cancelled or failed', `<p>Google returned: <strong>${escapeHtml(oauthError)}</strong></p><p><a class="btn" href="/">Return to Login</a></p>`);
  }

  if (!code) {
    return htmlPage(
      res,
      200,
      'Google OAuth Setup',
      `<p>Add this exact Authorized Redirect URI to your Google Cloud OAuth 2.0 Web Client:</p><pre>${escapeHtml(redirectUri)}</pre><p><a class="btn" href="/api/google-oauth?action=start">Sign in with Google</a></p>`
    );
  }

  if (!verifyState(state, sessionSecret)) {
    return htmlPage(res, 400, 'Invalid OAuth state', '<p>The OAuth state token is missing or expired. Please try signing in again.</p><p><a class="btn" href="/">Return to Login</a></p>');
  }

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code'
    }).toString()
  });

  const tokenData = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokenData.access_token) {
    const msg = tokenData.error_description || tokenData.error || 'Could not exchange authorization code for tokens.';
    return htmlPage(res, 400, 'Google Sign-In failed', `<p>${escapeHtml(msg)}</p><p><a class="btn" href="/api/google-oauth?action=start">Try again</a></p>`);
  }

  const authCheck = await verifyAuthorizedGoogleUser(tokenData.access_token);
  if (!authCheck.ok) {
    return htmlPage(res, 403, 'Access denied', `<p>${escapeHtml(authCheck.reason)}</p><p><a class="btn" href="/">Return to Login</a></p>`);
  }

  setSessionCookie(res, createSession(sessionSecret));

  const hasRefreshToken = Boolean(cleanEnv('GOOGLE_REFRESH_TOKEN'));
  if (hasRefreshToken) {
    res.status(302).setHeader('Location', '/');
    return res.end();
  }

  if (!tokenData.refresh_token) {
    return htmlPage(
      res,
      200,
      'Signed in, but no refresh token returned',
      `<p>You are signed in as <strong>${escapeHtml(authCheck.email || 'Google user')}</strong>, but Google did not return a new <code>refresh_token</code>.</p>
       <p>To get one, revoke app access at <a href="https://myaccount.google.com/permissions" target="_blank" rel="noreferrer">Google Account Permissions</a> and sign in again.</p>
       <p><a class="btn" href="/">Continue to Workspace</a></p>`
    );
  }

  return htmlPage(
    res,
    200,
    'Google Account Connected',
    `<p>Signed in as <strong>${escapeHtml(authCheck.email || 'Google user')}</strong>.</p>
     <p>Copy this refresh token into Vercel Environment Variables as <strong>GOOGLE_REFRESH_TOKEN</strong>, then redeploy so Google Sheets and Drive saving stays connected:</p>
     <pre>${escapeHtml(tokenData.refresh_token)}</pre>
     <p><a class="btn" href="/">Continue to Placement Copilot</a></p>`
  );
}
