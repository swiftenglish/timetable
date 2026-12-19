/**
 * Staff timetable — Apps Script web app
 *
 * Reads the head of studies' weekly timetable spreadsheets (shared with this
 * account) and shows each teacher their own week.
 *
 * Setup (one-off, in the Timetable APP spreadsheet's Apps Script project):
 *   1. Add the Google Sheets API advanced service.
 *   2. Run setup() once, then installTriggers() once, from the editor.
 * Releases: docs/apps-script-deployment.md (updates the existing deployment).
 */

// ---------- Settings ----------
// Everyone who may create the weekly timetable files. Add an address here if
// someone new starts making them.
const SOURCE_OWNERS = [
  'patriciaswiftzgz@gmail.com',
  'susanaswift1@gmail.com',
  'hannahtorrejon11@gmail.com',
  'swifttimetable@gmail.com',
];
// Explicitly trusted weekly timetable files shared with the app account.
// They may be owned by someone other than the person who shared them, so an
// owner-only Drive query would miss them. Always validate their TT date header.
const SOURCE_TIMETABLE_FILES = [
  '1WQt2EE8mLK7jYh_CUhaxiWplOgSp43_28oKcnls6bOU', // 30 Nov–4 Dec 2026
  '1TommWcwZDf9lSmsrWlhprQhiPXicl8UVpjpLklRLMWU', // 7–11 Dec 2026
  '1H6WN5lexnTAcCXxe0oHXQ4g89TZlEG7VVCXb_BMaEbo', // 21–23 Dec 2026 (approved shared short week)
];
// Coordinator-confirmed closures for dated weeks with no closure banner.
// Never infer that a school is closed just because day columns are absent.
const CONFIRMED_CLOSURES = {
  '2026-12-21': ['THU', 'FRI'], // 24–25 December 2026
};
const GRID_TAB = 'TT';                             // tab name in each weekly file
// Extra people to receive warnings (you always get them), e.g. the head of studies.
const ALERT_ALSO = [];
const COLOURS_TAB = 'Colours';                     // permanent colour -> teacher mapping
const ACTIVE_COLOURS_TAB = 'Active Colours';       // auto-generated from the two visible weeks
const ACTIVE_COLOUR_SOURCE_KEY = 'activeColourSourceWeeks_v1';
const IGNORE = 'IGNORE';                           // not a teacher: hidden, but the room still counts as in use
// Activity labels can be mapped in Colours without appearing as teachers.
// Their room remains occupied and they are not treated as unassigned colours.
function isNonTeacherActivity_(name) {
  return /^pre[\s-]?test$/i.test(String(name || '').trim());
}
// Lilac artefacts apply only to Rooms 1 and 3; grey applies only to offsite columns.
// A matching colour in any other place may represent a real class.
// Unlike the IGNORE teacher, artefacts do NOT occupy a classroom or count as lessons.
const ROOM_DECORATIVE_COLOURS = ['#e5d8f6', '#d9d2e9'];
const OFFSITE_DECORATIVE_COLOURS = ['#b7b7b7'];
const SCOPED_DECORATIVE_COLOURS = ROOM_DECORATIVE_COLOURS.concat(OFFSITE_DECORATIVE_COLOURS);
// Colour-map IGNORE is global for ordinary ignore colours, but these three
// entries must only be ignored at their specified locations. Elsewhere, retain
// the lesson and request an explicit teacher assignment rather than hiding it.
function resolveTeacherColour_(colour, location, map) {
  const mapped = map[colour] || null;
  if (mapped === IGNORE && SCOPED_DECORATIVE_COLOURS.includes(colour) &&
      !isDecorativeCell_(location.room, colour, !!location.offsite)) return null;
  return mapped;
}
// This green colour covers lessons that are cancelled OR awaiting confirmation.
// The colour alone cannot distinguish which. Never report it as confirmed.
const UNCERTAIN_CLASS_COLOUR = '#d9ead3';
function isUncertainClass_(colour) {
  return String(colour || '').trim().toLowerCase() === UNCERTAIN_CLASS_COLOUR;
}
function isDecorativeCell_(room, colour, offsite) {
  const hex = String(colour || '').trim().toLowerCase();
  if (offsite && OFFSITE_DECORATIVE_COLOURS.includes(hex)) return true;
  return !offsite && (String(room).trim() === '1' || String(room).trim() === '3') &&
    ROOM_DECORATIVE_COLOURS.includes(hex);
}

// Explicit course families, supplemented by flexible numbered-code recognition.
// Ambiguous unfamiliar codes are flagged for review rather than split blindly.
const CLASS_PREFIXES = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', '121', '122', '123', '124', '125',
  'IBC', 'DOM', 'KET', 'PET', 'FCE', 'CAE', 'CPE', 'IELTS', 'TOEFL', 'K1', 'K2', 'K3',
  'K4', 'K5', 'MOVERS', 'STARTERS', 'FLYERS'];

// ---------- Web app ----------
// Speed: a background trigger (refreshScheduled, every 10 minutes) reads this
// week's and next week's files and keeps the result ready in the cache. The page
// arrives with that data already inside it, so opening the app doesn't wait on
// Drive or the timetable sheets.
const SNAPSHOT_KEY = 'snapshot_v25';
const CHANGE_HISTORY_PREFIX = 'teacherChangeHistory_v1_';
const CACHE_SECONDS = 6 * 60 * 60;   // the longest Apps Script allows

function doGet(e) {
  // ...?ics=Teacher%20Name gives that teacher's calendar feed instead of the page.
  if (e && e.parameter && e.parameter.ics) return icsFeed_(e.parameter.ics);
  // ...?api=weeks gives this week's and next week's data as JSON, for the page on GitHub Pages.
  if (e && e.parameter && e.parameter.api === 'weeks') {
    let body;
    try {
      const snap = getSnapshot_() || refreshSnapshot_();
      body = { weeks: snap.weeks, appUrl: ScriptApp.getService().getUrl() };
    } catch (err) {
      body = { error: String(err.message || err) };
    }
    return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
  }

  const t = HtmlService.createTemplateFromFile('Index');
  const snap = getSnapshot_();       // null if not ready: the page then asks getWeek()
  t.boot = JSON.stringify(snap).replace(/</g, '\\u003c');
  t.appUrl = JSON.stringify(ScriptApp.getService().getUrl());
  return t.evaluate()
    .setTitle('My timetable')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** Called from the page when the data didn't arrive with it. 0 = this week, 1 = next week. */
function getWeek(weekOffset) {
  const snap = getSnapshot_() || refreshSnapshot_();
  return snap.weeks[weekOffset || 0];
}

// ---------- Who may run maintenance functions ----------
// Every top-level function without a trailing underscore can be called by any
// visitor of the web app page through google.script.run, and it then runs as
// the script owner. Maintenance entry points therefore accept only:
//  - an installed trigger of this project (its event carries a triggerUid), or
//  - the script owner, e.g. running it from the Apps Script editor.
// Anonymous visitors have no active-user email, so they are refused.
function assertTrustedCaller_(e) {
  if (e && e.triggerUid) {
    const uid = String(e.triggerUid);
    if (ScriptApp.getProjectTriggers().some(t => String(t.getUniqueId()) === uid)) return;
  }
  const active = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  const owner = String(Session.getEffectiveUser().getEmail() || '').trim().toLowerCase();
  if (active && owner && active === owner) return;
  throw new Error('Not authorised: this function can only be run by the timetable account.');
}

/** Trigger target. Skips the night; the 6:00 run rebuilds everything before staff look. */
function refreshScheduled(e) {
  assertTrustedCaller_(e);
  if (new Date().getHours() < 6) return;
  refreshSnapshot_();
}

/** Run from the editor to rebuild the ready-made data immediately. */
function refreshSnapshot() {
  assertTrustedCaller_();
  refreshSnapshot_();
}

function refreshSnapshot_() {
  const weeks = listWeeks_();
  const map = readColourMap_();
  const teachers = [...new Set(Object.values(map).filter(n =>
    n !== IGNORE && !isNonTeacherActivity_(n)))].sort();
  // Parsed weeks are reused until the file or the Colours tab changes.
  const mapKey = Utilities.base64EncodeWebSafe(
    Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(map))).slice(0, 10);
  const snap = {
    thisMonday: mondayOf_(new Date()).toISOString(),
    // The source scan time is distinct from a phone's last HTTP check:
    // phones may receive a previously cached snapshot from Apps Script.
    weeks: [0, 1].map(o => ({
      ...buildWeek_(o, weeks, teachers, mapKey),
      sourceCheckedAt: Date.now()
    })),
  };
  try { attachSharedChanges_(snap.weeks); }
  catch (err) { console.error('Shared change history: ' + (err.message || err)); }
  // The live list is a derived view; a write failure must never stop staff
  // from viewing the timetable or erase the permanent colour assignments.
  try {
    syncActiveColours_(snap.weeks, weeks);
  } catch (err) {
    console.error('Active Colours refresh failed: ' + (err.message || err));
  }
  putBig_(SNAPSHOT_KEY, JSON.stringify(snap), CACHE_SECONDS);
  return snap;
}

