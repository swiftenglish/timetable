'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'Code.gs'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

const mk = (day, code, teacher='Andrew') => ({
  day,code,teacher,room:'2',offsite:false,online:false,
  start:'20:00',end:'21:30',notes:'',colour:'#00ffff',
  status:'confirmed',ignored:false
});
const raw = {
  holidayDays:['MON','TUE'],
  classes:[mk('MON','121 VVV'),mk('TUE','B2 48'),mk('WED','C1+ 49')]
};
const mondayIso='2026-12-07T00:00:00.000Z';
const snap={weeks:[{found:true,mondayIso,...raw}]};

// The source sheet is never edited. Only the published view is filtered.
// Use a frozen Wednesday so the change-history cleanup test remains stable.
class TestDate extends Date {
  constructor(...args) { super(...(args.length ? args : [2026,11,9,12])); }
  static now() { return new Date(2026,11,9,12).getTime(); }
}
const properties=new Map();
const props={
  getProperty:k=>properties.get(k)||null,
  setProperty:(k,v)=>properties.set(k,v),
  setProperties:obj=>Object.entries(obj).forEach(([k,v])=>properties.set(k,v)),
  deleteProperty:k=>properties.delete(k),
  getKeys:()=>[...properties.keys()]
};
const context={
  Date:TestDate,
  getSnapshot_:()=>snap,
  PropertiesService:{getScriptProperties:()=>props},
  LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock:()=>{}})},
  ContentService:{
    MimeType:{ICAL:'ical'},
    createTextOutput:body=>({body,setMimeType(type){this.type=type;return this;}})
  },
  Utilities:{
    DigestAlgorithm:{MD5:'MD5'},
    computeDigest:()=>[1,2,3],
    base64EncodeWebSafe:()=> 'TEST',
    formatDate:(d)=>new Date(d).toISOString().replace(/[-:]|\.\d{3}/g,'').slice(0,15)+'Z'
  }
};
const isolated=source.replace('function getSnapshot_() {','function originalGetSnapshot_() {');
const api=vm.runInNewContext(isolated+
  '\n({teachingWeek_,icsFeed_,historyClass_,writeChangeHistory_,readChangeHistory_,attachSharedChanges_,validateWeek_});',
  context);
const output=api.teachingWeek_(raw);
assert.equal(output.classes.length,1);
assert.equal(output.classes[0].day,'WED');
assert.equal(output.holidayExcludedCount,2);
assert.equal(raw.classes.length,3,'original parsed lessons must remain unchanged');
assert.equal(raw.classes[0].code,'121 VVV');
assert.equal(Array.from(output.holidayDays).join(','),'MON,TUE');

const calendar=api.icsFeed_('Andrew');
assert.equal((calendar.body.match(/BEGIN:VEVENT/g)||[]).length,1);
assert.match(calendar.body,/C1\+ 49/);
assert.doesNotMatch(calendar.body,/121 VVV|B2 48/);
assert.equal(calendar.type,'ical',
  'subscribeable calendars remain the existing ICS content type');

// Historical Monday events must not reappear as false removals when a
// previously active day becomes FESTIVO.
const originalLast=raw.classes.map(c=>api.historyClass_(c,c.teacher));
api.writeChangeHistory_(props,mondayIso,{
  last:originalLast,
  events:[{id:'h1',kind:'New',teacher:'Andrew',current:originalLast[0],previous:null}],
  nextId:2
});
const week={found:true,mondayIso,holidayDays:['MON','TUE'],
  classes:output.classes,changeEvents:[]};
api.attachSharedChanges_([week]);
const clean=api.readChangeHistory_(props,mondayIso);
assert.equal(clean.last.length,1);
assert.equal(clean.last[0].day,'WED');
assert.equal(clean.events.length,0);
assert.equal(week.changeEvents.length,0,
  'closed-day history must not show false removed lessons');

