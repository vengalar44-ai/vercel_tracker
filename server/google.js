import { cleanString, normalizeUrl, readCookie, decryptSecretToken, GOOGLE_COOKIE_NAME } from './lib.js';

const SHEET_NAME = 'Applications';
const HEADER_ROW = 4;
const FIRST_DATA_ROW = 5;
const SCREENSHOT_FOLDER = 'Placement Tracker - Job Post Screenshots';
const MAX_IMAGE_BYTES = 2_600_000;
const EXPECTED_HEADERS = [
  'Company', 'Position', 'Job link', 'Location', 'Date applied',
  'Stage', 'Next action / date', 'Notes', 'AI-extracted job details', 'Source screenshot'
];

function envTrim(name) {
  return String(process.env[name] || '').trim().replace(/^["']|["']$/g, '').trim();
}

function getSpreadsheetId() {
  const raw = envTrim('GOOGLE_SPREADSHEET_ID');
  const match = raw.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  return match ? match[1] : raw;
}

export function getGoogleRefreshToken(req) {
  if (req) {
    const encrypted = readCookie(req, GOOGLE_COOKIE_NAME);
    const secret = envTrim('APP_SESSION_SECRET');
    const fromCookie = decryptSecretToken(encrypted, secret);
    if (fromCookie) return fromCookie;
  }
  return envTrim('GOOGLE_REFRESH_TOKEN');
}

export function isGoogleOAuthConfigured(req) {
  return Boolean(
    envTrim('GOOGLE_CLIENT_ID') &&
    envTrim('GOOGLE_CLIENT_SECRET') &&
    getGoogleRefreshToken(req) &&
    getSpreadsheetId()
  );
}

export function isGoogleOAuthClientConfigured() {
  return Boolean(envTrim('GOOGLE_CLIENT_ID') && envTrim('GOOGLE_CLIENT_SECRET'));
}

function normalizeKey(value) {
  return String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function sanitizeSheetText(value, max = 5000) {
  let text = cleanString(value, max);
  if (/^[=+@\t\r]|^-(?=[0-9=+(])/.test(text)) {
    text = "'" + text;
  }
  return text;
}

function safeFilePart(value) {
  return String(value || 'Job').replace(/[^a-z0-9_-]+/gi, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'Job';
}

function formatDateForSheet(value, stage) {
  if (stage === 'To Apply') return '';
  const text = String(value || '').trim();
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) return `${match[1]}-${match[2]}-${match[3]}`;
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export async function getGoogleAccessToken(signal, req) {
  const params = new URLSearchParams({
    client_id: envTrim('GOOGLE_CLIENT_ID'),
    client_secret: envTrim('GOOGLE_CLIENT_SECRET'),
    refresh_token: getGoogleRefreshToken(req),
    grant_type: 'refresh_token'
  });

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString()
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    const detail = data.error_description || data.error || `HTTP ${res.status}`;
    throw new Error(`Google OAuth token refresh failed: ${detail}. Reconnect Google OAuth and update GOOGLE_REFRESH_TOKEN.`);
  }
  return data.access_token;
}

async function googleFetchJson(url, accessToken, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(options.headers || {})
    }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || `Google API error (HTTP ${res.status})`;
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return data;
}

async function getApplicationsSheetMeta(spreadsheetId, accessToken, signal) {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=properties.title,sheets.properties(sheetId,title)`;
  const meta = await googleFetchJson(url, accessToken, { signal });
  const sheet = (meta.sheets || []).find(s => s.properties?.title === SHEET_NAME);
  if (!sheet) {
    throw new Error(`Could not find the "${SHEET_NAME}" tab in spreadsheet "${meta.properties?.title || spreadsheetId}".`);
  }
  return {
    spreadsheetTitle: meta.properties?.title || '',
    sheetId: sheet.properties.sheetId
  };
}

async function ensureSheetHeaders(spreadsheetId, accessToken, signal) {
  const range = encodeURIComponent(`${SHEET_NAME}!A${HEADER_ROW}:J${HEADER_ROW}`);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${range}?valueRenderOption=FORMATTED_VALUE`;
  const data = await googleFetchJson(url, accessToken, { signal });
  const current = data.values?.[0] || [];
  if (current.join('|') !== EXPECTED_HEADERS.join('|')) {
    throw new Error(`Applications row ${HEADER_ROW} does not match the expected ten column headings. Use the supplied placement tracker workbook.`);
  }
}

async function getOrCreateScreenshotFolderId(accessToken, signal) {
  const configuredId = cleanString(process.env.GOOGLE_DRIVE_FOLDER_ID, 128);
  if (configuredId) return configuredId;

  const q = `name='${SCREENSHOT_FOLDER.replace(/'/g, "\\'")}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const searchUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1`;
  const found = await googleFetchJson(searchUrl, accessToken, { signal });
  if (found.files?.[0]?.id) return found.files[0].id;

  const created = await googleFetchJson('https://www.googleapis.com/drive/v3/files?fields=id', accessToken, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: SCREENSHOT_FOLDER,
      mimeType: 'application/vnd.google-apps.folder'
    })
  });
  if (!created.id) throw new Error('Could not create the Google Drive screenshot folder.');
  return created.id;
}

