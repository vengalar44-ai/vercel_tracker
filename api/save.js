import { json, getBody, requireAuth, cleanString, normalizeUrl } from '../server/lib.js';
import { isGoogleOAuthConfigured, saveJobViaGoogleApis } from '../server/google.js';

export const config = { api: { bodyParser: { sizeLimit: '4.5mb' } } };

function parseImageDataUrl(value) {
  if (!value) return '';
  const match = String(value).match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) throw new Error('Screenshot must be a JPEG, PNG or WEBP image.');
  if (match[2].length > 3_600_000) throw new Error('Saved screenshot is too large.');
  return `data:${match[1].toLowerCase()};base64,${match[2]}`;
}

function safePreview(raw) {
  return String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 420);
}

async function readJsonResponse(response, label) {
  const raw = await response.text();
  try {
    return { value: JSON.parse(raw), raw, contentType: response.headers.get('content-type') || '' };
  } catch {
    const contentType = response.headers.get('content-type') || 'unknown content type';
    throw new Error(`${label} was not JSON (HTTP ${response.status}, ${contentType}). Response preview: ${safePreview(raw) || '[empty response]'}`);
  }
}

/**
 * Apps Script ContentService intentionally redirects output to a one-time
 * script.googleusercontent.com URL. Handle that redirect manually: POST the
 * write once, then GET only the one-time response URL. Never replay the POST
 * automatically because the row may already have been saved.
 */
async function callAppsScript(webAppUrl, payload, signal) {
  const post = await fetch(webAppUrl, {
    method: 'POST',
    redirect: 'manual',
    signal,
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify(payload)
  });

  if ([301, 302, 303, 307, 308].includes(post.status)) {
    const location = post.headers.get('location');
    if (!location) {
      throw new Error(`Google Apps Script returned HTTP ${post.status} without a Location header. Confirm the deployment URL ends in /exec.`);
    }

    let responseUrl;
    try { responseUrl = new URL(location, webAppUrl); }
    catch { throw new Error('Google Apps Script returned an invalid response redirect.'); }

    if (responseUrl.protocol !== 'https:' || responseUrl.hostname !== 'script.googleusercontent.com') {
      const host = responseUrl.hostname || 'unknown host';
      throw new Error(`Google redirected the bridge to ${host}, not script.googleusercontent.com. This often means the Web App is not anonymously accessible. Set Who has access to Anyone, deploy a new version, and use its /exec URL.`);
    }

    let content;
    try {
      content = await fetch(responseUrl, {
        method: 'GET',
        redirect: 'follow',
        signal,
        headers: { 'Accept': 'application/json' }
      });
    } catch (error) {
      throw new Error(`The Apps Script write was submitted, but Google’s temporary response URL could not be read (${error.message}). Check the Applications sheet before retrying to avoid a duplicate.`);
    }

    let parsed;
    try { parsed = await readJsonResponse(content, 'Google Apps Script response'); }
    catch (error) {
      throw new Error(`The Apps Script write may already have completed, but Google failed to deliver its JSON response. ${error.message} Check the Applications sheet before retrying; the write is not automatically repeated.`);
    }
    return parsed.value;
  }

  let parsed;
  try { parsed = await readJsonResponse(post, 'Google Apps Script response'); }
  catch (error) { throw new Error(`${error.message} Check the Apps Script deployment and its Executions log.`); }
  return parsed.value;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed.' });
  if (!requireAuth(req, res)) return;

  const useGoogleOAuth = isGoogleOAuthConfigured(req);
  const useAppsScript = Boolean(process.env.APPS_SCRIPT_WEBAPP_URL && process.env.APPS_SCRIPT_SYNC_SECRET);

  if (!useGoogleOAuth && !useAppsScript) {
    return json(res, 503, { error: 'Google sync is not configured. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN, and GOOGLE_SPREADSHEET_ID in Vercel.' });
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
    let result;
    try {
      if (useGoogleOAuth) {
        result = await saveJobViaGoogleApis(record, controller.signal, req);
      } else {
        result = await callAppsScript(
          process.env.APPS_SCRIPT_WEBAPP_URL,
          { secret: process.env.APPS_SCRIPT_SYNC_SECRET, action: 'saveJob', record },
          controller.signal
        );
      }
    } catch (error) {
      if (error.name === 'AbortError') {
        return json(res, 504, { error: 'Google took too long to respond. Check the Applications sheet before retrying.' });
      }
      if (useGoogleOAuth) {
        const status = error.status === 401 || error.status === 403 ? 502 : 400;
        return json(res, status, { error: error.message || 'Could not save to Google Sheets.' });
      }
      return json(res, 502, { error: error.message || 'Could not read the Google Sheets bridge response.' });
    } finally { clearTimeout(timeout); }

    if (!result || !result.success) return json(res, 400, { error: result?.error || 'Could not save the record to Google Sheets.' });
    return json(res, 200, result);
  } catch (error) {
    return json(res, 400, { error: error.message || 'Could not save this application.' });
  }
}
