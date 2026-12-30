'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const code = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
const parseCode = code
  .replace('function readGrid_(fileId) {', 'function originalReadGrid_(fileId) {')
  .replace('function readColourMap_() {', 'function originalReadColourMap_() {')
  .replace('function logUnknownColours_(unknown) {', 'function originalLogUnknownColours_(unknown) {');

function fixture() {
  const text = Array.from({length: 18}, () => Array(38).fill(''));
  const bg = Array.from({length: 18}, () => Array(38).fill('#ffffff'));
  for (const [day,date,begin] of [['MON','7',1],['TUE','8',20]]) {
    for(let i=0;i<12;i++){
      text[1][begin+i] = date;
      text[2][begin+i] = day;
      text[3][begin+i] = String(i+1);
    }
  }
  text[4][0] = '8';
  // This is how the real timetable for 7–11 December writes FESTIVO.
  'FESTIVO'.split('').forEach((ch,i)=>{text[4][4+i]=ch;});
  // A single-cell holiday banner must also be recognised.
  text[4][24] = 'FESTIVO';
  // The actual source still contains coloured lessons below FESTIVO.
  text[6][3] = 'B1 42';
  bg[6][3] = '#aabbcc';
  text[6][21] = 'B2 48';
  bg[6][21] = '#aabbcc';
  return {text,bg};
}

const sheet = fixture();
const api = vm.runInNewContext(parseCode+
  '\n({parseWeek_,holidayDaysFromGrid_,weekTeachingHealth_,validateWeek_});', {
  readGrid_:()=>sheet,
  readColourMap_:()=>({'#aabbcc':'Teacher A'}),
  logUnknownColours_:()=>{},
});
let parsed = api.parseWeek_('holiday-week');
assert.equal(Array.from(parsed.holidayDays).join(','),'MON,TUE',
  'split-letter and single-cell FESTIVO must both be detected');
assert.equal(parsed.classes.some(c=>c.day==='MON' && c.teacher==='Teacher A'),true,
  'holiday check must not delete existing source lessons');
assert.equal(parsed.classes.some(c=>c.day==='TUE' && c.teacher==='Teacher A'),true);
const stats = api.weekTeachingHealth_(parsed);
assert.equal(stats.days,3,'two marked closure days leave three teaching days');
assert.equal(stats.n,0,'template lessons on marked holidays do not count for health');

// Avoid guessing holidays from blank days, class colours, notes or dates.
const normal = fixture();
normal.text[4][4]=''; normal.text[4][5]=''; normal.text[4][6]='';
normal.text[4][7]=''; normal.text[4][8]=''; normal.text[4][9]='';
normal.text[4][10]=''; normal.text[4][24]='';
normal.text[7][4]='FESTIVO in January'; // A note is NOT an exact banner.
Object.assign(sheet,{text:normal.text,bg:normal.bg});
parsed=api.parseWeek_('normal-week');
assert.equal(parsed.holidayDays.length,0);
assert.equal(api.weekTeachingHealth_(parsed).days,5);

// The approved 21–23 December timetable omits Thursday and Friday columns.
// Its dated heading, not the missing columns, activates confirmed closures.
const short = fixture();
short.text[0][4] = '21 A 23 de diciembre 2026';
for(let i=1;i<=12;i++) short.text[1][i]='21';
for(let i=20;i<=31;i++) short.text[1][i]='22';
short.text[4].fill(''); short.text[4][0]='8';
Object.assign(sheet,short);
parsed=api.parseWeek_('short-week');
assert.equal(Array.from(parsed.holidayDays).join(','),'THU,FRI');
assert.equal(api.weekTeachingHealth_(parsed).days,3);
assert.equal(api.weekTeachingHealth_(parsed).n,2);
// The same incomplete grid with another Monday heading is not a closure.
short.text[0][4]='14 AL 18 de diciembre 2026';
for(let i=1;i<=12;i++) short.text[1][i]='14';
for(let i=20;i<=31;i++) short.text[1][i]='15';
assert.equal(api.parseWeek_('short-week').holidayDays.length,0);
const mkHoliday = days => ({holidayDays:days,classes:[],parserWarnings:[]});
assert.equal(api.validateWeek_(mkHoliday(['MON','TUE','WED','THU','FRI']))
  .issues.some(i=>i.kind==='empty-timetable'),false,
  'five explicitly closed days may have no lessons');