function getSnapshot_() {
  const raw = getBig_(SNAPSHOT_KEY);
  if (!raw) return null;
  const snap = JSON.parse(raw);
  // Built before the week rolled over (e.g. last Friday's snapshot on Monday): rebuild.
  return snap.thisMonday === mondayOf_(new Date()).toISOString() ? snap : null;
}

// School closure markers in the source sheet determine which days actually
// have teaching. Keep the raw parsed grid in cache; derive a separate
// publication view without altering the source spreadsheet or colour legend.
function teachingWeek_(parsed) {
  const closed = new Set((parsed.holidayDays || []).filter(day =>
    ['MON', 'TUE', 'WED', 'THU', 'FRI'].includes(day)));
  return {
    ...parsed,
    classes: (parsed.classes || []).filter(c => !closed.has(c.day)),
    holidayExcludedCount: (parsed.classes || []).filter(c => closed.has(c.day)).length
  };
}

function buildWeek_(offset, weeks, teachers, mapKey) {
  const target = mondayOf_(new Date());
  target.setDate(target.getDate() + 7 * offset);
  const week = weeks.find(w => sameDay_(w.monday, target));
  if (!week) {
    return {
      found: false, mondayIso: target.toISOString(), mondayLabel: fmtDate_(target), teachers: teachers,
      validation: { errors: offset === 0 ? 1 : 0, warnings: offset === 0 ? 0 : 1, total: 1,
        stats: { total: 0, teachers: 0, unassigned: 0, offsite: 0 },
        issues: [{ severity: offset === 0 ? 'error' : 'warning', kind: 'missing-week',
          message: 'No timetable file found for the week of ' + fmtDate_(target) + '.',
          day: '', time: '', room: '' }] }
    };
  }
  const key = 'parse16_' + week.id + '_' + week.modified + '_' + mapKey;
  const hit = getBig_(key);
  let parsed = hit ? JSON.parse(hit) : null;
  if (!parsed) {
    parsed = parseWeek_(week.id);
    putBig_(key, JSON.stringify(parsed), CACHE_SECONDS);
  }
  const published = teachingWeek_(parsed);
  return {
    found: true,
    mondayIso: week.monday.toISOString(),
    mondayLabel: fmtDate_(week.monday),
    title: week.title,
    teachers: teachers,
    // Drive file modified time, not an assertion that lessons changed.
    sourceModifiedAt: week.modified,
    ...published, // closure-day lessons excluded; original parsed cache is retained
    validation: validateWeek_(published),
  };
}

/** Editing the Colours tab clears the ready-made data, so the change shows on the next load. */
function onEdit(e) {
  if (e && e.range && e.range.getSheet().getName() === COLOURS_TAB) {
    CacheService.getScriptCache().remove(SNAPSHOT_KEY);
  }
}

// Cache entries are limited to 100 KB, so larger values are split into parts.
function putBig_(key, str, seconds) {
  const size = 40000, parts = {}, n = Math.ceil(str.length / size) || 1;
  for (let i = 0; i < n; i++) parts[key + '_' + i] = str.substr(i * size, size);
  parts[key] = String(n);
  try { CacheService.getScriptCache().putAll(parts, seconds); } catch (e) { /* too big: skip caching */ }
}
function getBig_(key) {
  const cache = CacheService.getScriptCache();
  const n = Number(cache.get(key) || 0);
  if (!n) return null;
  const keys = Array.from({ length: n }, (_, i) => key + '_' + i);
  const got = cache.getAll(keys);
  return keys.every(k => got[k] != null) ? keys.map(k => got[k]).join('') : null;
}

// ---------- Finding the weekly files ----------
/**
 * Titles are typed by hand and vary ("1O AL 14 AGOSTO", "28/09 a 2 octubre"),
 * so the week is worked out from the sheet itself: the Monday date number in
 * the header row, placed on the first Monday on or after the file was created.
 */
function listWeeks_() {
  const props = PropertiesService.getScriptProperties();
  let known = {}; // id -> {modified,mondayIso}
  try { known = JSON.parse(props.getProperty('weeks') || '{}') || {}; } catch (e) { known = {}; }
  // Only files inspected in this run are kept. A Script Property value is
  // limited to 9 KB, so an ever-growing memo would eventually make this
  // write fail and stop every refresh.
  const remembered = {};

  const owners = SOURCE_OWNERS.map(o => "'" + o + "' in owners").join(' or ');
  const since = new Date(Date.now() - 60 * 24 * 3600 * 1000).toISOString().slice(0, 19);
  const q = "mimeType = 'application/vnd.google-apps.spreadsheet' and (" +
            owners + ") and trashed = false and modifiedDate > '" + since + "'";
  const files = [];
  const it = DriveApp.searchFiles(q);
  while (it.hasNext()) files.push(it.next());
  // A file can be shared by an authorised person who is not its owner.
  // Import only the specifically approved file IDs, never every file an
  // authorised account happens to have edited. The same TT date checks apply.
  const seenFileIds = new Set(files.map(f => f.getId()));
  SOURCE_TIMETABLE_FILES.forEach(id => {
    if (seenFileIds.has(id)) return;
    try {
      const file = DriveApp.getFileById(id);
      if (file.isTrashed() ||
          file.getMimeType() !== 'application/vnd.google-apps.spreadsheet') return;
      files.push(file);
      seenFileIds.add(id);
    } catch (err) {
      console.warn('Approved timetable unavailable to the Apps Script account: ' +
        id + ' (' + (err.message || err) + ')');
    }
  });
  // Inspect recently edited files, not just the six most recently created.
  // A copied template may have an older creation date than its timetable week.
  files.sort((a, b) => b.getLastUpdated().getTime() - a.getLastUpdated().getTime() ||
    b.getDateCreated().getTime() - a.getDateCreated().getTime());

  const selected = new Map();
  // Approved files are not dropped if more than 40 other spreadsheets changed.
  const allowedIds = new Set(SOURCE_TIMETABLE_FILES);
  files.filter((f, index) => index < 40 || allowedIds.has(f.getId())).forEach(f => {
    try {
      const id = f.getId(), modified = f.getLastUpdated().getTime();
      const cached = known[id];
      // Legacy cached values were strings and might contain a wrong week:
      // recompute instead of silently trusting them.
      let monday = cached && typeof cached === 'object' &&
        cached.modified === modified && cached.mondayIso
        ? new Date(cached.mondayIso) : mondayFromFile_(f);
      if (!monday || !Number.isFinite(monday.getTime()) || monday.getDay() !== 1) return;
      const mondayIso = monday.toISOString();
      remembered[id] = { modified: modified, mondayIso: mondayIso };
      // When multiple copies claim the same week, use the latest edited one.
      // This also makes the choice independent of Drive's search order.
      if (!selected.has(mondayIso)) selected.set(mondayIso, {
        id: id, title: f.getName().trim(), modified: modified, monday: monday
      });
    } catch (err) {
      console.warn('Skipped unreadable timetable candidate "' + f.getName() +
        '": ' + (err.message || err));
    }
  });
  // The memo is only a speed-up: never let a failed write stop the timetable.
  try { props.setProperty('weeks', JSON.stringify(remembered)); }
  catch (err) { console.warn('Week memo not saved: ' + (err.message || err)); }
  return [...selected.values()].sort((a, b) => a.monday - b.monday);
}

// Interpret the printed week heading before using file timestamps.
// The source headings normally say "16 al 20 de noviembre 2026" while the
// date row above MON contains "16". Cross-month weeks can say
// "30 al 4 diciembre 2026" (the Monday is in November).
function mondayFromHeading_(dayNum, heading) {
  const day = Number(dayNum);
  if (!Number.isInteger(day) || day < 1 || day > 31) return null;
  const text = String(heading || '').normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const yearMatch = text.match(/\b(20\d{2})\b/);
  if (!yearMatch) return null;
  const distinctYears = new Set(text.match(/\b20\d{2}\b/g));
  const months = [
    ['enero','ene','january','jan'], ['febrero','february','feb'],
    ['marzo','march','mar'], ['abril','april','abr','apr'],
    ['mayo','may'], ['junio','june','jun'], ['julio','july','jul'],
    ['agosto','august','ago','aug'], ['septiembre','setiembre','september','sept','sep','set'],
    ['octubre','october','oct'], ['noviembre','november','nov'],
    ['diciembre','december','dic','dec']
  ];
  const words = text.match(/\b[a-z]{3,20}\b/g) || [];
  const hits = words.map(w => months.findIndex(aliases => aliases.includes(w)))
    .filter(month => month >= 0);
  if (!hits.length) return null;
  let month = hits[0], year = Number(yearMatch[1]);
  // Prefer an explicit month on the first date: "28/09 a 2 octubre".
  const explicit = text.match(new RegExp('\\b' + day + '\\s*[/.-]\\s*(\\d{1,2})\\b'));
  if (explicit) {
    const m = Number(explicit[1]);
    if (m < 1 || m > 12) return null;
    month = m - 1;
  } else if (hits.length === 1) {
    const range = text.match(new RegExp('\\b' + day + '\\s*(?:al|a|to|[-–])\\s*(\\d{1,2})\\b'));
    if (range && Number(range[1]) < day) month--;
  }
  // A week crossing December/January with a single printed year
  // ("28 diciembre al 1 enero 2027") gives the January year: the Monday is in
  // the previous year. With two years printed, the first already belongs to
  // December.
  if (month === 11 && hits.includes(0) && distinctYears.size === 1) year--;
  const d = new Date(year, month, day);
  return d.getFullYear() >= 2020 && d.getDay() === 1 && d.getDate() === day ? d : null;
}

