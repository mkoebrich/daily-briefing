/* Briefing – endliches Tagesbriefing. Vanilla JS, keine Abhängigkeiten. */
(function () {
  'use strict';

  var APP_VERSION = '1.4.0';
  var BUDGET_MS = 30 * 60 * 1000;
  var STATE_KEY = 'briefing.state.v1';
  var CONTENT_KEY = 'briefing.content.v1';
  var ARCHIVE_DAYS = 5;
  var REFRESH_MS = 60 * 60 * 1000;

  var AREAS = [
    { id: 'allgemein', name: 'Allgemeine Nachrichten' },
    { id: 'berlin', name: 'Berlin' },
    { id: 'ai', name: 'AI' },
    { id: 'kultur', name: 'Kultur' },
    { id: 'musik', name: 'Musik' }
  ];
  var PERSPECTIVES = ['Links', 'Mitte', 'Rechts', 'Fachlich', 'International'];
  var selected = {}; /* gewählte Perspektive je Thema, bleibt beim Neuzeichnen erhalten */
  var THEME_KEY = 'briefing.theme';
  var PREFS_KEY = 'briefing.prefs.v1';
  var MAX_VOTES = 300;
  var BG_LABEL = { analyse: 'Lesenswerte Analyse', essay: 'Essay' };

  var $ = function (id) { return document.getElementById(id); };
  var els = {
    date: $('date'), reset: $('reset'), timer: document.querySelector('.timer'),
    top: $('top'), gear: $('gear'), chips: $('chips'), settings: $('settings'), setClose: $('set-close'),
    theme: $('theme'), ver: $('ver'), gen: $('gen'), prefsList: $('prefs-list'),
    clock: $('clock'), bar: $('bar'), barwrap: $('barwrap'), note: $('note'),
    nav: $('nav'), status: $('status'), content: $('content'), done: $('done')
  };

  var view = 'today';
  var prevView = 'today';
  var filter = null;
  var content = { topics: [], generated: null };
  var state = loadState();
  var prefs = loadPrefs();
  var tickTimer = null;
  var lastTick = null;
  var lastFetch = 0;

  /* ---------- Hilfen ---------- */
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function todayStr(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function fmtClock(sec) { return pad(Math.floor(sec / 60)) + ':' + pad(sec % 60); }
  function fmtDate(iso) {
    var p = iso.split('-');
    var d = new Date(+p[0], +p[1] - 1, +p[2]);
    return d.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function safeUrl(u) {
    try {
      var x = new URL(u);
      return (x.protocol === 'https:' || x.protocol === 'http:') ? x.href : null;
    } catch (e) { return null; }
  }

  /* ---------- Zustand (lokal, mit Datum) ---------- */
  function freshState() { return { date: todayStr(), usedMs: 0, read: [] }; }
  function loadState() {
    try {
      var s = JSON.parse(localStorage.getItem(STATE_KEY));
      if (s && s.date === todayStr() && typeof s.usedMs === 'number' && Array.isArray(s.read)) return s;
    } catch (e) { /* ignorieren */ }
    return freshState();
  }
  function saveState() {
    try { localStorage.setItem(STATE_KEY, JSON.stringify(state)); } catch (e) { /* voll/privat */ }
  }
  /* ---------- Vorlieben (bleiben über Tage erhalten, nur lokal) ---------- */
  function loadPrefs() {
    try {
      var p = JSON.parse(localStorage.getItem(PREFS_KEY));
      if (p && p.sources && p.votes) return p;
    } catch (e) { /* ignorieren */ }
    return { sources: {}, votes: {} };
  }
  function savePrefs() {
    var keys = Object.keys(prefs.votes);
    while (keys.length > MAX_VOTES) delete prefs.votes[keys.shift()];
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (e) { /* voll/privat */ }
  }
  /* srcPref liest nur; srcEdit legt bei Bedarf einen Eintrag an. */
  function srcPref(name) {
    return Object.prototype.hasOwnProperty.call(prefs.sources, name) ? prefs.sources[name] : { up: 0, level: 'normal' };
  }
  function srcEdit(name) {
    if (!Object.prototype.hasOwnProperty.call(prefs.sources, name)) prefs.sources[name] = { up: 0, level: 'normal' };
    return prefs.sources[name];
  }
  function srcScore(name) {
    var s = srcPref(name);
    return s.level === 'less' ? -1 : Math.min(s.up, 3);
  }
  function isDone() { return state.usedMs >= BUDGET_MS; }

  /* ---------- Timer ---------- */
  function startTimer() {
    if (tickTimer || isDone() || document.visibilityState !== 'visible') return;
    lastTick = Date.now();
    tickTimer = setInterval(tick, 1000);
  }
  function stopTimer() {
    if (tickTimer) { tick(); clearInterval(tickTimer); tickTimer = null; }
    lastTick = null;
    saveState();
    renderTimer();
  }
  function tick() {
    var now = Date.now();
    var d = now - lastTick;
    lastTick = now;
    if (d < 0) d = 0;
    if (d > 5000) d = 1000; /* Gerät war eingefroren: nicht mitzählen */
    if (state.date !== todayStr()) { /* Mitternacht: neuer Tag */
      state = freshState();
      saveState();
      renderAll();
      return;
    }
    var wasDone = isDone();
    state.usedMs = Math.min(BUDGET_MS, state.usedMs + d);
    saveState();
    renderTimer();
    if (!wasDone && isDone()) {
      clearInterval(tickTimer); tickTimer = null; lastTick = null;
      renderAll();
    }
  }

  function renderTimer() {
    var remSec = Math.ceil((BUDGET_MS - state.usedMs) / 1000);
    els.clock.textContent = fmtClock(remSec);
    els.bar.style.width = ((BUDGET_MS - state.usedMs) / BUDGET_MS * 100) + '%';
    els.barwrap.setAttribute('aria-valuenow', String(remSec));
    els.timer.classList.toggle('low', remSec <= 300);
    els.note.textContent = isDone()
      ? 'Budget verbraucht. Morgen wieder 30 Minuten.'
      : 'Läuft nur, solange die App offen ist. Der Stand bleibt beim Schließen erhalten.';
  }

  /* ---------- Inhalte ---------- */
  function validPerspectives(topic) {
    var out = [];
    (topic.perspectives || []).forEach(function (p) {
      var url = safeUrl(p.url);
      if (p.p === 'Konservativ') p = Object.assign({}, p, { p: 'Rechts' }); /* alter Name */
      /* Tab nur mit echter Quelle: Perspektive bekannt, Quelle benannt, Link vorhanden. */
      if (PERSPECTIVES.indexOf(p.p) < 0 || !p.source || !url || !p.text) return;
      out.push({ p: p.p, source: p.source, url: url, text: p.text });
    });
    out.sort(function (a, b) { return PERSPECTIVES.indexOf(a.p) - PERSPECTIVES.indexOf(b.p); });
    return out;
  }

  /* Ausgeblendete Quellen (👎 „nicht mehr zeigen“) fallen heraus. Ohne Quelle bleibt kein Tab und keine Karte. */
  function visiblePerspectives(topic) {
    return validPerspectives(topic).filter(function (p) { return srcPref(p.source).level !== 'muted'; });
  }
  function cardScore(t) {
    var m = -9;
    visiblePerspectives(t).forEach(function (p) { m = Math.max(m, srcScore(p.source)); });
    return m;
  }
  function lessOnly(t) {
    return visiblePerspectives(t).every(function (p) { return srcPref(p.source).level === 'less'; });
  }

  function usableTopics() {
    return (content.topics || []).filter(function (t) {
      if (t && t.area === 'kulturwiss') t.area = 'kultur'; /* alte Daten */
      return t && t.id && t.title && t.date && !t.seed && visiblePerspectives(t).length > 0;
    });
  }

  /* Anzeige-Tag: heute, sonst der neueste vorhandene Tag (z. B. wenn offline). */
  function pickDisplayDate(topics) {
    var today = todayStr();
    var dates = topics.map(function (t) { return t.date; }).filter(function (d) { return d <= today; });
    if (dates.indexOf(today) >= 0) return today;
    dates.sort();
    return dates.length ? dates[dates.length - 1] : today;
  }

  var SVG_NS = 'http://www.w3.org/2000/svg';
  function thumbBtn(dir, pressed) {
    var b = el('button', 'thumb ' + dir);
    b.type = 'button';
    b.setAttribute('aria-pressed', pressed ? 'true' : 'false');
    b.setAttribute('aria-label', dir === 'up' ? 'Daumen hoch: gefällt mir' : 'Daumen runter: weniger oder gar nicht mehr');
    var svg = document.createElementNS(SVG_NS, 'svg');
    ['viewBox:0 0 24 24', 'width:20', 'height:20', 'fill:none', 'stroke:currentColor', 'stroke-width:1.8', 'stroke-linecap:round', 'stroke-linejoin:round', 'aria-hidden:true']
      .forEach(function (kv) { var i = kv.indexOf(':'); svg.setAttribute(kv.slice(0, i), kv.slice(i + 1)); });
    var path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', 'M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3');
    svg.appendChild(path);
    b.appendChild(svg);
    return b;
  }

  function buildCard(topic, areaId, tagLabel) {
    var persp = visiblePerspectives(topic);
    var startIdx = 0;
    persp.forEach(function (p, i) { if (p.p === selected[topic.id]) startIdx = i; });
    if (selected[topic.id] === undefined) persp.forEach(function (p, i) { if (p.p === 'Mitte') startIdx = i; });
    var cur = persp[startIdx];
    var read = state.read.indexOf(topic.id) >= 0;
    var card = el('article', 'card' + (read ? ' read' : ''));

    var tags = el('div', 'tags');
    tags.appendChild(el('span', 'tag a-' + areaId, tagLabel));
    if (topic.sub) tags.appendChild(el('span', 'tag sub', topic.sub));
    card.appendChild(tags);
    card.appendChild(el('h2', 'hd', topic.title));

    var panel = el('div', 'pv');
    var link = el('a', null, 'Zur Quelle ↗');
    link.target = '_blank';
    link.rel = 'noopener noreferrer';

    function show(p) {
      cur = p;
      selected[topic.id] = p.p;
      panel.textContent = '';
      panel.appendChild(el('div', null, p.text));
      panel.appendChild(el('div', 'who', 'Quelle: ' + p.source + ' · ' + p.p));
      link.href = p.url;
    }

    /* Alle Perspektiven sind immer sichtbar. Ohne echten Beitrag ist der Tab ausgegraut und nicht wählbar. */
    var tabs = el('div', 'tabs');
    tabs.setAttribute('role', 'tablist');
    PERSPECTIVES.forEach(function (name) {
      var p = persp.filter(function (x) { return x.p === name; })[0];
      var b = el('button', null, name);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      if (!p) {
        b.disabled = true;
        b.setAttribute('aria-disabled', 'true');
        b.setAttribute('aria-selected', 'false');
        b.title = 'Keine Quelle für diese Perspektive';
      } else {
        b.setAttribute('aria-selected', p === cur ? 'true' : 'false');
        b.addEventListener('click', function () {
          Array.prototype.forEach.call(tabs.children, function (x) { x.setAttribute('aria-selected', 'false'); });
          b.setAttribute('aria-selected', 'true');
          show(p);
        });
      }
      tabs.appendChild(b);
    });
    card.appendChild(tabs);
    show(cur);
    card.appendChild(panel);

    var actions = el('div', 'actions');
    actions.appendChild(link);
    var vote = prefs.votes[topic.id];
    var thumbs = el('div', 'thumbs');
    var up = thumbBtn('up', vote === 'up');
    var down = thumbBtn('down', vote === 'down');
    thumbs.appendChild(up);
    thumbs.appendChild(down);
    actions.appendChild(thumbs);
    var choice = null;
    up.addEventListener('click', function () {
      var sp = srcEdit(cur.source);
      var v = prefs.votes[topic.id];
      if (v === 'up') { delete prefs.votes[topic.id]; sp.up = Math.max(0, sp.up - 1); }
      else { prefs.votes[topic.id] = 'up'; sp.up += 1; if (sp.level === 'less') sp.level = 'normal'; }
      savePrefs();
      renderContent();
    });
    down.addEventListener('click', function () {
      if (choice) { choice.remove(); choice = null; return; }
      choice = el('div', 'choice');
      choice.appendChild(el('div', 'src', 'Quelle: ' + cur.source));
      [['Weniger davon', 'less'], ['Nicht mehr zeigen', 'muted']].forEach(function (o) {
        var b = el('button', null, o[0]);
        b.type = 'button';
        b.addEventListener('click', function () {
          var sp = srcEdit(cur.source);
          if (prefs.votes[topic.id] === 'up') sp.up = Math.max(0, sp.up - 1);
          sp.level = o[1];
          prefs.votes[topic.id] = 'down';
          savePrefs();
          renderContent();
        });
        choice.appendChild(b);
      });
      var cancel = el('button', null, 'Abbrechen');
      cancel.type = 'button';
      cancel.addEventListener('click', function () { choice.remove(); choice = null; });
      choice.appendChild(cancel);
      card.appendChild(choice);
    });
    var rb = el('button', null, read ? 'Gelesen ✓' : 'Als gelesen');
    rb.type = 'button';
    rb.setAttribute('aria-pressed', read ? 'true' : 'false');
    rb.addEventListener('click', function () {
      var i = state.read.indexOf(topic.id);
      if (i >= 0) state.read.splice(i, 1); else state.read.push(topic.id);
      saveState();
      renderContent();
    });
    actions.appendChild(rb);
    card.appendChild(actions);
    return card;
  }

  function renderToday(topics, day) {
    var dayTopics = topics.filter(function (t) { return t.date === day; });
    var frag = document.createDocumentFragment();
    var total = 0, readCount = 0;

    AREAS.forEach(function (a) {
      if (filter && filter !== a.id) return;
      var list = dayTopics.filter(function (t) { return t.area === a.id && t.kind !== 'background'; });
      /* Beliebtes zuerst, „weniger“-Quellen ans Ende und höchstens eine Karte pro Bereich. */
      list = list.map(function (t, i) { return { t: t, i: i, s: cardScore(t) }; })
        .sort(function (x, y) { return (y.s - x.s) || (x.i - y.i); })
        .map(function (x) { return x.t; });
      var lessSeen = false;
      list = list.filter(function (t) {
        if (!lessOnly(t)) return true;
        if (lessSeen) return false;
        lessSeen = true;
        return true;
      });
      if (!list.length) return;
      frag.appendChild(el('div', 'sec', a.name));
      list.forEach(function (t) {
        total++; if (state.read.indexOf(t.id) >= 0) readCount++;
        frag.appendChild(buildCard(t, a.id, a.name));
      });
    });

    var bg = (filter && filter !== 'hintergrund') ? [] : dayTopics.filter(function (t) { return t.kind === 'background'; }).slice(0, 2);
    if (bg.length) {
      frag.appendChild(el('div', 'sec', 'Hintergrund'));
      bg.forEach(function (t) {
        total++; if (state.read.indexOf(t.id) >= 0) readCount++;
        frag.appendChild(buildCard(t, 'hintergrund', BG_LABEL[t.bg] || 'Hintergrund'));
      });
    }
    if (!total) frag.appendChild(el('div', 'empty', 'Noch keine Inhalte geladen. Sobald du online bist, erscheinen sie hier.'));
    return { frag: frag, total: total, read: readCount };
  }

  function renderArchive(topics, day) {
    var frag = document.createDocumentFragment();
    var older = topics.filter(function (t) {
      if (t.date >= day) return false;
      if (!filter) return true;
      return filter === 'hintergrund' ? t.kind === 'background' : (t.kind !== 'background' && t.area === filter);
    });
    var dates = [];
    older.forEach(function (t) { if (dates.indexOf(t.date) < 0) dates.push(t.date); });
    dates.sort().reverse();
    dates = dates.slice(0, ARCHIVE_DAYS);
    if (!dates.length) {
      frag.appendChild(el('div', 'empty', 'Das Archiv ist noch leer. Themen bleiben hier ' + ARCHIVE_DAYS + ' Tage.'));
      return frag;
    }
    dates.forEach(function (d) {
      frag.appendChild(el('div', 'sec', fmtDate(d)));
      older.filter(function (t) { return t.date === d; }).forEach(function (t) {
        var a = AREAS.filter(function (x) { return x.id === t.area; })[0];
        var isBg = t.kind === 'background';
        frag.appendChild(buildCard(t, isBg ? 'hintergrund' : (a ? a.id : 'allgemein'),
          isBg ? (BG_LABEL[t.bg] || 'Hintergrund') : (a ? a.name : 'Sonstiges')));
      });
    });
    return frag;
  }

  function renderContent() {
    var topics = usableTopics();
    var day = pickDisplayDate(topics);
    els.content.textContent = '';

    if (day !== todayStr() && topics.length) {
      els.status.hidden = false;
      els.status.textContent = 'Stand vom ' + fmtDate(day) + '. Heute noch nichts Neues geladen.';
    } else if (!topics.length) {
      els.status.hidden = false;
      els.status.textContent = 'Noch keine Inhalte verfügbar.';
    } else {
      els.status.hidden = true;
    }

    if (view === 'archive') {
      els.content.appendChild(renderArchive(topics, day));
    } else {
      var r = renderToday(topics, day);
      els.content.appendChild(r.frag);
      if (r.total) {
        els.status.hidden = false;
        els.status.textContent = (day !== todayStr() ? 'Stand vom ' + fmtDate(day) + ' · ' : '') +
          r.read + ' von ' + r.total + ' Themen gelesen';
      }
    }
  }

  function renderChips() {
    els.chips.textContent = '';
    var defs = [{ id: null, name: 'Alle' }].concat(AREAS, [{ id: 'hintergrund', name: 'Hintergrund' }]);
    defs.forEach(function (d) {
      var b = el('button', 'chip ' + (d.id ? 'a-' + d.id : 'all'), d.name);
      b.type = 'button';
      b.setAttribute('data-filter', d.id || '');
      b.setAttribute('aria-pressed', filter === d.id ? 'true' : 'false');
      els.chips.appendChild(b);
    });
  }

  var LEVEL_LABEL = { less: 'weniger', muted: 'ausgeblendet' };
  function renderPrefs() {
    els.prefsList.textContent = '';
    var names = Object.keys(prefs.sources).filter(function (n) {
      var s = prefs.sources[n];
      return s.level !== 'normal' || s.up > 0;
    }).sort();
    if (!names.length) {
      els.prefsList.appendChild(el('div', 'src', 'Noch keine Auswahl. Mit 👍 und 👎 an den Themen legst du fest, was du öfter oder seltener siehst.'));
      return;
    }
    names.forEach(function (n) {
      var s = prefs.sources[n];
      var row = el('div', 'pref-row');
      row.appendChild(el('span', null, n + ' · ' + (s.level !== 'normal' ? LEVEL_LABEL[s.level] : 'gefällt (' + s.up + ')')));
      var b = el('button', null, 'Zurücksetzen');
      b.type = 'button';
      b.addEventListener('click', function () { delete prefs.sources[n]; savePrefs(); renderAll(); });
      row.appendChild(b);
      els.prefsList.appendChild(row);
    });
  }

  function applyTheme(mode) {
    var root = document.documentElement;
    if (mode === 'light' || mode === 'dark') root.setAttribute('data-theme', mode); else root.removeAttribute('data-theme');
    try { localStorage.setItem(THEME_KEY, mode); } catch (e) { /* ignorieren */ }
    var metas = document.querySelectorAll('meta[name="theme-color"]');
    Array.prototype.forEach.call(metas, function (m, i) {
      var auto = i === 0 ? '#f6f6f4' : '#111214';
      m.setAttribute('content', mode === 'dark' ? '#111214' : mode === 'light' ? '#f6f6f4' : auto);
    });
    Array.prototype.forEach.call(els.theme.children, function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-theme') === mode ? 'true' : 'false');
    });
  }
  function currentTheme() {
    try { var t = localStorage.getItem(THEME_KEY); if (t === 'light' || t === 'dark') return t; } catch (e) { /* ignorieren */ }
    return 'auto';
  }

  function renderAll() {
    els.date.textContent = new Date().toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
    renderTimer();
    var done = isDone();
    var inSettings = view === 'settings';
    els.settings.hidden = !inSettings;
    els.done.hidden = !(done && !inSettings);
    els.content.hidden = done || inSettings;
    els.nav.hidden = done || inSettings;
    els.chips.hidden = done || inSettings;
    els.gear.setAttribute('aria-pressed', inSettings ? 'true' : 'false');
    if (done || inSettings) els.status.hidden = true; else { renderChips(); renderContent(); }
    var navView = view === 'archive' ? 'archive' : 'today';
    Array.prototype.forEach.call(els.nav.children, function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-view') === navView ? 'true' : 'false');
    });
    if (inSettings) {
      renderPrefs();
      els.ver.textContent = APP_VERSION;
      els.gen.textContent = content.generated ? new Date(content.generated).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }) : '–';
    }
  }

  /* ---------- Laden (Netzwerk, sonst letzter Stand) ---------- */
  function applyContent(data) {
    if (data && Array.isArray(data.topics)) { content = data; return true; }
    return false;
  }
  function loadContent() {
    lastFetch = Date.now();
    return fetch('data/content.json', { cache: 'no-cache' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (data) {
        if (!applyContent(data)) throw new Error('Ungültige Daten');
        try { localStorage.setItem(CONTENT_KEY, JSON.stringify(data)); } catch (e) { /* voll */ }
      })
      .catch(function () {
        if (content.topics.length) return;
        try { applyContent(JSON.parse(localStorage.getItem(CONTENT_KEY))); } catch (e) { /* leer */ }
      })
      .then(function () { if (!isDone()) renderAll(); });
  }

  /* ---------- Ereignisse ---------- */
  els.nav.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-view]');
    if (!b) return;
    view = b.getAttribute('data-view');
    renderAll();
    window.scrollTo(0, 0);
  });
  els.chips.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-filter]');
    if (!b) return;
    var f = b.getAttribute('data-filter') || null;
    filter = (f === filter) ? null : f;
    renderAll();
  });
  els.gear.addEventListener('click', function () {
    if (view === 'settings') { view = prevView; } else { prevView = view; view = 'settings'; }
    renderAll();
    window.scrollTo(0, 0);
  });
  els.setClose.addEventListener('click', function () { view = prevView; renderAll(); window.scrollTo(0, 0); });
  els.theme.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-theme]');
    if (b) applyTheme(b.getAttribute('data-theme'));
  });
  window.addEventListener('scroll', function () {
    els.top.classList.toggle('scrolled', window.scrollY > 2);
  }, { passive: true });
  els.reset.addEventListener('click', function () {
    if (!window.confirm('Heute zurücksetzen? Die 30 Minuten beginnen von vorn.')) return;
    stopTimer();
    state = freshState();
    saveState();
    view = 'today';
    filter = null;
    renderAll();
    startTimer();
  });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') {
      if (state.date !== todayStr()) { state = freshState(); saveState(); }
      if (Date.now() - lastFetch > REFRESH_MS) loadContent(); else renderAll();
      startTimer();
    } else {
      stopTimer();
    }
  });
  window.addEventListener('pagehide', stopTimer);
  window.addEventListener('pageshow', function () { startTimer(); });

  /* ---------- Start ---------- */
  applyTheme(currentTheme());
  renderAll();
  loadContent();
  startTimer();

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () { /* ohne SW weiter */ });
    });
  }
})();
