'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
assert.match(html,/<select id="appearance" aria-label="Colour theme">/);
for (const value of ['system','light','dark'])
  assert.match(html,new RegExp('<option value="'+value+'">'));
assert.match(html,/:root\[data-theme="light"\]/);
assert.match(html,/:root\[data-theme="dark"\]/);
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

app.applyAppearance('unexpected');
assert.equal(storage.get('appearance'),'system');
assert.equal(options.value,'system');
assert.deepEqual(changes.at(-1),['remove','data-theme']);

for(const script of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g))
  new vm.Script(script[1]);
console.log('PASS: System/Light/Dark theme persistence, OS reactions, manual overrides and browser chrome.');