function mondayFromFile_(file) {
  const sheet = gridSheet_(SpreadsheetApp.openById(file.getId()));
  const top = sheet.getRange(1, 1, 15, Math.min(sheet.getLastColumn(), 40)).getDisplayValues();
  const dayRow = top.findIndex(r => r.includes('MON'));
  if (dayRow < 1) return null;
  const col = top[dayRow].indexOf('MON');
  const dayNum = Number(String(top[dayRow - 1][col]).trim());
  if (!dayNum) return null;
  // The embedded header is more authoritative than a manually typed Drive name.
  const heading = top.slice(0, dayRow)
    .flat().map(v => String(v || '').trim()).filter(Boolean).join(' ');
  const dated = mondayFromHeading_(dayNum, heading) ||
    mondayFromHeading_(dayNum, file.getName());
  if (dated) return dated;

  // Only use a date fallback when the source file is close to that week.
  // Otherwise a copied or edited historic timetable can be assigned wrongly.
  const updated = file.getLastUpdated();
  const candidates = [];
  for (let step = -6; step <= 6; step++) {
    const d = mondayOf_(updated);
    d.setDate(d.getDate() + step * 7);
    if (d.getDate() === dayNum &&
        Math.abs(updated.getTime() - d.getTime()) <= 14 * 24 * 3600 * 1000)
      candidates.push(d);
  }
  return candidates.length === 1 ? candidates[0] : null;
}

// ---------- Parsing one week ----------
// An explicit school-closure banner is sometimes written letter-by-letter
// across several room cells (e.g. F E S T I V O in the 8:00 row).
// Treat only exact day-level markers as holidays, not dates, colours, or notes.
function holidayDaysFromGrid_(text, cols, times) {
  const markers = new Set(['FESTIVO', 'FESTIVA', 'NOLECTIVO',
    'VACACIONES', 'HOLIDAY', 'CLOSED', 'CIERRE', 'PUENTE']);
  const norm = s => String(s || '').trim().toUpperCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, '');
  return ['MON', 'TUE', 'WED', 'THU', 'FRI'].filter(day => {
    const indices = cols.filter(c => c.day === day && !c.offsite && !c.online).map(c => c.c);
    if (!indices.length) return false;
    return times.some(t => {
      const row = text[t.r] || [];
      const cells = indices.map(c => norm(row[c]));
      // Single-cell FESTIVO or NO LECTIVO.
      if (cells.some(v => markers.has(v))) return true;
      // Word composed of consecutive single-character cells.
      const letters = cells.map(v => /^[A-Z]$/.test(v) ? v : ' ').join('');
      return letters.split(/\s+/).some(v => markers.has(v));
    });
  });
}

