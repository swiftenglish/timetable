'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const code = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
const props = new Map();
const files = [];
let approvedFile = null;
let approvedNext = null;
let approvedShortWeek = null;
function file(id, heading, dayNum, created, modified, title = heading) {
  const info = {id, heading, dayNum, created:new Date(created), modified:new Date(modified), title,
    getId(){return this.id;}, getName(){return this.title;},
    getDateCreated(){return this.created;}, getLastUpdated(){return this.modified;},
    isTrashed(){return false;},
    getMimeType(){return 'application/vnd.google-apps.spreadsheet';}};
  files.push(info);
  return info;
}
function sampleHeader(f) {
  const rows = Array.from({length:15}, ()=>Array(40).fill(''));
  rows[1][4] = f.heading;
  rows[5][2] = String(f.dayNum);
  rows[6][2] = 'MON';
  return rows;
}
const context = {
  PropertiesService:{getScriptProperties:()=>({
    getProperty:k=>props.get(k)||null,
    setProperty:(k,v)=>props.set(k,v)
  })},
  SpreadsheetApp:{openById:id=>{
    const f = files.find(x=>x.id===id);
    assert.ok(f,'source id must exist');
    return {getSheetByName:name=>{
      assert.equal(name,'TT');
      return {getLastColumn:()=>40,getRange:()=>({getDisplayValues:()=>sampleHeader(f)})};
    }};
  }},
  DriveApp:{
    searchFiles:query=>{
      assert.match(query,/hannahtorrejon11@gmail.com/,
        'Hannah must be included among authorised owners');
      assert.match(query, /'swifttimetable@gmail\.com' in owners/,
        'Swift Timetable must be included among authorised owners');
      const unordered=files.filter(f=>!f.sharedOnly).slice().reverse();
      let index=0;
      return {hasNext:()=>index<unordered.length,next:()=>unordered[index++]};
    },
    getFileById:id=>{
      if(approvedFile && id===approvedFile.id) return approvedFile;
      if(approvedNext && id===approvedNext.id) return approvedNext;
      if(approvedShortWeek && id===approvedShortWeek.id) return approvedShortWeek;
      throw new Error('Unapproved or unavailable source');
    }
  },
  console
};
const api = vm.runInNewContext(code+'\n({mondayFromHeading_,mondayFromFile_,listWeeks_});',context);
const iso = d=>d?.toISOString().slice(0,10)||null;
for(const [heading,day,expected] of [
  ['16 al 20 de noviembre 2026',16,'2026-11-16'],
  ['9 A13 de noviembre 2026',9,'2026-11-09'],
  ['2 al 6 de noviembre 2026',2,'2026-11-02'],
  ['26 al 30 octubre 2026',26,'2026-10-26'],
  ['30 al 4 diciembre 2026',30,'2026-11-30'],
  ['7 a 11 de diciembre 2026',7,'2026-12-07'],
  ['21 A 23 de diciembre 2026',21,'2026-12-21'],
  ['28/09 a 2 octubre 2026',28,'2026-09-28'],
  ['28 septiembre a 2 octubre 2026',28,'2026-09-28'],
  ['28/12 a 1 enero 2027',28,'2026-12-28'],
  ['29 al 2 enero 2027',29,'2026-12-29'] // Tuesday => invalid date
]) {
  const result = api.mondayFromHeading_(day,heading);
  assert.equal(iso(result), expected==='2026-12-29'?null:expected, heading);
}
assert.equal(api.mondayFromHeading_(16,'no valid year'),null);
assert.equal(api.mondayFromHeading_(16,'16 to 20 November 2025'),null,
  'invalid weekday/year combination must be rejected');

file('old-copy','16 al 20 noviembre 2026',16,
  '2026-11-17T08:00:00Z','2026-11-17T11:00:00Z');
const latest=file('correct-week','16 al 20 noviembre 2026',16,
  '2026-09-02T08:00:00Z','2026-11-18T22:00:00Z');
const next=file('next-week','23 al 27 noviembre 2026',23,
  '2026-10-01T08:00:00Z','2026-11-18T21:00:00Z');
file('old-week-updated','2 al 6 noviembre 2026',2,
  '2026-11-18T08:00:00Z','2026-11-18T23:00:00Z');
file('october','26 al 30 octubre 2026',26,
  '2026-11-18T08:00:00Z','2026-11-18T19:00:00Z');
// Twelve unrelated newer-created timetable candidates would have displaced
// the right file with the old "newest six created files" algorithm.
for(let i=0;i<12;i++) file('unrelated-'+i,'12 al 16 octubre 2026',12,
  '2026-11-18T13:00:00Z',new Date(Date.UTC(2026,10,18,10,i)).toISOString());
// Old memoized mappings are strings and must NOT override live printed headers.
props.set('weeks',JSON.stringify({'correct-week':'2026-11-23T00:00:00.000Z'}));
let weeks=api.listWeeks_();
assert.ok(weeks.length>=4);
const current=weeks.find(x=>iso(x.monday)==='2026-11-16');
assert.equal(current?.id,'correct-week',
  'use correct source from dated header, not newer creation or stale memoization');
