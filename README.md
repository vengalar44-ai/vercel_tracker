# Rohith Placement Copilot — React + Vercel

A private React job-post intake application. It accepts screenshots, pasted descriptions and public job-post URLs; extracts structured details with Groq; lets you review/edit every field; and appends the confirmed record to the `Applications` tab in your Google Sheets placement tracker. Optional screenshots are stored in your own Google Drive through a small spreadsheet-bound Apps Script bridge. The bridge contains server-side code only—no Apps Script HTML files.

## Architecture

- **Frontend:** React 18 + Vite (`src/`)
- **Backend:** Vercel Node.js Functions (`api/`)
- **AI:** Groq Chat Completions API. Text defaults to `openai/gpt-oss-20b`; vision defaults to `qwen/qwen3.8-27b` (currently listed as a Preview model by Groq, so it may change or be retired).
- **Storage:** Google Sheets and personal Google Drive through a secret-protected Apps Script Web App bridge. This avoids a Google service-account storage quota problem for personal Drive accounts.
- **Security:** Server-side API keys, password login, signed HTTP-only session cookie, basic per-instance extraction throttling. No secrets are stored in React or `VITE_` variables.

The vision model is set to `qwen/qwen3.8-27b`: Groq currently lists it as a multimodal model with image input and JSON mode, and lists `qwen/qwen3.6-27b` as deprecated after September 14, 2026. See https://console.groq.com/docs/vision and https://console.groq.com/docs/deprecations.

## 1. Deploy to Vercel

1. Extract this ZIP.
2. Put the project in a private GitHub repository, or use the Vercel CLI from the project directory.
3. In Vercel, choose **Add New → Project**, import the repository, and keep the detected Vite settings.
4. Build command: `npm run build`.
5. Output directory: `dist`.
6. Install command: `npm install`.
7. Add the environment variables below **before the first production use**.
8. Deploy. After changing environment variables, redeploy so the new values are available to functions.

Vercel's Vite guide documents a root `api/` directory for Vercel Functions: https://vercel.com/docs/frameworks/frontend/vite

## 2. Configure Vercel environment variables

Set these under **Project → Settings → Environment Variables**. Apply secrets to Production (and Preview only if you intend to use Preview deployments).

| Variable | Required | Value |
|---|---:|---|
| `APP_PASSWORD` | Yes | A long private password used to open this placement app. |
| `APP_SESSION_SECRET` | Yes | At least 32 random characters. Generate with `openssl rand -hex 32`. |
| `GROQ_API_KEY` | Yes for AI | Your newly generated Groq API key. Do not use the key previously pasted into chat; revoke that one. |
| `APPS_SCRIPT_WEBAPP_URL` | Yes for saving | The deployed Apps Script Web App URL ending in `/exec`. |
| `APPS_SCRIPT_SYNC_SECRET` | Yes for saving | The same random 32+ character secret entered into the Apps Script bridge setup prompt. |
| `GROQ_TEXT_MODEL` | No | Defaults to `openai/gpt-oss-20b`. |
| `GROQ_VISION_MODEL` | No | Defaults to `qwen/qwen3.8-27b`. |

**Never name a secret `VITE_GROQ_API_KEY` or `VITE_*`.** Vite exposes variables with the `VITE_` prefix to browser code.

## 3. Connect your Google Sheet and Drive (no HTML files)

The React app uses one small Apps Script file only as a server-to-server bridge. You do **not** create or edit any Apps Script HTML files. The bridge runs under your Google account, so screenshot files are created in your own Google Drive.

The app expects the supplied placement workbook's `Applications` tab:

- Tab name: `Applications`
- Header row: 4
- Data begins at row: 5
- Columns A:J: Company, Position, Job link, Location, Date applied, Stage, Next action / date, Notes, AI-extracted job details, Source screenshot

Steps:

1. Upload `setup/Rohith_Placement_Tracker_AI_Import_Ready.xlsx` (included in this project) to Google Drive, open it with Google Sheets and save it as a Google Sheets file. If you have already imported the tracker, continue using that existing Google Sheet.
2. Open that spreadsheet and select **Extensions → Apps Script**.
3. Replace the editor contents with `AppsScriptBridge/Code.gs` from this project. Save the script. No HTML files are needed.
4. In the function selector, choose `configurePlacementCopilotBridge` and click **Run**. Authorize the Google Sheets and Drive permissions. Enter a new random sync secret of at least 32 characters when prompted. Keep it private.
5. In Apps Script, select **Deploy → New deployment → Web app**.
6. Set **Execute as: Me** and **Who has access: Anyone**. The request is protected by the shared secret, which is stored in Apps Script Script Properties and in Vercel server-side environment variables. Deploy and copy the URL ending in `/exec`.
7. In Vercel, set `APPS_SCRIPT_WEBAPP_URL` to that `/exec` URL and `APPS_SCRIPT_SYNC_SECRET` to the exact same secret you entered in step 4.
8. Also configure `APP_PASSWORD`, `APP_SESSION_SECRET` and `GROQ_API_KEY`, then redeploy.

The bridge stores a private screenshot folder called `Placement Tracker - Job Post Screenshots` in your Google Drive and writes a clickable screenshot link into column J. The Apps Script Web App executes as your Google account, so files are created in your Drive rather than under a service account.

When you change the bridge code later, create a new Web App deployment version or edit the existing deployment to point to the new version. If you rotate the sync secret, update both Apps Script Script Properties (run the configuration function again) and Vercel's `APPS_SCRIPT_SYNC_SECRET`, then redeploy.

## 4. Run locally

Requirements: Node.js 20+.

```bash
npm install
cp .env.example .env.local
# Edit .env.local with your local values
npx vercel dev
```

`vercel dev` runs the Vercel API functions locally. Do not commit `.env.local`.

You may also run only the frontend with `npm run dev`, but API calls will require a Vercel local runtime (or a separately deployed API).

## 5. Using the app

1. Open your Vercel deployment and sign in with `APP_PASSWORD`.
2. Upload a screenshot, paste job text, or enter a public job URL.
3. **Instant draft** performs local best-effort company/role detection without calling Groq.
4. **Extract with Groq** extracts company, role, location, employment type, experience, degree/graduation eligibility, required/preferred skills, responsibilities, compensation, job ID, deadline and summary.
5. Check and edit every field. AI does not establish whether you personally qualify; compare it with the original posting.
6. Choose application stage, date, next action and notes.
7. Confirm and add to Applications. Duplicate company+position or URL checks are applied before append.

## Screenshot handling

The browser creates optimized JPEG copies locally. A smaller copy is sent to Groq Vision; a second copy (up to about 2.4 MB) is sent to Google Drive only when you select the attach-screenshot option and Drive is configured. The raw file is not kept on Vercel's filesystem.

## Important limitations and security notes

- Public URL reading is best-effort. Login-protected or JavaScript-rendered job pages may not be readable; paste the description or use a screenshot in that case.
- AI extraction is not guaranteed to be accurate. Verify eligibility, graduation year, degree branch, CGPA, work experience, deadline and job ID against the original source.
- The in-memory rate limiter is a basic per-function-instance safeguard, not a distributed quota system. Keep this app password-protected and do not publish the URL as a public service.
- Session cookies are HTTP-only, SameSite=Strict, signed and expire after seven days.
- Groq API keys and the Apps Script bridge secret are backend-only environment variables. Never put them in React source, screenshots, GitHub commits, or Vite-prefixed variables. The Apps Script bridge checks the shared secret on every write request.
- The earlier Groq key was pasted into chat and must be revoked. Generate a fresh key and add it only to Vercel's `GROQ_API_KEY` environment variable.
