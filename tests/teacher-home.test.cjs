'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
assert.match(html,/<button data-view="today" aria-pressed="true">Home<\/button>/);
assert.match(html,/<button data-view="week" aria-pressed="false">My week<\/button>/);
assert.match(html,/let view = 'today', offset = 0/);
const begin=html.indexOf('  function homeTeachingPlan(');
const end=html.indexOf('  function renderDayOverview(',begin);
assert.ok(begin>0 && end>begin,'new teacher home functions are present');
const functions=html.slice(begin,end);
const DAYS=[['MON','Monday'],['TUE','Tuesday'],['WED','Wednesday'],
  ['THU','Thursday'],['FRI','Friday']];
const monday='2026-12-07T00:00:00Z';
const following='2026-12-14T00:00:00Z';
const classOf=(day,code,start,end,status='confirmed',teacher='Andrew')=>({
  day,code,start,end,status,teacher,room:'4',notes:'',
  colour:status==='uncertain'?'#d9ead3':'#00ffff'
});
const week={
  found:true,mondayIso:monday,holidayDays:['MON','TUE'],
  classes:[
    classOf('MON','CLOSED','08:00','09:00'),
    classOf('WED','GALISTEO','08:00','09:30'),
    classOf('WED','Unconfirmed','09:30','16:00','uncertain'),
    classOf('WED','C1 64','16:30','17:30'),
    classOf('THU','B2 39','16:00','17:00'),
    classOf('WED','OTHER','08:15','09:30','confirmed','George')
  ]
};
const nextWeek={
  found:true,mondayIso:following,holidayDays:[],
  classes:[classOf('MON','NEXT WEEK','09:00','10:00')]
};
const toMins=t=>{const [h,m]=t.split(':').map(Number);return h*60+m;};
const helpers={
  DAYS, isSchoolClosedDay:(res,day)=>(res.holidayDays||[]).includes(day),
  isUncertain:c=>c.status==='uncertain',
  teacherLessons:(res,teacher)=>res.classes.filter(c=>c.teacher===teacher),
  dayDate:(res,i)=>new Date(Date.parse(res.mondayIso)+i*86400000),
  byStart:items=>items.slice().sort((a,b)=>toMins(a.start)-toMins(b.start)),
  toMins,esc:t=>String(t),
  classPlace:c=>'Room '+c.room,
  durationText:minutes=>minutes+'m',
  renderDayOverview:()=>'<section>Existing daily overview</section>',
  row:c=>'<div class="lesson">'+c.code+'</div>'
};
const at=(day,clock)=>new Date(day+'T'+clock+':00Z');
const plan=vm.runInNewContext(functions+'\nhomeTeachingPlan;',helpers);
assert.equal(plan(week,nextWeek,'Andrew',at('2026-12-09','08:15')).current.lesson.code,
  'GALISTEO','live lesson must remain active until it ends');
assert.equal(plan(week,nextWeek,'Andrew',at('2026-12-09','08:15')).next.lesson.code,
  'C1 64','up next must not be a cancelled, closed or another teacher lesson');
assert.equal(plan(week,nextWeek,'Andrew',at('2026-12-09','09:30')).current,null);
assert.equal(plan(week,nextWeek,'Andrew',at('2026-12-09','09:30')).next.lesson.code,
  'C1 64');
assert.equal(plan(week,nextWeek,'Andrew',at('2026-12-09','16:30')).current.lesson.code,
  'C1 64');
assert.equal(plan(week,nextWeek,'Andrew',at('2026-12-11','20:00')).next.lesson.code,
  'NEXT WEEK','weekend view must show upcoming confirmed next-week teaching');
assert.equal(plan(week,nextWeek,'Andrew',at('2026-12-12','10:00')).next.lesson.code,
  'NEXT WEEK');
assert.equal(plan(week,{found:false},'Andrew',at('2026-12-12','10:00')).next,
  null,'missing next-week source must not fabricate a lesson');
const mondayPlan=plan(week,nextWeek,'Andrew',at('2026-12-07','08:15'));
assert.equal(mondayPlan.current,null,'FESTIVO must never show teaching now');
assert.equal(mondayPlan.next.lesson.code,'GALISTEO');

