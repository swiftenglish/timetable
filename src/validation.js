// API boundary, privacy filtering and validation-summary compatibility.
  function publicLessonCode(value) {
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

  function withoutFreeText(week) {
    const clean = c => {
      if (!c) return c;
      const {notes, ...rest} = c;
      return {...rest, code:c.activity || publicLessonCode(c.code)};
    };
    const result = {...week};
    if (Array.isArray(week.classes)) result.classes = week.classes.map(clean);
    if (Array.isArray(week.changeEvents)) result.changeEvents = week.changeEvents
      .map(e => ({...e, current:clean(e.current), previous:clean(e.previous)}))
      .filter(e => !(e.kind === 'Changed' && e.current && e.previous &&
        sig(e.current) === sig(e.previous) && e.current.teacher === e.previous.teacher));
    // Legacy APIs sometimes embedded raw source text in quoted diagnostic labels.
    const diagnostic = i=>({...i, message:String(i.message || '').replace(/"([^"]*)"/g,
      (_,raw)=>'"'+publicLessonCode(raw)+'"')});
    if (week.validation && Array.isArray(week.validation.issues))
      result.validation = {...week.validation, issues:week.validation.issues.map(diagnostic)};
    if (Array.isArray(week.parserWarnings)) result.parserWarnings=week.parserWarnings.map(diagnostic);
    return result;
  }


  // Convert server validation into a view-independent checks model.
  function validationSummary(res) {
    const v = res.validation, stats = v.stats || {};
    // Keep older Apps Script deployments readable during rollout. They marked
    // every green lesson as a warning; the new backend reports status separately.
    const rawChecks = Array.isArray(v.issues) ? v.issues : [];
    const legacyGreenWarnings = rawChecks.some(issue => issue.kind === 'uncertain-class')
      ? Math.max(Number(stats.uncertain || 0),
        rawChecks.filter(issue => issue.kind === 'uncertain-class').length) : 0;
    const checks = rawChecks.filter(issue => issue.kind !== 'uncertain-class');
    const errors = Number(v.errors || 0);
    const warnings = Math.max(0, Number(v.warnings || 0) - legacyGreenWarnings);
    const total = Math.max(0, Number(v.total || 0) - legacyGreenWarnings);
    const green = (Array.isArray(res.classes) ? res.classes : [])
      .filter(c => isUncertain(c))
      .sort((a, b) => DAYS.findIndex(d => d[0] === a.day) -
        DAYS.findIndex(d => d[0] === b.day) ||
        String(a.start).localeCompare(String(b.start)) ||
        String(a.room || '').localeCompare(String(b.room || ''), undefined, {numeric:true}));
    return {stats, rawChecks, checks, errors, warnings, total, green};
  }

  // Validate the existing API envelope before it reaches the UI or cache.
  function validateTimetableResponse(res) {
    if (res.error) throw new Error(res.error);
    if (!res.weeks || res.weeks.length < 2) throw new Error('Incomplete timetable response.');
    return res;
  }
