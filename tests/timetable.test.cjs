'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const code = fs.readFileSync(path.join(root, 'Code.gs'), 'utf8');
// Replace only Apps Script integration functions; no Google account is needed.
const isolatedCode = code
  .replace('function readGrid_(fileId) {', 'function originalReadGrid_(fileId) {')
  .replace('function readColourMap_() {', 'function originalReadColourMap_() {')
  .replace('function logUnknownColours_(unknown) {', 'function originalLogUnknownColours_(unknown) {');
assert.notEqual(code, isolatedCode);

const text = Array.from({length: 20}, () => Array(45).fill(''));
const bg = Array.from({length: 20}, () => Array(45).fill('#ffffff'));
function header(day, date, begin) {
  for (let room = 1; room <= 12; room++) {
    const col = begin + room - 1;
    text[1][col] = String(date);
    text[2][col] = day;
    text[3][col] = String(room);
  }
}
header('MON', 16, 1);
header('TUE', 17, 15);
header('WED', 18, 30);
text[4][0] = '19:00';
text[16][0] = 'MON';
function block(col, from, to, label, colour) {
  text[from][col] = label;
  for (let row = from; row <= to; row++) bg[row][col] = colour;
}
block(3, 5, 6, '121 III', '#aa22ff');
block(3, 7, 9, '125 YYY', '#aa22ff');
block(5, 5, 6, '126 NEW', '#cc2299');
block(4, 5, 6, 'B3 17', '#22ccaa');
text[6][4] = 'XYZ 18';
block(6, 5, 6, 'B2 25', '#445566');
block(27, 5, 7, 'IBC NNN', '#aa22ff');
text[2][42] = 'WED';
block(42, 5, 7, 'IBC 38', '#aa22ff');
// Monday's offsite candidate contains ONLY a black lesson, so detection must
// not rely on any other coloured class in the column.
block(13, 5, 6, 'IBC BLACK', '#000000');
// IBC lessons remain offsite even when entered in numbered classroom columns.
block(1, 8, 9, 'IBC 45', '#22ccaa');       // Room 1 column
block(3, 12, 13, 'ibc NNN', '#aa22ff');   // Room 3 column, lower-case code
block(11, 11, 12, 'IBCR 2', '#cc2299');   // Not IBC: still Room 11
// Artefact lilac applies only in rooms 1 and 3; grey applies only offsite.
block(1, 5, 6, 'A1 99', '#e5d8f6');
block(3, 10, 11, 'B2 98', '#d9d2e9');
block(7, 5, 6, 'C1 73', '#b7b7b7');
block(27, 10, 11, 'GREY OFFSITE ARTIFACT', '#b7b7b7');
block(42, 10, 11, 'GREY OFFSITE WED', '#b7b7b7');
// Real classes in other rooms must still work with these two lilac colours.
block(2, 5, 6, 'A2 REAL', '#e5d8f6');
block(9, 5, 6, 'C2 REAL', '#d9d2e9');
// Pale green means cancelled OR awaiting confirmation, never confirmed teaching.
block(10, 5, 7, 'C1 81', '#d9ead3');
block(19, 10, 11, 'Pre-test', '#c9daf8');
const missingFill = text.map(row => row.map(() => false));
const sheet = {text, bg, missingFill};
const names = {'#aa22ff': 'Teacher A', '#cc2299': 'Teacher B',
  '#22ccaa': 'Teacher C', '#e5d8f6': 'IGNORE', '#d9d2e9': 'IGNORE',
  '#b7b7b7': 'IGNORE', '#000000': 'Tom Cocker',
  '#c9daf8': 'Pre-test'};
