# Google Sheets bridge troubleshooting (response redirect fix)

This patch changes the Vercel save function to handle the Apps Script ContentService redirect explicitly. It submits the write POST once, then reads Google's one-time `script.googleusercontent.com` response URL with GET. It deliberately does not replay a POST after a response-delivery failure, because the row may already have been saved.

## Update the Vercel project

1. Replace `api/save.js` in your GitHub/Vercel project with the supplied `api/save.js`.
2. Replace the Apps Script editor code with the supplied `Code.gs`.
3. Save the Apps Script project.
4. In Apps Script, choose **Deploy → Manage deployments**.
5. Edit the existing Web App deployment (pencil icon), choose **New version**, keep **Execute as: Me** and **Who has access: Anyone**, then Deploy.
6. Copy the deployed URL ending in `/exec`. Confirm it is the URL set in Vercel as `APPS_SCRIPT_WEBAPP_URL`.
7. Confirm `APPS_SCRIPT_SYNC_SECRET` in Vercel exactly matches the secret used when running `configurePlacementCopilotBridge`.
8. Push the Vercel code change and redeploy. Environment variables do not need changing unless the URL or secret changed.

## Test the bridge URL before testing a save

Open the `/exec` URL in a private/incognito browser window. The page should display JSON similar to:

```json
{
  "success": true,
  "service": "Rohith Placement Copilot Google Sheets Bridge",
  "status": "online",
  "configured": true,
  "spreadsheetConfigured": true,
  "secretConfigured": true,
  "screenshotFolderConfigured": true
}
```

If you see a Google sign-in page, permission page, or HTML error page instead, the deployment is not anonymously accessible from the Vercel function. Recheck **Who has access: Anyone**, redeploy a new version, and use the `/exec` URL (not `/dev`). Some Google Workspace administrators restrict anonymous Apps Script Web Apps.

If `configured` is false, open the spreadsheet-bound Apps Script editor and run `configurePlacementCopilotBridge` again. Use the exact same new sync secret in Vercel.

## If a save still reports an error

- Open Apps Script → **Executions** and look for `doPost` at the time of the save.
- Check the `Applications` tab before retrying. The write may have succeeded even if Google failed to deliver its temporary JSON response.
- The revised Vercel error includes HTTP status, content type, and a short response preview. Share that error text (redact IDs and secrets) for targeted diagnosis.

Google ContentService redirects text output to a one-time `script.googleusercontent.com` URL. The updated Vercel function handles this redirect manually. It never retries the write POST automatically.