function parseWeek_(fileId) {
  const { text, bg, missingFill } = readGrid_(fileId);
  const lastRow = text.length, lastCol = text[0].length;

  const dayRow = text.findIndex(r => r.includes('MON'));
  if (dayRow < 1) throw new Error('Could not find the MON/TUE header row.');
  const dateRow = dayRow - 1, roomRow = dayRow + 1;
  const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI'];

  // Explicit virtual teaching headings, independent of casing, spaces or hyphens.
  const teachingKind = value => {
    const key = String(value || '').trim().toLowerCase().replace(/[\s.-]+/g, '');
    return key === 'offsite' ? 'offsite' : key === 'online' || key === 'ol' ? 'online' : '';
  };
  const virtualColumn = (c, day, kind, named) =>
    ({c: c, day: day, room: '', offsite: kind === 'offsite', online: kind === 'online', named: named});
  // Columns that belong to a day: day label AND a date number above it.
  // (Some weeks have extra labelled columns without a date; those are skipped.)
  const cols = [];
  for (let c = 0; c < lastCol; c++) {
    const day = text[dayRow][c].trim();
    if (DAYS.includes(day) && /^\d+$/.test(text[dateRow][c].trim())) {
      const room = text[roomRow][c].trim(), kind = teachingKind(room);
      cols.push(kind ? virtualColumn(c, day, kind, true) : {c: c, day: day, room: room});
    }
  }

  // Time rows: every row between the top room-number row and the repeated
  // header at the bottom is one half hour. A time label sits on the row ABOVE
  // the line where that time starts, so the first row (labelled 8:00) is the
  // half hour before 8:00, and the row under it starts at 8:00.
  // (The ":00"/":30" labels are typed by hand and often missing, so they're not used.)
  const firstRow = roomRow + 1;
  const startHour = parseInt(text[firstRow][0], 10) || 8;
  const monCols = cols.filter(c => c.day === 'MON' && !c.offsite && !c.online && c.room).map(c => c.c);
  const isHeader = row => row.includes('MON') ||
    monCols.filter(c => row[c] !== '' && row[c] === text[roomRow][c]).length >= Math.min(5, monCols.length);
  const times = [];
  for (let r = firstRow; r < lastRow && times.length < 40; r++) {
    if (isHeader(text[r])) break;                                    // repeated header at the bottom
    times.push({ r: r, mins: startHour * 60 - 30 + 30 * (r - firstRow) });
  }

  // The new sheets place named OFFSITE and ONLINE columns immediately
  // after the dated classroom group, with no date/day repeated. Walk
  // consecutive explicit headings; do not cross unrelated spacer columns.
  // For old templates, retain the first unlabelled offsite candidate after
  // Room 12, but only when coloured lesson text is actually present.
  const datedRooms = cols.filter(col => !col.offsite && !col.online && /^\d+$/.test(col.room));
  DAYS.forEach(day => {
    const lastRoom = datedRooms.filter(col => col.day === day).sort((a,b) => b.c-a.c)[0];
    if (!lastRoom) return;
    for (let c = lastRoom.c + 1; c < lastCol; c++) {
      const existing = cols.find(col => col.c === c);
      if (existing) {
        if (existing.day === day && (existing.offsite || existing.online)) continue;
        break;
      }
      const dateLabel = (text[dateRow][c] || '').trim();
      const dayLabel = (text[dayRow][c] || '').trim();
      const roomLabel = (text[roomRow][c] || '').trim();
      const dayKind = teachingKind(dayLabel), roomKind = teachingKind(roomLabel);
      if (dayLabel && dayLabel !== day && !dayKind) break;
      if (roomKind && dayKind && roomKind !== dayKind) break;
      if (roomLabel && !roomKind) break;
      const kind = roomKind || dayKind;
      const expectedDate = (text[dateRow][lastRoom.c] || '').trim();
      if (kind) {
        if (dateLabel && dateLabel !== expectedDate) break;
        cols.push(virtualColumn(c, day, kind, true));
        continue;
      }
      if (c !== lastRoom.c + 1 || lastRoom.room !== '12' || roomLabel ||
          (/^\d+$/.test(dateLabel) && dateLabel !== expectedDate)) break;
      const hasLesson = times.some(t => {
        const label = (text[t.r][c] || '').trim();
        const colour = ((bg[t.r] || [])[c] || '#ffffff').toLowerCase();
        return label && colour !== '#ffffff' &&
          !isDecorativeCell_('', colour, true) && !/^\d{1,2}:\d{2}$/.test(label);
      });
      if (hasLesson) { cols.push(virtualColumn(c, day, 'offsite', false)); continue; }
      break;
    }
  });
  const monCol = text[dayRow].indexOf('MON');
  const heading = text.slice(0, dayRow).flat()
    .map(v => String(v || '').trim()).filter(Boolean).join(' ');
  const datedWeek = mondayFromHeading_(text[dateRow][monCol], heading);
  const closureKey = datedWeek
    ? [datedWeek.getFullYear(), String(datedWeek.getMonth()+1).padStart(2,'0'),
        String(datedWeek.getDate()).padStart(2,'0')].join('-')
    : '';
  const markedDays = holidayDaysFromGrid_(text, cols, times);
  const confirmedDays = CONFIRMED_CLOSURES[closureKey] || [];
  const holidayDays = DAYS.filter(day => markedDays.includes(day) || confirmedDays.includes(day));

  const colourMap = readColourMap_();
  const unknown = {};
  const classes = [];
  const parserWarnings = [];

  cols.forEach(col => {
    let cur = null;
    const close = () => {
      if (!cur) return;
      // A single unlabelled half hour is decoration, not a class: some weeks fill
      // empty cells with a striped pattern (e.g. to mark a day off).
      const keep = cur.code || cur.notes.length || cur.end - cur.start > 30;
      if (keep) {
        classes.push(cur);
        if (!cur.teacher && cur.colour !== '#ffffff' && !isUncertainClass_(cur.colour) && !unknown[cur.colour]) {
          unknown[cur.colour] = cur.day + ' ' + fmtMins_(cur.start) +
            (cur.offsite ? ' offsite' : cur.online ? ' online' : ' room ' + cur.room) +
            (cur.code ? ' "' + publicLessonCode_(cur.rawLabel || cur.code) + '"' : '');
        }
      }
      cur = null;
    };
    times.forEach(t => {
      const colour = (bg[t.r][col.c] || '#ffffff').toLowerCase();
      const cell = text[t.r][col.c].replace(/\s+/g, ' ').trim();
      // Treat these formatting-only cells exactly like empty space, so they
      // neither extend a lesson nor create one or block the Free Rooms finder.
      // Some named online/offsite cells contain text but expose no effective
      // fill. Preserve them as unassigned, never assume a teacher from font
      // colour. Explicit white fills still mask lessons as before.
      const uncolouredText = col.named && cell && colour === '#ffffff' &&
        !!(missingFill && missingFill[t.r] && missingFill[t.r][col.c]);
      if ((colour === '#ffffff' && !uncolouredText) ||
          isDecorativeCell_(col.room, colour, !!(col.offsite || col.online))) {
        close();
        return;
      }
      // Same colour continues the class, unless the cell holds a new class code
      // (a teacher's back-to-back classes in one room share a colour).
      if (cur && cur.colour === colour && !(cell && isClassCode_(cell))) {
        cur.end = t.mins + 30;
        if (cell) {
          // A plausible unfamiliar course label in the middle of a same-colour
          // block might be a missed new lesson: surface it rather than guessing.
          if (looksLikeUnknownClassCode_(cell)) parserWarnings.push({
            day: col.day, time: fmtMins_(t.mins), room: cur.offsite ? 'Offsite' : cur.online ? 'Online' : cur.room,
            message: 'Possible new class code inside "' +
              publicLessonCode_(cur.rawLabel || cur.code) + '". Review the source sheet.'
          });
          cur.notes.push(cell);
        }
        return;
      }
      close();
      // An explicit ONLINE heading wins over an inferred IBC location.
      // Elsewhere, IBC remains offsite as in older timetables.
      const online = !!col.online;
      const offsite = !online && (!!col.offsite || isIbcClassCode_(cell));
      const room = offsite || online ? '' : col.room;
      const assigned = uncolouredText ? null :
        resolveTeacherColour_(colour, { room: room, offsite: offsite || online }, colourMap);
      const activity = isNonTeacherActivity_(assigned) ? assigned : null;
      cur = {
        day: col.day, room: room, offsite: offsite, online: online,
        start: t.mins, end: t.mins + 30,
        code: cell, rawLabel: text[t.r][col.c], notes: [], colour: colour, activity: activity,
        teacher: activity ? IGNORE : assigned || null,
        status: isUncertainClass_(colour) ? 'uncertain' : 'confirmed',
      };
    });
    close();
  });

  logUnknownColours_(unknown);
  // Rooms per day, for the free-room finder (not every day has every room).
  const rooms = {};
  const teachingColumns = {};
  cols.forEach(col => {
    if (!col.offsite && !col.online && col.room) (rooms[col.day] = rooms[col.day] || []).push(col.room);
    if (col.offsite || col.online) {
      const kinds = teachingColumns[col.day] || (teachingColumns[col.day] = []);
      const kind = col.online ? 'online' : 'offsite';
      if (!kinds.includes(kind)) kinds.push(kind);
    }
  });

  return {
    // Every coloured block is returned, so free rooms can be worked out;
    // only blocks with a real teacher appear in anyone's timetable.
    classes: classes.map(k => {
      // "o.l." (or "OL", "online") anywhere in the block means an online class.
      const isOL = t => /^(o\.?\s?l\.?|online)$/i.test(t.trim());
      const online = !!k.online || isOL(k.code || '') || k.notes.some(isOL) ||
        /(?:^|\s)(?:o\.?\s?l\.?|online)$/i.test((k.rawLabel || k.code || '').trim());
      return {
        day: k.day, room: k.room, offsite: !!k.offsite,
        start: fmtMins_(k.start), end: fmtMins_(k.end),
        code: k.activity || publicLessonCode_(k.rawLabel || k.code),
        online: online,
        colour: k.colour, teacher: k.teacher === IGNORE ? null : k.teacher,
        ignored: k.teacher === IGNORE, activity: k.activity || null,
        status: k.status || 'confirmed',
      };
    }),
    rooms: rooms,
    teachingColumns: teachingColumns,
    slots: times.map(t => fmtMins_(t.mins)),
    holidayDays: holidayDays,
    parserWarnings: parserWarnings,
  };
}

