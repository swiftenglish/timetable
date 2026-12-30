// Transport and local timetable cache. No DOM access.
  function requestTimetable() {
    return fetch(SCRIPT_URL + '?api=weeks&v=' + Date.now(), { cache: 'no-store' })
      .then(r => { if (!r.ok) throw new Error('Timetable service answered ' + r.status + '.'); return r.json(); });
  }

  function cachedWeeks() {
    try {
      const cached = JSON.parse(store.get('lastData') || 'null');
      if (!cached) return null;
      const weeks = cached.map(withoutFreeText);
      store.set('lastData', JSON.stringify(weeks));
      const now = new Date(), d = new Date(now.getFullYear(), now.getMonth(), now.getDate()), dow = d.getDay();
      d.setDate(d.getDate() + (dow === 6 ? 2 : dow === 0 ? 1 : 1 - dow));
      return new Date(weeks[0].mondayIso).toDateString() === d.toDateString() ? weeks : null;
    } catch (e) { return null; }
  }
