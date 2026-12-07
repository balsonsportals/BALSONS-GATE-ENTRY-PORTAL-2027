# BALSONS JTRWF Gate Portal — Google Apps Script Production Deployment

1. Open https://script.google.com and create a new Apps Script project named `BALSONS JTRWF Gate Portal Backend`.
2. Replace `Code.gs` with `/apps-script/Code.gs` and update `appsscript.json` with `/apps-script/appsscript.json`.
3. Click **Deploy -> New deployment -> Web app**:
   - Execute as: `Me`
   - Who has access: `Anyone` (or `Anyone within BALSONS organization` when using Workspace domain auth)
4. Copy the generated `https://script.google.com/macros/s/.../exec` Web App URL.
5. In the **BALSONS JTRWF Gate Portal**, sign in as **Admin**, open **Reports & Audit -> Workspace & Apps Script**, paste the Web App URL, and click **Test & Save Apps Script Connection**.