// ---------- Cross-device, server-side timetable change history ----------
// Staff selection is not authenticated, so never offer a shared "mark seen"
// write endpoint. Events and confirmed ownership are shared; read state is local.
function historyIdentity_(c) {
  return JSON.stringify([c.day,c.start,c.end,String(c.room||'').trim(),!!c.offsite,
    !!c.online,publicLessonCode_(c.code).toUpperCase()]);
}
function historyClass_(c, teacher) {
  return {day:c.day,start:c.start,end:c.end,room:c.room||'',offsite:!!c.offsite,
    online:!!c.online,code:publicLessonCode_(c.code),
    status:c.status==='uncertain'?'uncertain':'confirmed',teacher:teacher};
}
function historySignature_(c) {
  return JSON.stringify([historyIdentity_(c),c.status,c.teacher]);
}
// Script Properties have a per-value size limit. Split an entire week's
// baseline + capped events into small chunks and commit the manifest last.
function readChangeHistory_(props,iso) {
  const key=CHANGE_HISTORY_PREFIX+String(iso).slice(0,10);
  const manifest=props.getProperty(key);
  if(!manifest) return null;
  const n=Number(manifest);
  if(!Number.isInteger(n)||n<1||n>200) throw new Error('Invalid history manifest: '+iso);
  const parts=[];
  for(let i=0;i<n;i++){
    const v=props.getProperty(key+'_'+i);
    if(v==null) throw new Error('Incomplete change history: '+iso);
    parts.push(v);
  }
  const state=JSON.parse(parts.join(''));
  if(!state||!Array.isArray(state.last)||!Array.isArray(state.events))
    throw new Error('Invalid change history: '+iso);
  return state;
}
function writeChangeHistory_(props,iso,state) {
  const key=CHANGE_HISTORY_PREFIX+String(iso).slice(0,10);
  const parts=JSON.stringify(state).match(/[\s\S]{1,5000}/g)||[''];
  if(parts.length>200) throw new Error('History too large for script properties');
  const oldManifest=Number(props.getProperty(key)||0);
  const oldParts=Number.isInteger(oldManifest)&&oldManifest>=0?oldManifest:200;
  const values={};
  parts.forEach((v,i)=>{values[key+'_'+i]=v});
  props.setProperties(values,false);
  props.setProperty(key,String(parts.length));
  for(let i=parts.length;i<oldParts&&i<200;i++) props.deleteProperty(key+'_'+i);
}
function provenTeacherLessons_(classes,previous) {
  const direct=classes.filter(c=>c.teacher&&!c.ignored&&c.status!=='uncertain')
    .map(c=>historyClass_(c,c.teacher));
  const old=(previous||[]).filter(p=>p.teacher);
  const green=classes.filter(c=>c.status==='uncertain'&&!c.ignored&&!c.teacher);
  const greenCounts=new Map();
  green.forEach(c=>{
    const id=historyIdentity_(c);
    greenCounts.set(id,(greenCounts.get(id)||0)+1);
  });
  const directIds=new Set(direct.map(historyIdentity_));
  const inherited=[];
  green.forEach(c=>{
    const id=historyIdentity_(c);
    if(greenCounts.get(id)!==1||directIds.has(id)) return;
    const matches=old.filter(p=>historyIdentity_(p)===id);
    if(matches.length!==1) return;
    c.previousTeacher=matches[0].teacher; // advisory; NOT a confirmed assignment
    inherited.push(historyClass_(c,matches[0].teacher));
  });
  return direct.concat(inherited);
}
function diffTeacherLessons_(previous,current) {
  const left=previous.slice(),unmatched=[],events=[];
  current.forEach(c=>{
    const i=left.findIndex(p=>historySignature_(p)===historySignature_(c));
    if(i<0) unmatched.push(c); else left.splice(i,1);
  });
  unmatched.forEach(c=>{
    const exact=left.map((p,i)=>p.teacher===c.teacher&&
      historyIdentity_(p)===historyIdentity_(c)?i:-1).filter(i=>i>=0);
    let i=exact.length===1&&unmatched.filter(x=>x.teacher===c.teacher&&
      historyIdentity_(x)===historyIdentity_(c)).length===1?exact[0]:-1;
    if(i<0) {
      const course=String(c.code||'').trim().toUpperCase();
      const candidates=left.map((p,j)=>p.teacher===c.teacher&&
        String(p.code||'').trim().toUpperCase()===course?j:-1).filter(j=>j>=0);
      if(candidates.length===1&&unmatched.filter(x=>x.teacher===c.teacher&&
        String(x.code||'').trim().toUpperCase()===course).length===1)
        i=candidates[0];
    }
    if(i<0){events.push({teacher:c.teacher,kind:'New',current:c,previous:null});return;}
    const p=left.splice(i,1)[0];
    const kind=p.status!==c.status?
      (c.status==='uncertain'?'Cancelled / to confirm':'Confirmed again'):'Changed';
    events.push({teacher:c.teacher,kind:kind,current:c,previous:p});
  });
  left.forEach(p=>events.push({teacher:p.teacher,kind:'Removed',current:null,previous:p}));
  return events;
}
function attachSharedChanges_(weeks) {
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(15000)) throw new Error('Change history locked');
  try {
    const props=PropertiesService.getScriptProperties();
    (weeks||[]).forEach(week=>{
      week.changeEvents=[];
      if(!week.found||!Array.isArray(week.classes)) return;
      // Do not wipe history for an unexpectedly empty timetable. A fully
      // marked school-closure week is intentionally empty and is safe to sync.
      if(!week.classes.length&&(week.holidayDays||[]).length<5) return;
      const closed=new Set(week.holidayDays||[]);
      // A newly marked holiday must NOT be reported as every lesson "Removed".
      // Drop previously captured classes and events for closed days, including
      // any saved prior to this source file being marked FESTIVO.
      // A damaged record (e.g. an interrupted write) would otherwise fail on
      // every refresh forever. Start a fresh baseline instead.
      let prior=null;
      try { prior=readChangeHistory_(props,week.mondayIso); }
      catch (err) { console.warn('Resetting change history: '+(err.message||err)); }
      const last=prior?prior.last.filter(p=>!closed.has(p.day)).map(p=>historyClass_(p,p.teacher)):[];
      const current=provenTeacherLessons_(week.classes,last);
      const newEvents=prior?diffTeacherLessons_(last,current):[];
      // Strip legacy notes and suppress historical note-only change alerts.
      const events=prior?prior.events.filter(e=>
        !closed.has((e.current||e.previous||{}).day) &&
        !(e.kind==='Changed'&&e.current&&e.previous&&
          historySignature_(e.current)===historySignature_(e.previous)))
        .slice(-249).map(e=>({...e,
          current:e.current?historyClass_(e.current,e.current.teacher):null,
          previous:e.previous?historyClass_(e.previous,e.previous.teacher):null
        })):[];
      let nextId=prior?Number(prior.nextId||1):1;
      newEvents.forEach(event=>{
        event.id=String(week.mondayIso).slice(0,10)+':'+(nextId++);
        events.push(event);
      });
      const trimmed=events.slice(-250);
      if(!prior||newEvents.length||JSON.stringify(prior.last)!==JSON.stringify(current)||
          JSON.stringify(prior.events)!==JSON.stringify(trimmed))
        writeChangeHistory_(props,week.mondayIso,{last:current,events:trimmed,nextId:nextId});
      week.changeEvents=trimmed;
    });
    // Retain history for both calendar weeks even if Drive is temporarily
    // unavailable. Never erase source baselines simply because a file vanished.
    const monday=mondayOf_(new Date());
    const next=new Date(monday); next.setDate(next.getDate()+7);
    const keep=new Set([monday.toISOString().slice(0,10),
      next.toISOString().slice(0,10)]);
    props.getKeys().filter(k=>k.startsWith(CHANGE_HISTORY_PREFIX)).forEach(k=>{
      const day=k.slice(CHANGE_HISTORY_PREFIX.length,CHANGE_HISTORY_PREFIX.length+10);
      if(!keep.has(day)) props.deleteProperty(k);
    });
  } finally {lock.releaseLock();}
}

// ---------- Automatically maintained live colour list ----------
/** Pure summary: only class blocks in the selected week snapshots are counted.
 *  The Colour tab remains the authoritative, permanent teacher mapping.
 *  Decorative cells never appear because parseWeek_ omits them.
 */
function activeColourRows_(parsedWeeks) {
  const colours = new Map();
  (parsedWeeks || []).filter(w => w && w.found).forEach(week => {
    (week.classes || []).forEach(c => {
      const hex = String(c.colour || '').trim().toLowerCase();
      if (!/^#[0-9a-f]{6}$/.test(hex) || hex === '#ffffff') return;
      const state = c.status === 'uncertain' ? 'Cancelled / to confirm' :
        c.activity ? 'Activity' : c.ignored ? 'Ignored' :
        c.teacher ? 'Assigned' : 'Unassigned';
      const name = c.status === 'uncertain' ? 'Cancelled / to confirm' :
        c.activity || (c.ignored ? 'IGNORE' : c.teacher || 'Unassigned');
      let entry = colours.get(hex);
      if (!entry) {
        entry = { hex: hex, name: name, state: state, blocks: 0,
          weeks: new Set(), example: '' };
        colours.set(hex, entry);
      }
      entry.blocks++;
      entry.weeks.add(week.mondayLabel);
      if (entry.state !== state || entry.name !== name) {
        entry.state = 'Mixed — review';
        entry.name = 'Check assignments';
      }
      if (!entry.example) {
        const place = c.offsite ? 'Offsite' : c.online ? 'Online' :
          c.room ? 'Room ' + c.room : 'Location not specified';
        entry.example = [c.day, c.start, place, c.code].filter(Boolean).join(' · ');
      }
    });
  });
  return [...colours.values()].sort((a, b) =>
    a.state.localeCompare(b.state) || a.name.localeCompare(b.name) ||
    a.hex.localeCompare(b.hex)).map(e =>
      [e.hex, e.name, e.state, e.blocks, [...e.weeks].join(' / '), e.example, '']);
}

/** Update the derived sheet safely. If a previously available weekly source
 *  disappears, pause removals rather than publishing a misleading empty list.
 *  A not-yet-published next week is fine: use the current week only.
 */
function syncActiveColours_(parsedWeeks, discoveredWeeks) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return false;
  try {
    const ss = SpreadsheetApp.getActive();
    let sh = ss.getSheetByName(ACTIVE_COLOURS_TAB);
    if (!sh) {
      sh = ss.insertSheet(ACTIVE_COLOURS_TAB);
      sh.getRange('A1:G1').setValues([[
        'Colour', 'Teacher / meaning', 'Type', 'Lesson blocks',
        'Weeks', 'Example lesson', 'Swatch'
      ]]);
      sh.getRange('I1:I3').setValues([
        ['Last refreshed'], ['Weeks included'], ['Sync status']
      ]);
      sh.getRange('A1:G1').setFontWeight('bold').setBackground('#f1f3f4');
      sh.getRange('I1:I3').setFontWeight('bold');
      sh.setFrozenRows(1);
      sh.setColumnWidth(2, 175);
      sh.setColumnWidth(5, 230);
      sh.setColumnWidth(6, 300);
      sh.setColumnWidth(10, 340);
    }
    const [current, following] = parsedWeeks || [];
    const props = PropertiesService.getScriptProperties();
    let previouslyIncluded = {};
    try { previouslyIncluded = JSON.parse(props.getProperty(ACTIVE_COLOUR_SOURCE_KEY) || '{}'); }
    catch (e) { previouslyIncluded = {}; }
    const pause = reason => {
      sh.getRange('J3').setValue('Paused — ' + reason + '; existing list preserved');
      return false;
    };
    if (!current || !current.found || !Array.isArray(current.classes) ||
        (!current.classes.length && (current.holidayDays||[]).length!==5))
      return pause('current week unavailable or empty');
    if (following && following.found &&
        (!Array.isArray(following.classes) ||
          (!following.classes.length && (following.holidayDays||[]).length!==5)))
      return pause('following week unreadable or empty');
    if (following && !following.found && previouslyIncluded[following.mondayIso])
      return pause('a previously available following week has disappeared');

    const included = [current].concat(following && following.found ? [following] : []);
    const rows = activeColourRows_(included);
    // Do not publish a vanished/empty result after a parser or source failure.
    if (!rows.length) return pause('school closed — no active lesson colours');
    const oldRows = Math.max(0, sh.getLastRow() - 1);
    const clearRows = Math.max(oldRows, rows.length);
    if (clearRows) {
      sh.getRange(2, 1, clearRows, 7).clearContent();
      sh.getRange(2, 7, clearRows, 1).setBackground(null);
    }
    sh.getRange(2, 1, rows.length, 7).setValues(rows);
    sh.getRange(2, 7, rows.length, 1).setBackgrounds(
      rows.map(row => [row[0]]));
    sh.getRange('J1').setValue(new Date()).setNumberFormat('d MMM yyyy HH:mm');
    sh.getRange('J2').setValue(included.map(w => w.mondayLabel).join(' / '));
    sh.getRange('J3').setValue(
      following && following.found ? 'Up to date' : 'Current week only — next not published');
    const recorded = {};
    included.forEach(w => {
      const source = (discoveredWeeks || []).find(d =>
        sameDay_(d.monday, new Date(w.mondayIso)));
      if (source) recorded[w.mondayIso] = source.id;
    });
    props.setProperty(ACTIVE_COLOUR_SOURCE_KEY, JSON.stringify(recorded));
    return true;
  } finally {
    lock.releaseLock();
  }
}