async function uploadScreenshotToDrive(dataUrl, company, position, accessToken, signal) {
  const match = String(dataUrl).match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) throw new Error('Screenshot must be JPEG, PNG or WEBP.');
  const mime = match[1].toLowerCase();
  const bytes = Buffer.from(match[2], 'base64');
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) {
    throw new Error('Screenshot must be 2.5 MB or smaller.');
  }

  const folderId = await getOrCreateScreenshotFolderId(accessToken, signal);
  const ext = mime === 'image/jpeg' ? 'jpg' : mime.split('/')[1];
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '_').slice(0, 15);
  const filename = `${safeFilePart(company)}_${safeFilePart(position)}_${stamp}.${ext}`;

  const boundary = `placement_copilot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const metadataPart = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
    JSON.stringify({ name: filename, parents: [folderId] }) +
    `\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`,
    'utf8'
  );
  const closingPart = Buffer.from(`\r\n--${boundary}--`, 'utf8');
  const body = Buffer.concat([metadataPart, bytes, closingPart]);

  const uploadRes = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink', {
    method: 'POST',
    signal,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
      'Content-Length': String(body.length)
    },
    body
  });
  const fileData = await uploadRes.json().catch(() => ({}));
  if (!uploadRes.ok || !fileData.id) {
    throw new Error(fileData?.error?.message || `Google Drive upload failed (HTTP ${uploadRes.status}).`);
  }
  return fileData.webViewLink || `https://drive.google.com/file/d/${fileData.id}/view`;
}

export async function checkGoogleConnectivity(signal, req) {
  if (!isGoogleOAuthConfigured(req)) {
    return { sheets: false, drive: false, error: 'Google OAuth environment variables are not configured.' };
  }
  try {
    const accessToken = await getGoogleAccessToken(signal, req);
    const spreadsheetId = getSpreadsheetId();
    await getApplicationsSheetMeta(spreadsheetId, accessToken, signal);
    await ensureSheetHeaders(spreadsheetId, accessToken, signal);

    let driveOk = true;
    try {
      await googleFetchJson('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', accessToken, { signal });
    } catch {
      driveOk = false;
    }

    return { sheets: true, drive: driveOk, error: '' };
  } catch (error) {
    return { sheets: false, drive: false, error: error.message || 'Google connectivity check failed.' };
  }
}

