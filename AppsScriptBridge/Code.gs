/**
 * Rohith Placement Copilot — Google Sheets / Drive bridge.
 * No HTML files are used. The UI is hosted separately as a React app on Vercel.
 * Deploy this script as a Web App that executes as the spreadsheet owner.
 */
const BRIDGE = {
  SHEET_NAME: 'Applications',
  HEADER_ROW: 4,
  FIRST_DATA_ROW: 5,
  SCREENSHOT_FOLDER: 'Placement Tracker - Job Post Screenshots',
  MAX_IMAGE_BYTES: 2600000,
  HEADERS: [
    'Company', 'Position', 'Job link', 'Location', 'Date applied',
    'Stage', 'Next action / date', 'Notes', 'AI-extracted job details', 'Source screenshot'
  ]
};

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Placement Copilot Bridge')
    .addItem('Configure secure Vercel connection', 'configurePlacementCopilotBridge')
    .addItem('Check bridge configuration', 'checkPlacementCopilotBridge')
    .addToUi();
}

/** Run this once from the spreadsheet-bound Apps Script editor or custom menu. */
function configurePlacementCopilotBridge() {
  const ui = SpreadsheetApp.getUi();
  const response = ui.prompt(
    'Secure Vercel connection',
    'Paste a new random sync secret (at least 32 characters). Use this exact same value as APPS_SCRIPT_SYNC_SECRET in Vercel. Do not share it or commit it to source code.',
    ui.ButtonSet.OK_CANCEL
  );
  if (response.getSelectedButton() !== ui.Button.OK) return;
  const secret = String(response.getResponseText() || '').trim();
  if (secret.length < 32) {
    ui.alert('The sync secret must contain at least 32 characters. No changes were saved.');
    return;
  }
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet) throw new Error('Open this script from the Google Sheets placement tracker.');
  const sheet = spreadsheet.getSheetByName(BRIDGE.SHEET_NAME);
  if (!sheet) throw new Error('Could not find the Applications tab.');
  ensureHeaders_(sheet);
  const folder = getOrCreateScreenshotFolder_();
  const props = PropertiesService.getScriptProperties();
  props.setProperty('SYNC_SECRET', secret);
  props.setProperty('SPREADSHEET_ID', spreadsheet.getId());
  props.setProperty('SCREENSHOT_FOLDER_ID', folder.getId());
  ui.alert(
    'Bridge configured.\n\nSpreadsheet: ' + spreadsheet.getName() +
    '\nApplications tab: ready\nScreenshot folder: ' + folder.getName() +
    '\n\nNext: Deploy → New deployment → Web app. Execute as: Me. Who has access: Anyone. Copy the /exec URL to Vercel as APPS_SCRIPT_WEBAPP_URL.'
  );
}

function checkPlacementCopilotBridge() {
  const props = PropertiesService.getScriptProperties();
  const spreadsheetId = props.getProperty('SPREADSHEET_ID');
  const secretReady = Boolean(props.getProperty('SYNC_SECRET'));
  const folderId = props.getProperty('SCREENSHOT_FOLDER_ID');
  SpreadsheetApp.getUi().alert(
    'Sync secret: ' + (secretReady ? 'configured' : 'missing') +
    '\nSpreadsheet ID: ' + (spreadsheetId ? 'configured' : 'missing') +
    '\nScreenshot folder: ' + (folderId ? 'configured' : 'missing')
  );
}


/**
 * Public, read-only health check. Open the deployed /exec URL in a browser.
 * This does not expose the spreadsheet ID, folder ID, or shared secret.
 */
function doGet(e) {
  const props = PropertiesService.getScriptProperties();
  const spreadsheetConfigured = Boolean(props.getProperty('SPREADSHEET_ID'));
  const secretConfigured = Boolean(props.getProperty('SYNC_SECRET'));
  const folderConfigured = Boolean(props.getProperty('SCREENSHOT_FOLDER_ID'));
  return output_({
    success: true,
    service: 'Rohith Placement Copilot Google Sheets Bridge',
    status: 'online',
    configured: spreadsheetConfigured && secretConfigured && folderConfigured,
    spreadsheetConfigured: spreadsheetConfigured,
    secretConfigured: secretConfigured,
    screenshotFolderConfigured: folderConfigured,
    timestamp: new Date().toISOString(),
    note: 'Read-only health check. POST writes require the shared secret.'
  });
}

