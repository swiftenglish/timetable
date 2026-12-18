const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const script = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)]
  .map(m => m[1]).find(s => s.includes('function masterWeekModel('));
assert.ok(script);
new vm.Script(script);
assert.match(html, /<button data-view="staff" aria-pressed="false">Master<\/button>/);
assert.match(html, /\.master-corner\s*\{[^}]*left: 0/);
assert.match(html, /\.master-room\s*\{[^}]*top: 30px/);
assert.match(html, /\.master-day\s*\{[^}]*overflow: visible/);
assert.match(html, /\.master-day-label\s*\{[^}]*position: sticky; left: 58px/);
assert.match(html, /closest\('\.cal-event, \.master-event'\)/);
const section = (start, end) => {
  const a = script.indexOf(start), b = script.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, start);
  return script.slice(a, b);
};
const oneLine = prefix => {
  const line = script.split('\n').find(l => l.trimStart().startsWith(prefix));
  assert.ok(line, prefix);
  return line;
};
const nodes = Object.fromEntries(['title','sub','weeks','roomPick','weekDisplay','calBtn','calPanel','sourceDetails'].map(id => [id, {}]));
const scroller = {scrollLeft:123, scrollTop:45};
const out = {querySelector: selector => selector === '.master-scroll' ? scroller : null}, sel = {value:'Alex'}, classes = {};
let personalRender = 0;
const sandbox = {$:id=>nodes[id], out, sel, APP_URL:'https://example.invalid/',
  document:{querySelector:()=>({classList:{toggle:(name,value)=>classes[name]=value}})},
  updateSourceStatus(){}, syncWeekMode(){}, teacherLessons:()=>[],
  renderToday:()=>personalRender++, renderWeek:()=>personalRender++,
  view:'staff', offset:0, weekMode:'calendar', data:{}, masterModeChoice:'week', masterDensity:'compact', masterDay:'MON', masterWeekKey:'2026-12-14T12:00:00Z', masterRenderKey:'2026-12-14T12:00:00Z|week|compact|', masterBrowse:new Map(), store:{get:()=>null,set:()=>{}},window:{}};
vm.createContext(sandbox);
vm.runInContext([
  oneLine('const DAYS ='), oneLine('const isUncertain ='),
  section('  function isSchoolClosedDay(', '  function closedDayCard('),
  section('  function render() {', '  function renderWeek(res, mine)'),
  ...['function dayDate(', 'function byStart(', 'function toMins(', 'function fmtTime(', 'function esc('].map(oneLine),
  'this.api = {masterWeekModel, masterColours, masterArrange, masterMode, masterAgenda, rememberMasterPosition, patchMasterChildren, render};'
].join('\n'), sandbox);
const {masterWeekModel,masterColours,masterArrange,render} = sandbox.api;
const lesson = (overrides={})=>({day:'MON',start:'10:00',end:'11:00',room:'2',code:'B2',teacher:'Alex',colour:'#123456',status:'confirmed',...overrides});
const week = {found:true,mondayIso:'2026-12-14T12:00:00Z',mondayLabel:'14 Dec',
  teachers:['Alex','Zoe'],holidayDays:['WED'],slots:['09:00','09:30','10:00','10:30','11:00'],
  rooms:{MON:['12','2','1'],TUE:['1','2'],WED:['1']},teachingColumns:{TUE:['online'],FRI:['offsite','online']},classes:[
    lesson(), lesson({start:'10:30',end:'11:30',code:'Overlap',teacher:'Zoe'}),
    lesson({room:'1',start:'09:00',end:'09:30',code:'First <script> & "',notes:'PRIVATE FREE TEXT',colour:'red;display:none'}),
    lesson({day:'TUE',room:'',offsite:true,code:'Offsite'}),
    lesson({day:'TUE',room:'',online:true,code:'Online lesson'}),
    lesson({teacher:null,previousTeacher:'Zoe',colour:'#d9ead3',code:'Pending'}),
    lesson({teacher:null,room:'12',code:'Unassigned'}),
    lesson({ignored:true,teacher:null,room:'12',code:'PRIVATE',notes:'PRIVATE'}),
    lesson({ignored:true,activity:'Pre-test',teacher:null,day:'THU',room:'3',code:'Pre-test'}),
    lesson({day:'WED',code:'CLOSED-LESSON'}),
    lesson({start:'bad',code:'INVALID'})
  ]};