export async function saveJobViaGoogleApis(record, signal, req) {
  const spreadsheetId = getSpreadsheetId();
  const accessToken = await getGoogleAccessToken(signal, req);
  const { sheetId } = await getApplicationsSheetMeta(spreadsheetId, accessToken, signal);
  await ensureSheetHeaders(spreadsheetId, accessToken, signal);

  const company = sanitizeSheetText(record.company, 180);
  const position = sanitizeSheetText(record.position, 220);
  const jobUrl = normalizeUrl(record.jobUrl || '');
  if (!company || !position) throw new Error('Company and position are required.');

  const existingRange = encodeURIComponent(`${SHEET_NAME}!A${FIRST_DATA_ROW}:C`);
  const existingUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${existingRange}?valueRenderOption=FORMATTED_VALUE`;
  const existingData = await googleFetchJson(existingUrl, accessToken, { signal });
  const rows = existingData.values || [];

  const companyKey = normalizeKey(company);
  const positionKey = normalizeKey(position);
  const urlKey = normalizeKey(jobUrl);
  let nextRow = FIRST_DATA_ROW + rows.length;
  let foundEmpty = false;

  for (let i = 0; i < rows.length; i += 1) {
    const rowCompany = rows[i][0] || '';
    const rowPosition = rows[i][1] || '';
    const rowUrl = normalizeKey(normalizeUrl(rows[i][2] || ''));
    if (!foundEmpty && !String(rowCompany).trim()) {
      nextRow = FIRST_DATA_ROW + i;
      foundEmpty = true;
    }
    if ((urlKey && rowUrl === urlKey) || (normalizeKey(rowCompany) === companyKey && normalizeKey(rowPosition) === positionKey)) {
      throw new Error(`This company and position or job URL already exists in Applications row ${FIRST_DATA_ROW + i}.`);
    }
  }

  let screenshotUrl = '';
  if (record.imageDataUrl) {
    screenshotUrl = await uploadScreenshotToDrive(record.imageDataUrl, company, position, accessToken, signal);
  }

  const stage = sanitizeSheetText(record.stage || 'Applied', 50);
  const dateApplied = formatDateForSheet(record.dateApplied, stage);
  const screenshotCell = screenshotUrl
    ? `=HYPERLINK("${screenshotUrl.replace(/"/g, '""')}","View screenshot")`
    : 'No screenshot';

  const values = [[
    company,
    position,
    jobUrl,
    sanitizeSheetText(record.location, 300),
    dateApplied,
    stage,
    sanitizeSheetText(record.nextAction, 500),
    sanitizeSheetText(record.notes, 2500),
    sanitizeSheetText(record.jobDetails, 14000),
    screenshotCell
  ]];

  const writeRange = encodeURIComponent(`${SHEET_NAME}!A${nextRow}:J${nextRow}`);
  const writeUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${writeRange}?valueInputOption=USER_ENTERED`;
  await googleFetchJson(writeUrl, accessToken, {
    method: 'PUT',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ values })
  });

  const requests = [
    {
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: nextRow - 1,
          endRowIndex: nextRow,
          startColumnIndex: 0,
          endColumnIndex: 10
        },
        cell: {
          userEnteredFormat: {
            wrapStrategy: 'WRAP',
            verticalAlignment: 'TOP'
          }
        },
        fields: 'userEnteredFormat(wrapStrategy,verticalAlignment)'
      }
    },
    {
      updateDimensionProperties: {
        range: {
          sheetId,
          dimension: 'ROWS',
          startIndex: nextRow - 1,
          endIndex: nextRow
        },
        properties: { pixelSize: 90 },
        fields: 'pixelSize'
      }
    }
  ];

  if (dateApplied) {
    requests.push({
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: nextRow - 1,
          endRowIndex: nextRow,
          startColumnIndex: 4,
          endColumnIndex: 5
        },
        cell: {
          userEnteredFormat: {
            numberFormat: { type: 'DATE', pattern: 'dd-mmm-yyyy' }
          }
        },
        fields: 'userEnteredFormat.numberFormat'
      }
    });
  }

  await googleFetchJson(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests })
    }
  ).catch(() => {
    // Non-fatal: row data is already written.
  });

  return {
    success: true,
    row: nextRow,
    screenshotUrl,
    message: `${company} — ${position} added to Applications, row ${nextRow}.`
  };
}
