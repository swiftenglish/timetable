'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {
  deploymentIdFromPage,assertAccount,assertDeployments,
  assertSource,remoteCodePath,assertRemoteFiles,setup,stage
}=require('../scripts/clasp-release.cjs');

const repo=path.join(__dirname,'..');
const index=fs.readFileSync(path.join(repo,'index.html'),'utf8');
const source=fs.readFileSync(path.join(repo,'Code.gs'),'utf8');
const deploymentId=deploymentIdFromPage(index);
assert.match(deploymentId,/^[\w-]{30,}$/);
assert.throws(()=>deploymentIdFromPage("const SCRIPT_URL = 'https://other.invalid/app';"),
  /Cannot identify the existing/);
assert.throws(()=>deploymentIdFromPage("const SCRIPT_URL = ''"),/Cannot identify/);
assert.doesNotThrow(()=>assertDeployments("other deploy\n"+deploymentId+"\n",deploymentId));
assert.throws(()=>assertDeployments('an unrelated deployment',deploymentId),
  /Target deployment is missing/);
assert.doesNotThrow(()=>assertAccount(JSON.stringify({
  loggedIn:true,email:'SwiftTeachers@gmail.com'
})));
assert.throws(()=>assertAccount(JSON.stringify({
  loggedIn:true,email:'another@example.com'
})),/not swiftteachers@gmail.com/);
assert.throws(()=>assertAccount(JSON.stringify({
  loggedIn:true
})),/not swiftteachers@gmail.com/);
assert.doesNotThrow(()=>assertSource(source));
assert.throws(()=>assertSource('function doGet(e) {}'),/does not look like the staff timetable/);

const base=fs.mkdtempSync(path.join(os.tmpdir(),'swift-clasp-test-'));
try {
  const root=path.join(base,'staging'),home=path.join(base,'home');
  fs.mkdirSync(home);
  assert.throws(()=>setup(root,'1hayrLWm3mFgxb3w2nTnGGOfoX5CN30oINAZTTvXxjDg',
    '{}',home),/not the spreadsheet ID/);
  assert.throws(()=>setup(root,'1'+'x'.repeat(43),'',home),/CLASPRC_JSON/);
  setup(root,'1'+'x'.repeat(43),JSON.stringify({token:{refresh_token:'example-only'}}),home);
  const credentials=fs.readFileSync(path.join(home,'.clasprc.json'),'utf8');
  assert.match(credentials,/example-only/);
  assert.equal(fs.statSync(path.join(home,'.clasprc.json')).mode & 0o777,0o600);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,'.clasp.json'))).rootDir,'.');

  // The actual production clasp pull returns Code.js (Google calls it Code.gs
  // in the Apps Script editor). Never create a duplicate Code.gs on push.
  fs.writeFileSync(path.join(root,'Code.js'),source);
  fs.writeFileSync(path.join(root,'Index.html'),'<html>keep the existing web app</html>');
  fs.writeFileSync(path.join(root,'Other.gs'),'function custom() { return 42; }');
  fs.writeFileSync(path.join(root,'appsscript.json'),
    JSON.stringify({timeZone:'Europe/Madrid',exceptionLogging:'STACKDRIVER'}));
  const html=fs.readFileSync(path.join(root,'Index.html'),'utf8');
  const other=fs.readFileSync(path.join(root,'Other.gs'),'utf8');
  const manifest=fs.readFileSync(path.join(root,'appsscript.json'),'utf8');
  assert.doesNotThrow(()=>assertRemoteFiles(root));
  assert.equal(path.basename(remoteCodePath(root)),'Code.js');
  fs.writeFileSync(path.join(root,'Code.js'),'// legacy code was present');
  assert.throws(()=>assertRemoteFiles(root),/does not look like the staff timetable/);
  fs.writeFileSync(path.join(root,'Code.js'),source);
  stage(root,path.join(repo,'Code.gs'));
  assert.equal(fs.readFileSync(path.join(root,'Code.js'),'utf8'),source);
  assert.equal(fs.existsSync(path.join(root,'Code.gs')),false);
  assert.equal(fs.readFileSync(path.join(root,'Index.html'),'utf8'),html);
  assert.equal(fs.readFileSync(path.join(root,'Other.gs'),'utf8'),other);
  assert.equal(fs.readFileSync(path.join(root,'appsscript.json'),'utf8'),manifest);

  // Also work with older clasp configurations pulling the .gs extension.
  fs.renameSync(path.join(root,'Code.js'),path.join(root,'Code.gs'));
  assert.equal(path.basename(remoteCodePath(root)),'Code.gs');
  stage(root,path.join(repo,'Code.gs'));
  assert.equal(fs.readFileSync(path.join(root,'Code.gs'),'utf8'),source);
  assert.equal(fs.existsSync(path.join(root,'Code.js')),false);

  // Fail closed on ambiguous or missing filenames instead of creating
  // duplicate script files or pushing an unexpectedly empty project.
  fs.writeFileSync(path.join(root,'Code.js'),source);
  assert.throws(()=>assertRemoteFiles(root),/exactly one original/);
  fs.rmSync(path.join(root,'Code.gs'));
  fs.rmSync(path.join(root,'Code.js'));
  assert.throws(()=>assertRemoteFiles(root),/exactly one original/);
  fs.writeFileSync(path.join(root,'Code.js'),source);
  fs.rmSync(path.join(root,'Index.html'));
  assert.throws(()=>stage(root,path.join(repo,'Code.gs')),/missing Index.html/);
} finally {
  fs.rmSync(base,{recursive:true,force:true});
}
console.log('PASS: existing deployment guard, Swift Teachers identity, project safeguards and file preservation, .js/.gs mapping and ambiguity safeguards.');