let loggedUnknown = {};
const api = vm.runInNewContext(isolatedCode +
  '\n({parseWeek_,isClassCode_,looksLikeUnknownClassCode_,validateWeek_,isDecorativeCell_,isUncertainClass_,isIbcClassCode_,resolveTeacherColour_,isNonTeacherActivity_,listTeachers_,activeColourRows_});', {
  readGrid_: () => sheet, readColourMap_: () => names,
  logUnknownColours_: value => { loggedUnknown = value; }
});
const week = api.parseWeek_('fixture');
const match = (day, code) => week.classes.find(c => c.day === day && c.code === code);
for (const [code, start, end] of [
  ['121 III', '19:00', '20:00'],
  ['125 YYY', '20:00', '21:30'],
  ['126 NEW', '19:00', '20:00']
]) {
  const c = match('MON', code);
  assert.ok(c, 'Missing lesson ' + code);
  assert.equal(c.start, start);
  assert.equal(c.end, end);
}
assert.equal(week.classes.filter(c => c.room === '3').length, 2);
for (const label of ['A1 99', 'B2 98',
  'GREY OFFSITE ARTIFACT', 'GREY OFFSITE WED']) {
  assert.equal(match('MON', label), undefined, label + ' must be ignored');
}
assert.equal(match('MON', 'A2 REAL').room, '2');
assert.equal(match('MON', 'C2 REAL').room, '9');
assert.equal(match('MON', 'C1 73').room, '7');
// IGNORE in the Colours sheet must not globally hide lessons outside its
// restricted location: all three are still visible and require review.
for (const code of ['A2 REAL', 'C2 REAL', 'C1 73']) {
  const lesson = match('MON', code);
  assert.ok(lesson);
  assert.equal(lesson.ignored, false, code + ' must not inherit global IGNORE');
  assert.equal(lesson.teacher, null, code + ' must not be assigned a made-up teacher');
}
assert.equal(api.resolveTeacherColour_('#e5d8f6', {room:'1',offsite:false},
  {'#e5d8f6':'IGNORE'}), 'IGNORE');
assert.equal(api.resolveTeacherColour_('#e5d8f6', {room:'9',offsite:false},
  {'#e5d8f6':'IGNORE'}), null);
assert.equal(api.resolveTeacherColour_('#b7b7b7', {room:'7',offsite:false},
  {'#b7b7b7':'IGNORE'}), null);
assert.equal(api.resolveTeacherColour_('#f3f3f3', {room:'7',offsite:false},
  {'#f3f3f3':'IGNORE'}), 'IGNORE');
const black = match('MON', 'IBC BLACK');
assert.ok(black, 'black-only offsite column must be discovered');
assert.equal(black.teacher, 'Tom Cocker');
assert.equal(black.offsite, true);
assert.equal(black.room, '');
const activity = match('TUE', 'Pre-test');
assert.ok(activity, 'Pre-test activity must remain in the weekly block list');
assert.equal(activity.room, '5', 'Pre-test still occupies its classroom');
assert.equal(activity.teacher, null, 'Pre-test is not a teacher');
assert.equal(activity.ignored, true, 'activity must not trigger unassigned warnings');
assert.equal(activity.activity, 'Pre-test', 'activity meaning must be preserved');
assert.equal(api.listTeachers_().includes('Pre-test'), false);
assert.equal(api.isNonTeacherActivity_('PRE TEST'), true);
const activityRow = api.activeColourRows_([
  { found:true, mondayLabel:'16 Nov 2026', classes:week.classes }
]).find(row => row[0] === '#c9daf8');
assert.ok(activityRow);
assert.equal(activityRow[1], 'Pre-test');
assert.equal(activityRow[2], 'Activity');
const uncertain = match('MON', 'C1 81');
assert.ok(uncertain, 'green block should remain visible for review');
assert.equal(uncertain.status, 'uncertain');
assert.equal(uncertain.teacher, null);
assert.equal(api.isUncertainClass_('#D9EAD3'), true);
assert.equal(api.isUncertainClass_('#d9ead2'), false);
assert.ok(!Object.hasOwn(loggedUnknown, '#d9ead3'),
  'green status must not be treated as a newly unassigned teacher colour');
