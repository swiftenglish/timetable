// Lesson identity, teaching selection, change detection and common helpers.
  // ---------- changes since last visit ----------
  // Each teacher's classes for each week are remembered on this device. Next time,
  // anything new, moved or removed is marked. Marks stay for the whole visit.
  const isUncertain = c => c && (c.status === 'uncertain' || String(c.colour || '').toLowerCase() === '#d9ead3');
  const statusText = c => isUncertain(c) ? 'Cancelled / to confirm' : 'Confirmed';
  const sig = c => [c.day, c.start, c.end, c.room, c.online ? 'OL' : '', c.offsite ? 'OFFSITE' : '',
    isUncertain(c) ? 'UNCERTAIN' : 'CONFIRMED', c.code].join('|');
  const storedClass = c => ({
    day: c.day, start: c.start, end: c.end, room: c.room,
    online: !!c.online, offsite: !!c.offsite, code: publicLessonCode(c.code),
    status: isUncertain(c) ? 'uncertain' : 'confirmed'
  });
  function seenKey(res, me) { return 'seen:' + me + ':' + res.mondayIso; }
  function previousLessons(res, me) {
    try {
      const parsed = JSON.parse(store.get(seenKey(res, me)) || 'null');
      if (!Array.isArray(parsed)) return null;
      const cleaned = parsed.map(storedClass);
      store.set(seenKey(res, me), JSON.stringify(cleaned));
      return cleaned;
    } catch (e) { return null; }
  }
  // Only assign a green lesson to a teacher when its original details match
  // exactly one class previously saved for that teacher on this device.
  // Never guess from a shared colour, approximate time or matching code alone.
  function lessonIdentity(c) {
    const code = String(c.code || '').trim().replace(/\s+/g, ' ').toUpperCase();
    return JSON.stringify([c.day, c.start, c.end, String(c.room || '').trim(),
      !!c.offsite, !!c.online, code]);
  }
  function isSchoolClosedDay(res, day) {
    return Array.isArray(res.holidayDays) && res.holidayDays.includes(day);
  }
  function teacherLessons(res, me) {
    const open = c => !isSchoolClosedDay(res, c.day);
    const direct = res.classes.filter(c => c.teacher === me && open(c));
    // The server can recognise an exact previously confirmed class on any
    // device. It never guesses the owner of an ambiguous green lesson.
    const sharedGreen = res.classes.filter(c =>
      isUncertain(c) && !c.teacher && c.previousTeacher === me && open(c))
      .map(c => ({...c, teacher:me, matchedFromPrevious:true, matchedFromServer:true}));
    const previous = previousLessons(res, me);
    if (!previous) return direct.concat(sharedGreen);
    const green = res.classes.filter(c => isUncertain(c) && !c.teacher &&
      !c.previousTeacher && open(c));
    const counts = new Map();
    green.forEach(c => counts.set(lessonIdentity(c), (counts.get(lessonIdentity(c)) || 0) + 1));
    const teachers = Array.isArray(res.teachers) ? res.teachers : [];
    const matched = green.filter(c => {
      const key = lessonIdentity(c);
      if (counts.get(key) !== 1 || direct.some(lesson => lessonIdentity(lesson) === key)) return false;
      if (previous.filter(p => lessonIdentity(p) === key).length !== 1) return false;
      // Shared devices may have snapshots for several teachers. If more than one
      // person previously had this exact lesson, the original owner is ambiguous.
      return !teachers.some(other => other !== me &&
        (previousLessons(res, other) || []).some(p => lessonIdentity(p) === key));
    }).map(c => ({ ...c, teacher: me, matchedFromPrevious: true }));
    return direct.concat(sharedGreen, matched);
  }
  function seenEventsKey(res, me) { return 'seenEvents:' + me + ':' + res.mondayIso; }
  function seenEvents(res, me) {
    try {
      const ids = JSON.parse(store.get(seenEventsKey(res, me)) || '[]');
      return new Set(Array.isArray(ids) ? ids : []);
    } catch (e) { return new Set(); }
  }
  function changesFor(res, me, mine) {
    const d = { marks: new Map(), removed: [], count: 0 };
    if (!isFresh) return d; // A cached schedule may be out of date.
    if (Array.isArray(res.changeEvents)) {
      // History is computed centrally; new devices can show it immediately.
      // Acknowledgements stay on this device until staff authentication exists.
      const acknowledged = seenEvents(res, me);
      d.serverEvents = res.changeEvents.filter(e => e.teacher === me &&
        e.id && !acknowledged.has(e.id) &&
        !isSchoolClosedDay(res, (e.current || e.previous || {}).day));
      d.serverEvents.forEach(e => {
        if (e.kind === 'Removed' && e.previous) {
          d.removed.push({...e.previous, removed:true});
        } else if (e.current) {
          const c = mine.find(x => lessonIdentity(x) === lessonIdentity(e.current) &&
            statusText(x) === statusText(e.current));
          if (c) d.marks.set(c, {kind:e.kind});
        }
      });
      d.count = d.serverEvents.length;
      return d;
    }
    const k = seenKey(res, me);
    const prev = previousLessons(res, me);
    if (!prev) {
      // On a teacher's first visit there is no previous timetable to compare.
      store.set(k, JSON.stringify(mine.map(storedClass)));
      return d;
    }
    const left = prev.filter(p => !isSchoolClosedDay(res, p.day)), unmatched = [];
    mine.forEach(c => {
      const i = left.findIndex(p => sig(p) === sig(c));
      i > -1 ? left.splice(i, 1) : unmatched.push(c);
    });
    unmatched.forEach(c => {
      let i = left.findIndex(p => p.day === c.day && p.code === c.code);
      if (i < 0) i = left.findIndex(p => p.code === c.code);
      if (i < 0) { d.marks.set(c, { kind: 'New' }); return; }
      const p = left.splice(i, 1)[0], was = [];
      if (p.day !== c.day) was.push(p.day);
      if (p.start !== c.start || p.end !== c.end) was.push(p.start + '–' + p.end);
      if (p.room !== c.room || !!p.online !== !!c.online || !!p.offsite !== !!c.offsite)
        was.push(classPlace(p));
      const statusChanged = isUncertain(p) !== isUncertain(c);
      d.marks.set(c, {
        kind: statusChanged ? (isUncertain(c) ? 'Cancelled / to confirm' : 'Confirmed again') : 'Changed',
        was: was.join(' · '),
      });
    });
    d.removed = left;
    d.count = d.marks.size + left.length;
    return d;
  }
  // ---------- helpers ----------
  function classPlace(c) { return c.offsite ? 'Offsite' : c.online ? 'Online' : c.room ? 'Room ' + c.room : ''; }
  function teachingHighlight(res, confirmed, now) {
    const when = now.getTime();
    const lessons = (confirmed || []).flatMap(lesson => {
      const dayIndex = DAYS.findIndex(([day]) => day === lesson.day);
      if (dayIndex < 0 || isSchoolClosedDay(res, lesson.day) ||
          isUncertain(lesson)) return [];
      const start = dayDate(res, dayIndex);
      const end = dayDate(res, dayIndex);
      const [startHour, startMinute] = String(lesson.start || '').split(':').map(Number);
      const [endHour, endMinute] = String(lesson.end || '').split(':').map(Number);
      if (![startHour, startMinute, endHour, endMinute].every(Number.isFinite))
        return [];
      start.setHours(startHour, startMinute, 0, 0);
      end.setHours(endHour, endMinute, 0, 0);
      if (end <= start) return [];
      return [{lesson, dayName: DAYS[dayIndex][1],
        start: start.getTime(), end: end.getTime()}];
    }).sort((a, b) => a.start - b.start);
    const current = lessons.find(c => c.start <= when && when < c.end);
    if (current) return {...current, kind: 'now'};
    const next = lessons.find(c => c.start > when);
    return next ? {...next, kind: 'next'} : null;
  }
  function dayDate(res, i) { const d = new Date(res.mondayIso); d.setDate(d.getDate() + i); return d; }
  function byStart(list) { return list.slice().sort((a, b) => toMins(a.start) - toMins(b.start)); }
  function toMins(t) { const [h, m] = t.split(':').map(Number); return h * 60 + m; }
  function fmtTime(m) { return Math.floor(m / 60) + ':' + ('0' + (m % 60)).slice(-2); }
  function fmtHours(m) { const h = m / 60; return (Number.isInteger(h) ? h : h.toFixed(1).replace('.', ',')) + ' h'; }
  function esc(s) { return String(s).replace(/[&<>"]/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch])); }