function renderAt(day,clock,options={}){
  const instant=at(day,clock);
  class FixedDate extends Date {
    constructor(...args){super(...(args.length?args:[instant.getTime()]));}
    static now(){return instant.getTime();}
  }
  const out={innerHTML:''},sub={textContent:''};
  const context={
    ...helpers,
    Date:FixedDate,
    dayDate:(res,i)=>new FixedDate(Date.parse(res.mondayIso)+i*86400000),
    teacherLessons:helpers.teacherLessons,
    data:{0:week,1:nextWeek},
    sel:{value:'Andrew'},
    mine:helpers.teacherLessons(week,'Andrew'),
    res:options.res||week,
    isFresh:options.fresh!==false,
    requestError:!!options.requestError,
    navigator:{onLine:options.online!==false},
    changesFor:()=>({count:options.changes||0,marks:new Map(),removed:[]}),
    changeSummary:()=>'<section>Two timetable changes</section>',
    out,$:id=>id==='sub'?sub:null
  };
  if(options.res)context.mine=helpers.teacherLessons(options.res,'Andrew');
  const htmlOutput=vm.runInNewContext(functions+
    '\nrenderToday(res,mine); ({body:out.innerHTML,summary:$( "sub" ).textContent});',context);
  return htmlOutput;
}

const active=renderAt('2026-12-09','08:15');
assert.match(active.body,/Teaching now/);
assert.match(active.body,/GALISTEO/);
assert.match(active.body,/08:00–09:30/);
assert.match(active.body,/Up next/);
assert.match(active.body,/C1 64/);
assert.doesNotMatch(active.body,/No new changes to review this week/,
  'Home should omit an empty change summary after a successful refresh');
assert.match(active.body,/Today’s lessons/);
assert.match(active.body,/Existing daily overview/);
assert.doesNotMatch(active.body,/NEXT WEEK/,'next week must not outrank a nearer lesson');
assert.doesNotMatch(active.body,/OTHER/,'another teacher lesson must never appear');

const after=renderAt('2026-12-09','09:30');
assert.doesNotMatch(after.body,/Not teaching now/,
  'Idle text should not compete with the upcoming lesson');
assert.match(after.body,/Up next/);
assert.match(after.body,/C1 64/);
assert.doesNotMatch(after.body,/<span class="eyebrow">Teaching now<\/span>/);

const changes=renderAt('2026-12-09','08:15',{changes:2});
assert.match(changes.body,/Two timetable changes/);
assert.doesNotMatch(changes.body,/No new changes to review/);

const offline=renderAt('2026-12-09','08:15',{fresh:false,online:false});
assert.match(offline.body,/Changes not checked/);
assert.doesNotMatch(offline.body,/No new changes to review/);

const holiday=renderAt('2026-12-07','08:15');
assert.match(holiday.body,/School closed — No lessons today/);
assert.match(holiday.body,/Up next/);
assert.match(holiday.body,/GALISTEO/);
assert.doesNotMatch(holiday.body,/Teaching now/);

const weekend=renderAt('2026-12-12','10:00');
assert.match(weekend.body,/NEXT WEEK/);
assert.match(weekend.summary,/Weekend/);

const greenOnly={...week,holidayDays:[],classes:[
  classOf('WED','B2 65','17:30','18:30','uncertain')]};
const green=renderAt('2026-12-09','17:30',{res:greenOnly});
assert.match(green.summary,/No confirmed classes today/,
  'The subtitle communicates an empty confirmed schedule once');
assert.doesNotMatch(green.body,/No confirmed classes today/,
  'No repeated empty-state message underneath the pending lesson');
assert.match(green.body,/lesson needs confirmation/);
assert.doesNotMatch(green.body,/<span class="eyebrow">Teaching now<\/span>/);

// Syntax smoke check for all inline scripts, no new dependencies.
for(const script of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g))
  new vm.Script(script[1]);
console.log('PASS: Home landing, current/next confirmed teaching, weekends, holidays, changes, offline and pending lessons.');
