#!/usr/bin/env node
'use strict';

// Production-release safeguards for the Swift English Timetable Apps Script.
// Run this script only in GitHub Actions (or explicitly in a local test).
const fs = require('node:fs');
const path = require('node:path');

const EXPECTED_ACCOUNT = 'swiftteachers@gmail.com';
const TIMETABLE_SHEET_ID = '1hayrLWm3mFgxb3w2nTnGGOfoX5CN30oINAZTTvXxjDg';

function deploymentIdFromPage(html) {
  const match = String(html).match(
    /\bconst\s+SCRIPT_URL\s*=\s*['"]https:\/\/script\.google\.com\/macros\/s\/([A-Za-z0-9_-]+)\/exec['"]/);
  if (!match) throw new Error('Cannot identify the existing web-app deployment from index.html');
  if (match[1].length < 30) throw new Error('Invalid web-app deployment ID');
  return match[1];
}

function assertAccount(json) {
  const account = JSON.parse(String(json));
  if (account.loggedIn !== true ||
      String(account.email || '').trim().toLowerCase() !== EXPECTED_ACCOUNT) {
    throw new Error('Authorised Google identity is not '+ EXPECTED_ACCOUNT +
      '. Refusing to deploy from an unverified account.');
  }
}

function assertDeployments(text, expectedId) {
  if (!String(text).includes(expectedId)) {
    throw new Error('Target deployment is missing from this Apps Script project. ' +
      'Check that APPSSCRIPT_SCRIPT_ID points to Timetable APP; no deployment was changed.');
  }
}

function assertSource(code) {
  // A copied sheet's Apps Script project is different from the spreadsheet ID.
  // Never push the timetable code to an unrelated project.
  for (const token of ['function doGet(', 'function refreshSnapshot(',
    'function listWeeks_(', 'const SOURCE_OWNERS', "const GRID_TAB = 'TT'"]) {
    if (!String(code).includes(token)) {
      throw new Error('The Apps Script project does not look like the staff timetable (' +
        token + ' is missing). Deployment stopped before push.');
    }
  }
}

function remoteCodePath(root) {
  // clasp normally pulls Apps Script SERVER_JS files as .js, even if the
  // Google editor displays Code.gs. Preserve exactly the pulled basename to
  // avoid introducing a second Code script when pushing back to Google.
  const js = path.join(root, 'Code.js');
  const gs = path.join(root, 'Code.gs');
  const present = [js, gs].filter(file =>
    fs.statSync(file, {throwIfNoEntry:false})?.isFile());
  if (present.length !== 1) {
    throw new Error('Expected exactly one original Code.js or Code.gs from clasp pull; ' +
      'refusing to alter an unfamiliar Apps Script project.');
  }
  return present[0];
}

function assertRemoteFiles(root) {
  const required = ['Index.html', 'appsscript.json'];
  for (const file of required) {
    if (!fs.statSync(path.join(root, file), {throwIfNoEntry:false})?.isFile()) {
      throw new Error('Remote project is missing ' + file +
        '; refusing to overwrite the live Apps Script project.');
    }
  }
  assertSource(fs.readFileSync(remoteCodePath(root), 'utf8'));
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'appsscript.json'), 'utf8'));
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('Remote Apps Script manifest is invalid.');
  }
}

function setup(root, scriptId, credentials, home) {
  if (!/^[\w-]{25,}$/.test(String(scriptId || '')) ||
      scriptId === TIMETABLE_SHEET_ID) {
    throw new Error('APPSSCRIPT_SCRIPT_ID must be the Script ID from Project Settings, ' +
      'not the spreadsheet ID.');
  }
  if (!String(credentials || '').trim()) {
    throw new Error('CLASPRC_JSON GitHub environment secret is missing.');
  }
  const parsed = JSON.parse(credentials); // validate JSON before writing
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('CLASPRC_JSON must contain the complete clasp login JSON object.');
  }
  fs.mkdirSync(root, {recursive:true, mode:0o700});
  const authFile = path.join(home, '.clasprc.json');
  fs.writeFileSync(authFile, credentials, {mode:0o600});
  fs.chmodSync(authFile, 0o600);
  fs.writeFileSync(path.join(root, '.clasp.json'),
    JSON.stringify({scriptId,rootDir:'.'}), {mode:0o600});
  console.log('Temporary clasp configuration created; credentials not printed.');
}

function stage(root, sourceFile) {
  assertRemoteFiles(root);
  const localCode = fs.readFileSync(sourceFile, 'utf8');
  assertSource(localCode);
  // Parse without executing Apps Script services. The Node regression suite
  // is separately required to pass before this step can run.
  new Function(localCode);
  // Only Code.gs comes from GitHub. All existing remote HTML, helpers and
  // appsscript.json were obtained by clasp pull and must remain unchanged.
  const target = remoteCodePath(root);
  fs.writeFileSync(target, localCode);
  console.log('Repository Code.gs staged as ' + path.basename(target) +
    '; remote Index.html and manifest preserved.');
}

function run(cmd, args, env = process.env) {
  switch(cmd) {
    case 'deployment-id':
      return console.log(deploymentIdFromPage(
        fs.readFileSync(args[0], 'utf8')));
    case 'assert-account':
      return assertAccount(fs.readFileSync(args[0], 'utf8'));
    case 'assert-deployments':
      return assertDeployments(fs.readFileSync(args[0], 'utf8'),
        deploymentIdFromPage(fs.readFileSync(args[1], 'utf8')));
    case 'setup':
      return setup(args[0], env.APPSSCRIPT_SCRIPT_ID,
        env.CLASPRC_JSON, env.HOME);
    case 'stage':
      return stage(args[0], args[1]);
    default:
      throw new Error('Unknown deployment-preflight command');
  }
}

if (require.main === module) {
  try {
    run(process.argv[2], process.argv.slice(3));
  } catch (error) {
    // Never print environment values or the sensitive authentication JSON.
    console.error('Apps Script release blocked: ' + error.message);
    process.exitCode = 1;
  }
}
module.exports = {
  deploymentIdFromPage, assertAccount, assertDeployments,
  assertSource, remoteCodePath, assertRemoteFiles, setup, stage, run
};
