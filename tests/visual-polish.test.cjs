'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.join(__dirname,'..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
const css=html.slice(html.indexOf('<style>')+7,html.indexOf('</style>'));
const manifest=JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8'));

const selector=(name)=>{
  const i=css.indexOf(name+' {');
  assert.ok(i>=0,'CSS selector missing: '+name);
  return css.slice(i,css.indexOf('}',i)+1);
};
const token=(cssPart,key)=>{
  const re=new RegExp('--'+key+':\\s*(#[0-9a-f]{6}|[0-9]+px)','i');
  const match=cssPart.match(re);
  assert.ok(match,'Missing design token '+key);
  return match[1].toLowerCase();
};
const contrast=(a,b)=>{
  const lum=colour=>{
    const linear=[1,3,5].map(k=>parseInt(colour.slice(k,k+2),16)/255)
      .map(x=>x<=0.04045?x/12.92:Math.pow((x+0.055)/1.055,2.4));
    return .2126*linear[0]+.7152*linear[1]+.0722*linear[2];
  };
  const high=Math.max(lum(a),lum(b));
  const low=Math.min(lum(a),lum(b));
  return (high+.05)/(low+.05);
};
const lightStart=css.indexOf(':root[data-theme="material"] {');
const darkStart=css.indexOf(':root[data-theme="material"] {',lightStart+1);
assert.ok(lightStart>0&&darkStart>lightStart);
const light=css.slice(lightStart,css.indexOf('}',lightStart)+1);
const dark=css.slice(darkStart,css.indexOf('}',darkStart)+1);
for(const [title,part] of [['Material Light',light],['Material Dark',dark]]){
  const paper=token(part,'paper'), surface=token(part,'surface');
  const ink=token(part,'ink'), muted=token(part,'muted');
  const divider=token(part,'line'), outline=token(part,'control-line');
  assert.ok(contrast(ink,paper)>=4.5,title+' foreground contrast');
  assert.ok(contrast(muted,paper)>=4.5,title+' muted text contrast');
  assert.ok(contrast(outline,surface)>=3,title+' control outline contrast');
  assert.ok(contrast(divider,surface)<3,title+' separators should be visually restrained');
  if (title==='Material Light') {
    // Shared Material shapes are declared once and inherited when the
    // media query overrides only the dark colours.
    assert.equal(token(part,'radius-panel'),'16px');
    assert.equal(token(part,'radius-control'),'14px');
  }
}
const base=css.slice(css.indexOf(':root {'),css.indexOf('}',css.indexOf(':root {'))+1);
for(const key of ['control-line','radius-panel','radius-control','radius-event'])
  assert.match(base,new RegExp('--'+key+':'));