const before=JSON.stringify(week);
const model=masterWeekModel(week);
assert.equal(model.first,540); assert.equal(model.last,690);
assert.deepEqual(Array.from(model.days[0].lanes,l=>l.label),['1','2','12']);
assert.deepEqual(Array.from(model.days[1].lanes,l=>l.label),['1','2','Offsite','Online']);
assert.deepEqual(Array.from(model.days[4].lanes,l=>l.label),['Offsite','Online']);
assert.equal(model.lessons.length,9);
assert.equal(masterArrange(model.days[0].lanes[1].lessons).length,3);
assert.equal(masterArrange(model.days[0].lanes[1].lessons)[0].count,3);
assert.equal(masterColours('#ffffff').fg,'#000000');
assert.equal(masterColours('#000000').fg,'#ffffff');
assert.equal(masterColours('red;display:none').bg,'#e1e5eb');
sandbox.data={0:week,1:{found:false,mondayLabel:'21 Dec'}};
render();
assert.equal(nodes.title.textContent,'Master');
assert.equal(sel.hidden,true); assert.equal(sel.value,'Alex');
assert.equal(nodes.weeks.hidden,false); assert.equal(nodes.weekDisplay.hidden,true);
assert.equal(nodes.calBtn.hidden,true); assert.equal(nodes.calPanel.hidden,true);
assert.equal(classes.wide,true); assert.equal(classes['master-wrap'],true);
assert.equal(scroller.scrollLeft,123); assert.equal(scroller.scrollTop,45);
assert.match(out.innerHTML,/grid-template-columns:52px repeat\(11, minmax\(92px, 1fr\)\)/);
assert.match(out.innerHTML,/<span class="master-day-label">Monday 14<\/span>/);
assert.match(out.innerHTML,/School closed/);
assert.match(out.innerHTML,/--block-bg:#123456;--block-fg:#ffffff;top:64px;height:64px/);
assert.match(out.innerHTML,/&lt;script&gt; &amp; &quot;/);
assert.doesNotMatch(out.innerHTML,/PRIVATE FREE TEXT|data-notes=/);
assert.doesNotMatch(out.innerHTML,/red;display:none|CLOSED-LESSON|INVALID|PRIVATE|<script>/);
assert.match(out.innerHTML,/previous assignment only/);
assert.match(out.innerHTML,/Unassigned/);
assert.match(out.innerHTML,/Occupied/);
assert.match(out.innerHTML,/Pre-test/);
assert.match(out.innerHTML,/Offsite/);
assert.match(out.innerHTML,/Online lesson/);
assert.match(out.innerHTML,/data-master-day="FRI"/);
assert.match(out.innerHTML,/Single day/);
assert.match(out.innerHTML,/Full week/);
assert.match(out.innerHTML,/<div class="master-options"><div class="master-choice" role="group" aria-label="Master view">/);
assert.match(out.innerHTML,/<details class="master-settings"><summary>View options<\/summary>/);
assert.match(out.innerHTML,/<div class="master-choice" role="group" aria-label="Grid density">/);
assert.match(out.innerHTML,/id="masterUpdate" class="master-update" role="status"/);
assert.match(out.innerHTML,/data-master-lane="MON\|room:2"/);
assert.match(out.innerHTML,/data-master-density="compact" aria-pressed="true">Compact/);
assert.match(out.innerHTML,/data-master-density="comfortable" aria-pressed="false">Comfortable/);
assert.match(out.innerHTML,/<summary>Lesson list<\/summary>/);
assert.match(out.innerHTML,/master-agenda-table/);
assert.match(out.innerHTML,/scope="col"/);
assert.equal(JSON.stringify(week),before);
sandbox.api.rememberMasterPosition(true);
assert.equal(sandbox.masterBrowse.get('day:2026-12-14T12:00:00Z'),'MON');
assert.equal(sandbox.masterBrowse.get('2026-12-14T12:00:00Z|week|compact|').left,123);
sandbox.masterModeChoice='day';sandbox.masterDay='TUE';sandbox.masterDensity='comfortable';
render();
assert.match(out.innerHTML,/repeat\(4, minmax\(132px, 1fr\)\)/);
assert.match(out.innerHTML,/data-master-day="TUE" aria-pressed="true"/);
assert.match(out.innerHTML,/Online lesson/);
assert.doesNotMatch(out.innerHTML,/data-day="MON"/);
assert.match(out.innerHTML,/--row-height:52px/);
sandbox.masterDay='WED';render();
assert.match(out.innerHTML,/School closed/);
sandbox.masterModeChoice='week';sandbox.masterDensity='compact';
render();
assert.equal(scroller.scrollLeft,123,'returning to full week restores horizontal position');
assert.equal(scroller.scrollTop,45,'returning to full week restores vertical position');
sandbox.offset=1;render();assert.match(out.innerHTML,/No timetable yet for the week of 21 Dec/);
sandbox.offset=0;sandbox.view='week';render();
assert.equal(sel.hidden,false);assert.equal(sel.value,'Alex');
assert.equal(nodes.calBtn.hidden,false);assert.equal(nodes.weekDisplay.hidden,false);
assert.equal(classes['master-wrap'],false);assert.equal(personalRender,1);
console.log('PASS: master timetable room lanes, actual duration, overlap, colours, school closure, activities, safe content and personal view preservation.');
