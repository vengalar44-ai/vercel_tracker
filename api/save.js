import { json, getBody, requireAuth, cleanString, normalizeUrl } from '../server/lib.js';

export const config = { api: { bodyParser: { sizeLimit: '4.5mb' } } };

function parseImageDataUrl(value) {
  if (!value) return '';
  const match = String(value).match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) throw new Error('Screenshot must be a JPEG, PNG or WEBP image.');
  if (match[2].length > 3_600_000) throw new Error('Saved screenshot is too large.');
  return `data:${match[1].toLowerCase()};base64,${match[2]}`;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed.' });
  if (!requireAuth(req, res)) return;
  if (!process.env.APPS_SCRIPT_WEBAPP_URL || !process.env.APPS_SCRIPT_SYNC_SECRET) {
    return json(res, 503, { error: 'Google sync is not configured. Set APPS_SCRIPT_WEBAPP_URL and APPS_SCRIPT_SYNC_SECRET in Vercel.' });
  }
  try {
    const body = getBody(req);
    const record = {
      company: cleanString(body.company, 180),
      position: cleanString(body.position, 220),
      jobUrl: normalizeUrl(body.jobUrl),
      location: cleanString(body.location, 300),
      dateApplied: cleanString(body.dateApplied, 30),
      stage: cleanString(body.stage || 'Applied', 50),
      nextAction: cleanString(body.nextAction, 500),
      notes: cleanString(body.notes, 2500),
      jobDetails: cleanString(body.jobDetails, 14000),
      imageDataUrl: parseImageDataUrl(body.imageDataUrl)
    };
    if (!record.company || !record.position) return json(res, 400, { error: 'Company and position are required.' });

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 38_000);
    let response;
    try {
      response = await fetch(process.env.APPS_SCRIPT_WEBAPP_URL, {
        method: 'POST',
        redirect: 'follow',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secret: process.env.APPS_SCRIPT_SYNC_SECRET, action: 'saveJob', record })
      });
    } catch (error) {
      if (error.name === 'AbortError') return json(res, 504, { error: 'Google Apps Script took too long to respond. Check the deployment URL and Apps Script executions, then retry.' });
      return json(res, 502, { error: 'Could not reach the Google Sheets bridge. Check APPS_SCRIPT_WEBAPP_URL.' });
    } finally { clearTimeout(timeout); }

    const raw = await response.text();
    let result;
    try { result = JSON.parse(raw); }
    catch { return json(res, 502, { error: 'The Google Sheets bridge returned an unreadable response. Confirm that the Apps Script Web App is deployed as Anyone and that the /exec URL is used.' }); }
    if (!response.ok || !result.success) return json(res, response.status >= 400 ? response.status : 400, { error: result.error || 'The Google Sheets bridge could not save the record.' });
    return json(res, 200, result);
  } catch (error) {
    return json(res, 400, { error: error.message || 'Could not save this application.' });
  }
}
