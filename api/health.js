import { json, requireAuth } from '../server/lib.js';

export default function handler(req, res) {
  if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed.' });
  if (!requireAuth(req, res)) return;
  const bridgeReady = Boolean(process.env.APPS_SCRIPT_WEBAPP_URL && process.env.APPS_SCRIPT_SYNC_SECRET);
  return json(res, 200, {
    groq: Boolean(process.env.GROQ_API_KEY),
    sheets: bridgeReady,
    drive: bridgeReady,
    textModel: process.env.GROQ_TEXT_MODEL || 'openai/gpt-oss-20b',
    visionModel: process.env.GROQ_VISION_MODEL || 'qwen/qwen3.8-27b'
  });
}