assert.equal(api.isDecorativeCell_('1', '#E5D8F6'), true);
assert.equal(api.isDecorativeCell_('3', '#D9D2E9'), true);
assert.equal(api.isDecorativeCell_('2', '#e5d8f6'), false);
assert.equal(api.isDecorativeCell_('9', '#d9d2e9'), false);
assert.equal(api.isDecorativeCell_('12', '#B7B7B7', false), false);
assert.equal(api.isDecorativeCell_('1', '#b7b7b7', false), false);
assert.equal(api.isDecorativeCell_('', '#B7B7B7', true), true);
assert.equal(api.isDecorativeCell_('', '#e5d8f6', true), false);
const publicCode = vm.runInNewContext(code+'\npublicLessonCode_;');
for(const [raw,expected] of [
  ['121 ZZ (only Thursdays)','121 ZZ'],['122 PP coordinator note','122 PP'],
  ['121 R O.L.','121 R'],['B2 + 46','B2+ 46'],['C1+ 74.2','C1+ 74.2'],
  ['B2 TRA 53.2','B2 TRA 53.2'],['DOM. 9 MAX','DOM. 9'],['DOM 59 B1 note','DOM 59 B1'],
  ['DOM 58 123','DOM 58 123'],['123 -15- 3º Inf','123 -15-'],
  ['121 JJ\nprivate continuation','121 JJ'],['this is a private message','Unrecognised lesson'],
  ['GALISTEO','GALISTEO'],['IBCR 2','IBCR 2'],['Pre-test','Pre-test']
]) assert.equal(publicCode(raw),expected,raw);
assert.equal(api.isClassCode_('127 TEST'), true);
assert.equal(api.isClassCode_('C1+ 66'), true);
assert.equal(api.isClassCode_('1234'), false);
assert.equal(api.isClassCode_('NO CLASE'), false);
assert.equal(api.looksLikeUnknownClassCode_('XYZ 18'), true);
assert.equal(api.looksLikeUnknownClassCode_('SEM 16/11'), false);
assert.equal(match('TUE', 'IBC NNN').offsite, true);
assert.equal(match('WED', 'IBC 38').offsite, true);
assert.equal(match('WED', 'IBC 38').room, '');
for (const [code, teacher] of [['IBC 45', 'Teacher C'], ['ibc NNN', 'Teacher A']]) {
  const c = match('MON', code);
  assert.ok(c, code + ' should be parsed as a lesson');
  assert.equal(c.offsite, true, code + ' should always be offsite');
  assert.equal(c.room, '', code + ' must not occupy its sheet column room');
  assert.equal(c.teacher, teacher);
}
assert.equal(match('MON', 'IBCR 2').offsite, false);
assert.equal(match('MON', 'IBCR 2').room, '11');
assert.equal(api.isIbcClassCode_('IBC'), true);
assert.equal(api.isIbcClassCode_('IBC. 42'), true);
assert.equal(api.isIbcClassCode_('IBCR 42'), false);
assert.equal(api.isIbcClassCode_('XIBC 42'), false);
assert.equal((week.rooms.MON || []).length, 12);
assert.equal((week.rooms.TUE || []).length, 12);
assert.equal((week.rooms.WED || []).length, 12);

const checks = api.validateWeek_(week);
assert.ok(checks.issues.some(x => x.kind === 'possible-class'));
assert.ok(checks.issues.some(x => x.kind === 'unrecognised-code'));
assert.ok(checks.issues.some(x => x.kind === 'unassigned-colour'));
assert.ok(!checks.issues.some(x => x.kind === 'unassigned-colour' &&
  x.message.includes('#c9daf8')));
for(const hex of ['#e5d8f6', '#d9d2e9', '#b7b7b7'])
  assert.ok(checks.issues.some(x => x.kind === 'unassigned-colour' &&
    x.message.includes(hex)), 'scoped colour should be reviewable outside scope: '+hex);
assert.ok(!checks.issues.some(x => x.kind === 'uncertain-class'),
  'green blocks must not generate individual validation warnings');
