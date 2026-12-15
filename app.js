/* Briefing – endliches Tagesbriefing. Vanilla JS, keine Abhängigkeiten. */
(function () {
  'use strict';

  var APP_VERSION = '1.1.0';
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
  var PERSPECTIVES = ['Mitte', 'Konservativ', 'Links', 'Fachlich', 'International'];
  var THEME_KEY = 'briefing.theme';
  var BG_LABEL = { analyse: 'Lesenswerte Analyse', essay: 'Essay' };

  var $ = function (id) { return document.getElementById(id); };
  var els = {
    date: $('date'), reset: $('reset'), timer: document.querySelector('.timer'),
    top: $('top'), gear: $('gear'), chips: $('chips'), settings: $('settings'), setClose: $('set-close'),
    theme: $('theme'), ver: $('ver'), gen: $('gen'),
    clock: $('clock'), bar: $('bar'), barwrap: $('barwrap'), note: $('note'),
    nav: $('nav'), status: $('status'), content: $('content'), done: $('done')
  };

  var view = 'today';
  var prevView = 'today';
  var filter = null;
  var content = { topics: [], generated: null };
  var state = loadState();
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
      /* Tab nur mit echter Quelle: Perspektive bekannt, Quelle benannt, Link vorhanden. */
      if (PERSPECTIVES.indexOf(p.p) < 0 || !p.source || !url || !p.text) return;
      out.push({ p: p.p, source: p.source, url: url, text: p.text });
    });
    out.sort(function (a, b) { return PERSPECTIVES.indexOf(a.p) - PERSPECTIVES.indexOf(b.p); });
    return out;
  }

  function usableTopics() {
    return (content.topics || []).filter(function (t) {
      if (t && t.area === 'kulturwiss') t.area = 'kultur'; /* alte Daten */
      return t && t.id && t.title && t.date && validPerspectives(t).length > 0;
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

  function buildCard(topic, areaId, tagLabel) {
    var persp = validPerspectives(topic);
    var read = state.read.indexOf(topic.id) >= 0;
    var card = el('article', 'card' + (read ? ' read' : ''));

    var tags = el('div', 'tags');
    tags.appendChild(el('span', 'tag a-' + areaId, tagLabel));
    if (topic.sub) tags.appendChild(el('span', 'tag sub', topic.sub));
    if (topic.seed) tags.appendChild(el('span', 'tag seed', 'Platzhalter'));
    card.appendChild(tags);
    card.appendChild(el('h2', 'hd', topic.title));

    var panel = el('div', 'pv');
    var link = el('a', null, 'Zur Quelle ↗');
    link.target = '_blank';
    link.rel = 'noopener noreferrer';

    function show(p) {
      panel.textContent = '';
      panel.appendChild(el('div', null, p.text));
      panel.appendChild(el('div', 'who', 'Quelle: ' + p.source + ' · ' + p.p));
      link.href = p.url;
    }

    if (persp.length > 1) {
      var tabs = el('div', 'tabs');
      tabs.setAttribute('role', 'tablist');
      persp.forEach(function (p, i) {
        var b = el('button', null, p.p);
        b.type = 'button';
        b.setAttribute('role', 'tab');
        b.setAttribute('aria-selected', i === 0 ? 'true' : 'false');
        b.addEventListener('click', function () {
          Array.prototype.forEach.call(tabs.children, function (x) { x.setAttribute('aria-selected', 'false'); });
          b.setAttribute('aria-selected', 'true');
          show(p);
        });
        tabs.appendChild(b);
      });
      card.appendChild(tabs);
    } else {
      card.appendChild(el('div', 'src', 'Quelle: ' + persp[0].source + ' · ' + persp[0].p));
    }
    show(persp[0]);
    card.appendChild(panel);

    var actions = el('div', 'actions');
    actions.appendChild(link);
    var rb = el('button', null, read ? 'Gelesen ✓' : 'Als gelesen markieren');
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