assert.equal(weeks.find(x=>iso(x.monday)==='2026-11-23')?.id,'next-week');
assert.equal(weeks.filter(x=>iso(x.monday)==='2026-11-16').length,1,
  'duplicate copies must not create multiple current weeks');
assert.equal(weeks.find(x=>iso(x.monday)==='2026-11-02')?.id,'old-week-updated');
let cache=JSON.parse(props.get('weeks'));
assert.equal(cache['correct-week'].modified,latest.modified.getTime());
assert.ok(cache['correct-week'].mondayIso.startsWith('2026-11-16'));

// Cached week mappings remain valid while source modification time is equal.
weeks=api.listWeeks_();
assert.equal(weeks.find(x=>iso(x.monday)==='2026-11-16')?.id,'correct-week');

// A timetable reused/edited for a different date must be re-read and
// reassigned to the new week rather than keeping the former cached date.
latest.heading='23 al 27 noviembre 2026';
latest.dayNum=23;
latest.modified=new Date('2026-11-19T10:00:00Z');
weeks=api.listWeeks_();
assert.equal(weeks.find(x=>iso(x.monday)==='2026-11-16')?.id,'old-copy');
assert.equal(weeks.find(x=>iso(x.monday)==='2026-11-23')?.id,'correct-week');
cache=JSON.parse(props.get('weeks'));
assert.ok(cache['correct-week'].mondayIso.startsWith('2026-11-23'));

// A confirmed timetable shared by an authorised colleague but owned by
// another person must be included by its exact approved ID.
approvedFile=file('1WQt2EE8mLK7jYh_CUhaxiWplOgSp43_28oKcnls6bOU',
  '30 a 4 de diciembre 2026',30,
  '2026-11-20T12:21:18Z','2026-12-04T18:05:56Z',
  '30/11 al 4 de diciembre 2026');
approvedFile.sharedOnly=true;
weeks=api.listWeeks_();
assert.equal(weeks.find(x=>iso(x.monday)==='2026-11-30')?.id,approvedFile.id,
  'explicitly approved shared file must be discovered without owner match');
// Drive might contain more than 40 newer files. The explicitly approved
// shared timetable must never disappear because of that discovery cap.
for(let i=0;i<45;i++) file('new-noise-'+i,'Unknown source',31,
  '2026-12-04T12:00:00Z',
  new Date(Date.UTC(2026,11,4,19,i)).toISOString());
weeks=api.listWeeks_();
assert.equal(weeks.find(x=>iso(x.monday)==='2026-11-30')?.id,approvedFile.id,
  'approved file must survive newer unrelated Drive files');
approvedFile.sharedOnly=false;
weeks=api.listWeeks_();
assert.equal(weeks.filter(x=>iso(x.monday)==='2026-11-30').length,1,
  'file from owner search and explicit allowlist must not be duplicated');
// The upcoming week's sheet is readable on the configured Drive account but
// can be shared by someone other than its owner. Its ID is explicitly trusted.
assert.equal(weeks.some(x=>iso(x.monday)==='2026-12-07'),false,
  'before next week is shared, no phantom timetable should be invented');
approvedNext=file('1TommWcwZDf9lSmsrWlhprQhiPXicl8UVpjpLklRLMWU',
  '7 a 11 de diciembre 2026',7,
  '2026-11-24T12:59:09Z','2026-12-04T18:12:46Z',
  '7 AL 11 de diciembre 2026');
approvedNext.sharedOnly=true;
weeks=api.listWeeks_();
assert.equal(weeks.find(x=>iso(x.monday)==='2026-12-07')?.id,approvedNext.id,
  'next week must be available even when owner-only discovery misses it');
approvedNext.sharedOnly=false;
weeks=api.listWeeks_();
assert.equal(weeks.filter(x=>iso(x.monday)==='2026-12-07').length,1,
  'explicitly approved next-week file must not create duplicates');

// A shared shortened teaching week must be discovered from its actual Monday
// header even though it does not match the authorised-owner query.
approvedShortWeek=file('1H6WN5lexnTAcCXxe0oHXQ4g89TZlEG7VVCXb_BMaEbo',
  '21 A 23 de diciembre 2026',21,
  '2026-12-11T09:08:26Z','2026-12-18T13:17:20Z');
approvedShortWeek.sharedOnly=true;
weeks=api.listWeeks_();
assert.equal(weeks.find(x=>iso(x.monday)==='2026-12-21')?.id,approvedShortWeek.id);
approvedShortWeek.sharedOnly=false;
weeks=api.listWeeks_();
assert.equal(weeks.filter(x=>iso(x.monday)==='2026-12-21').length,1);
// Files with no reliable date must not be guessed as the current week.
const bad=file('unreadable','Unknown week',26,
  '2025-01-01T10:00:00Z','2026-11-18T23:00:00Z');
assert.equal(api.mondayFromFile_({
  getId:()=>bad.id,getName:()=>bad.title,
  getLastUpdated:()=>bad.modified,getDateCreated:()=>bad.created
}),null);
console.log('PASS: printed Spanish week headings, duplicates, old copies, cached changes, and guarded dates.');