// ---------- Colour -> teacher table ----------
function readColourMap_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(COLOURS_TAB);
  const map = {};
  if (!sh || sh.getLastRow() < 2) return map;
  sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(([hex, name]) => {
    if (hex && name) {
      const key = String(hex).toLowerCase().trim();
      // Preserve the first recorded assignment when duplicate hex rows appear;
      // report conflicts in the sheet rather than silently overriding a teacher.
      if (!(key in map)) map[key] = String(name).trim();
    }
  });
  return map;
}

function listTeachers_() {
  const names = Object.values(readColourMap_()).filter(n =>
    n !== IGNORE && !isNonTeacherActivity_(n));
  return [...new Set(names)].sort();
}

/** New colours go to the bottom of the Colours tab with an example, teacher left blank. */
function logUnknownColours_(unknown) {
  const hexes = Object.keys(unknown);
  if (!hexes.length) return;
  const sh = coloursSheet_();
  const existing = sh.getLastRow() > 1
    ? sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(r => String(r[0]).toLowerCase())
    : [];
  hexes.filter(h => !existing.includes(h)).forEach(h => {
    sh.appendRow([h, '', 'NEW — first seen ' + unknown[h]]);
    sh.getRange(sh.getLastRow(), 4).setBackground(h);
  });
}

function coloursSheet_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(COLOURS_TAB);
  if (!sh) {
    sh = ss.insertSheet(COLOURS_TAB);
    sh.appendRow(['Colour', 'Teacher / activity', 'Where it came from', 'Swatch']);
    sh.setFrozenRows(1);
  }
  return sh;
}

/**
 * Run once from the editor. Seeds the Colours tab from the legend in the most
 * recent weekly file (the TEACHER column). Legend rows with no name are skipped.
 */
function setup() {
  assertTrustedCaller_();
  setup_();
}
function setup_() {
  const weeks = listWeeks_();
  if (!weeks.length) throw new Error('No timetable files from ' + SOURCE_OWNERS.join(', ') + ' found.');
  const { text, bg } = readGrid_(weeks[0].id);

  let hr = -1, hc = -1;
  text.some((row, r) => { const c = row.indexOf('TEACHER'); if (c > -1) { hr = r; hc = c; return true; } });
  if (hr < 0) throw new Error('Could not find the TEACHER legend.');

  const sh = coloursSheet_();
  const have = readColourMap_();
  for (let r = hr + 1; r < Math.min(hr + 30, text.length); r++) {
    const name = text[r][hc].trim(), hex = bg[r][hc].toLowerCase();
    if (!text[r][hc - 1].trim() && !name) break;          // end of legend
    if (!name || hex === '#ffffff' || have[hex]) continue;
    sh.appendRow([hex, titleCase_(name), 'Legend in ' + weeks[0].title]);
    sh.getRange(sh.getLastRow(), 4).setBackground(hex);
  }
  parseWeek_(weeks[0].id); // also logs grid colours that don't match the legend
}