/** Public Web App endpoint. Calls are authenticated with a server-side shared secret. */
function doPost(e) {
  try {
    const body = JSON.parse(e && e.postData && e.postData.contents || '{}');
    const expected = PropertiesService.getScriptProperties().getProperty('SYNC_SECRET') || '';
    const supplied = String(body.secret || '');
    if (!expected || !constantTimeEquals_(expected, supplied)) {
      return output_({ success: false, error: 'Unauthorized bridge request.' });
    }
    if (body.action !== 'saveJob') return output_({ success: false, error: 'Unsupported action.' });
    return output_(saveJobRecord_(body.record || {}));
  } catch (error) {
    return output_({ success: false, error: error && error.message ? error.message : 'Unexpected Apps Script error.' });
  }
}

function saveJobRecord_(record) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const props = PropertiesService.getScriptProperties();
    const spreadsheetId = props.getProperty('SPREADSHEET_ID');
    if (!spreadsheetId) throw new Error('Bridge is not configured. Run configurePlacementCopilotBridge from the spreadsheet first.');
    const spreadsheet = SpreadsheetApp.openById(spreadsheetId);
    const sheet = spreadsheet.getSheetByName(BRIDGE.SHEET_NAME);
    if (!sheet) throw new Error('Applications tab not found in configured spreadsheet.');
    ensureHeaders_(sheet);

    const company = clean_(record.company, 180);
    const position = clean_(record.position, 220);
    const jobUrl = normalizeUrl_(record.jobUrl || '');
    if (!company || !position) throw new Error('Company and position are required.');

    const duplicateRow = findDuplicate_(sheet, company, position, jobUrl);
    if (duplicateRow) throw new Error('This company and position or job URL already exists in Applications row ' + duplicateRow + '.');

    let screenshotUrl = '';
    const dataUrl = String(record.imageDataUrl || '');
    if (dataUrl) screenshotUrl = saveScreenshot_(dataUrl, company, position);

    const stage = clean_(record.stage || 'Applied', 50);
    const dateApplied = stage === 'To Apply' ? '' : parseDate_(record.dateApplied);
    const row = findNextRow_(sheet);
    const values = [[
      company,
      position,
      jobUrl,
      clean_(record.location, 300),
      dateApplied,
      stage,
      clean_(record.nextAction, 500),
      clean_(record.notes, 2500),
      clean_(record.jobDetails, 14000),
      ''
    ]];
    sheet.getRange(row, 1, 1, 10).setValues(values);
    sheet.getRange(row, 1, 1, 10).setWrap(true).setVerticalAlignment('top');
    sheet.setRowHeight(row, 90);
    if (screenshotUrl) {
      sheet.getRange(row, 10).setFormula('=HYPERLINK("' + screenshotUrl.replace(/"/g, '""') + '","View screenshot")');
    } else {
      sheet.getRange(row, 10).setValue('No screenshot');
    }
    if (dateApplied) sheet.getRange(row, 5).setNumberFormat('dd-mmm-yyyy');

    return {
      success: true,
      row: row,
      screenshotUrl: screenshotUrl,
      message: company + ' — ' + position + ' added to Applications, row ' + row + '.'
    };
  } finally {
    lock.releaseLock();
  }
}