for(const sel of ['  .panel','  .feature','  .change-summary','  .check-summary',
  '  .check-item','  .check-uncertain','  .day-overview','  .calendar-scroll',
  '  .home-primary','  .next-lesson']){
  assert.match(selector(sel),/border-radius:\s*var\(--radius-panel\)/,
    sel+' should follow shared panel geometry');
}
assert.match(selector('  .cal-event'),/var\(--radius-event\)/);
assert.match(selector('  .theme-choice select'),/var\(--control-line\)/);
assert.match(selector('  .theme-choice select'),/min-height:\s*44px/);
assert.match(selector('  .appearance-menu > summary'),/min-height:\s*44px/);
assert.match(css,/\.linkbtn#calBtn\s*\{[^}]*min-height: 44px/s);
assert.match(css,/\.display-buttons button\s*\{[^}]*min-height:\s*44px/s);
assert.match(css,/\.views button\s*\{[^}]*min-height:\s*48px/s);
assert.doesNotMatch(css, /\.views button\[data-view="staff"\]\s*\{[^}]*border-inline-start\s*:/, "Master navigation must not have a stray divider");
assert.match(css,/\.body\s*\{[^}]*border-left:\s*6px solid var\(--c\)/s,
  'Teacher lesson colours must remain visible');

// Appearance and technical source details have accessible controls but do
// not take up prominent space on Home or My week.
assert.match(html,/<div class="app-topbar">[\s\S]*?<p class="brand-label">Timetable<\/p>\s*<details class="appearance-menu">/);
assert.equal((html.match(/<p class="brand-label">Timetable<\/p>/g)||[]).length,1);
assert.match(css,/\.master-options\s*\{[^}]*display:grid[^}]*border:1px solid var\(--line\)/s);
assert.match(css,/\.master-choice\s*\{[^}]*border:0; background:transparent/s);
assert.match(css,/\.master-choice button, \.master-jump button\s*\{[^}]*min-height:44px/s);
assert.match(css,/\.master-wrap \.weeks button\[aria-pressed="true"\]\s*\{[^}]*background:var\(--now\)/s);
assert.match(css,/@media\(max-width:350px\)\s*\{[\s\S]*?\.master-options\s*\{\s*grid-template-columns:minmax\(0,1fr\)/);
assert.match(css,/\.master-event\s*\{[^}]*border-radius: 3px; background: var\(--block-bg\); color: var\(--block-fg\)/s);
assert.match(html,/<details class="appearance-menu">/);
assert.match(html,/<summary aria-label="Appearance settings">/);
assert.match(html,/<select id="appearance" aria-label="Colour theme">/);
assert.match(html,/<details class="source-details" id="sourceDetails" hidden>/);
assert.match(html,/<p id="sourceStatus" class="source-status" hidden><\/p>/);
assert.match(html, /\$\('sourceDetails'\)\.hidden = view !== 'checks'/);
assert.doesNotMatch(html,/No new changes to review this week\./);
const homeStart=html.indexOf('  function renderToday(');
const homeEnd=html.indexOf('  function renderDayOverview(',homeStart);
assert.ok(homeStart>0&&homeEnd>homeStart);
assert.doesNotMatch(html.slice(homeStart,homeEnd),/Not teaching now/,
  'Home should not show a redundant idle state; expanded day details may describe an empty classroom');
assert.match(html,/Changes not checked — showing saved timetable\./);
assert.match(html,/view === 'today' \? 'Home' : 'My week'/);
assert.equal((html.match(/No confirmed classes today/g)||[]).length,1,
  'The Home subtitle should be the single empty-state message');
assert.match(html,/<button data-view="rooms"[^>]*>Free rooms<\/button>/);
assert.match(html,/<button data-view="checks"[^>]*>Checks<\/button>/,
  'HoS access to validation is retained');

assert.equal(manifest.background_color,'#f7f8fa');
assert.equal(manifest.theme_color,'#f7f8fa');
assert.match(html,/<meta name="theme-color" content="#f7f8fa">/);
assert.match(fs.readFileSync(path.join(root,'sw.js'),'utf8'),
  /swift-timetable-shell-2026-12-master-motion-v11/);
for(const m of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g))
  new vm.Script(m[1]);
console.log('PASS: visual design tokens, Material contrast, concise Home, accessible controls and PWA fallback.');

assert.match(css,/\.master-tick \{ right:9px; transform:translateY\(-50%\); \}/);
assert.match(css,/\.master-tick:first-child::after \{ top:0; \}/);
assert.match(css,/\.master-room \{ font-weight:700; font-variant-numeric:tabular-nums; \}/);
assert.match(css,/\.master-event \{ border-color:transparent; background-clip:padding-box; \}/);
assert.match(css,/\.master-event\.uncertain \{ border: 2px dashed #465943; \}/);
assert.match(css,/\.master-lane:not\(\.master-day-end\) \{ border-right-color:var\(--grid-line\); \}/);
assert.match(css,/\.master-scroll\.comfortable \.master-event strong \+ small \{ margin-top:1px; \}/);
console.log('PASS: master grid visual-only polish and uncertainty cues.');
