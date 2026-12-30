// DOM and markup rendering, status display and view-specific grid models.
  function checkedLabel() {
    if (!Number.isFinite(lastCheckedAt) || lastCheckedAt <= 0)
      return 'No saved update time';
    const d = new Date(lastCheckedAt);
    const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    return 'Last checked ' + (d.toDateString() === new Date().toDateString() ? 'today' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })) + ' at ' + time;
  }
  // A successful HTTP fetch and an actual source-sheet edit are different
  // events. Show both timestamps, rather than describing a cached response
  // from Apps Script as a new change to the original Google Sheet.
  function sourceTimeLabel(ms) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n < Date.UTC(2020, 0, 1) ||
        n > Date.now() + 86400000) return '';
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Madrid', day: 'numeric', month: 'short',
      hour: '2-digit', minute: '2-digit'
    }).format(new Date(n));
  }
  function updateSourceStatus() {
    const node = $('sourceStatus');
    if (!node) return;
    const week = data[offset];
    if (!week || !week.found) {
      node.hidden = true;
      return;
    }
    const edited = sourceTimeLabel(week.sourceModifiedAt);
    const scanned = sourceTimeLabel(week.sourceCheckedAt);
    node.hidden = false;
    node.textContent = (edited ? 'Sheet edited ' + edited :
      'Sheet edit time unavailable') +
      (scanned ? ' · Source checked ' + scanned : ' · Source check time unavailable') +
      ' (Madrid)';
    // Refresh triggers deliberately pause overnight. A delayed source scan
    // merits attention during school hours, not a false alarm at 02:00.
    const hour = Number(new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Madrid', hour: '2-digit', hourCycle: 'h23'
    }).format(new Date()));
    const age = Date.now() - Number(week.sourceCheckedAt);
    const late = scanned && age > 30 * 60000 && hour >= 7 && hour < 22;
    node.classList.toggle('warn', !!late);
    if (late) node.textContent += ' · Source sync delayed';
  }
  function updateSyncStatus() {
    const offline = !navigator.onLine;
    const outdated = isFresh && lastCheckedAt > 0 &&
      Date.now() - lastCheckedAt > 15 * 60000;
    const selected = data[offset];
    const scan = sourceTimeLabel(selected?.sourceCheckedAt);
    const schoolHour = Number(new Intl.DateTimeFormat('en-GB', {
      timeZone:'Europe/Madrid',hour:'2-digit',hourCycle:'h23'
    }).format(new Date()));
    const sourceLate = !!scan && Date.now()-Number(selected.sourceCheckedAt)>30*60000 &&
      schoolHour>=7 && schoolHour<22;
    const label = offline ? (data[0] ? 'Offline · saved timetable' : 'Offline')
      : loading ? 'Checking for timetable updates…'
      : requestError ? (data[0] ? 'Unable to update · saved timetable' : 'Unable to connect')
      : outdated ? 'Update overdue · ' + checkedLabel()
      : isFresh && sourceLate ? 'Source sync delayed · ' + scan
      : isFresh && scan ? 'Source checked ' + scan
      : isFresh ? 'Source check time unavailable' : (data[0] ? 'Saved copy · ' + checkedLabel() : 'Waiting for timetable…');
    $('syncStatus').textContent = label;
    $('syncBar').classList.toggle('warn', offline || requestError || !isFresh || outdated || sourceLate || !scan);
    $('refreshBtn').disabled = !!loading || offline;
    $('refreshBtn').setAttribute('aria-busy', String(!!loading && !offline));
    updateSourceStatus();
  }
  function fillTeachers(list) {
    const have = [...sel.options].slice(1).map(o => o.value).join('|');
    if (have === list.join('|')) return;
    const keep = sel.value;
    while (sel.options.length > 1) sel.remove(1);
    list.forEach(n => sel.add(new Option(n, n)));
    if (keep && list.includes(keep)) { sel.value = keep; return; }
    const saved = store.get('teacher');
    if (saved && list.includes(saved)) sel.value = saved;
  }

  function closedDayCard() {
    return '<p class="school-closed"><span>School closed — No lessons</span></p>';
  }
  function changeSummary(ch) {
    if (!ch.count) return '';
    if (ch.serverEvents) {
      const items = ch.serverEvents.map(e => {
        const c = e.current || e.previous;
        const dayName = (DAYS.find(d => d[0] === c.day) || [c.day, c.day])[1];
        const previous = e.previous, kind = e.kind;
        let detail = '';
        if (kind === 'Cancelled / to confirm') {
          detail = '<div>Previously confirmed. Please check with the coordinator before attending.</div>';
        } else if (kind === 'Confirmed again') {
          detail = '<div>Previously cancelled / to confirm.</div>';
        } else if (previous && kind === 'Changed') {
          detail = '<div>Previously: ' + esc(previous.day) + ' ' +
            esc(previous.start) + '–' + esc(previous.end) + ' · ' +
            esc(classPlace(previous)) + '</div>';
        }
        return '<li><b>' + esc(c.code) + '</b> · ' + esc(dayName) + ' ' +
          esc(c.start) + '–' + esc(c.end) + ' · ' + esc(classPlace(c)) +
          ' <b>' + esc(kind) + '</b>' + detail + '</li>';
      });
      return '<section class="change-summary" aria-label="Timetable changes">' +
        '<h2>' + ch.count + (ch.count === 1 ? ' timetable change' : ' timetable changes') +
        '</h2><p>Changes recorded this week. These alerts are available on any device; ' +
        'acknowledging them only affects this device.</p><ul>' + items.join('') +
        '</ul><button type="button" data-action="ack">Mark changes as seen</button></section>';
    }
    const lines = [];
    ch.marks.forEach((m, c) => {
      const target = classPlace(c);
      const dayName = (DAYS.find(d => d[0] === c.day) || [c.day, c.day])[1];
      const statusChange = m.kind === 'Cancelled / to confirm' || m.kind === 'Confirmed again';
      const label = m.kind === 'New' ? 'New' : statusChange ? m.kind : 'Changed';
      const details = statusChange
        ? '<div>' + (m.kind === 'Cancelled / to confirm'
          ? 'Previously confirmed. Please check with the coordinator before attending.'
          : 'Previously cancelled / to confirm.') +
          (m.was ? ' Other changes: ' + esc(m.was) + '.' : '') + '</div>'
        : (m.was ? '<div>Previously: ' + esc(m.was) + '</div>' : '');
      lines.push('<li><b>' + esc(c.code) + '</b> · ' + esc(dayName) + ' ' +
        esc(c.start) + '–' + esc(c.end) + ' · ' + esc(target) +
        ' <b>' + esc(label) + '</b>' + details + '</li>');
    });
    ch.removed.forEach(c => lines.push('<li><b>' + esc(c.code) + '</b> · ' + esc(c.day) + ' ' +
      esc(c.start) + ' · <b>Removed</b></li>'));
    return '<section class="change-summary" aria-label="Timetable changes">' +
      '<h2>' + ch.count + (ch.count === 1 ? ' timetable change' : ' timetable changes') + '</h2>' +
      '<p>These changes are compared with the timetable you last acknowledged.</p>' +
      '<ul>' + lines.join('') + '</ul><button type="button" data-action="ack">Mark changes as seen</button></section>';
  }
  // ---------- render ----------
  function render() {
    const res = data[offset];
    if (!res) return;
    if (typeof updateSyncStatus === 'function') updateSyncStatus(); else updateSourceStatus();
    if ($('sourceDetails')) $('sourceDetails').hidden = view !== 'checks';
    $('weeks').hidden = view === 'today';
    sel.hidden = view === 'rooms' || view === 'staff';
    $('roomPick').hidden = view !== 'rooms';
    $('weekDisplay').hidden = view !== 'week';
    document.querySelector('.wrap').classList.toggle('wide', view === 'staff' || (view === 'week' && weekMode === 'calendar'));
    document.querySelector('.wrap').classList.toggle('master-wrap', view === 'staff');
    syncWeekMode();
    if (view === 'staff') {
      $('calBtn').hidden = true;
      $('calPanel').hidden = true;
      return renderStaffWeek(res);
    }
    if (view === 'rooms' || view === 'checks') {
      $('calBtn').hidden = true;
      $('calPanel').hidden = true;
      if (view === 'checks') { sel.hidden = true; return renderChecks(res); }
      return renderRooms(res);
    }

    const me = sel.value;
    $('title').textContent = view === 'today' ? 'Home' : 'My week';
    $('calBtn').hidden = !me || !APP_URL;
    if (!me) $('calPanel').hidden = true;
    if (!me) { $('sub').textContent = ''; out.innerHTML = '<p class="status">Choose your name to see your classes.</p>'; return; }
    if (!res.found) return noTimetable(res);
    const mine = teacherLessons(res, me);
    view === 'today' ? renderToday(res, mine) : renderWeek(res, mine);
  }

  function noTimetable(res) {
    $('sub').textContent = '';
    out.innerHTML = '<p class="status"><strong>No timetable yet for the week of ' + esc(res.mondayLabel) +
      '.</strong>It appears here once the head of studies shares it.</p>';
  }

  // Match the source grid: day groups, rooms, and time rows. Preserve
  // occupied non-teaching blocks without pretending they are staff lessons.
  function masterWeekModel(res) {
    const time = value => /^\d{1,2}:\d{2}$/.test(String(value || '')) ? toMins(value) : NaN;
    const valid = c => DAYS.some(([day]) => day === c.day) &&
      !isSchoolClosedDay(res, c.day) && Number.isFinite(time(c.start)) &&
      Number.isFinite(time(c.end)) && time(c.start) >= 0 &&
      time(c.end) <= 1440 && time(c.end) > time(c.start);
    const lessons = (res.classes || []).filter(valid);
    const slots = (res.slots || []).map(time).filter(t => Number.isFinite(t) && t >= 0 && t < 1440);
    const starts = slots.concat(lessons.map(c => time(c.start)));
    const ends = slots.map(t => t + 30).concat(lessons.map(c => time(c.end)));
    const first = Math.max(0, Math.floor(Math.min(...(starts.length ? starts : [480])) / 30) * 30);
    const last = Math.min(1440, Math.ceil(Math.max(...(ends.length ? ends : [1080])) / 30) * 30);
    const roomKey = c => c.offsite ? 'offsite' : c.online ? 'online' : c.room ? 'room:' + c.room : 'other';
    const days = DAYS.map(([key, name]) => {
      const dayLessons = lessons.filter(c => c.day === key);
      const rooms = [...new Set([...(res.rooms?.[key] || []),
        ...dayLessons.filter(c => !c.offsite && !c.online && c.room).map(c => c.room)]
        .filter(Boolean).map(String))].sort((a,b) => a.localeCompare(b, 'en-GB', {numeric:true}));
      const lanes = rooms.map(room => ({key:'room:' + room, label:room}));
      const declared = res.teachingColumns?.[key] || [];
      if (declared.includes('offsite') || dayLessons.some(c => roomKey(c) === 'offsite'))
        lanes.push({key:'offsite', label:'Offsite'});
      if (declared.includes('online') || dayLessons.some(c => roomKey(c) === 'online'))
        lanes.push({key:'online', label:'Online'});
      if (dayLessons.some(c => roomKey(c) === 'other')) lanes.push({key:'other', label:'Other'});
      if (!lanes.length) lanes.push({key:'other', label:'—'});
      return {key, name, lanes:lanes.map(lane => ({...lane,
        lessons:byStart(dayLessons.filter(c => roomKey(c) === lane.key))}))};
    });
    return {first, last, days, lessons};
  }

  // Keep the original fill and choose a readable black/white foreground.
  function masterColours(colour) {
    const bg = /^#[0-9a-f]{6}$/i.test(colour || '') ? colour : '#e1e5eb';
    const rgb = [1,3,5].map(i => parseInt(bg.slice(i,i+2),16) / 255)
      .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
    return {bg, fg:rgb[0]*.2126 + rgb[1]*.7152 + rgb[2]*.0722 > .179 ? '#000000' : '#ffffff'};
  }

  // Conflicting blocks in the same room must remain visible, not overwrite one another.
  function masterArrange(lessons) {
    const arranged = [];
    let group = [], ends = [], groupEnd = -1;
    const finish = () => {
      group.forEach(item => arranged.push({...item, count:ends.length}));
      group = []; ends = []; groupEnd = -1;
    };
    byStart(lessons).forEach(c => {
      const start = toMins(c.start), end = toMins(c.end);
      if (group.length && start >= groupEnd) finish();
      let lane = ends.findIndex(t => t <= start);
      if (lane < 0) lane = ends.length;
      ends[lane] = end;
      group.push({c, lane});
      groupEnd = Math.max(groupEnd, end);
    });
    finish();
    return arranged;
  }

  function masterEvent(item, day, date, first, rowHeight=32) {
    const {c, lane, count} = item;
    const {bg, fg} = masterColours(c.colour);
    const uncertain = isUncertain(c);
    const occupied = c.ignored && !c.activity;
    const code = occupied ? 'Occupied' : c.code || c.activity || 'Lesson';
    const teacher = c.teacher || (c.activity ? String(c.activity) :
      uncertain && c.previousTeacher ? c.previousTeacher + ' (previous assignment only)' :
      occupied ? '' : 'Unassigned');
    const location = [c.offsite ? 'Offsite' : c.room ? 'Room ' + c.room : '', c.online ? 'Online' : '']
      .filter(Boolean).join(' · ');
    const when = day + ' ' + date + ' · ' + c.start + '–' + c.end;
    const place = [teacher, location].filter(Boolean).join(' · ');
    const detail = [code, when, place, uncertain ? 'Cancelled / to confirm' : ''].filter(Boolean).join(' · ');
    const top = (toMins(c.start) - first) * rowHeight/30;
    const height = (toMins(c.end) - toMins(c.start)) * rowHeight/30;
    return '<button type="button" class="master-event' + (uncertain ? ' uncertain' : '') +
      '" style="--block-bg:' + bg + ';--block-fg:' + fg + ';top:' + top + 'px;height:' + height +
      'px;left:' + lane/count*100 + '%;width:' + 100/count + '%" aria-label="' + esc(detail) +
      '" title="' + esc(detail) + '" data-code="' + esc(code) + '" data-when="' + esc(when) +
      '" data-place="' + esc(place) + '" data-status="' + (uncertain ? 'uncertain' : 'confirmed') +
      '"><strong>' + esc(code) + '</strong>' +
      (teacher ? '<small>' + esc(teacher) + '</small>' : '') +
      (uncertain ? '<small>To confirm</small>' : '') + '</button>';
  }

  function masterMode() {
    if (masterModeChoice !== 'auto') return masterModeChoice;
    if (store.get('layoutMode') === 'desktop') return 'week';
    return store.get('layoutMode') === 'mobile' ||
      (typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 700px)').matches) ? 'day' : 'week';
  }
  function defaultMasterDay(res) {
    const today = new Date();
    const i = DAYS.findIndex((_,j)=>dayDate(res,j).toDateString()===today.toDateString());
    return i<0?'MON':DAYS[i][0];
  }
  function masterAgenda(res, key) {
    const d = DAYS.find(([day])=>day===key);
    if (!d) return '';
    if (isSchoolClosedDay(res,key)) return '<p>School closed — no lessons.</p>';
    const list = byStart(masterWeekModel(res).lessons.filter(c=>c.day===key));
    if (!list.length) return '<p>No lessons scheduled.</p>';
    return '<div class="master-agenda-scroll" tabindex="0" role="region" aria-label="Daily lessons table"><table class="master-agenda-table"><caption>'+esc(d[1])+' · '+esc(dayDate(res,DAYS.indexOf(d)).getDate())+'</caption>'+
      '<thead><tr><th scope="col">Time</th><th scope="col">Class</th><th scope="col">Teacher</th><th scope="col">Location</th><th scope="col">Status</th></tr></thead><tbody>'+
      list.map(c=>{
        const occupied=c.ignored&&!c.activity;
        const teacher=occupied?'—':c.teacher||c.activity||(isUncertain(c)&&c.previousTeacher?c.previousTeacher+' (previous)':'Unassigned');
        return '<tr><td>'+esc(c.start+'–'+c.end)+'</td><th scope="row">'+esc(occupied?'Occupied':c.code||'Lesson')+'</th><td>'+esc(teacher)+'</td><td>'+
          esc(c.offsite?'Offsite':c.online?'Online':c.room?'Room '+c.room:'Other')+'</td><td>'+esc(isUncertain(c)?'To confirm':'Confirmed')+'</td></tr>';
      }).join('')+'</tbody></table></div>';
  }
  function selectMasterDay(res,key) {
    if (!DAYS.some(([d])=>d===key)) return;
    masterDay=key;
    out.querySelectorAll('[data-master-day]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.masterDay===key)));
    const label=out.querySelector('#masterVisibleDay');
    if(label) label.textContent=DAYS.find(([d])=>d===key)[1];
    const agenda=out.querySelector('#masterAgenda');
    if(agenda) agenda.innerHTML=masterAgenda(res,key);
  }
  function scrollMasterDay(key) {
    const scroller=out.querySelector('.master-scroll');
    const heading=out.querySelector('.master-day[data-day="'+key+'"]');
    if(scroller&&heading) scroller.scrollLeft=Math.max(0,heading.offsetLeft-52);
  }
  function renderStaffWeek(res) {
    $('title').textContent = 'Master';
    if (!res.found) return noTimetable(res);
    const {first,last,days}=masterWeekModel(res);
    const mode=masterMode();
    const density=masterDensity==='auto'?(mode==='day'?'comfortable':'compact'):masterDensity;
    const rowHeight=density==='compact'?32:52;
    const laneWidth=density==='compact'?92:132;
    const weekKey=String(res.mondayIso||res.mondayLabel);
    if(masterWeekKey!==weekKey||!masterDay) {
      masterWeekKey=weekKey; masterDay=defaultMasterDay(res);
    }
    const visible=mode==='day'?days.filter(d=>d.key===masterDay):days;
    const key=[weekKey,mode,density,mode==='day'?masterDay:''].join('|');
    const previous=out.querySelector('.master-scroll');
    const same=previous&&masterRenderKey===key;
    const left=same?previous.scrollLeft:0,top=same?previous.scrollTop:0;
    const agendaOpen=out.querySelector('.master-agenda')?.open===true;
    const height=(last-first)*rowHeight/30;
    $('sub').textContent='Week of '+res.mondayLabel;
    const cols=visible.reduce((sum,d)=>sum+d.lanes.length,0);
    const buttons=(values,attr,active)=>values.map(([value,name])=>'<button type="button" data-master-'+attr+'="'+value+'" aria-pressed="'+(value===active)+'">'+name+'</button>').join('');
    const dayButtons=days.map(d=>[d.key,d.name.slice(0,3)+' '+dayDate(res,days.indexOf(d)).getDate()]);
    let grid='<div class="master-corner" style="grid-column:1">Time</div>';
    let col=2;
    visible.forEach(d=>{
      const date=dayDate(res,days.indexOf(d)).getDate(),closed=isSchoolClosedDay(res,d.key);
      grid+='<div class="master-day" data-day="'+d.key+'" style="grid-row:1;grid-column:'+col+' / span '+d.lanes.length+'"><span class="master-day-label">'+d.name+' '+date+(closed?' · School closed':'')+'</span></div>';
      d.lanes.forEach((l,j)=>{
        const edge=j===d.lanes.length-1?' master-day-end':'';
        grid+='<div class="master-room'+edge+'" style="grid-row:2;grid-column:'+col+'" aria-label="'+esc(d.name+' '+(l.key.startsWith('room:')?'Room ':'')+l.label)+'">'+esc(l.label)+'</div>'+
          '<div class="master-lane'+edge+(closed?' master-closed':'')+'" style="grid-row:3;grid-column:'+col+';height:'+height+'px">'+
          (closed?'':masterArrange(l.lessons).map(item=>masterEvent(item,d.name,date,first,rowHeight)).join(''))+'</div>';
        col++;
      });
    });
    let ticks='';
    for(let t=first;t<last;t+=30)ticks+='<span class="master-tick" style="top:'+(t-first)*rowHeight/30+'px">'+esc(fmtTime(t))+'</span>';
    grid+='<div class="master-hours" style="grid-row:3;grid-column:1;height:'+height+'px">'+ticks+'</div>';
    out.innerHTML='<div class="master-toolbar"><div class="master-options"><div class="master-choice" role="group" aria-label="Master view">'+buttons([['day','Single day'],['week','Full week']],'mode',mode)+'</div>'+
      '<div class="master-choice" role="group" aria-label="Grid density">'+buttons([['compact','Compact'],['comfortable','Comfortable']],'density',density)+'</div></div>'+
      '<div class="master-jump" role="group" aria-label="Choose weekday">'+buttons(dayButtons,'day',masterDay)+'</div><p class="master-context">Viewing <strong id="masterVisibleDay">'+esc(DAYS.find(([d])=>d===masterDay)[1])+'</strong> · Dashed blocks need confirmation.</p></div>'+
      '<details class="master-agenda"'+(agendaOpen?' open':'')+'><summary>Lesson list</summary><div id="masterAgenda">'+masterAgenda(res,masterDay)+'</div></details>'+
      '<div class="master-scroll '+density+'" tabindex="0" role="region" aria-label="Master timetable by day, room and time">'+
      '<div class="master-grid" style="--row-height:'+rowHeight+'px;grid-template-columns:52px repeat('+cols+', minmax('+laneWidth+'px, 1fr))">'+grid+'</div></div>'+
      '<p class="calendar-intro">Scroll across rooms. Select a lesson for its full details.</p>';
    masterRenderKey=key;
    const current=out.querySelector('.master-scroll');
    if(current) {
      current.scrollLeft=left; current.scrollTop=top;
      if(mode==='week'&&!same)scrollMasterDay(masterDay);
      if(mode==='week'&&typeof current.addEventListener==='function')current.addEventListener('scroll',()=>{
        const headings=Array.from(current.querySelectorAll('.master-day'));
        const pos=current.scrollLeft+52;
        const heading=headings.filter(el=>el.offsetLeft<=pos+4).pop()||headings[0];
        if(heading&&heading.dataset.day!==masterDay)selectMasterDay(res,heading.dataset.day);
      },{passive:true});
    }
  }

  function renderWeek(res, mine) {
    const confirmed = mine.filter(c => !isUncertain(c));
    const uncertain = mine.length - confirmed.length;
    const mins = confirmed.reduce((s, c) => s + toMins(c.end) - toMins(c.start), 0);
    $('sub').textContent = mine.length ?
      confirmed.length + ' confirmed lessons · ' + fmtHours(mins) + ' teaching' +
      (uncertain ? ' · ' + uncertain + ' cancelled/to confirm' : '') :
      'No scheduled lessons this week';
    const today = new Date().toDateString();
    const ch = changesFor(res, sel.value, mine);
    if (weekMode === 'calendar') {
      out.innerHTML = changeSummary(ch) + renderWeekCalendar(res, mine, ch);
      return;
    }
    // The current lesson remains visible until its actual end. When nothing
    // is in progress, show only the next *confirmed* future lesson.
    let upcoming = '';
    if (typeof offset !== 'undefined' && offset === 0) {
      const active = teachingHighlight(res, confirmed, new Date());
      if (active) {
        const lesson = active.lesson;
        const when = active.kind === 'now' ? 'Until ' + esc(lesson.end) :
          esc(active.dayName) + ' ' + esc(lesson.start) + '–' + esc(lesson.end);
        upcoming = '<p class="next-lesson"><span>' +
          (active.kind === 'now' ? 'Teaching now' : 'Up next') +
          '</span><strong>' + esc(lesson.code) + '</strong> · ' + when +
          ' · ' + esc(classPlace(lesson)) + '</p>';
      }
    }
    out.innerHTML = upcoming + changeSummary(ch) +
      DAYS.map(([key, name], i) => {
        const d = dayDate(res, i);
        const list = byStart(mine.filter(c => c.day === key).concat(ch.removed.filter(p => p.day === key)
          .map(p => Object.assign({ removed: true }, p))));
        return '<section class="day' + (d.toDateString() === today ? ' is-today' : '') + '">' +
          '<h2>' + name + ' ' + d.getDate() + '</h2>' +
          (isSchoolClosedDay(res, key) ? closedDayCard() :
            list.length ? list.map(c => row(c, '', ch.marks.get(c))).join('') :
            '<p class="empty">No classes</p>') + '</section>';
      }).join('');
  }


  // A five-column, vertically timed week. Lesson positions are calculated from
  // the actual class times, not pre-set timetable periods.
  function renderWeekCalendar(res, mine, changes) {
    if (!mine.length && !(res.holidayDays || []).length)
      return '<p class="status">No lessons scheduled this week.</p>';
    const first = Math.max(0, Math.floor(Math.min(8 * 60, ...mine.map(c => toMins(c.start))) / 30) * 30);
    const last = Math.min(24 * 60, Math.ceil(Math.max(18 * 60, ...mine.map(c => toMins(c.end))) / 30) * 30);
    const pxPerMin = 1.05, totalHeight = (last - first) * pxPerMin;
    const today = new Date().toDateString();
    const headings = DAYS.map(([key, name], i) => {
      const date = dayDate(res, i);
      return '<div class="cal-heading' + (date.toDateString() === today ? ' is-today' : '') +
        (isSchoolClosedDay(res, key) ? ' is-closed' : '') +
        '"><strong>' + name.slice(0, 3) + ' ' + date.getDate() + '</strong>' +
        '<small>' + (isSchoolClosedDay(res, key) ? 'Closed' :
          date.toDateString() === today ? 'Today' : name) + '</small></div>';
    }).join('');
    const ticks = [];
    for (let mins = first; mins <= last; mins += 60) {
      ticks.push('<span class="cal-hour" style="top:' + Math.round((mins - first) * pxPerMin) + 'px">' +
        esc(fmtTime(mins)) + '</span>');
    }
    const columns = DAYS.map(([key], i) => {
      const lessons = byStart(mine.filter(c => c.day === key));
      const groups = [];
      let group = [], groupEnd = -1;
      const finishGroup = () => {
        if (!group.length) return;
        const ends = [], arranged = [];
        group.forEach(c => {
          const begin = toMins(c.start);
          let lane = ends.findIndex(end => end <= begin);
          if (lane < 0) lane = ends.length;
          ends[lane] = toMins(c.end);
          arranged.push({ c, lane });
        });
        arranged.forEach(item => { item.count = ends.length; });
        groups.push(...arranged);
        group = [];
        groupEnd = -1;
      };
      lessons.forEach(c => {
        if (group.length && toMins(c.start) >= groupEnd) finishGroup();
        group.push(c);
        groupEnd = Math.max(groupEnd, toMins(c.end));
      });
      finishGroup();
      const events = groups.map(({ c, lane, count }) => {
        const start = toMins(c.start), end = toMins(c.end);
        const top = Math.round((start - first) * pxPerMin) + 2;
        const height = Math.max(19, Math.round((end - start) * pxPerMin) - 4);
        const left = (lane / count) * 100, width = 100 / count;
        const place = classPlace(c);
        const mark = changes.marks.get(c);
        const altered = mark ? ' changed' : '';
        const uncertain = isUncertain(c);
        const past = dayDate(res, i).getTime() < new Date().setHours(0, 0, 0, 0) ||
          (dayDate(res, i).toDateString() === today &&
            end <= new Date().getHours() * 60 + new Date().getMinutes());
        const detail = [c.code, c.start + '–' + c.end, place,
          uncertain ? 'Cancelled / to confirm' : '', mark?.kind].filter(Boolean).join(' · ');
        return '<button type="button" class="cal-event' + (past ? ' past' : '') +
          (uncertain ? ' uncertain' : '') + altered +
          '" aria-label="' + esc(detail) + '" title="' + esc(detail) +
          '" data-code="' + esc(c.code) + '" data-when="' +
          esc(DAYS[i][1] + ' ' + dayDate(res, i).getDate() + ' · ' + c.start + '–' + c.end) +
          '" data-place="' + esc(place) + '" data-status="' +
          (uncertain ? 'uncertain' : 'confirmed') +
          '" style="--c:' + (c.colour || 'var(--mine)') + ';top:' + top + 'px;height:' + height +
          'px;left:calc(' + left + '% + 4px);width:calc(' + width + '% - 8px)">' +
          '<strong>' + esc(c.code) + '</strong><span class="cal-when">' +
          esc(c.start) + '–' + esc(c.end) + '</span>' +
          '<span class="cal-place">' + esc(place) +
          (uncertain ? ' · To check' : '') + (mark ? ' · ' + esc(mark.kind) : '') +
          '</span></button>';
      }).join('');
      return '<div class="cal-lane' + (dayDate(res, i).toDateString() === today ? ' is-today' : '') +
        (isSchoolClosedDay(res, key) ? ' is-closed' : '') +
        '" style="height:' + totalHeight + 'px">' +
        (isSchoolClosedDay(res, key) ? '<span class="cal-closed">School closed</span>' :
          events || '<span class="cal-empty">No lessons</span>') + '</div>';
    }).join('');
    return '<div class="calendar-intro">Lessons are positioned by time; blank spaces are free periods.</div>' +
      '<div class="calendar-scroll" tabindex="0" role="region" aria-label="Five-day timetable, horizontally scrollable">' +
      '<div class="calendar-grid"><div class="cal-corner" aria-hidden="true"></div>' +
      headings + '<div class="cal-hours" style="height:' + totalHeight + 'px">' + ticks.join('') +
      '</div>' + columns + '</div></div>' +
      '<p class="cal-hint">Swipe sideways to see all five days. Tap a class for its full details.</p>';
  }

  function durationText(minutes) {
    if (minutes <= 0) return 'now';
    const hours = Math.floor(minutes / 60), mins = minutes % 60;
    return (hours ? hours + 'h' : '') + (mins ? (hours ? ' ' : '') + mins + 'm' : '');
  }
  // The home screen needs to find confirmed teaching across both published
  // weeks, including weekends and holidays. It never uses tentative blocks.
  function homeTeachingPlan(firstWeek, followingWeek, teacher, now) {
    const classes = [];
    [firstWeek, followingWeek].forEach(week => {
      if (!week || !week.found || !week.mondayIso ||
          !Array.isArray(week.classes)) return;
      teacherLessons(week, teacher).forEach(c => {
        if (isUncertain(c) || isSchoolClosedDay(week, c.day)) return;
        const dayIndex = DAYS.findIndex(([day]) => day === c.day);
        if (dayIndex < 0) return;
        const start = dayDate(week, dayIndex);
        const end = dayDate(week, dayIndex);
        const [h1, m1] = String(c.start || '').split(':').map(Number);
        const [h2, m2] = String(c.end || '').split(':').map(Number);
        if (![h1, m1, h2, m2].every(Number.isFinite)) return;
        start.setHours(h1, m1, 0, 0);
        end.setHours(h2, m2, 0, 0);
        if (end <= start) return;
        if (end.getTime() <= now.getTime()) return;
        classes.push({lesson:c, dayName:DAYS[dayIndex][1],
          start:start.getTime(), end:end.getTime()});
      });
    });
    classes.sort((a,b) => a.start-b.start || a.end-b.end);
    const current = classes.find(c => c.start <= now.getTime()) || null;
    const next = classes.find(c => c.start > now.getTime()) || null;
    return {current, next};
  }

  function renderToday(res, mine) {
    const now = new Date();
    const me = sel.value;
    const dayIndex = now.getDay() - 1;
    const today = dayIndex >= 0 && dayIndex < 5 ? DAYS[dayIndex] : null;
    const closed = today && isSchoolClosedDay(res, today[0]);
    const list = today && !closed ? byStart(mine.filter(c => c.day === today[0])) : [];
    const confirmed = list.filter(c => !isUncertain(c));
    const uncertainCount = list.length - confirmed.length;
    const nowM = now.getHours()*60+now.getMinutes();
    const plan = homeTeachingPlan(res, data[1], me, now);
    const ch = changesFor(res, me, mine);
    const dayLabel = today ? today[1] + ' ' + now.getDate() : 'Weekend';
    $('sub').textContent = dayLabel +
      (closed ? ' · School closed' : confirmed.length ?
        ' · ' + confirmed.length + (confirmed.length === 1 ?
          ' confirmed lesson' : ' confirmed lessons') : ' · No confirmed classes today');

    let status = '';
    if (closed) {
      status = '<p class="home-idle">School closed — No lessons today</p>';
    } else if (plan.current) {
      const c = plan.current.lesson;
      status = '<section class="home-primary" aria-label="Teaching now">' +
        '<span class="eyebrow">Teaching now</span><h2>' + esc(c.code) + '</h2>' +
        '<p><strong>' + esc(c.start) + '–' + esc(c.end) + '</strong> · ' +
        esc(classPlace(c)) + '</p>' +
        '<p>Ends in ' + durationText(Math.ceil((plan.current.end-now.getTime())/60000)) +
        '</p></section>';
    }

    let upcoming = '<section class="home-next" aria-label="Next confirmed lesson">' +
      '<span class="eyebrow">Up next</span>';
    if (plan.next) {
      const n = plan.next, c = n.lesson;
      const date = new Date(n.start);
      upcoming += '<div><strong>' + esc(c.code) + '</strong>' +
        '<span>' + esc(n.dayName) + ' ' + date.getDate() + ' · ' +
        esc(c.start) + '–' + esc(c.end) + ' · ' +
        esc(classPlace(c)) + '</span></div>';
    } else {
      upcoming += '<p>No further confirmed lessons in the available timetables.</p>';
    }
    upcoming += '</section>';

    let changes;
    if (!isFresh || requestError || !navigator.onLine) {
      changes = '<section class="home-changes" aria-label="Timetable changes">' +
        '<h2>Timetable changes</h2><p>Changes not checked — showing saved timetable.</p></section>';
    } else if (ch.count) {
      changes = changeSummary(ch);
    } else {
      // The refresh timestamp already confirms a successful check. Avoid a
      // repetitive all-clear section on every visit.
      changes = '';
    }

    const uncertainty = uncertainCount ?
      '<p class="uncertain-note">' + uncertainCount +
      (uncertainCount === 1 ? ' lesson needs' : ' lessons need') +
      ' confirmation. Check the coordinator before attending.</p>' : '';
    const lessons = closed ? '' : list.length ?
      '<section class="day" aria-label="Today’s lessons"><h2>Today’s lessons</h2>' +
      list.map(c => {
        const s=toMins(c.start), e=toMins(c.end);
        const state = isUncertain(c) ? '' :
          e <= nowM ? 'past' : s <= nowM ? 'now' : '';
        return row(c, state, ch.marks.get(c));
      }).join('') + '</section>' : '';
    const overview = confirmed.length ?
      '<details class="home-overview"><summary>Today’s teaching overview and breaks</summary>' +
      renderDayOverview(confirmed,nowM)+'</details>' : '';

    out.innerHTML = '<div class="home-dashboard">' +
      status + upcoming + changes + uncertainty + lessons + overview + '</div>';
  }

  function renderDayOverview(list, nowM) {
    if (!list.length) return '';
    const sorted = byStart(list);
    const first = Math.min(...sorted.map(c => toMins(c.start)));
    const last = Math.max(...sorted.map(c => toMins(c.end)));
    const total = sorted.reduce((n, c) => n + Math.max(0, toMins(c.end) - toMins(c.start)), 0);
    const current = sorted.find(c => toMins(c.start) <= nowM && toMins(c.end) > nowM);
    const next = sorted.find(c => toMins(c.start) > nowM);
    const gaps = [];
    let latestEnd = toMins(sorted[0].end);
    sorted.slice(1).forEach(c => {
      const start = toMins(c.start), end = toMins(c.end);
      if (start > latestEnd) gaps.push({ start: latestEnd, end: start });
      latestEnd = Math.max(latestEnd, end);
    });
    const facts = [
      ['First lesson', fmtTime(first)],
      ['Finish', fmtTime(last)],
      ['Teaching', fmtHours(total)]
    ];
    return '<section class="day-overview" aria-label="Daily teaching overview">' +
      '<h2>Your day at a glance</h2>' +
      '<div class="day-facts">' + facts.map(([label, value]) =>
        '<div class="day-fact"><span>' + label + '</span><strong>' + esc(value) +
        '</strong></div>').join('') + '</div>' +
      '<div class="day-places"><p><span>Current classroom</span><strong>' +
        esc(current ? classPlace(current) : 'Not teaching now') +
        '</strong></p><p><span>Next classroom</span><strong>' +
        esc(next ? classPlace(next) : 'No more lessons') +
        '</strong></p></div>' +
      '<h3>Free periods between classes</h3>' +
      (gaps.length ? '<ul class="day-gaps">' + gaps.map(g =>
        '<li>' + fmtTime(g.start) + '–' + fmtTime(g.end) + ' · ' +
        durationText(g.end - g.start) + '</li>').join('') + '</ul>' :
        '<p class="no-gaps">No free periods between scheduled lessons.</p>') +
      '</section>';
  }

  function renderChecks(res) {
    $('title').textContent = 'Checks';
    $('sub').textContent = 'Week of ' + res.mondayLabel;
    if (!res.validation) {
      out.innerHTML = '<section class="check-summary"><h2>Checks not yet available</h2>' +
        '<p>Checks are not available for this timetable yet. Refresh or contact the coordinator.</p>' +
        '</section>';
      return;
    }
    const {stats, rawChecks, checks, errors, warnings, total, green} = validationSummary(res);
    const closedNames = DAYS.filter(([day]) => (res.holidayDays || []).includes(day))
      .map(([,name]) => name);
    const closureNotice = closedNames.length ?
      '<div class="school-closed"><strong>School closure: ' + esc(closedNames.join(', ')) +
      '</strong><span>Lessons on marked days are excluded from schedules, totals, ' +
      'free-room availability and calendar exports. Source sheet entries remain unchanged.</span></div>' : '';
    const headline = errors ? 'Problems need attention' :
      warnings ? 'Review recommended' : 'No other issues detected';
    const numbers = [
      ['Errors', errors],
      ['Warnings', warnings],
      ['Class blocks', stats.total || 0]
    ];
    let html = closureNotice + '<section class="check-summary"><h2>' + headline + '</h2>' +
      '<p>Automated checks for the selected week. Review warnings against the original spreadsheet.</p>' +
      '<div class="check-numbers">' + numbers.map(([label, number]) =>
        '<div><strong>' + number + '</strong><span>' + label + '</span></div>').join('') +
      '</div><p>' + (stats.teachers || 0) + ' assigned teachers · ' +
      (stats.unassigned || 0) + ' unmapped class blocks · ' +
      (stats.offsite || 0) + ' offsite blocks · ' +
      (stats.uncertain || 0) + ' cancelled/to-confirm blocks</p></section>';
    if (green.length) {
      html += '<details class="check-uncertain"><summary>' +
        green.length + (green.length === 1 ? ' lesson' : ' lessons') +
        ' — Cancelled / to confirm · View details</summary>' +
        '<p>These blocks are pale green in the original timetable. The colour alone ' +
        'cannot distinguish cancellation from awaiting confirmation. They are excluded ' +
        'from confirmed teaching hours, and rooms remain provisionally occupied.</p>' +
        '<ul>' + green.map(c => {
          const dayName = (DAYS.find(d => d[0] === c.day) || [c.day, c.day])[1];
          return '<li><strong>' + esc(c.code || '(no label)') +
            '</strong><span>' + esc(dayName) + ' · ' + esc(c.start) +
            '–' + esc(c.end) + ' · ' + esc(classPlace(c)) + '</span></li>';
        }).join('') + '</ul></details>';
    }
    if (checks.length) {
      html += '<section class="check-issues"><h2>Items to check</h2>' +
        checks.map(issue => {
          const severity = issue.severity === 'error' ? 'error' : 'warning';
          const when = [issue.day, issue.time, issue.room && issue.room !== 'Offsite' ?
            'Room ' + issue.room : issue.room].filter(Boolean).join(' · ');
          return '<article class="check-item ' + severity + '"><strong>' +
            (severity === 'error' ? 'Error' : 'Warning') + '</strong><p>' +
            esc(issue.message || '') + '</p>' + (when ? '<small>' + esc(when) + '</small>' : '') +
            '</article>';
        }).join('') + '</section>';
    } else {
      html += '<p class="no-gaps" style="margin-top:16px">No other validation issues for this week.</p>';
    }
    if (total > rawChecks.length) {
      html += '<p class="check-note">Showing the first ' + checks.length +
        ' other issues out of ' + total + '.</p>';
    }
    html += '<p class="check-note">These checks do not prove that every class is correct. ' +
      'In particular, unfamiliar labels and unusual spreadsheet layouts may need manual review. ' +
      'Fix the source Google Sheet; this screen is read-only.</p>';
    out.innerHTML = html;
  }

  function resetRoomPickers(preserve) {
    const res = data[offset];
    if (!res || !res.found || !Array.isArray(res.slots) || !res.slots.length) return;
    const priorDay = preserve ? $('rDay').value : null;
    const priorTime = preserve ? $('rTime').value : null;
    const now = new Date(), idx = now.getDay() - 1;
    const isToday = offset === 0 && idx >= 0 && idx <= 4;
    const dayDefault = isToday ? DAYS[idx][0] : 'MON';
    const dayChoice = priorDay && DAYS.some(([k]) => k === priorDay) ? priorDay : dayDefault;
    $('rDay').innerHTML = DAYS.map(([k, n], i) =>
      '<option value="' + k + '"' + (k === dayChoice ? ' selected' : '') + '>' +
      n + ' ' + dayDate(res, i).getDate() + '</option>').join('');
    const nowM = now.getHours() * 60 + now.getMinutes();
    const slot = priorTime && res.slots.includes(priorTime) ? priorTime :
      ((isToday && res.slots.filter(t => toMins(t) <= nowM).pop()) || res.slots[0]);
    $('rTime').innerHTML = res.slots.map(t =>
      '<option' + (t === slot ? ' selected' : '') + '>' + t + '</option>').join('');
  }

  function renderRooms(res) {
    $('title').textContent = 'Free rooms';
    if (!res.found) return noTimetable(res);
    if (!$('rDay').options.length) resetRoomPickers(false);
    if (!res.slots || !res.slots.length) {
      out.innerHTML = '<p class="status">No time slots available for this week.</p>'; return;
    }
    const day = $('rDay').value, t = toMins($('rTime').value);
    if (isSchoolClosedDay(res, day)) {
      $('sub').textContent = 'School closed';
      out.innerHTML = closedDayCard() +
        '<p class="check-note">Room availability is not offered for school closure days.</p>';
      return;
    }
    const duration = Number($('rDuration').value) || 30;
    const end = t + duration;
    const close = toMins(res.slots[res.slots.length - 1]) + 30;
    const rooms = [...new Set(res.rooms?.[day] || [])];
    // Keep uncertain blocks unavailable: a pending class may still need the room.
    const used = res.classes.filter(c => c.day === day && !c.offsite && !c.online);
    const free = rooms.map(r => {
      const inRoom = used.filter(c => c.room === r);
      // A room is usable only when every minute of the chosen interval is free.
      if (end > close || inRoom.some(c => toMins(c.start) < end && toMins(c.end) > t)) return null;
      const next = inRoom.map(c => toMins(c.start)).filter(s => s >= end).sort((a, b) => a - b)[0];
      return { room: r, until: next === undefined ? close : next, allDay: next === undefined };
    }).filter(Boolean).sort((a, b) => b.until - a.until ||
      String(a.room).localeCompare(String(b.room), undefined, { numeric: true }));
    $('sub').textContent = free.length + ' of ' + rooms.length + ' rooms free for ' + duration + ' minutes';
    const intro = '<p class="room-help">Available from ' + esc($('rTime').value) + ' to ' +
      esc(fmtTime(end)) + ' · ' + esc($('rDay').selectedOptions[0]?.textContent || day) + '</p>';
    const uncertainRooms = used.some(c => isUncertain(c) && toMins(c.start) < end && toMins(c.end) > t);
    out.innerHTML = intro +
      (uncertainRooms ? '<p class="uncertain-note">Rooms with cancelled / to-confirm blocks are not listed as free until their status is resolved.</p>' : '') +
      (free.length
      ? '<section class="day">' + free.map(f =>
          '<div class="room"><b>Room ' + esc(f.room) + '</b><span>' +
          (f.allDay ? 'Free until closing' : 'Free until ' + fmtTime(f.until)) +
          ' · ' + fmtHours(f.until - t) + '</span></div>').join('') + '</section>'
      : '<p class="status">No rooms are available for the full ' + duration +
        ' minutes. Try another start time or a shorter duration.</p>');
  }

  function row(c, state, mark) {
    let tag = state === 'now' ? '<span class="tag">Now</span>' : state === 'next' ? '<span class="tag">Next</span>' : '';
    if (c.removed) tag = '<span class="tag chg">Removed</span>';
    else if (mark && mark.kind !== 'Cancelled / to confirm')
      tag += '<span class="tag chg">' + esc(mark.kind) + '</span>';
    if (!c.removed && isUncertain(c)) tag += '<span class="tag uncertain">Cancelled / to confirm</span>';
    const place = esc(classPlace(c));
    const meta = [place, mark && mark.was ? esc(mark.was) : ''].filter(Boolean).join(' · ');
    const cls = 'cls' + (state === 'past' ? ' past' : state === 'now' ? ' now' : state === 'next' ? ' next' : '') +
      (c.removed ? ' removed' : '') + (isUncertain(c) ? ' uncertain' : '');
    return '<div class="' + cls + '"><div class="time">' + c.start + '<span>' + c.end + '</span></div>' +
      '<div class="body" style="--c:' + (c.colour || 'var(--line)') + '"><div class="code">' + esc(c.code) + tag + '</div>' +
      '<div class="meta">' + meta + '</div></div></div>';
  }
