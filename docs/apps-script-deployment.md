# Deploy the timetable's Apps Script backend from GitHub

This repository publishes the GitHub Pages frontend automatically. The bound
Apps Script backend is a **separate deployment**. To avoid repeatedly copying
Code.gs, use **Actions → Deploy timetable Apps Script**.

## Current state

The workflow **does not run on push or pull request**.
Production deployment must be explicitly initiated from **main** with the word
**DEPLOY**, and the **apps-script-production** GitHub environment is used for
approval and Google credentials.

Before first use, configure the three prerequisites below.

## One-time setup (Swift Teachers account)

1. In the **Timetable APP** spreadsheet, choose **Extensions → Apps Script**.
   In Apps Script, open **Project Settings → IDs** and copy the **Script ID**.
   The Script ID is **not** the spreadsheet ID, and is **not** the web-app URL.
2. In [GitHub repository Settings → Environments](https://github.com/swiftenglish/timetable/settings/environments),
   create an environment named **apps-script-production**. Where available,
   restrict it to main and add a required reviewer before enabling releases.
3. In that environment, create an **environment variable** named
   **APPSSCRIPT_SCRIPT_ID**, containing the Script ID from step 1.
4. Sign in as **swiftteachers@gmail.com** on a trusted local computer.
   Enable the **Google Apps Script API** at
   https://script.google.com/home/usersettings. With Node.js 22 installed,
   run:

   ~~~bash
   npm install --global @google/clasp@3.4.0
   clasp login
   clasp show-authorized-user --json
   ~~~

   Confirm the authorised email is **swiftteachers@gmail.com**.
   The login writes an authentication file at **~/.clasprc.json** (see clasp
   documentation if the file is in a different location).
5. Copy the **complete contents** of that authentication file into a GitHub
   **environment secret** named **CLASPRC_JSON** under the same environment.
   Use GitHub's Secrets form, **not this chat**. Never put the JSON into the
   repository, an issue, a log, a document, or a chat message. It contains an
   OAuth refresh token with script-management privileges. Revoke and replace
   credentials if they are exposed.

## Publish an approved version

1. Merge changes into main after regression tests pass.
2. Go to [GitHub Actions](https://github.com/swiftenglish/timetable/actions/workflows/deploy-apps-script.yml)
   and select **Run workflow**.
3. Choose main, enter **DEPLOY**, and run it.
4. If the protected environment requires approval, have the reviewer approve
   the run. Watch the release log for success or a named preflight failure.
5. Check [the staff timetable](https://swiftenglish.github.io/timetable/)
   and the **Active Colours** status in the Timetable APP spreadsheet.

**The existing web-app deployment ID comes from the SCRIPT_URL in index.html.**
The workflow checks that the Google project owns this exact deployment and
then updates it in place. It **does not create another /exec URL**; GitHub
Pages will continue using the existing endpoint. The script ID must still
be supplied to identify the bound Apps Script project.

## Safety and change-control design

- On pull requests and ordinary pushes, the deployment workflow does nothing.
  The existing timetable-tests.yml continues testing the application.
- Release tests must pass before any Google modification.
- The release verifies its OAuth user is **Swift Teachers** (not a private,
  online, or personal account).
- A clasp pull saves the existing script files to a **temporary directory**
  before staging the GitHub Code.gs. Clasp usually downloads the editor's
  Code.gs as Code.js; the release preserves the existing remote basename
  rather than creating duplicate server-side script files. All remote HTML
  files, including Index.html, the Apps Script manifest, and any helper
  scripts remain.
- If the remote project doesn't look like the timetable, required files are
  missing, or the /exec deployment ID doesn't exist in that project, release
  **fails before pushing**. Google OAuth credentials are deleted at job end.
- clasp push replaces the **whole source file set** on the Apps Script
  server, even when only Code.gs changed. The pull-first safeguard limits
  the risk of deleting other project files, but it does not prevent concurrent
  edits made in Apps Script *after* the pull. Avoid simultaneous editing or
  deploying from the Apps Script editor.
- If push succeeds but the deployment update fails, the **published /exec
  version remains unchanged**; GitHub Actions reports failure. Review the
  logged error and rerun after fixing it. Do not generate a different deployment.
- Script Properties, scheduled triggers, and Google Drive files are not changed
  by this source-code release workflow.

## Troubleshooting

| Error | Corrective action |
| --- | --- |
| Missing APPSSCRIPT_SCRIPT_ID | Set the Script ID as a variable in the apps-script-production environment. Do **not** paste the Sheet ID. |
| Missing CLASPRC_JSON | Set the complete clasp login JSON as an environment secret. |
| Wrong Google account | Log in with swiftteachers@gmail.com and replace the secret. |
| Apps Script API disabled / 401 | Enable it under Google Apps Script user settings; reauthorise clasp if necessary. |
| Deployment ID not found | Verify the Script ID and that index.html still points to this exact published /exec deployment. |
| Index.html or manifest missing | Inspect the live Apps Script project before enabling a release; do not bypass the guard. |
| Google OAuth login expired | Re-run clasp login locally and update the environment secret. |

**Before the first authenticated run, the release workflow is configured but
cannot be considered end-to-end tested or deployed.**

References: [Google's clasp CI/CD documentation](https://developers.google.com/apps-script/guides/clasp)
and [clasp source/commands](https://github.com/google/clasp).
