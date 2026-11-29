import { json, requireAuth } from '../server/lib.js';
import {
  isGoogleOAuthConfigured,
  isGoogleOAuthClientConfigured,
  checkGoogleConnectivity
} from '../server/google.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed.' });
  if (!requireAuth(req, res)) return;

  const oauthConfigured = isGoogleOAuthConfigured(req);
  const oauthClientReady = isGoogleOAuthClientConfigured();
  const bridgeReady = Boolean(process.env.APPS_SCRIPT_WEBAPP_URL && process.env.APPS_SCRIPT_SYNC_SECRET);

  let sheets = false;
  let drive = false;
  let mode = 'none';
  let googleError = '';

  if (oauthConfigured) {
    mode = 'google-oauth';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const status = await checkGoogleConnectivity(controller.signal, req);
      sheets = status.sheets;
      drive = status.drive;
      googleError = status.error;
    } catch (error) {
      googleError = error.name === 'AbortError' ? 'Google connectivity check timed out.' : (error.message || 'Google check failed.');
    } finally {
      clearTimeout(timer);
    }
  } else if (bridgeReady) {
    mode = 'apps-script';
    sheets = true;
    drive = true;
  }

  return json(res, 200, {
    groq: Boolean(process.env.GROQ_API_KEY),
    sheets,
    drive,
    mode,
    oauthClientReady,
    googleError,
    textModel: process.env.GROQ_TEXT_MODEL || 'openai/gpt-oss-20b',
    visionModel: process.env.GROQ_VISION_MODEL || 'qwen/qwen3.8-27b'
  });
}
