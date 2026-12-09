'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
assert.match(html,/<select id="appearance" aria-label="Colour theme">/);
for (const value of ['system','light','dark','material'])
  assert.match(html,new RegExp('<option value="'+value+'">'));
assert.match(html,/:root\[data-theme="light"\]/);
assert.match(html,/:root\[data-theme="dark"\]/);
assert.match(html,/:root\[data-theme="material"\]/);
assert.match(html,/<img class="logo-light" alt="" aria-hidden="true" src="data:image\/png;base64,/);
assert.match(html,/<img class="logo-dark" alt="" aria-hidden="true" src="data:image\/png;base64,/);
assert.doesNotMatch(html,/<source media="\(prefers-color-scheme: dark\)"/,
  'logo must not be bound exclusively to operating system preference');
assert.match(html,/:root\[data-theme="dark"\] \.logo \.logo-dark \{ display: block; \}/);
assert.match(html,/:root:not\(\[data-theme="light"\]\):not\(\[data-theme="dark"\]\) \.logo \.logo-dark/);
assert.match(html,/color-scheme: light;/);
assert.match(html,/color-scheme: dark;/);
assert.match(html,/@media \(prefers-color-scheme: dark\)/);
assert.match(html,/\.theme-choice select \{[^}]*min-height: 44px/s);

const begin=html.indexOf('  function applyAppearance(');
const end=html.indexOf("  // Android Chrome can be set to 'Desktop site'",begin);
assert.ok(begin>0 && end>begin,'theme handler should be in main app code');
const snippet=html.slice(begin,end);
const options={value:''},storage=new Map(),changes=[];
const root={
  setAttribute:(name,value)=>changes.push(['set',name,value]),
  removeAttribute:name=>changes.push(['remove',name])
};
const meta={content:'',setAttribute:(name,value)=>{assert.equal(name,'content');meta.content=value;}};
let dark=false;
let systemChanged=()=>{};
const app=vm.runInNewContext(snippet+
  '\n({applyAppearance,appearanceSelect,updateThemeChrome});',{
  document:{
    documentElement:root,
    querySelector:selector=>selector==='meta[name="theme-color"]'?meta:null
  },
  window:{
    matchMedia:query=>{
      assert.equal(query,'(prefers-color-scheme: dark)');
      return {get matches(){return dark;},
        addEventListener:(name,fn)=>{assert.equal(name,'change');systemChanged=fn;}};
    }
  },
  $:id=>id==='appearance'?options:null,
  store:{get:k=>storage.get(k)||null,set:(k,v)=>storage.set(k,v)}
});
assert.equal(options.value,'system','system must be default');
assert.equal(storage.get('appearance'),'system');
assert.deepEqual(changes.at(-1),['remove','data-theme']);
assert.equal(meta.content,'#f7f8fa');

dark=true;systemChanged();
assert.equal(meta.content,'#11151c','System follows OS dark change');
assert.equal(options.value,'system');

options.value='light';
options.onchange();
assert.equal(storage.get('appearance'),'light');
assert.equal(options.value,'light');
assert.deepEqual(changes.at(-1),['set','data-theme','light']);
assert.equal(meta.content,'#f7f8fa','Light overrides a dark OS');

dark=false;systemChanged();
assert.equal(meta.content,'#f7f8fa','OS changes do not override fixed Light');

options.value='dark';
options.onchange();
assert.equal(storage.get('appearance'),'dark');
assert.deepEqual(changes.at(-1),['set','data-theme','dark']);
assert.equal(meta.content,'#11151c','Dark overrides a light OS');

options.value='material';
options.onchange();
assert.equal(storage.get('appearance'),'material');
assert.equal(options.value,'material');
assert.deepEqual(changes.at(-1),['set','data-theme','material']);
assert.equal(meta.content,'#f8f6ff','Material uses tonal light when OS is light');
dark=true;systemChanged();
assert.equal(meta.content,'#141218','Material follows OS dark while preserving its style');
dark=false;systemChanged();
assert.equal(meta.content,'#f8f6ff','Material returns to tonal light with OS');
assert.equal(storage.get('appearance'),'material');

app.applyAppearance('unexpected');
assert.equal(storage.get('appearance'),'system');
assert.equal(options.value,'system');
assert.deepEqual(changes.at(-1),['remove','data-theme']);

for(const script of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g))
  new vm.Script(script[1]);
// Verify minimum WCAG 2.2 AA contrast for the curated Material palette.
const ratio=(a,b)=>{
  const lum=x=>{
    const linear=[1,3,5].map(i=>parseInt(x.slice(i,i+2),16)/255)
      .map(v=>v<=0.04045?v/12.92:Math.pow((v+0.055)/1.055,2.4));
    return .2126*linear[0]+.7152*linear[1]+.0722*linear[2];
  };
  const [high,low]=[lum(a),lum(b)].sort((x,y)=>y-x);
  return (high+.05)/(low+.05);
};
for(const [name,ink,paper,muted,line,surface] of [
  ['Material light','#1d1b20','#f8f6ff','#49454f','#79747e','#fffbff'],
  ['Material dark','#e6e0e9','#141218','#cac4d0','#938f99','#211f26']]) {
  assert.ok(ratio(ink,paper)>=4.5,name+' primary text contrast');
  assert.ok(ratio(muted,paper)>=4.5,name+' secondary text contrast');
  assert.ok(ratio(line,surface)>=3,name+' interactive control border contrast');
}
console.log('PASS: System/Light/Dark/Material persistence, OS reactions, logos, tonal contrast and browser chrome.');
