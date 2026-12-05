'use strict';
// Regression checks for: bounded week memo, owner-only maintenance entry
// points, December/January headings and self-healing change history.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const code = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
const iso = d => d ? d.toISOString().slice(0, 10) : null;

// ---------- December/January headings ----------
{
  const api = vm.runInNewContext(code + '\n({mondayFromHeading_});', {});
  for (const [heading, day, expected] of [
    ['28 diciembre al 1 enero 2027', 28, '2026-12-28'],
    ['28 de diciembre a 1 de enero de 2027', 28, '2026-12-28'],
    ['28 dic al 1 ene 2027', 28, '2026-12-28'],
    ['28 al 1 enero 2027', 28, '2026-12-28'],
    ['28/12 a 1 enero 2027', 28, '2026-12-28'],
    ['28 diciembre 2026 al 1 enero 2027', 28, '2026-12-28'],
    ['30 diciembre 2024 al 3 enero 2025', 30, '2024-12-30'],
    ['14 al 18 diciembre 2026', 14, '2026-12-14'],
    ['4 al 8 enero 2027', 4, '2027-01-04'],
  ]) assert.equal(iso(api.mondayFromHeading_(day, heading)), expected, heading);
}

// ---------- Week memo stays within the 9 KB Script Property limit ----------
{
  const props = new Map();
  const files = Array.from({ length: 60 }, (_, i) => ({
    id: 'file-' + i, title: '16 al 20 noviembre 2026',
    getId() { return this.id; }, getName() { return this.title; },
    getDateCreated() { return new Date(2026, 10, 1); },
    getLastUpdated() { return new Date(2026, 10, 18, 10, i); },
    isTrashed() { return false; },
    getMimeType() { return 'application/vnd.google-apps.spreadsheet'; },
  }));
  const header = () => {
    const rows = Array.from({ length: 15 }, () => Array(40).fill(''));
    rows[1][4] = '16 al 20 noviembre 2026'; rows[5][2] = '16'; rows[6][2] = 'MON';
    return rows;
  };
  const writes = [];
  const context = {
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => props.get(k) || null,
      setProperty: (k, v) => {
        writes.push(k);
        if (String(v).length > 9 * 1024) throw new Error('Argument too large: value');
        props.set(k, v);
      },
    }) },
    SpreadsheetApp: { openById: () => ({ getSheetByName: () => ({
      getLastColumn: () => 40, getRange: () => ({ getDisplayValues: header }) }) }) },
    DriveApp: {
      searchFiles: () => { let i = 0; return { hasNext: () => i < files.length, next: () => files[i++] }; },
      getFileById: () => { throw new Error('unavailable'); },
    },
    console: { warn() {}, error() {}, log() {} },
  };
  const api = vm.runInNewContext(code + '\n({listWeeks_});', context);
  // Two years of historic entries would exceed 9 KB if carried forward.
  const stale = {};
  for (let i = 0; i < 200; i++) stale['historic-' + i] =
    { modified: 1700000000000 + i, mondayIso: '2025-01-06T00:00:00.000Z' };
  props.set('weeks', JSON.stringify(stale));
  const weeks = api.listWeeks_();
  assert.equal(iso(weeks[0].monday), '2026-11-16');
  assert.equal(weeks[0].id, 'file-59', 'latest edited copy wins');
  const memo = JSON.parse(props.get('weeks'));
  assert.equal(Object.keys(memo).some(k => k.startsWith('historic-')), false, 'stale entries pruned');
  assert.ok(Object.keys(memo).length <= 42, 'memo bounded by inspected files');
  assert.ok(props.get('weeks').length < 9 * 1024);

  // A corrupt memo or a failed write never stops discovery.
  props.set('weeks', '{not json');
  assert.equal(api.listWeeks_().length, 1, 'corrupt memo is ignored');
  context.PropertiesService.getScriptProperties = () => ({
    getProperty: () => null, setProperty: () => { throw new Error('quota'); } });
  assert.equal(api.listWeeks_().length, 1, 'failed memo write does not throw');
}

