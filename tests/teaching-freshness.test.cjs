'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const code = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const sourceEdited = Date.parse('2026-12-09T08:00:00Z');
const monday = new Date('2026-12-07T00:00:00Z');
const source = {id:'teacher-week',title:'7–11 Dec',modified:sourceEdited,monday};

// Verify Drive's actual file-modification timestamp is carried into the
// published week (not synthesized from the time a user opens the app).
const buildCode = code.slice(code.indexOf('function buildWeek_('),
  code.indexOf('/** Editing the Colours tab'));
assert.match(buildCode,/sourceModifiedAt: week\.modified/);
let parseCalls=0;
const build = vm.runInNewContext(buildCode+'\nbuildWeek_;',{
  mondayOf_:()=>new Date(monday),
  sameDay_:(a,b)=>a.getTime()===b.getTime(),
  fmtDate_:()=>'7 Dec 2026',
  getBig_:()=>null,
  parseWeek_:()=>{parseCalls++;return {classes:[],rooms:{},slots:[],holidayDays:[]};},
  putBig_:()=>{},
  CACHE_SECONDS:21600,
  teachingWeek_:p=>p,
  validateWeek_:()=>({errors:0,warnings:0}),
  Date
});
const week = build(0,[source],['Andrew'],'map123');
assert.equal(week.sourceModifiedAt,sourceEdited);
assert.equal(week.found,true);
assert.equal(parseCalls,1);
assert.equal(build(1,[source],['Andrew'],'map123').found,false);

// Source scan time is the time Apps Script did its Drive lookup, not an
// HTTP poll or a misleading claim that the Google Sheet itself changed.
const refreshCode = code.slice(code.indexOf('function refreshSnapshot_() {'),
  code.indexOf('function getSnapshot_() {'));
const collected=[];
const refresh = vm.runInNewContext(refreshCode+'\nrefreshSnapshot_;',{
  listWeeks_:()=>[source],
  readColourMap_:()=>({'#abcdef':'Andrew'}),
  isNonTeacherActivity_:()=>false,
  IGNORE:'IGNORE',
  Utilities:{DigestAlgorithm:{MD5:'MD5'},computeDigest:()=>[1,2,3],
    base64EncodeWebSafe:()=> 'abcdefghijklmn'},
  mondayOf_:()=>new Date(monday),
  buildWeek_:(o)=>({found:o===0,sourceModifiedAt:o===0?sourceEdited:undefined,
    classes:[],teachers:['Andrew']}),
  attachSharedChanges_:()=>{},
  syncActiveColours_:()=>{},
  putBig_:(key,json)=>collected.push({key,snapshot:JSON.parse(json)}),
  SNAPSHOT_KEY:'snapshot_v21',CACHE_SECONDS:21600,
  Date
});
const snapshot = refresh();
assert.equal(snapshot.weeks.length,2);
assert.equal(snapshot.weeks[0].sourceModifiedAt,sourceEdited);
assert.ok(snapshot.weeks[0].sourceCheckedAt > 0);
assert.ok(Math.abs(Date.now()-snapshot.weeks[0].sourceCheckedAt)<60000);
assert.equal(collected[0].snapshot.weeks[0].sourceCheckedAt,
  snapshot.weeks[0].sourceCheckedAt);
assert.equal(collected[0].key,'snapshot_v21');

// One temporal model for the My week live summary. A cancelled/tentative
// block or a class on FESTIVO must NEVER be described as "Teaching now".
const weekdays=['MON','TUE','WED','THU','FRI'];
const days=weekdays.map((key,i)=>[key,['Monday','Tuesday','Wednesday','Thursday','Friday'][i]]);
const selectorStart=html.indexOf('  function teachingHighlight(');
const selectorEnd=html.indexOf('  function dayDate(',selectorStart);
assert.ok(selectorStart>0&&selectorEnd>selectorStart);
const highlight=vm.runInNewContext(html.slice(selectorStart,selectorEnd)+
  '\nteachingHighlight;',{
  DAYS:days,Date,
  isSchoolClosedDay:(res,d)=>res.holidayDays.includes(d),
  isUncertain:c=>c.status==='uncertain',
  dayDate:(res,i)=>new Date(Date.parse(res.mondayIso)+i*86400000)
});
const mk=(day,code,start,end,status='confirmed')=>({day,code,start,end,
  status,teacher:'Andrew',room:'11'});
const timetable={mondayIso:monday.toISOString(),holidayDays:['MON','TUE']};
const lessons=[
  mk('MON','CLOSED', '08:00','09:30'),
  mk('WED','GALISTEO','08:00','09:30'),
  mk('WED','Unconfirmed','09:30','16:00','uncertain'),
  mk('WED','121 JJ','16:30','17:30'),
  mk('THU','121 O','16:00','17:00')
];
const at=clock=>new Date('2026-12-09T'+clock+':00Z');
assert.equal(highlight(timetable,lessons,at('07:59')).kind,'next');
assert.equal(highlight(timetable,lessons,at('07:59')).lesson.code,'GALISTEO');
assert.equal(highlight(timetable,lessons,at('08:15')).kind,'now');
assert.equal(highlight(timetable,lessons,at('08:15')).lesson.code,'GALISTEO');
assert.equal(highlight(timetable,lessons,at('09:29')).kind,'now');
assert.equal(highlight(timetable,lessons,at('09:30')).kind,'next');
assert.equal(highlight(timetable,lessons,at('09:30')).lesson.code,'121 JJ');
assert.equal(highlight(timetable,lessons,at('16:30')).kind,'now');
assert.equal(highlight(timetable,lessons,at('17:30')).kind,'next');
assert.equal(highlight(timetable,lessons,at('17:30')).lesson.code,'121 O');
assert.equal(highlight(timetable,lessons,new Date('2026-12-11T18:00Z')),null);
assert.equal(highlight(timetable,lessons,new Date('2026-12-07T08:15Z')).lesson.code,
  'GALISTEO','FESTIVO Monday must not appear as current teaching');