assert.equal(api.validateWeek_(mkHoliday(['MON','TUE']))
  .issues.some(i=>i.kind==='empty-timetable'),true,
  'only partial closure still requires lessons on teaching days');

// Exercise the actual nightly checkHealth function on Friday 4 December 2026.
const healthCode = code
  .replace('function listWeeks_() {','function originalListWeeks_() {')
  .replace('function parseWeek_(fileId) {','function originalParseWeek_(fileId) {');
class FridayDate extends Date {
  constructor(...args) { if(args.length) super(...args); else super(2026,11,4,12,0,0); }
  static now() { return new Date(2026,11,4,12).getTime(); }
}
const weekRecords = [
  {id:'this',title:'30 Nov to 4 Dec',monday:new Date(2026,10,30)},
  {id:'next',title:'7 to 11 Dec',monday:new Date(2026,11,7)}
];
const lessons=(n,days)=>Array.from({length:n},(_,i)=>({
  day:days[i%days.length],teacher:'Teacher A',code:'B1',start:'10:00',end:'11:00'
}));
const full=['MON','TUE','WED','THU','FRI'];
const teaching=['WED','THU','FRI'];
const thisWeek={holidayDays:[],classes:lessons(100,full)};
function healthCheck(nextWeek,records=weekRecords) {
  const messages=[];
  const data={this:thisWeek,next:nextWeek};
  const context={
    Date:FridayDate,
    listWeeks_:()=>records,
    parseWeek_:id=>data[id],
    MailApp:{sendEmail:(to,subject,body)=>messages.push({to,subject,body})},
    DriveApp:{searchFiles:()=>({hasNext:()=>false})},
    Session:{
      getScriptTimeZone:()=> 'Europe/Madrid',
      getEffectiveUser:()=>({getEmail:()=> 'swiftteachers@gmail.com'})
    },
    Utilities:{formatDate:(d)=>d.toISOString().slice(0,10)}
  };
  vm.runInNewContext(healthCode+"\ncheckHealth_();",context);
  return messages;
}
assert.equal(healthCheck({
  holidayDays:['MON','TUE'],
  classes:[...lessons(45,teaching),...lessons(4,['MON','TUE'])]
}).length,0,
  '45 lessons on three teaching days are not incomplete compared with 100 on five');

let messages=healthCheck({holidayDays:['MON','TUE'],classes:lessons(12,teaching)});
assert.equal(messages.length,1,'genuinely low teaching-day density must still warn');
assert.match(messages[0].body,/12 lessons across 3 teaching days/);
assert.match(messages[0].body,/100 lessons across 5 teaching days/);
assert.match(messages[0].body,/average lessons per teaching day/);
assert.equal(healthCheck({holidayDays:full,classes:[]}).length,0,
  'fully marked school closure must not generate a missing-lessons email');
messages=healthCheck({holidayDays:['MON','TUE'],classes:[]});
assert.equal(messages.length,1,
  'partially closed week with no classes on remaining days must still warn');
assert.match(messages[0].body,/three|3 teaching days/);
messages=healthCheck({holidayDays:[],classes:lessons(40,full)});
assert.equal(messages.length,1,
  'ordinary low-lesson week must still warn');
messages=healthCheck(null,[weekRecords[0]]);
assert.equal(messages.length,1,'missing next-week source still warns');
assert.match(messages[0].body,/No timetable for the week of/);

console.log('PASS: live-style FESTIVO markers, retained lessons, empty closures and teaching-day health alerts.');
