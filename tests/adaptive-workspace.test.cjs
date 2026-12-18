'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
const section=(a,b)=>{const i=html.indexOf(a),j=html.indexOf(b,i+1);assert.ok(i>=0&&j>i,a);return html.slice(i,j);};
const api=vm.runInNewContext([
  section('  function sameTimetableContent(', '  function fetchAll('),
  section('  function patchMasterChildren(', '  function patchMasterMarkup('),
  section('  function refreshCalendarClock(', '  function renderWeekCalendar('),
  '({sameTimetableContent,patchMasterChildren,refreshCalendarClock});'
].join('\n'),{
  DAYS:[['MON','Monday'],['TUE','Tuesday'],['WED','Wednesday'],['THU','Thursday'],['FRI','Friday']],
  dayDate:(res,i)=>new Date(2026,11,14+i),
  isSchoolClosedDay:(res,d)=>res.holidayDays.includes(d)
});
assert.equal(api.sameTimetableContent({classes:[{code:'B2 1'}],sourceCheckedAt:1,sourceModifiedAt:2},
  {classes:[{code:'B2 1'}],sourceCheckedAt:4,sourceModifiedAt:3}),true);
assert.equal(api.sameTimetableContent({classes:[{code:'B2 1'}]},{classes:[{code:'B2 2'}]}),false);
assert.equal(api.sameTimetableContent({holidayDays:[]},{holidayDays:['FRI']}),false);
assert.equal(api.sameTimetableContent(null,{}),false);
const toggleState=()=>({values:{},toggle(k,v){this.values[k]=v;}});
const headings=Array.from({length:5},()=>({classList:toggleState(),label:{},querySelector(){return this.label;}}));
const events=[{dataset:{endMinute:'600'},classList:toggleState()},{dataset:{endMinute:'660'},classList:toggleState()}];
const lanes=Array.from({length:5},(_,i)=>({classList:toggleState(),querySelectorAll:()=>i===0?events:[]}));
const calendar={querySelectorAll:sel=>sel==='.cal-heading'?headings:lanes};
api.refreshCalendarClock(calendar,{holidayDays:['FRI']},new Date(2026,11,14,10,30));
assert.equal(headings[0].label.textContent,'Today');
assert.equal(headings[4].label.textContent,'Closed');
assert.equal(events[0].classList.values.past,true);
assert.equal(events[1].classList.values.past,false);
api.refreshCalendarClock(calendar,{holidayDays:['FRI']},new Date(2026,11,15,9,0));
assert.equal(headings[0].label.textContent,'Monday');
assert.equal(headings[1].label.textContent,'Today');
assert.equal(events[1].classList.values.past,true);
class Node {
  constructor(name,key='',children=[]){
    this.name=name;this.dataset={masterLane:key};
    this.attrs={class:name,style:''};this.children=[];
    this.classList={contains:n=>n===this.name};
    children.forEach(c=>this.append(c));
  }
  getAttribute(k){return this.attrs[k]??null;}
  isEqualNode(n){return this.name===n.name&&this.dataset.masterLane===n.dataset.masterLane&&
    this.attrs.style===n.attrs.style&&this.children.length===n.children.length&&
    this.children.every((c,i)=>c.isEqualNode(n.children[i]));}
  append(n){n.remove();this.children.push(n);n.parent=this;}
  remove(){if(this.parent){const p=this.parent; p.children.splice(p.children.indexOf(this),1);this.parent=null;}}
  replaceWith(n){const p=this.parent,i=p.children.indexOf(this);n.remove();p.children[i]=n;n.parent=p;this.parent=null;}
}
const lesson=n=>new Node(n);
const lane=(key,...children)=>new Node('master-lane',key,children);
const grid=(...children)=>new Node('grid','',children);
const first=lesson('B2 1'),second=lesson('B2 2'),other=lesson('C1 1');
const a=lane('MON|room:1',first,second),b=lane('MON|room:2',other);
const original=grid(a,b);
assert.equal(api.patchMasterChildren(original,grid(lane('MON|room:1',lesson('B2 1'),lesson('B2 2')),lane('MON|room:2',lesson('C1 1')))),false);
assert.equal(original.children[0],a);
assert.equal(a.children[0],first);
assert.equal(api.patchMasterChildren(original,grid(lane('MON|room:1',lesson('B2 1'),lesson('B2 3')),lane('MON|room:2',lesson('C1 1')))),true);
assert.equal(original.children[0],a,'changed lane remains mounted');
assert.equal(a.children[0],first,'unchanged lesson remains mounted');
assert.equal(a.children[1].name,'B2 3');
assert.equal(original.children[1],b);
assert.equal(b.children[0],other);
assert.equal(api.patchMasterChildren(original,grid(lane('TUE|room:1',lesson('B2 4')))),true);
assert.equal(original.children.length,1);
assert.notEqual(original.children[0],a,'room/day identity change replaces the lane');
assert.match(html,/if\(existingGrid\)\{[\s\S]*?refreshMasterGrid\(previous,existingGrid,grid,gridStyle\)/);
assert.match(html,/if\(settings\?\.open&&!settings\.contains\(document\.activeElement\)\)closeMasterSettings\(\)/);
assert.match(html,/window\.addEventListener\('pagehide', \(\) => rememberMasterPosition\(true\)\)/);
console.log('PASS: adaptive workspace content comparison, incremental lesson patching, changed lane identity, settings and browsing-state hooks.');