assert.equal(highlight(timetable,lessons.filter(c=>c.status==='uncertain'),
  at('09:45')),null);

// Check actual HTML rendering with a frozen current lesson, including
// "Teaching now" and the correct room and end time.
const from=html.indexOf('  function renderWeek(res, mine) {');
const until=html.indexOf('  // A five-column, vertically timed week.',from);
assert.ok(from>0&&until>from);
const renderAt=(clock)=>{
  const summary={textContent:''},out={innerHTML:''};
  const fixed=at(clock);
  class FixedDate extends Date {
    constructor(...args){super(...(args.length?args:[fixed.getTime()]));}
    static now(){return fixed.getTime();}
  }
  return vm.runInNewContext(html.slice(from,until)+
    '\nrenderWeek(res, mine); ({body:out.innerHTML, summary:sub.textContent});',{
    res:{...timetable,classes:lessons},mine:lessons.filter(x=>x.day!=='MON'),
    offset:0,sel:{value:'Andrew'},weekMode:'list',
    DAYS:days,Date:FixedDate,
    $:()=>summary,sub:summary,out,
    isUncertain:c=>c.status==='uncertain',
    toMins:t=>{const [h,m]=t.split(':').map(Number);return h*60+m;},
    fmtHours:m=>String(m/60)+' h',
    dayDate:(r,i)=>new FixedDate(Date.parse(r.mondayIso)+i*86400000),
    teachingHighlight:highlight,
    changesFor:()=>({removed:[],marks:new Map(),count:0}),
    changeSummary:()=>'',isSchoolClosedDay:(r,d)=>r.holidayDays.includes(d),
    closedDayCard:()=>'<span>School closed — No lessons</span>',
    byStart:ls=>ls,esc:x=>x,classPlace:lesson=>'Room '+lesson.room,
    row:lesson=>'<span>'+lesson.code+'</span>'
  });
};
const during=renderAt('08:15');
assert.match(during.body,/Teaching now/);
assert.match(during.body,/GALISTEO/);
assert.match(during.body,/Until 09:30/);
assert.match(during.body,/Room 11/);
const after=renderAt('09:30');
assert.match(after.body,/Up next/);
assert.match(after.body,/121 JJ/);
assert.doesNotMatch(after.body,/Teaching now/);

// Source dates must use Madrid time; stale snapshots are marked separately
// from stale device connections. Missing metadata must not be invented.
const timeStart=html.indexOf('  function sourceTimeLabel(');
const timeEnd=html.indexOf('  function fillTeachers(',timeStart);
assert.ok(timeStart>0&&timeEnd>timeStart);
class ClockDate extends Date {
  constructor(...args){super(...(args.length?args:['2026-12-09T10:00:00Z']));}
  static now(){return new Date('2026-12-09T10:00:00Z').getTime();}
}
const timestampNodes=new Map();
for(const id of ['sourceStatus','syncStatus','syncBar','refreshBtn']){
  timestampNodes.set(id,{textContent:'',hidden:true,disabled:false,
    setAttribute(name,value){this[name]=String(value)},
    classList:{toggle:(key,value)=>{timestampNodes.get(id).warning=value;}}});
}
const context={
  Date:ClockDate,Intl,
  $:id=>timestampNodes.get(id),
  data:{0:{found:true,sourceModifiedAt:sourceEdited,
    sourceCheckedAt:Date.parse('2026-12-09T09:55:00Z')}},
  offset:0,navigator:{onLine:true},
  isFresh:true,loading:null,requestError:false,
  lastCheckedAt:Date.parse('2026-12-09T09:58:00Z'),
  checkedLabel:()=> 'Last checked today at 10:58'
};
const api=vm.runInNewContext(timeStart>=0?
  html.slice(timeStart,timeEnd)+'\n({sourceTimeLabel,updateSourceStatus,updateSyncStatus});':'',context);
api.updateSyncStatus();
const sourceNode=timestampNodes.get('sourceStatus');
assert.match(sourceNode.textContent,/Sheet edited 9 Dec, 09:00/);
assert.match(sourceNode.textContent,/Source checked 9 Dec, 10:55/);
assert.match(sourceNode.textContent,/Madrid/);
assert.equal(sourceNode.warning,false);
assert.equal(timestampNodes.get('syncBar').warning,false);

context.data[0].sourceCheckedAt=Date.parse('2026-12-09T08:00:00Z');
api.updateSyncStatus();
assert.match(sourceNode.textContent,/Source sync delayed/);
assert.equal(sourceNode.warning,true);
assert.equal(timestampNodes.get('syncBar').warning,true);
assert.match(timestampNodes.get('syncStatus').textContent,/Source sync delayed/);
context.data[0].sourceModifiedAt=undefined;
context.data[0].sourceCheckedAt=undefined;
api.updateSourceStatus();
assert.match(sourceNode.textContent,/Sheet edit time unavailable/);
assert.match(sourceNode.textContent,/Source check time unavailable/);
context.lastCheckedAt=Date.parse('2026-12-09T09:40:00Z');
api.updateSyncStatus();
assert.match(timestampNodes.get('syncStatus').textContent,/Update overdue/);
assert.equal(timestampNodes.get('syncBar').warning,true);

assert.match(html,/id="sourceStatus"/);
assert.match(html,/view === 'week' && weekMode === 'list' && offset === 0/);
const scripts=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)];
for (const script of scripts) new vm.Script(script[1]);
console.log('PASS: active teaching boundaries, uncertain/holiday exclusion, source edit/scan metadata and stale warnings.');