assert.ok(!checks.issues.some(x => x.kind === 'unassigned-colour' && x.message.includes('#d9ead3')));
assert.equal(checks.stats.uncertain, 1);
assert.equal(checks.total, checks.errors + checks.warnings,
  'warning totals must exclude tracked green statuses');
assert.equal(checks.stats.offsite, 5);

// Current sheet: explicit adjacent OFFSITE / ONLINE columns without day/date
// labels. Use an isolated copy so older parsing expectations stay unchanged.
const namedText = Array.from({length: 16}, () => Array(35).fill(''));
const namedBg = namedText.map(row => row.map(() => '#ffffff'));
const namedMissing = namedText.map(row => row.map(() => false));
for (const [day,date,start] of [['THU','17',1],['FRI','18',20]]) {
  for (let n=1;n<=12;n++) {
    namedText[1][start+n-1]=date;
    namedText[2][start+n-1]=day;
    namedText[3][start+n-1]=String(n);
  }
}
// MON header is required by the source parser; use MON as the leading group.
for(let c=1;c<=12;c++) namedText[2][c]='MON';
namedText[1].fill('14',1,13);
namedText[3][13]='Off-site';
namedText[3][14]='ONLINE';
namedText[3][15]='On line';
namedText[3][17]='ONLINE'; // beyond a spacer: must not be attributed
namedText[3][32]='ONLINE'; // explicit but empty lane
namedText[4][0]='8';
namedText[13][0]='MON';
const put=(c,r,code,hex,missing=false)=>{
  namedText[r][c]=code; namedBg[r][c]=hex; namedMissing[r][c]=missing;
};
put(13,5,'IBC 39','#aa22ff'); put(13,6,'FIN 17/12','#aa22ff');
put(14,5,'121 FF (private annotation)','#000000'); put(14,6,'OL','#000000');
put(14,7,'','#b7b7b7');
put(14,8,'121 MMM - free text','#ffffff',true); put(14,9,'fin el 17/12','#ffffff',true);
put(14,10,'B2 MASKED','#ffffff'); // explicitly white, not a missing fill
put(15,5,'IBC 87','#22ccaa');
put(17,5,'B2 UNRELATED','#aa22ff');
put(2,5,'B2 88','#aa22ff');put(2,6,'OL','#aa22ff');
const namedApi=vm.runInNewContext(isolatedCode+'\n({parseWeek_,validateWeek_});',{
  readGrid_:()=>({text:namedText,bg:namedBg,missingFill:namedMissing}),
  readColourMap_:()=>names,logUnknownColours_:()=>{}
});
const named=namedApi.parseWeek_('named-fixture');
const nc=code=>named.classes.find(c=>c.code===code);
assert.equal(nc('IBC 39').offsite,true);
assert.equal(nc('IBC 39').room,'');
assert.equal(nc('121 FF').online,true);
assert.ok(!JSON.stringify(named).includes('private annotation'));
assert.ok(!JSON.stringify(named).includes('free text'));
assert.equal(nc('121 FF').offsite,false);
assert.equal(nc('121 FF').teacher,'Tom Cocker');
assert.equal(Object.hasOwn(nc('121 FF'),'notes'),false);
assert.equal(nc('121 MMM').online,true);
assert.equal(nc('121 MMM').teacher,null,'do not infer teacher for missing fill');
assert.equal(Object.hasOwn(nc('121 MMM'),'notes'),false);
assert.ok(!JSON.stringify(named).includes('fin el 17/12'));
assert.ok(!JSON.stringify(named).includes('FIN 17/12'));
assert.doesNotMatch(code,/DESCRIPTION:.*c\.notes/);
assert.equal(nc('121 MMM').end,'10:30');
assert.equal(nc('IBC 87').online,true);
assert.equal(nc('IBC 87').offsite,false);
assert.equal(nc('B2 88').online,true);
assert.equal(nc('B2 MASKED'),undefined);
assert.equal(nc('B2 UNRELATED'),undefined);
assert.equal(named.rooms.MON.length,12);
assert.equal(named.rooms.FRI.length,12);
assert.deepEqual(Array.from(named.teachingColumns.MON),['offsite','online']);
assert.deepEqual(Array.from(named.teachingColumns.FRI),['online']);
assert.equal(namedApi.validateWeek_(named).issues.some(i=>i.kind==='unassigned-colour'&&i.room==='Online'),true);
assert.ok(!checks.issues.some(x => x.kind === 'missing-room' && x.message.includes('IBC')),
  'IBC lessons must not be diagnosed as missing a room');

