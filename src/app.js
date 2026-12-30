// Application state, navigation, event wiring, refresh orchestration and startup.
  const DAYS = [['MON','Monday'],['TUE','Tuesday'],['WED','Wednesday'],['THU','Thursday'],['FRI','Friday']];
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  };
  const $ = id => document.getElementById(id);
  const sel = $('teacher'), out = $('out');
  let view = 'today', offset = 0, data = {}, pending = {};
  // Device-local presentation setting. 'System' deliberately removes the
  // override so prefers-color-scheme follows the OS continuously.
  function applyAppearance(choice) {
    const mode = ['light','dark','material'].includes(choice) ? choice : 'system';
    const selector = $('appearance');
    if (selector) selector.value = mode;
    const root = document.documentElement;
    if (root && typeof root.setAttribute === 'function' &&
        typeof root.removeAttribute === 'function') {
      if (mode === 'system') root.removeAttribute('data-theme');
      else root.setAttribute('data-theme', mode);
    }
    store.set('appearance', mode);
    // Keep mobile browser chrome consistent with the visible page.
    updateThemeChrome(mode);
  }
  function updateThemeChrome(mode) {
    const meta = document.querySelector &&
      document.querySelector('meta[name="theme-color"]');
    if (!meta || typeof meta.setAttribute !== 'function') return;
    const followsSystem = mode === 'system' || mode === 'material';
    const dark = mode === 'dark' ||
      (followsSystem && typeof window.matchMedia === 'function' &&
       window.matchMedia('(prefers-color-scheme: dark)').matches);
    meta.setAttribute('content', mode === 'material' ?
      (dark ? '#141218' : '#f8f6ff') :
      (dark ? '#11151c' : '#f7f8fa'));
  }
  const appearanceSelect = $('appearance');
  if (appearanceSelect) appearanceSelect.onchange = () => {
    applyAppearance(appearanceSelect.value);
    const menu = typeof appearanceSelect.closest === 'function'
      ? appearanceSelect.closest('details') : null;
    if (menu) menu.open = false;
  };
  applyAppearance(store.get('appearance'));
  if (typeof window.matchMedia === 'function') {
    const systemScheme = window.matchMedia('(prefers-color-scheme: dark)');
    if (systemScheme && typeof systemScheme.addEventListener === 'function')
      systemScheme.addEventListener('change', () => {
        if (['system','material'].includes(store.get('appearance')))
          updateThemeChrome(store.get('appearance'));
      });
  }
  // Android Chrome can be set to 'Desktop site' for a particular website.
  // A web page cannot override this browser preference; explain it only when
  // a touch phone is given a desktop-scale layout viewport.
  function checkPhoneViewport() {
    const notice = $('desktopSiteNote');
    if (!notice || !window.screen || !window.matchMedia || !document.documentElement)
      return; // Also supports stripped-down/offline hosts and test environments.
    const screenWidth = Math.min(window.screen.width, window.screen.height);
    const isPhone = window.matchMedia('(pointer: coarse)').matches && screenWidth <= 700;
    const tooWide = document.documentElement.clientWidth > screenWidth * 1.4;
    // An in-app Desktop selection is intentional, unlike Chrome's external
    // "Desktop site" browser option.
    notice.hidden = store.get('layoutMode') === 'desktop' ||
      !(isPhone && tooWide && store.get('dismissDesktopSite') !== 'yes');
  }
  const dismissPhoneNotice = $('dismissDesktopSite');
  if (dismissPhoneNotice) dismissPhoneNotice.onclick = () => {
    store.set('dismissDesktopSite', 'yes');
    $('desktopSiteNote').hidden = true;
  };
  window.addEventListener('resize', checkPhoneViewport);
  checkPhoneViewport();

  const MOBILE_VIEWPORT = 'width=device-width, initial-scale=1, viewport-fit=cover';
  function applyLayout(choice) {
    const mode = ['mobile', 'desktop'].includes(choice) ? choice : 'auto';
    const control = $('layoutMode');
    if (control) control.value = mode;
    const root = document.documentElement;
    if (root && typeof root.setAttribute === 'function')
      root.setAttribute('data-layout', mode);
    const viewport = document.querySelector &&
      document.querySelector('meta[name="viewport"]');
    if (viewport && typeof viewport.setAttribute === 'function')
      viewport.setAttribute('content', MOBILE_VIEWPORT);
    store.set('layoutMode', mode);
    const shortcut = $('desktopLayoutHint');
    if (shortcut) {
      const narrowDevice = !!(window.screen &&
        Math.min(window.screen.width, window.screen.height) <= 700);
      shortcut.hidden = !(mode === 'desktop' && narrowDevice);
    }
    checkPhoneViewport();
  }
  const layoutControl = $('layoutMode');
  if (layoutControl) layoutControl.onchange = () => {
    applyLayout(layoutControl.value);
    const menu = typeof layoutControl.closest === 'function'
      ? layoutControl.closest('details') : null;
    if (menu) menu.open = false;
  };
  const mobileShortcut = $('mobileLayoutShortcut');
  if (mobileShortcut) mobileShortcut.onclick = () => applyLayout('mobile');
  applyLayout(store.get('layoutMode'));

  let weekMode = store.get('weekMode') === 'calendar' ? 'calendar' : 'list';
  let masterModeChoice = ['day','week'].includes(store.get('masterMode')) ? store.get('masterMode') : 'auto';
  let masterDensity = ['compact','comfortable'].includes(store.get('masterDensity')) ? store.get('masterDensity') : 'auto';
  let masterDay = '', masterWeekKey = '', masterRenderKey = '';

  // ---------- controls ----------
  document.querySelectorAll('[data-view]').forEach(b => b.onclick = () => {
    view = b.dataset.view;
    document.querySelectorAll('[data-view]').forEach(x => x.setAttribute('aria-pressed', x === b));
    if (view === 'today') offset = 0;
    syncWeekButtons();
    if (view === 'rooms') resetRoomPickers();
    load();
  });
  document.querySelectorAll('[data-week]').forEach(b => b.onclick = () => {
    offset = Number(b.dataset.week); syncWeekButtons();
    if (view === 'rooms') resetRoomPickers();
    load();
  });
  sel.onchange = () => { store.set('teacher', sel.value); $('calPanel').hidden = true; render(); };
  $('rDay').onchange = render;
  $('rTime').onchange = render;
  $('rDuration').onchange = render;
  document.querySelectorAll('[data-week-mode]').forEach(b => {
    b.onclick = () => {
      weekMode = b.dataset.weekMode;
      store.set('weekMode', weekMode);
      render();
    };
  });
  function syncWeekMode() {
    document.querySelectorAll('[data-week-mode]').forEach(b =>
      b.setAttribute('aria-pressed', String(b.dataset.weekMode === weekMode)));
  }

  function syncWeekButtons() {
    document.querySelectorAll('[data-week]').forEach(x => x.setAttribute('aria-pressed', Number(x.dataset.week) === offset));
  }

  // ---------- data ----------
  // Data comes from the Apps Script link as JSON. The last copy is kept on the phone
  // so the page shows straight away, then updates when fresh data arrives.
  let loading = null, isFresh = false, requestError = false;
  let lastCheckedAt = Number(store.get('lastCheckedAt') || 0);
  function load() {
    if (data[offset]) return render();
    out.innerHTML = '<p class="status">Loading the timetable…</p>';
    fetchAll();
  }

  function fetchAll() {
    if (loading) return loading;
    requestError = false;
    loading = requestTimetable()
      .then(res => {
        validateTimetableResponse(res);
        isFresh = true;
        lastCheckedAt = Date.now();
        store.set('lastCheckedAt', String(lastCheckedAt));
        const weeks = res.weeks.map(withoutFreeText);
        accept(0, weeks[0]); accept(1, weeks[1]);
        store.set('lastData', JSON.stringify(weeks));
        render();
      })
      .catch(err => {
        requestError = true;
        if (!data[offset]) out.innerHTML = '<p class="status"><strong>The timetable could not be loaded.</strong>' +
          'Check your connection and select Refresh. If the problem persists, contact the coordinator.</p>';
      })
      .finally(() => { loading = null; updateSyncStatus(); });
    updateSyncStatus();
    return loading;
  }

  $('refreshBtn').onclick = fetchAll;
  window.addEventListener('online', () => { updateSyncStatus(); fetchAll(); });
  window.addEventListener('offline', updateSyncStatus);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && navigator.onLine && Date.now() - lastCheckedAt > 120000) fetchAll();
  });
  setInterval(() => {
    if (!document.hidden && navigator.onLine && Date.now() - lastCheckedAt >= 5 * 60000) fetchAll();
  }, 60000);

  function accept(o, res) {
    data[o] = res; fillTeachers(res.teachers);
    document.querySelector('[data-week="' + o + '"] small').textContent = 'from ' + res.mondayLabel;
    if (view === 'rooms' && o === offset) resetRoomPickers(true);
  }

  out.addEventListener('click', e => {
    const control = e.target.closest('[data-master-mode], [data-master-density]');
    if (control) {
      if (control.dataset.masterMode) {
        masterModeChoice = control.dataset.masterMode;
        store.set('masterMode', masterModeChoice);
      } else {
        masterDensity = control.dataset.masterDensity;
        store.set('masterDensity',masterDensity);
      }
      masterRenderKey = '';
      render();
      const key = control.dataset.masterMode ? 'mode' : 'density';
      const value = control.dataset.masterMode || control.dataset.masterDensity;
      out.querySelector('[data-master-'+key+'="'+value+'"]')?.focus();
      return;
    }
    const jump = e.target.closest('[data-master-day]');
    if (jump) {
      masterDay = jump.dataset.masterDay;
      if (masterMode() === 'day') {
        masterRenderKey = '';
        render();
        out.querySelector('[data-master-day="'+masterDay+'"]')?.focus();
      } else {
        selectMasterDay(data[offset], masterDay);
        scrollMasterDay(masterDay);
      }
      return;
    }
    const lesson = e.target.closest('.cal-event, .master-event');
    if (lesson) {
      $('lessonTitle').textContent = lesson.dataset.code || 'Lesson';
      $('lessonWhen').textContent = lesson.dataset.when || '';
      $('lessonPlace').textContent = lesson.dataset.place || '';
      $('lessonStatus').textContent = lesson.dataset.status === 'uncertain'
        ? 'Cancelled or awaiting confirmation — check with the coordinator.' : '';
      $('lessonStatus').hidden = lesson.dataset.status !== 'uncertain';
      $('lessonDialog').showModal();
      return;
    }
    const target = e.target.closest('[data-action="ack"]');
    if (!target) return;
    const res = data[offset], me = sel.value;
    if (!res || !me || !isFresh) return;
    if (Array.isArray(res.changeEvents)) {
      const allIds = res.changeEvents.filter(e => e.teacher === me && e.id &&
          !isSchoolClosedDay(res, (e.current || e.previous || {}).day))
        .map(e => e.id);
      store.set(seenEventsKey(res, me), JSON.stringify(
        [...new Set([...seenEvents(res, me), ...allIds])].slice(-300)));
    }
    // Retain the legacy per-device baseline for older backend deployments.
    store.set(seenKey(res, me), JSON.stringify(teacherLessons(res, me).map(storedClass)));
    render();
  });

  // ---------- calendar ----------
  $('calBtn').onclick = () => {
    const panel = $('calPanel');
    panel.hidden = !panel.hidden;
    if (panel.hidden) return;
    const feed = APP_URL + '?ics=' + encodeURIComponent(sel.value);
    panel.innerHTML =
      '<p>Your classes appear in your own calendar and update by themselves.</p>' +
      '<div class="copy"><input id="feed" readonly aria-label="Calendar link" value="' + esc(feed) + '">' +
      '<button type="button" class="btn" id="copyFeed">Copy</button></div>' +
      '<ul>' +
      '<li><b>iPhone:</b> <a href="' + esc(feed.replace(/^https:/, 'webcal:')) + '">tap here</a>, then Subscribe.</li>' +
      '<li><b>Google Calendar (Android):</b> on a computer, open calendar.google.com, click + next to Other calendars, choose From URL and paste the link. It then shows on your phone too.</li>' +
      '<li><b>Outlook:</b> Add calendar, then Subscribe from web, and paste the link.</li>' +
      '</ul>' +
      '<p class="meta" style="margin:10px 0 0">Google Calendar only checks for changes every few hours, so look here for last-minute changes.</p>';
    $('copyFeed').onclick = () => {
      const input = $('feed'); input.select();
      const done = () => { $('copyFeed').textContent = 'Copied'; };
      (navigator.clipboard ? navigator.clipboard.writeText(input.value) : Promise.reject())
        .then(done, () => { try { document.execCommand('copy'); done(); } catch (e) {} });
    };
  };

  // ---------- home-screen tip (shown until dismissed) ----------
  if (store.get('tipHome') !== 'done') $('tip').hidden = false;
  $('tipOk').onclick = () => { store.set('tipHome', 'done'); $('tip').hidden = true; };

  setInterval(() => {
    // At a lesson start/end the summary changes without waiting for an API
    // refresh. Avoid rerendering the horizontal calendar while scrolling.
    if (view === 'today' ||
        (view === 'week' && weekMode === 'list' && offset === 0))
      render();
    updateSyncStatus();
  }, 60000);

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
  }

  // The server usually sends both weeks with the page itself, so nothing waits on a second request.
  const cached = cachedWeeks();
  if (cached) { accept(0, cached[0]); accept(1, cached[1]); render(); }
  fetchAll();
  if (!cached) load();
  updateSyncStatus();