// ---------- Helpers ----------
function publicLessonCode_(value) {
  const raw = String(value || '').split(/[\r\n]/)[0].trim();
  if (!raw || raw === '(no label)') return '(no label)';
  if (/^(?:o\.?\s?l\.?|online(?: class)?)$/i.test(raw)) return 'Online class';
  if (/^pre[\s-]?test$/i.test(raw)) return 'Pre-test';
  if (raw === 'Unrecognised lesson' || raw === 'Occupied') return raw;
  // Keep the structured identifier, not the comment appended to the cell.
  const text = raw.split(/[([{;|]/)[0].trim().replace(/\s+/g,' ');
  const known = text.match(/^([1-9]\d{2}|[ABC][12](?:\s*\+)?|K\d{1,2}|IBC|DOM\.?|KET|PET|FCE|CAE|CPE|IELTS|TOEFL|MOVERS|STARTERS|FLYERS)(?=$|[\s.-])/i);
  if (known) {
    const prefix = known[1].replace(/\s+/g,'');
    const tail = text.slice(known[0].length).trim();
    const id = /^(-?\d{1,3}(?:\.\d{1,2})?[A-Z]?-?)(?=$|\s)/;
    const group = /^([A-Z]{1,6})(?=$|\s)/;
    const bits = [prefix];
    if (/^[1-9]\d{2}$/.test(prefix)) {
      const match = tail.match(id) || tail.match(group);
      if (match && !/^(?:OL|ONLINE|FIN|SEM)$/i.test(match[1])) bits.push(match[1]);
      return bits.join(' ');
    }
    const groupMatch = tail.match(group);
    if (groupMatch && !/^(?:OL|ONLINE|FIN|SEM)$/i.test(groupMatch[1])) {
      const after = tail.slice(groupMatch[0].length).trim();
      const number = after.match(id);
      if (number) { bits.push(groupMatch[1],number[1]); return bits.join(' '); }
      if (!after) { bits.push(groupMatch[1]); return bits.join(' '); }
    }
    const number = tail.match(id);
    if (number) {
      bits.push(number[1]);
      if (/^DOM\.?$/i.test(prefix)) {
        const second = tail.slice(number[0].length).trim().match(/^([ABC][12]\+?|\d{1,3})(?=$|\s)/);
        if (second) bits.push(second[1]);
      }
    }
    return bits.join(' ');
  }
  // Existing named courses and unfamiliar structured codes remain available
  // for review; do not publish arbitrary sentences as lesson identifiers.
  return /^[A-Z][A-Z0-9+.-]{0,15}(?: \d{1,3}(?:\.\d{1,2})?[A-Z]?)?$/.test(text)
    ? text : 'Unrecognised lesson';
}

function isIbcClassCode_(cell) {
  return /^IBC(?=$|[\s+.-])/i.test(String(cell || '').trim());
}
function isClassCode_(cell) {
  const s = String(cell || '').trim().replace(/\s+/g, ' ').toUpperCase();
  if (!s) return false;
  // New three-digit course codes (126, 127, etc.) do not require a code release.
  // Do not accept a year, a date, or a four-digit student number.
  if (/^[1-9]\d{2}(?=$|[\s+.-])/.test(s)) return true;
  // CEFR-family and young learner levels; K4/K5 can be followed by a suffix.
  if (/^(?:[ABC][12]|K\d{1,2})\+?(?=$|[\s.-])/.test(s)) return true;
  return CLASS_PREFIXES.some(prefix =>
    s === prefix || (s.startsWith(prefix) && /^[\s+.-]/.test(s.slice(prefix.length))));
}

/** Only strong unknown-label candidates are flagged, never automatically split. */
function looksLikeUnknownClassCode_(cell) {
  const s = String(cell || '').replace(/\s+/g, ' ').trim().toUpperCase();
  if (!s || isClassCode_(s) || /^(?:O\.?\s?L\.?|ONLINE|NO CLASE|SEM\b)/.test(s)) return false;
  // e.g. B3 25, XYZ 14. Names, dates and simple class notes are not warnings.
  return /^(?:[A-Z]{1,6}\d{1,2}\+?|[A-Z]{1,6}\+?)\s+\d{1,3}[A-Z]?$/.test(s);
}

function validateWeek_(parsed) {
  const all = [];
  const push = (severity, kind, message, c) => all.push({
    severity: severity, kind: kind, message: message,
    day: (c && c.day) || '', time: (c && c.start) || (c && c.time) || '',
    room: (c && (c.offsite ? 'Offsite' : c.online ? 'Online' : c.room)) || ''
  });
  (parsed.parserWarnings || []).forEach(w =>
    push('warning', 'possible-class', w.message, { day: w.day, time: w.time, room: w.room }));
  const classes = parsed.classes || [];
  const location = c => c.offsite ? 'Offsite' : c.online ? 'Online' : c.room ? 'Room ' + c.room : 'no room';
  const mins = t => { const p = String(t || '').split(':').map(Number); return p[0] * 60 + p[1]; };
  const unknown = {};
  classes.forEach(c => {
    // Green is a tracked lesson status, not an individual validation warning.
    // Its full details are available from parsed.classes in the Checks screen.
    if (!c.ignored && c.status !== 'uncertain' && !c.teacher && !unknown[c.colour || 'unknown']) {
      unknown[c.colour || 'unknown'] = true;
      push('warning', 'unassigned-colour',
        c.colour === '#ffffff' ?
          'Named teaching column has lesson text without a usable teacher fill. Confirm the colour in the source sheet.' :
          'Unassigned timetable colour ' + (c.colour || '(missing)') + ': lessons using it are hidden from teachers.',
        c);
    }
    if (c.code === '(no label)' || !String(c.code || '').trim()) {
      push('warning', 'missing-label', 'Occupied block has no class label (' + location(c) + ').', c);
    } else if (c.code === 'Unrecognised lesson' || looksLikeUnknownClassCode_(c.code)) {
      push('warning', 'unrecognised-code',
        'Check unfamiliar class label "' + c.code + '" (' + location(c) + ').', c);
    }
    if (!c.offsite && !c.online && !c.room) {
      push('warning', 'missing-room', '"' + c.code + '" has no classroom or offsite designation.', c);
    }
    if (!Number.isFinite(mins(c.start)) || !Number.isFinite(mins(c.end)) ||
      mins(c.start) >= mins(c.end)) {
      push('error', 'invalid-time', '"' + c.code + '" has an invalid time range.', c);
    }
  });
  // A fully marked holiday week legitimately has no classes. Partial
  // closures still require at least one teaching-day lesson.
  if (!classes.length && (parsed.holidayDays || []).length < 5)
    push('error', 'empty-timetable', 'No lesson blocks were detected in this timetable.');
  const days = ['MON', 'TUE', 'WED', 'THU', 'FRI'];
  days.forEach(day => {
    const dayClasses = classes.filter(c => c.day === day && Number.isFinite(mins(c.start)) &&
      Number.isFinite(mins(c.end)) && mins(c.start) < mins(c.end));
    for (let i = 0; i < dayClasses.length; i++) {
      const a = dayClasses[i];
      for (let j = i + 1; j < dayClasses.length; j++) {
        const b = dayClasses[j];
        if (mins(a.start) >= mins(b.end) || mins(b.start) >= mins(a.end)) continue;
        const interval = [a.start, b.start].sort((x, y) => mins(x) - mins(y))[1] +
          '–' + [a.end, b.end].sort((x, y) => mins(x) - mins(y))[0];
        // An uncertain block is not a confirmed clash; flag possible overlap only.
        if (a.status === 'uncertain' || b.status === 'uncertain') {
          if ((a.teacher && a.teacher === b.teacher) ||
              (!a.offsite && !b.offsite && !a.online && !b.online && a.room && a.room === b.room)) {
            push('warning', 'possible-overlap',
              'A cancelled/to-confirm block "' + a.code + '" or "' + b.code +
              '" overlaps another block (' + interval + '). Confirm before using the room.', a);
          }
          continue;
        }
        // Same teacher in two classes at once: a conflict even if rooms differ.
        if (a.teacher && a.teacher === b.teacher) {
          push('error', 'teacher-overlap',
            a.teacher + ' has overlapping lessons "' + a.code + '" and "' + b.code +
            '" (' + interval + ').', a);
        }
        // Two bookings for one physical classroom; online/offsite do not count.
        if (!a.offsite && !b.offsite && !a.online && !b.online && a.room && a.room === b.room) {
          push('error', 'room-overlap',
            'Room ' + a.room + ' has overlapping lessons "' + a.code + '" and "' + b.code +
            '" (' + interval + ').', a);
        }
      }
    }
  });
  return {
    errors: all.filter(i => i.severity === 'error').length,
    warnings: all.filter(i => i.severity === 'warning').length,
    total: all.length,
    // Keep the response bounded if a badly formatted sheet creates hundreds of warnings.
    issues: all.slice(0, 100),
    stats: {
      total: classes.length,
      teachers: [...new Set(classes.map(c => c.teacher).filter(Boolean))].length,
      unassigned: classes.filter(c => !c.teacher && !c.ignored && c.status !== 'uncertain').length,
      offsite: classes.filter(c => c.offsite).length,
      uncertain: classes.filter(c => c.status === 'uncertain').length
    }
  };
}
/**
 * Reads the grid as it LOOKS, including conditional formatting. Some cells carry
 * a hidden colour underneath that a conditional-format rule paints white;
 * SpreadsheetApp's getBackgrounds() would return the hidden colour, so this uses
 * the Sheets API (Services > Google Sheets API must be added in the editor).
 */
function readGrid_(fileId) {
  if (typeof Sheets === 'undefined') {
    throw new Error('Add the Google Sheets API service: in the Apps Script editor, Services > + > Google Sheets API > Add.');
  }
  const ss = SpreadsheetApp.openById(fileId);
  const sheet = gridSheet_(ss);
  const nRows = sheet.getLastRow(), nCols = sheet.getLastColumn();
  const res = Sheets.Spreadsheets.get(fileId, {
    ranges: ["'" + sheet.getName().replace(/'/g, "''") + "'"],
    includeGridData: true,
    fields: 'sheets.data.rowData.values(formattedValue,effectiveFormat(backgroundColor,backgroundColorStyle))',
  });
  const rows = (res.sheets[0].data[0].rowData || []);
  const text = [], bg = [], missingFill = [];
  for (let r = 0; r < nRows; r++) {
    const vals = (rows[r] && rows[r].values) || [];
    const t = [], b = [], missing = [];
    for (let c = 0; c < nCols; c++) {
      const cell = vals[c] || {};
      t.push(cell.formattedValue || '');
      const format = cell.effectiveFormat || {};
      const col = (format.backgroundColorStyle && format.backgroundColorStyle.rgbColor) ||
        format.backgroundColor;
      b.push(col ? toHex_(col) : '#ffffff');   // no format at all = white
      missing.push(!col);
    }
    text.push(t); bg.push(b); missingFill.push(missing);
  }
  return { text: text, bg: bg, missingFill: missingFill };
}
function toHex_(c) {
  const h = v => ('0' + Math.round((v || 0) * 255).toString(16)).slice(-2);
  return '#' + h(c.red) + h(c.green) + h(c.blue);
}
function gridSheet_(ss) { return ss.getSheetByName(GRID_TAB) || ss.getSheets()[0]; }
function mondayOf_(date) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const dow = d.getDay();                  // Sun 0 .. Sat 6
  d.setDate(d.getDate() + (dow === 6 ? 2 : dow === 0 ? 1 : 1 - dow)); // weekend -> next Monday
  return d;
}
function sameDay_(a, b) { return a.toDateString() === b.toDateString(); }
function fmtDate_(d) { return Utilities.formatDate(d, Session.getScriptTimeZone(), 'd MMM yyyy'); }
function fmtMins_(m) { return Math.floor(m / 60) + ':' + ('0' + (m % 60)).slice(-2); }
function titleCase_(s) { return s.toLowerCase().replace(/\b\w/g, ch => ch.toUpperCase()); }

// ---------- Email when a new colour turns up ----------
/**
 * Run installDailyCheck() once from the editor. Every morning it reads this
 * week's and next week's files; if a colour with no teacher has appeared
 * since the last email, it emails you. No new colours, no email.
 */
/** Run once from the editor: 10-minute refresh, 8:00 colour check, 20:00 timetable check. */
function installTriggers() {
  assertTrustedCaller_();
  installTriggers_();
}
function installTriggers_() {
  ScriptApp.getProjectTriggers()
    .filter(t => ['checkNewColours', 'refreshScheduled', 'checkHealth'].includes(t.getHandlerFunction()))
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('checkNewColours').timeBased().everyDays(1).atHour(8).create();
  ScriptApp.newTrigger('checkHealth').timeBased().everyDays(1).atHour(20).create();
  ScriptApp.newTrigger('refreshScheduled').timeBased().everyMinutes(10).create();
  refreshSnapshot_();
}
function installDailyCheck() { installTriggers(); }   // older name, still works

function checkNewColours(e) {
  assertTrustedCaller_(e);
  checkNewColours_();
}
function checkNewColours_() {
  const thisMon = mondayOf_(new Date());
  const nextMon = new Date(thisMon); nextMon.setDate(nextMon.getDate() + 7);
  const currentlyUnassigned = new Set();
  listWeeks_()
    .filter(w => sameDay_(w.monday, thisMon) || sameDay_(w.monday, nextMon))
    .forEach(w => {
      const parsed = parseWeek_(w.id);           // logs new colours to Colours
      const closed = new Set(parsed.holidayDays || []);
      parsed.classes.filter(c => !closed.has(c.day) && !c.teacher && !c.ignored &&
        c.status !== 'uncertain').forEach(c =>
        currentlyUnassigned.add(String(c.colour || '').toLowerCase()));
    });

  const sh = coloursSheet_();
  if (sh.getLastRow() < 2) return;
  const waiting = sh.getRange(2, 1, sh.getLastRow() - 1, 3).getValues()
    .filter(([hex, name]) => hex && !String(name).trim() &&
      currentlyUnassigned.has(String(hex).trim().toLowerCase()));

  const props = PropertiesService.getScriptProperties();
  const told = JSON.parse(props.getProperty('notified') || '[]');
  const fresh = waiting.filter(([hex]) => !told.includes(String(hex).toLowerCase()));
  if (!fresh.length) return;

  const ss = SpreadsheetApp.getActive();
  const body =
    'The timetable has ' + fresh.length + ' colour' + (fresh.length > 1 ? 's' : '') +
    ' with no teacher assigned. Classes in these colours are hidden from staff until you add a name.\n\n' +
    fresh.map(([hex, , where]) => '• ' + hex + ': ' + String(where).replace(/^NEW — /, '')).join('\n') +
    '\n\nAdd the teacher (or IGNORE) in the Colours tab:\n' + ss.getUrl() + '#gid=' + sh.getSheetId();

  MailApp.sendEmail(Session.getEffectiveUser().getEmail(),
    'Timetable: ' + fresh.length + ' new colour' + (fresh.length > 1 ? 's' : '') + ' to assign', body);

  props.setProperty('notified', JSON.stringify(told.concat(fresh.map(([hex]) => String(hex).toLowerCase()))));
}


// ---------- Calendar feed ----------
/**
 * An iCalendar feed of one teacher's classes for this week and next week.
 * Calendar apps subscribe to: <web app link>?ics=<teacher name>
 * Times use the script's time zone (Project Settings > Time zone: Europe/Madrid).
 */
function icsFeed_(teacher) {
  const snap = getSnapshot_() || refreshSnapshot_();
  const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI'];
  const utc = d => Utilities.formatDate(d, 'UTC', "yyyyMMdd'T'HHmmss'Z'");
  const esc = s => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
  const stamp = utc(new Date());
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Swift English School//Staff timetable//EN',
    'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:' + esc('Swift timetable – ' + teacher),
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H',
  ];
  snap.weeks.filter(w => w.found).forEach(w => {
    const monday = new Date(w.mondayIso);
    // Never add cancelled / unconfirmed blocks to a teacher's confirmed calendar.
    const closed = new Set(w.holidayDays || []);
    w.classes.filter(c => c.teacher === teacher && c.status !== 'uncertain' &&
      !closed.has(c.day)).forEach(c => {
      const day = new Date(monday);
      day.setDate(day.getDate() + DAYS.indexOf(c.day));
      const at = t => { const [h, m] = t.split(':').map(Number);
        return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m); };
      const start = at(c.start), end = at(c.end);
      const uid = Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5,
        [teacher, utc(start), c.code, c.room].join('|'))).replace(/=+$/, '');
      lines.push('BEGIN:VEVENT', 'UID:' + uid + '@swift-timetable', 'DTSTAMP:' + stamp,
        'DTSTART:' + utc(start), 'DTEND:' + utc(end), 'SUMMARY:' + esc(c.code),
        'LOCATION:' + esc(c.offsite ? 'Offsite' : c.online ? 'Online' : 'Room ' + c.room));
      lines.push('END:VEVENT');
    });
  });
  lines.push('END:VCALENDAR');
  return ContentService.createTextOutput(lines.join('\r\n')).setMimeType(ContentService.MimeType.ICAL);
}


