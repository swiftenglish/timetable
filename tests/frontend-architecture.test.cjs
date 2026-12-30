'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const {build, order} = require('../scripts/build-frontend.cjs');
const source = name => fs.readFileSync(path.join(root, 'src', name), 'utf8');
assert.equal(build(), fs.readFileSync(path.join(root, 'index.html'), 'utf8'));
assert.deepEqual(order, ['validation.js', 'data.js', 'model.js', 'render.js', 'app.js']);
assert.doesNotMatch(source('data.js'), /\b(?:document|window|innerHTML)\b/);
assert.doesNotMatch(source('validation.js'), /\b(?:document|window|innerHTML|fetch)\b/);
assert.doesNotMatch(source('render.js'), /\bfetch\s*\(/);
assert.match(source('app.js'), /loading = requestTimetable\(\)/);
const data = {weeks:[{found:true},{found:false}]};
const api = vm.runInNewContext(source('validation.js') + '\n({validateTimetableResponse});');
assert.equal(api.validateTimetableResponse(data),data);
assert.throws(()=>api.validateTimetableResponse({error:'Unavailable'}),/Unavailable/);
assert.throws(()=>api.validateTimetableResponse({weeks:[]}),/Incomplete timetable response/);
(async()=>{
  let url, options;
  const transport = vm.runInNewContext(source('data.js')+'\nrequestTimetable;', {
    SCRIPT_URL:'https://example.invalid/exec',
    fetch:async (u,o)=>{url=u;options=o;return {ok:true,json:async()=>data}}
  });
  assert.equal(await transport(),data);
  assert.match(url, /\/exec\?api=weeks&v=\d+$/);
  assert.equal(options.cache,'no-store');
  const failing = vm.runInNewContext(source('data.js')+'\nrequestTimetable;', {
    SCRIPT_URL:'https://example.invalid/exec',fetch:async()=>({ok:false,status:503})
  });
  await assert.rejects(failing(),/Timetable service answered 503/);
  console.log('PASS: source boundaries, deterministic bundle, API validation and transport.');
})().catch(err=>{console.error(err);process.exitCode=1;});