// A completely closed week must be accepted without fake missing lessons.
const fullyClosed={found:true,mondayIso,holidayDays:['MON','TUE','WED','THU','FRI'],
  classes:[],changeEvents:[]};
api.attachSharedChanges_([fullyClosed]);
const fullHistory=api.readChangeHistory_(props,mondayIso);
assert.equal(fullHistory.last.length,0);
assert.equal(fullHistory.events.length,0);
assert.equal(api.validateWeek_(fullyClosed).issues.some(i=>i.kind==='empty-timetable'),false);

// Verify the mobile-facing teacher filter against a stale locally cached
// snapshot that still includes the template lesson blocks.
const begin=html.indexOf('  function isSchoolClosedDay(');
const finish=html.indexOf('  function seenEventsKey(',begin);
assert.ok(begin>0 && finish>begin,'teacher presentation helpers must exist');
const filterCode=html.slice(begin,finish);
const visible=vm.runInNewContext(filterCode+
  '\nteacherLessons(__raw, "Andrew");',{
  __raw:{...raw,teachers:['Andrew']},
  isUncertain:c=>c.status==='uncertain',
  previousLessons:()=>null
});
assert.equal(visible.length,1);
assert.equal(visible[0].code,'C1+ 49');

// Render the actual list-view function; closed days must show an explicit
// closure state instead of a misleading 'No classes' or a ghost lesson.
const from=html.indexOf('  function renderWeek(res, mine) {');
const to=html.indexOf('  // A five-column, vertically timed week.',from);
assert.ok(from>0&&to>from);
const outputElement={innerHTML:''},subtitle={textContent:''};
const listing=vm.runInNewContext(html.slice(from,to)+
  '\nrenderWeek(__res, __mine); ({html:out.innerHTML,subtitle:$("sub").textContent});',{
  __res:{...raw,mondayIso},
  __mine:visible,
  isUncertain:c=>c.status==='uncertain',
  DAYS:[['MON','Monday'],['TUE','Tuesday'],['WED','Wednesday'],
    ['THU','Thursday'],['FRI','Friday']],
  $:()=>subtitle,out:outputElement,sel:{value:'Andrew'},weekMode:'list',
  byStart:ls=>ls,toMins:t=>Number(t.split(':')[0])*60+Number(t.split(':')[1]),
  fmtHours:m=>String(m/60)+' h',
  changesFor:()=>({removed:[],marks:new Map(),count:0}),
  changeSummary:()=>'',dayDate:(r,i)=>new Date(Date.parse(r.mondayIso)+i*86400000),
  isSchoolClosedDay:(r,d)=>r.holidayDays.includes(d),
  closedDayCard:()=>'<div>School closed — No lessons</div>',
  row:c=>'<div class="lesson">'+c.code+'</div>'
});
assert.match(listing.subtitle,/1 confirmed lesson/);
assert.match(listing.subtitle,/1.5 h teaching/);
assert.equal((listing.html.match(/School closed — No lessons/g)||[]).length,2);
assert.match(listing.html,/C1\+ 49/);
assert.doesNotMatch(listing.html,/121 VVV|B2 48/);

// Enforce actual responsive defaults and no desktop-only view on phone.
assert.match(html,/name="viewport" content="width=device-width, initial-scale=1/);
assert.match(html,/@media \(max-width: 700px\)/);
assert.match(html,/\.wrap, \.wrap\.wide \{\s*width: 100%; max-width: none/);
assert.match(html,/position: fixed; z-index: 20/);
assert.match(html,/font-size: 16px; \}/);
assert.match(html,/id="desktopSiteNote"/);
assert.match(html,/function checkPhoneViewport\(\)/);
assert.match(html,/isSchoolClosedDay\(res, day\)/);
assert.match(html,/isSchoolClosedDay\(res, key\)/);

const scripts=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)];
for (const script of scripts) new vm.Script(script[1]);
console.log('PASS: closed days excluded from publication, ICS, history, teacher views and phone-first layout.');