const conflicts = api.validateWeek_({
  parserWarnings: [],
  classes: [
    {day: 'MON', code: 'B1', teacher: 'Ann', room: '3',
     start: '9:00', end: '10:00', colour: '#111'},
    {day: 'MON', code: 'B2', teacher: 'Bob', room: '3',
     start: '9:30', end: '10:30', colour: '#222'},
    {day: 'MON', code: 'A1', teacher: 'Ann', room: '4',
     start: '9:15', end: '10:15', colour: '#111'},
    {day: 'MON', code: 'IBC', teacher: 'Bob', room: '', offsite: true,
     start: '12:00', end: '13:00', colour: '#222'}
  ]
});
assert.ok(conflicts.issues.some(x => x.kind === 'room-overlap'));
assert.ok(conflicts.issues.some(x => x.kind === 'teacher-overlap'));
assert.equal(conflicts.issues.some(x => x.kind === 'missing-room'), false);
const possible = api.validateWeek_({
  parserWarnings: [], classes: [
    {day: 'MON', code: 'B2', teacher: 'Ann', room: '3',
     start: '9:00', end: '10:00', colour: '#aaa', status: 'confirmed'},
    {day: 'MON', code: 'Cancelled or maybe', teacher: null, room: '3',
     start: '9:30', end: '10:30', colour: '#d9ead3', status: 'uncertain'}
  ]
});
assert.ok(possible.issues.some(x => x.kind === 'possible-overlap'));
assert.ok(!possible.issues.some(x => x.kind === 'room-overlap'));
assert.equal(possible.errors, 0);
assert.equal(possible.stats.unassigned, 0);
assert.equal(possible.warnings, 1, 'overlap warning still counts even with green blocks');
const greenOnly = api.validateWeek_({
  parserWarnings: [], classes: Array.from({length: 140}, (_, i) => ({
    day: 'MON', code: '121 ' + i, room: String(i + 1),
    start: '09:00', end: '09:30', teacher: null, ignored: false,
    status: 'uncertain', colour: '#d9ead3'
  }))
});
assert.equal(greenOnly.stats.uncertain, 140);
assert.equal(greenOnly.warnings, 0);
assert.equal(greenOnly.errors, 0);
assert.equal(greenOnly.total, 0);
assert.equal(greenOnly.issues.length, 0);
assert.match(code, /c\.teacher === teacher && c\.status !== 'uncertain'/);
assert.ok(!code.includes("colour !== '#000000'"), 'black must not be excluded from offsite candidate detection');
assert.match(code, /c\.offsite \? 'Offsite' : c\.online \? 'Online'/);

const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)];
assert.ok(scripts.length >= 2);
for (const script of scripts) new vm.Script(script[1]);
assert.match(html, /data-view="checks"/);
assert.match(html, /function renderDayOverview/);
assert.match(html, /function renderChecks/);
assert.match(html, /function classPlace\(c\) \{ return c\.offsite \? 'Offsite'/);
assert.match(html, /c\.day === day && !c\.offsite && !c\.online/);
assert.match(html, /Cancelled \/ to confirm/);
assert.match(html, /confirmed = list\.filter\(c => !isUncertain\(c\)\)/);
console.log('PASS: Pre-test activity, black offsite, scoped IGNORE, class parsing, warnings, and frontend syntax.');
