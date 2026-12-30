'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const css = html.slice(html.indexOf('/* Swift Motion v1.0:'), html.indexOf('</style>'));
const guarded = css.slice(css.indexOf('@media(prefers-reduced-motion:no-preference)'), css.indexOf('@media(forced-colors:active)'));
assert.match(css, /--swift-motion-feedback:100ms/);
assert.match(css, /--swift-motion-state:160ms/);
assert.match(css, /--swift-motion-entrance:220ms/);
assert.match(css, /--swift-motion-menu:180ms/);
assert.match(css, /pointer-events:none/);
assert.match(css, /\[aria-pressed="true"\]::after \{ opacity:1; \}/);
assert.match(guarded, /animation:swift-refresh[^;]+ 1;/);
assert.match(guarded, /animation:swift-disclosure[^;]+ 1;/);
assert.match(guarded, /animation:swift-dialog[^;]+ 1;/);
assert.doesNotMatch(css.slice(0, css.indexOf('@media(prefers-reduced-motion:no-preference)')), /animation\s*:/);
assert.doesNotMatch(css, /infinite|transition:\s*all/);
assert.match(html, /id="refreshBtn" aria-label="Refresh the timetable" aria-busy="false"/);
assert.match(html, /refresh-mark" aria-hidden="true"/);
const script = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(m=>m[1]).find(s=>s.includes('function updateSyncStatus()'));
assert.ok(script);
const start = script.indexOf('  function updateSyncStatus()');
const end = script.indexOf('  function fillTeachers(', start);
assert.ok(end > start);
const attributes = {};
const nodes = {
  syncStatus: {},
  syncBar: {classList:{toggle(){}}},
  refreshBtn: {setAttribute:(name,value)=>attributes[name]=value}
};
const sandbox = {
  $: id=>nodes[id], navigator:{onLine:true}, data:{0:{}}, offset:0,
  isFresh:false, lastCheckedAt:0, requestError:false, loading:null,
  sourceTimeLabel:()=>'', checkedLabel:()=>'', updateSourceStatus(){}, Intl, Date
};
vm.createContext(sandbox);
vm.runInContext(script.slice(start,end)+'\nthis.update = updateSyncStatus;',sandbox);
sandbox.update();
assert.equal(attributes['aria-busy'],'false');
assert.equal(nodes.refreshBtn.disabled,false);
sandbox.loading=Promise.resolve();
sandbox.update();
assert.equal(attributes['aria-busy'],'true');
assert.equal(nodes.refreshBtn.disabled,true);
assert.match(nodes.syncStatus.textContent,/Checking for timetable updates/);
sandbox.navigator.onLine=false;
sandbox.update();
assert.equal(attributes['aria-busy'],'false');
assert.equal(nodes.refreshBtn.disabled,true);
assert.match(nodes.syncStatus.textContent,/Offline/);
sandbox.navigator.onLine=true;
sandbox.loading=null;
sandbox.requestError=true;
sandbox.update();
assert.equal(attributes['aria-busy'],'false');
assert.equal(nodes.refreshBtn.disabled,false);
assert.match(nodes.syncStatus.textContent,/Unable to update/);
assert.match(fs.readFileSync(path.join(root,'sw.js'),'utf8'), /swift-timetable-shell-2026-12-modular-source/);
console.log('PASS: motion tokens, finite reduced-motion-gated effects, request-linked feedback and offline state.');