// ---------- Maintenance functions refuse anonymous web-app callers ----------
{
  const calls = [];
  let active = '';
  const triggers = [{ getUniqueId: () => '123456', getHandlerFunction: () => 'checkHealth' }];
  const context = {
    Session: { getActiveUser: () => ({ getEmail: () => active }),
      getEffectiveUser: () => ({ getEmail: () => 'swiftteachers@gmail.com' }) },
    ScriptApp: { getProjectTriggers: () => triggers },
    console,
  };
  const api = vm.runInNewContext(code + `
    refreshSnapshot_ = () => calls.push('refresh');
    checkHealth_ = () => calls.push('health');
    checkNewColours_ = () => calls.push('colours');
    setup_ = () => calls.push('setup');
    installTriggers_ = () => calls.push('install');
    ({refreshSnapshot, refreshScheduled, checkHealth, checkNewColours, setup,
      installTriggers, installDailyCheck});`, { ...context, calls });
  const entry = ['refreshSnapshot', 'checkHealth', 'checkNewColours', 'setup',
    'installTriggers', 'installDailyCheck', 'refreshScheduled'];
  for (const name of entry) {
    assert.throws(() => api[name](), /Not authorised/, name + ' anonymous');
    assert.throws(() => api[name]({ triggerUid: '999' }), /Not authorised/, name + ' forged trigger');
  }
  assert.equal(calls.length, 0, 'nothing ran for anonymous callers');
  active = 'someone.else@gmail.com';
  assert.throws(() => api.checkHealth(), /Not authorised/, 'other signed-in user refused');
  api.checkHealth({ triggerUid: '123456' });
  api.checkNewColours({ triggerUid: 123456 });
  assert.deepEqual(calls, ['health', 'colours'], 'installed triggers allowed');
  active = 'SwiftTeachers@gmail.com';
  api.setup(); api.installTriggers(); api.refreshSnapshot();
  assert.deepEqual(calls.slice(2), ['setup', 'install', 'refresh'], 'owner in editor allowed');

  // Only explicitly intended endpoints remain callable without a guard.
  const publicFns = [...code.matchAll(/^function ([A-Za-z0-9]+)\(/gm)].map(m => m[1])
    .filter(n => !n.endsWith('_')).sort();
  assert.deepEqual(publicFns, ['checkHealth', 'checkNewColours', 'doGet', 'getWeek',
    'installDailyCheck', 'installTriggers', 'onEdit', 'refreshScheduled',
    'refreshSnapshot', 'setup'].sort(), 'review any new public function for google.script.run exposure');
}

// ---------- Damaged change history is rebuilt, not fatal forever ----------
{
  const entries = new Map();
  const props = {
    getProperty: k => entries.has(k) ? entries.get(k) : null,
    setProperty: (k, v) => { entries.set(k, String(v)); return props; },
    setProperties: o => { for (const [k, v] of Object.entries(o)) entries.set(k, String(v)); return props; },
    deleteProperty: k => { entries.delete(k); return props; },
    getKeys: () => [...entries.keys()],
  };
  class FixedDate extends Date {
    constructor(...a) { super(...(a.length ? a : ['2026-11-19T12:00:00Z'])); }
    static now() { return new Date('2026-11-19T12:00:00Z').getTime(); }
  }
  const api = vm.runInNewContext(code + '\n({attachSharedChanges_,readChangeHistory_});', {
    PropertiesService: { getScriptProperties: () => props },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    Date: FixedDate, console: { warn() {}, error() {}, log() {} },
  });
  const mondayIso = '2026-11-16T00:00:00.000Z';
  const key = 'teacherChangeHistory_v1_2026-11-16';
  const lesson = { day: 'TUE', start: '9:00', end: '10:00', room: '4', online: false, offsite: false,
    code: 'C1 27', notes: '', teacher: 'Bob', status: 'confirmed', colour: '#aa22ff' };
  for (const damage of [
    () => { entries.set(key, '3'); entries.set(key + '_0', '{"last":['); },   // missing parts
    () => { entries.set(key, 'abc'); entries.set(key + '_7', 'stale'); },     // invalid manifest
    () => { entries.set(key, '1'); entries.set(key + '_0', '{broken'); },     // invalid JSON
  ]) {
    entries.clear();
    damage();
    const week = { found: true, mondayIso, mondayLabel: '16 Nov 2026', classes: [lesson] };
    assert.doesNotThrow(() => api.attachSharedChanges_([week]));
    assert.equal(week.changeEvents.length, 0, 'fresh baseline, no false alerts');
    const state = api.readChangeHistory_(props, mondayIso);
    assert.equal(state.last.length, 1, 'history readable again');
    assert.equal(entries.has(key + '_7'), false, 'stale parts removed');
  }
}

console.log('PASS: bounded week memo, owner-only maintenance, New Year headings, history self-heal.');