// ---------- Missing or unreadable timetable warning ----------
/**
 * Runs every evening around 20:00 (and can be run by hand from the editor).
 * Emails you only when something is wrong:
 *  - Friday to Sunday: next week's timetable hasn't been shared yet.
 *  - Monday to Thursday: this week's timetable isn't in the app.
 *  - A recent timetable file can't be read (no MON/TUE header or date row).
 *  - A week can be opened but no classes come out of teaching days, or the
 *    average lessons per teaching day is far lower than in the other week.
 *  - Explicit FESTIVO/closure days are excluded from that comparison;
 *    their pre-filled template lessons remain untouched in the timetable.
 */
function weekTeachingHealth_(parsed) {
  const holidays = (parsed.holidayDays || []).filter(d =>
    ['MON', 'TUE', 'WED', 'THU', 'FRI'].includes(d));
  const closed = new Set(holidays);
  const days = 5 - closed.size;
  const n = (parsed.classes || []).filter(c => c.teacher && !closed.has(c.day)).length;
  return { n: n, days: days, average: days ? n / days : 0, holidays: [...closed] };
}
function checkHealth(e) {
  assertTrustedCaller_(e);
  checkHealth_();
}
function checkHealth_() {
  const problems = [];
  const link = id => 'https://docs.google.com/spreadsheets/d/' + id;
  const now = new Date(), dow = now.getDay();          // Sun 0 .. Sat 6
  const weeks = listWeeks_();
  const thisMon = mondayOf_(now);                      // at the weekend this is the coming Monday
  const needed = [thisMon];
  if (dow === 5) { const next = new Date(thisMon); next.setDate(next.getDate() + 7); needed.push(next); }

  const counts = [];
  needed.forEach(monday => {
    const label = fmtDate_(monday);
    const week = weeks.find(w => sameDay_(w.monday, monday));
    if (!week) {
      problems.push('No timetable for the week of ' + label + ' yet. The app only finds files shared with this ' +
        'account by ' + SOURCE_OWNERS.join(' or ') + '.');
      return;
    }
    try {
      const stats = weekTeachingHealth_(parseWeek_(week.id));
      if (!stats.n && stats.days)
        problems.push('"' + week.title + '" (week of ' + label +
          ') opens, but no teacher lessons could be read on its ' +
          stats.days + ' teaching days.\n  ' + link(week.id));
      counts.push({ ...stats, week: week, label: label });
    } catch (e) {
      problems.push('"' + week.title + '" (week of ' + label + ') could not be read: ' + e.message + '\n  ' + link(week.id));
    }
  });
  if (counts.length === 2) {
    const [a, b] = counts;
    const small = a.average < b.average ? a : b, big = a.average < b.average ? b : a;
    if (small.days && big.days && small.n && small.average < big.average * 0.5) {
      const description = s => s.n + ' lessons across ' + s.days + ' teaching day' +
        (s.days === 1 ? '' : 's');
      problems.push('"' + small.week.title + '" has ' + description(small) +
        ', against ' + description(big) +
        ' in the other week. After excluding explicitly marked holiday days, ' +
        'the average lessons per teaching day are less than half. ' +
        'It may be incomplete or laid out differently.\n  ' + link(small.week.id));
    }
  }

  // Recent files from the timetable makers that the app couldn't place in any week.
  const known = new Set(weeks.map(w => w.id));
  const since = new Date(Date.now() - 21 * 24 * 3600 * 1000).toISOString().slice(0, 19);
  const owners = SOURCE_OWNERS.map(o => "'" + o + "' in owners").join(' or ');
  const it = DriveApp.searchFiles("mimeType = 'application/vnd.google-apps.spreadsheet' and (" + owners +
    ") and trashed = false and modifiedDate > '" + since + "'");
  while (it.hasNext()) {
    const f = it.next();
    if (known.has(f.getId())) continue;
    let monday = null;
    try { monday = mondayFromFile_(f); } catch (e) {}
    if (!monday) {
      problems.push('"' + f.getName().trim() + '" looks like a timetable but the app can\'t tell which week it is ' +
        '(it needs the MON/TUE header row with the date numbers above it).\n  ' + f.getUrl());
    }
  }

  if (!problems.length) return;
  const to = [Session.getEffectiveUser().getEmail()].concat(ALERT_ALSO).join(',');
  MailApp.sendEmail(to,
    'Timetable app: ' + problems.length + (problems.length > 1 ? ' problems' : ' problem') + ' to check',
    'The staff timetable app found ' + (problems.length > 1 ? 'these problems' : 'this problem') + ':\n\n' +
    problems.map(p => '• ' + p).join('\n\n') +
    '\n\nStaff may see "No timetable yet" or missing classes until this is fixed.');
}
