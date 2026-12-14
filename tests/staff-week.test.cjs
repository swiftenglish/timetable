const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const script = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)]
  .map(m => m[1]).find(s => s.includes('function staffWeekRows('));
assert.ok(script, 'staff renderer exists');
new vm.Script(script);
assert.match(html, /<button data-view="staff" aria-pressed="false">Staff<\/button>/);
assert.match(html, /\.views\s*\{[^}]*repeat\(5,\s*minmax\(0,\s*1fr\)\)/);
assert.match(html, /\.staff-grid th:first-child\s*\{[^}]*position: sticky/);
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
const nodes = Object.fromEntries(['title','sub','weeks','roomPick','weekDisplay','calBtn','calPanel','sourceDetails']
  .map(id => [id, {}]));
const out = {}, sel = {value: 'Alex'}, classes = {};
let personalRender = 0;
const sandbox = {
  $: id => nodes[id], out, sel, APP_URL: 'https://example.invalid/',
  document: {querySelector: () => ({classList: {toggle: (name, value) => classes[name] = value}})},
  updateSourceStatus() {}, syncWeekMode() {}, teacherLessons: () => [],
  renderToday: () => personalRender++, renderWeek: () => personalRender++,
  view: 'staff', offset: 0, weekMode: 'calendar', data: {}
};
vm.createContext(sandbox);
vm.runInContext([
  oneLine('const DAYS ='), oneLine('const isUncertain ='),
  section('  function isSchoolClosedDay(', '  function closedDayCard('),
  section('  function render() {', '  function renderWeek(res, mine)'),
  ...['function classPlace(', 'function dayDate(', 'function byStart(', 'function toMins(', 'function esc('].map(oneLine),
  'this.api = {staffWeekRows, renderStaffWeek, render};'
].join('\n'), sandbox);
const {staffWeekRows, render} = sandbox.api;
const lesson = (overrides = {}) => ({day:'MON', start:'10:00', end:'11:00', room:'2', code:'B2',
  teacher:'Alex', colour:'#123456', status:'confirmed', ...overrides});
const week = {found:true, mondayIso:'2026-12-14T12:00:00Z', mondayLabel:'14 Dec',
  teachers:['Zoe','Alex','Sam','Alex'], holidayDays:['WED'], classes:[
    lesson(), lesson({start:'09:00', end:'09:45', code:'First', notes:'<script> & "', colour:'red;display:none'}),
    lesson({teacher:'Zoe', day:'TUE', online:true, code:'Online'}),
    lesson({teacher:null, previousTeacher:'Sam', colour:'#d9ead3', code:'Pending'}),
    lesson({teacher:null, status:'uncertain', code:'Unknown'}),
    lesson({teacher:null, ignored:true, code:'IGNORED'}),
    lesson({day:'WED', code:'CLOSED-LESSON'}),
    lesson({teacher:'New teacher', day:'FRI', code:'Extra'})
  ]};
const rows = staffWeekRows(week);
assert.deepEqual(Array.from(rows, r => r.name), ['Alex','New teacher','Sam','Zoe',null]);
assert.equal(rows.reduce((n,r) => n+r.lessons.length,0), 6);
assert.equal(rows.find(r => r.name === 'Sam').lessons.length, 1);
const before = JSON.stringify(week);
sandbox.data = {0:week,1:{found:false,mondayLabel:'21 Dec'}};
render();
assert.equal(nodes.title.textContent,'All staff');
assert.equal(nodes.sub.textContent,'4 staff · 4 confirmed lessons · 2 cancelled/to confirm');
assert.equal(sel.hidden,true); assert.equal(sel.value,'Alex');
assert.equal(nodes.weeks.hidden,false); assert.equal(nodes.weekDisplay.hidden,true);
assert.equal(nodes.calBtn.hidden,true); assert.equal(nodes.calPanel.hidden,true); assert.equal(classes.wide,true);
assert.ok(out.innerHTML.indexOf('First') < out.innerHTML.indexOf('B2'));
assert.match(out.innerHTML,/&lt;script&gt; &amp; &quot;/);
assert.doesNotMatch(out.innerHTML,/red;display:none|CLOSED-LESSON|IGNORED|<script>/);
assert.match(out.innerHTML,/Previous assignment only/);
assert.match(out.innerHTML,/Cancelled \/ to confirm/);
assert.match(out.innerHTML,/School closed/);
assert.match(out.innerHTML,/No lessons/);
assert.match(out.innerHTML,/Online/);
assert.match(out.innerHTML,/Unassigned/);
assert.equal(JSON.stringify(week),before);
sandbox.offset=1; render();
assert.match(out.innerHTML,/No timetable yet for the week of 21 Dec/);
sandbox.offset=0; sandbox.view='week'; render();
assert.equal(sel.hidden,false); assert.equal(sel.value,'Alex');
assert.equal(nodes.calBtn.hidden,false); assert.equal(nodes.weekDisplay.hidden,false);
assert.equal(personalRender,1);
console.log('PASS: all staff weekly timetable, closures, uncertainty, escaped content, week selection and personal view preservation.');