function saveScreenshot_(dataUrl, company, position) {
  const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) throw new Error('Screenshot must be JPEG, PNG or WEBP.');
  const mime = match[1].toLowerCase();
  const bytes = Utilities.base64Decode(match[2]);
  if (!bytes.length || bytes.length > BRIDGE.MAX_IMAGE_BYTES) throw new Error('Screenshot must be 2.5 MB or smaller.');
  const folderId = PropertiesService.getScriptProperties().getProperty('SCREENSHOT_FOLDER_ID');
  if (!folderId) throw new Error('Screenshot folder is not configured. Run configurePlacementCopilotBridge.');
  const extension = mime === 'image/jpeg' ? 'jpg' : mime.split('/')[1];
  const filename = safePart_(company) + '_' + safePart_(position) + '_' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyyMMdd_HHmmss') + '.' + extension;
  const blob = Utilities.newBlob(bytes, mime, filename);
  return DriveApp.getFolderById(folderId).createFile(blob).getUrl();
}

function ensureHeaders_(sheet) {
  const current = sheet.getRange(BRIDGE.HEADER_ROW, 1, 1, BRIDGE.HEADERS.length).getDisplayValues()[0];
  if (current.join('|') !== BRIDGE.HEADERS.join('|')) {
    throw new Error('Applications row 4 does not match the expected ten column headings. Use the supplied placement tracker workbook.');
  }
}

function findNextRow_(sheet) {
  const start = BRIDGE.FIRST_DATA_ROW;
  const last = Math.max(sheet.getLastRow(), start - 1);
  if (last < start) return start;
  const values = sheet.getRange(start, 1, last - start + 1, 1).getDisplayValues();
  for (let i = 0; i < values.length; i++) if (!String(values[i][0] || '').trim()) return start + i;
  return last + 1;
}

function findDuplicate_(sheet, company, position, jobUrl) {
  const last = sheet.getLastRow();
  if (last < BRIDGE.FIRST_DATA_ROW) return 0;
  const values = sheet.getRange(BRIDGE.FIRST_DATA_ROW, 1, last - BRIDGE.FIRST_DATA_ROW + 1, 3).getDisplayValues();
  const companyKey = normalize_(company);
  const positionKey = normalize_(position);
  const urlKey = normalize_(jobUrl);
  for (let i = 0; i < values.length; i++) {
    const rowUrl = normalize_(normalizeUrl_(values[i][2]));
    if ((urlKey && rowUrl === urlKey) || (normalize_(values[i][0]) === companyKey && normalize_(values[i][1]) === positionKey)) {
      return BRIDGE.FIRST_DATA_ROW + i;
    }
  }
  return 0;
}

function getOrCreateScreenshotFolder_() {
  const name = BRIDGE.SCREENSHOT_FOLDER;
  const matches = DriveApp.getFoldersByName(name);
  return matches.hasNext() ? matches.next() : DriveApp.createFolder(name);
}

function output_(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(ContentService.MimeType.JSON);
}
function clean_(value, max) {
  let text = String(value === null || value === undefined ? '' : value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max || 5000);
  if (/^[=+@\t\r]|^-(?=[0-9=+(])/.test(text)) text = "'" + text;
  return text;
}
function normalize_(value) { return String(value || '').toLowerCase().replace(/\s+/g, ' ').trim(); }
function normalizeUrl_(value) {
  let text = String(value || '').trim();
  if (!text) return '';
  if (!/^https?:\/\//i.test(text)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(text)) return '';
    text = 'https://' + text;
  }
  const match = text.match(/^(https?):\/\/([^/?#\s]+)([^#\s]*)(?:#.*)?$/i);
  if (!match) return '';
  const protocol = match[1].toLowerCase();
  const host = match[2].toLowerCase();
  const pathAndQuery = match[3] || '';
  if (!host || host.indexOf('.') === -1 && host !== 'localhost') return '';
  return protocol + '://' + host + (pathAndQuery || '/');
}
function parseDate_(value) {
  const text = String(value || '').trim();
  if (!text) return new Date();
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12);
  const date = new Date(text);
  return isNaN(date.getTime()) ? new Date() : date;
}
function safePart_(value) { return String(value || 'Job').replace(/[^a-z0-9_-]+/gi, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'Job'; }
function constantTimeEquals_(a, b) {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
}
