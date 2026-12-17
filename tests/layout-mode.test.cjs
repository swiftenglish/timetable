'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
const css=html.slice(html.indexOf('<style>'),html.indexOf('</style>'));
const start=html.indexOf('  const MOBILE_VIEWPORT = ');
const end=html.indexOf("  let weekMode = store.get('weekMode')",start);
assert.ok(start>0&&end>start,'PWA layout handler is present');
assert.match(html,/<select id="layoutMode" aria-label="Timetable layout">/);
for(const label of ['auto','mobile','desktop'])
  assert.match(html,new RegExp('<option value="'+label+'">'));
assert.match(html,/<button type="button" id="mobileLayoutShortcut">Switch to mobile<\/button>/);
assert.match(html,/<div class="layout-hint" id="desktopLayoutHint" hidden>/);
assert.match(html,/notice\.hidden = store\.get\('layoutMode'\) === 'desktop'/);
assert.match(css,/:root\[data-layout="desktop"\] \.views \{/);
assert.match(css,/position:\s*static;[^}]*bottom:\s*auto/s);
assert.match(css,/:root\[data-layout="desktop"\] \.wrap/);
assert.match(css,/:root\[data-layout="mobile"\] \.views/);
assert.match(css,/position:\s*fixed;[^}]*bottom:\s*calc\(/s);

const storage=new Map([['teacher','Jack'],['appearance','material'],
  ['lastData','preserved timetable'],['weekMode','calendar']]);
const selector={value:'',onchange:null,closest:()=>menu};
const menu={open:true};
const shortcut={hidden:true,onclick:null};
const mobileButton={onclick:null};
const viewport={attributes:[],setAttribute(k,v){this.attributes.push([k,v]);}};
const roots=[];
const root={setAttribute:(k,v)=>roots.push([k,v])};
let deviceWidth=393;
let noticeChecks=0;
const context={
  document:{
    documentElement:root,
    querySelector:sel=>sel==='meta[name="viewport"]'?viewport:null
  },
  window:{get screen(){return {width:deviceWidth,height:852};}},
  $:id=>({
    layoutMode:selector,desktopLayoutHint:shortcut,
    mobileLayoutShortcut:mobileButton
  })[id],
  store:{
    get:k=>storage.get(k)??null,
    set:(k,v)=>storage.set(k,String(v))
  },
  checkPhoneViewport:()=>{noticeChecks++;}
};
const api=vm.runInNewContext(html.slice(start,end)+
  '\n({applyLayout,layoutControl,mobileShortcut});',context);
assert.equal(selector.value,'auto','default should honor responsive screen size');
assert.equal(viewport.attributes.at(-1)[1],
  'width=device-width, initial-scale=1, viewport-fit=cover');
assert.equal(shortcut.hidden,true);
assert.equal(storage.get('teacher'),'Jack');

selector.value='desktop';
selector.onchange();
assert.equal(storage.get('layoutMode'),'desktop');
assert.equal(selector.value,'desktop');
assert.equal(viewport.attributes.at(-1)[1],'width=device-width, initial-scale=1, viewport-fit=cover',
  'Desktop uses a wider grid without forcing page-scale zoom');
assert.equal(root==null,false);
assert.equal(roots.at(-1)[1],'desktop');
assert.equal(shortcut.hidden,false,'a phone needs a quick escape from tiny desktop text');
assert.equal(menu.open,false,'close settings after choosing a layout');
assert.equal(storage.get('teacher'),'Jack','do not touch the selected teacher');
assert.equal(storage.get('lastData'),'preserved timetable',
  'do not discard saved schedule when changing layout');
assert.equal(storage.get('appearance'),'material','layout is independent of colour');
assert.equal(storage.get('weekMode'),'calendar');

mobileButton.onclick();
assert.equal(storage.get('layoutMode'),'mobile');
assert.equal(selector.value,'mobile');
assert.equal(shortcut.hidden,true);
assert.equal(viewport.attributes.at(-1)[1],
  'width=device-width, initial-scale=1, viewport-fit=cover');
assert.equal(roots.at(-1)[1],'mobile');

selector.value='desktop';
selector.onchange();
assert.equal(shortcut.hidden,false);
deviceWidth=1250;
api.applyLayout('desktop');
assert.equal(shortcut.hidden,true,'wide screens should not show phone-only escape');

api.applyLayout('unknown');
assert.equal(storage.get('layoutMode'),'auto','unsupported legacy setting is reversible');
assert.equal(selector.value,'auto');
assert.equal(viewport.attributes.at(-1)[1],
  'width=device-width, initial-scale=1, viewport-fit=cover');
assert.ok(noticeChecks>=5,'reassess external browser desktop warning');
assert.doesNotMatch(html.slice(start,end),/location\.reload|window\.location\s*=/,
  'switching layout must never reload or log the teacher out');

for(const script of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g))
  new vm.Script(script[1]);
console.log('PASS: responsive/PWA mobile and desktop modes, no reload, persisted teacher and recovery shortcut.');
