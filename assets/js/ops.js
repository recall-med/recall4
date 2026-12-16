/* Ops: the three switches in config/sync-config.json that the owner flips from the admin dashboard.
 *   highLoad     slows or pauses cloud sync (sync.js reads it through Ops.highLoad()).
 *   notice       replaces the dashboard heading with a message (UI.dashboardHeading reads Ops.heading()).
 *   maintenance  a full-screen gate over the whole app.
 * Rules this file keeps:
 *   - FAIL OPEN: a missing, unreadable or wrong setting means "normal". A typo can never lock students out.
 *   - Dates are judged by the server's clock (the Date header of the file), never the device clock.
 *   - The gate is not a route: it never touches history (no pushed entries, no Back trap) and sits over whatever page is open.
 *   - A SCHEDULED maintenance waits while a student is on the exam screen (up to 10 minutes past its start); "now" does not wait,
 *     but the exam is paused and saved first, and the same exam resumes after the reload.
 *   - Everything that comes from the file is inserted with textContent, never as HTML.
 */
(function () {
  'use strict';
  var FILE = 'config/sync-config.json';
  var REFETCH_MS = 15 * 60 * 1000, GATED_REFETCH_MS = 60 * 1000, GRACE_MS = 10 * 60 * 1000;
  var raw = null, skew = 0, loadedAt = 0, firstDone = false, firstWaiters = [], listeners = [];
  var gate = null, gateWas = false, tickTimer = null, inflight = null, lastCheckAt = 0;

  // ---- tolerant readers (anything wrong returns null = normal) ----
  var ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
  function ms(v) { if (typeof v !== 'string' || !ISO.test(v)) return NaN; var t = Date.parse(v); return isFinite(t) ? t : NaN; }
  function text(v, max) {
    if (typeof v !== 'string') return '';
    return v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  }
  function pair(v, max) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return { en: '', ar: '' };
    return { en: text(v.en, max), ar: text(v.ar, max) };
  }
  function isObj(x) { return x && typeof x === 'object' && !Array.isArray(x); }
  function now() { return Date.now() + skew; }

  function readHighLoad(c) {
    var h = c && c.highLoad;
    if (!isObj(h) || h.on !== true) return null;
    if (h.sync !== undefined && h.sync !== 'slow' && h.sync !== 'off') return null;
    if (h.until !== undefined && h.until !== null && h.until !== '') { var u = ms(h.until); if (!isFinite(u) || u <= now()) return null; }
    return { sync: h.sync === 'off' ? 'off' : 'slow' };
  }
  function readNotice(c) {
    var n = c && c.notice;
    if (!isObj(n) || n.on !== true) return null;
    if (n.until !== undefined && n.until !== null && n.until !== '') { var u = ms(n.until); if (!isFinite(u) || u <= now()) return null; }
    var t = pair(n.title, 80), s = pair(n.subtitle, 140);
    return t.en ? { title: t, subtitle: s } : null;
  }
  function readMaint(c) {
    var m = c && c.maintenance;
    if (!isObj(m) || m.on !== true) return null;
    var mode = m.mode === 'scheduled' ? 'scheduled' : m.mode === 'now' || m.mode === undefined ? 'now' : null;
    if (!mode) return null;
    var from = NaN, back = NaN;
    if (m.from !== undefined && m.from !== null && m.from !== '') { from = ms(m.from); if (!isFinite(from)) return null; }
    if (m.back !== undefined && m.back !== null && m.back !== '') { back = ms(m.back); if (!isFinite(back)) return null; }
    if (mode === 'scheduled' && !isFinite(from)) return null;
    var t = pair(m.title, 80), msg = pair(m.message, 300);
    if (!t.en || !msg.en) return null;
    return { mode: mode, from: from, back: back, title: t, message: msg };
  }

  function adminHint() { try { return localStorage.getItem('dqb_is_admin') === '1'; } catch (e) { return false; } }
  function onExamScreen() { try { return typeof App !== 'undefined' && (App.currentPage === 'exam' || App.currentPage === 'resume-exam'); } catch (e) { return false; } }

  // 'off' | 'ahead' (scheduled, not yet) | 'deferred' (due, but a student is mid-exam) | 'active' | 'admin' (on, but this person is an admin)
  function maintState() {
    var m = readMaint(raw);
    if (!m) return { s: 'off', m: null };
    if (adminHint()) return { s: 'admin', m: m };
    if (m.mode === 'now') return { s: 'active', m: m };
    var n = now();
    if (n < m.from) return { s: 'ahead', m: m };
    if (onExamScreen() && n < m.from + GRACE_MS) return { s: 'deferred', m: m };
    return { s: 'active', m: m };
  }

  // ---- the dashboard heading ----
  var HL_TEXT = {
    slow: { en: 'Busy right now', sub: 'Cloud Sync is running slowly. Your progress is saved on this device.' },
    off:  { en: 'Busy right now', sub: 'Cloud Sync is paused for a while. Your progress is saved on this device.' }
  };
  function dayWord(ts) {
    var a = new Date(ts), b = new Date(now()), d0 = new Date(b.getFullYear(), b.getMonth(), b.getDate()).getTime();
    var d1 = new Date(a.getFullYear(), a.getMonth(), a.getDate()).getTime(), diff = Math.round((d1 - d0) / 86400000);
    if (diff === 0) return 'today'; if (diff === 1) return 'tomorrow';
    try { return 'on ' + new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'short' }).format(a); } catch (e) { return 'on ' + a.toDateString(); }
  }
  function clock(ts) {
    try { return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(new Date(ts)); } catch (e) { return new Date(ts).toTimeString().slice(0, 5); }
  }
  // Returns { title:{en,ar}, subtitle:{en,ar}, kind } or null (the normal heading). Never used on the exam screen (the dashboard only).
  function heading() {
    if (!firstDone) return null;
    var st = maintState();
    if (st.s === 'admin') return { kind: 'admin', title: { en: 'Maintenance mode is ON', ar: '' }, subtitle: { en: 'Students cannot use the app. You can, because you are an admin.', ar: '' } };
    var n = readNotice(raw);
    if (n) return { kind: 'notice', title: n.title, subtitle: n.subtitle };
    var h = readHighLoad(raw);
    if (h) return { kind: 'highload', title: { en: HL_TEXT[h.sync].en, ar: '' }, subtitle: { en: HL_TEXT[h.sync].sub, ar: '' } };
    if (st.s === 'ahead' || st.s === 'deferred') {
      var m = st.m, sub = 'Recall will be unavailable from ' + clock(m.from) + '.';
      if (isFinite(m.back)) sub += ' Expected back around ' + clock(m.back) + '.';
      return { kind: 'maintenance', title: { en: 'Maintenance ' + dayWord(m.from), ar: '' }, subtitle: { en: sub + ' Your progress stays on this device.', ar: '' } };
    }
    return null;
  }

  // ---- the gate ----
  var held = [];
  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt) e.textContent = txt; return e; }
  function buildGate(m) {
    var g = el('div', 'maint-gate'); g.id = 'maintenance-gate'; g.setAttribute('role', 'region'); g.setAttribute('aria-label', 'Maintenance');
    var card = el('div', 'maint-gate__card');
    var ic = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    ic.setAttribute('viewBox', '0 0 24 24'); ic.setAttribute('class', 'maint-gate__icon'); ic.setAttribute('aria-hidden', 'true');
    ic.innerHTML = '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/>';
    card.appendChild(ic);
    var h = el('h1', 'maint-gate__title', m.title.en); h.tabIndex = -1; h.id = 'maint-title'; card.appendChild(h);
    if (m.title.ar) { var ha = el('p', 'maint-gate__ar', m.title.ar); ha.setAttribute('dir', 'auto'); ha.setAttribute('lang', 'ar'); card.appendChild(ha); }
    card.appendChild(el('p', 'maint-gate__msg', m.message.en));
    if (m.message.ar) { var pa = el('p', 'maint-gate__ar', m.message.ar); pa.setAttribute('dir', 'auto'); pa.setAttribute('lang', 'ar'); card.appendChild(pa); }
    var back = el('p', 'maint-gate__back');
    back.textContent = isFinite(m.back) ? (m.back > now() ? 'Expected back around ' + backLabel(m.back) + '.' : 'We should be back very soon.') : '';
    if (back.textContent) card.appendChild(back);
    card.appendChild(el('p', 'maint-gate__safe', 'Your saved progress on this device is safe.'));
    var btn = el('button', 'btn btn--primary maint-gate__btn', 'Check again'); btn.type = 'button';
    var status = el('p', 'maint-gate__status'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    btn.addEventListener('click', function () {
      if (Date.now() - lastCheckAt < 4000) { status.textContent = 'Still under maintenance.'; return; }
      status.textContent = 'Checking...';
      refresh().then(function () { var s = maintState().s; if (s === 'active') status.textContent = 'Still under maintenance.'; });
    });
    card.appendChild(btn); card.appendChild(status);
    var a = el('a', 'maint-gate__admin', 'Admin'); a.href = 'admin.html'; card.appendChild(a);
    g.appendChild(card);
    return g;
  }
  function backLabel(ts) {
    try { return new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(ts)); } catch (e) { return new Date(ts).toString().slice(0, 21); }
  }
  function showGate(m) {
    if (gate) return;
    if (m.mode === 'now' && onExamScreen()) { try { ExamEngine.pause(); } catch (e) { /* the exam is saved on every answer anyway */ } }
    gate = buildGate(m);
    for (var i = 0; i < document.body.children.length; i++) {
      var c = document.body.children[i];
      if (/^(SCRIPT|STYLE|LINK|NOSCRIPT)$/.test(c.tagName)) continue;
      held.push([c, c.hasAttribute('inert'), c.getAttribute('aria-hidden')]);
      c.setAttribute('inert', ''); c.setAttribute('aria-hidden', 'true');
    }
    document.body.appendChild(gate);
    document.body.classList.add('maint-open');
    var focusTitle = function () { try { var t = gate && gate.querySelector('#maint-title'); if (t && !gate.contains(document.activeElement)) t.focus({ preventScroll: true }); } catch (e) { /* ignore */ } };
    focusTitle(); setTimeout(focusTitle, 400);   // the app may move focus once more while it finishes drawing; the page behind is inert
  }
  function hideGate() {
    if (!gate) return;
    if (gate.parentNode) gate.parentNode.removeChild(gate);
    gate = null;
    held.forEach(function (h) { if (!h[1]) h[0].removeAttribute('inert'); if (h[2] === null) h[0].removeAttribute('aria-hidden'); else h[0].setAttribute('aria-hidden', h[2]); });
    held = [];
    document.body.classList.remove('maint-open');
  }

  // ---- applying the file ----
  function apply() {
    var st = maintState();
    if (st.s === 'active') { gateWas = true; showGate(st.m); }
    else if (gate) { hideGate(); if (gateWas) { gateWas = false; try { location.reload(); } catch (e) { /* ignore */ } return; } }
    for (var i = 0; i < listeners.length; i++) { try { listeners[i](); } catch (e) { /* a listener must never break the others */ } }
    try { if (typeof UI !== 'undefined' && UI.refreshHeading) UI.refreshHeading(); } catch (e) { /* ignore */ }
    schedule();
  }
  function schedule() {
    clearTimeout(tickTimer);
    var s = maintState().s;
    tickTimer = setTimeout(tick, s === 'deferred' ? 5000 : 30000);
  }
  function tick() {
    var gated = !!gate;
    var due = now() - loadedAt >= (gated ? GATED_REFETCH_MS : REFETCH_MS);
    if (due && (gated || !document.hidden)) refresh(); else apply();
  }

  function refresh() {
    if (inflight) return inflight;
    lastCheckAt = Date.now();
    var sent = Date.now();
    inflight = fetch(FILE, { cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var d = res.headers && res.headers.get ? Date.parse(res.headers.get('Date')) : NaN;
      if (isFinite(d)) skew = d - Date.now(); else skew = 0;   // no usable Date header: fall back to the device clock
      return res.json();
    }).then(function (c) { raw = isObj(c) ? c : null; }).catch(function () { /* keep what we had; the first failure leaves raw null = normal */ })
      .then(function () {
        inflight = null; loadedAt = now();
        if (!firstDone) { firstDone = true; var w = firstWaiters; firstWaiters = []; w.forEach(function (f) { f(raw); }); }
        apply(); return raw;
      });
    return inflight;
  }

  document.addEventListener('visibilitychange', function () { if (!document.hidden && now() - loadedAt >= REFETCH_MS) refresh(); });
  window.addEventListener('recall:admin', function () { apply(); });

  window.Ops = {
    // Resolves with the parsed file (or null) after the first fetch; `maxMs` stops waiting so a slow network never delays the app.
    ready: function (maxMs) {
      return new Promise(function (resolve) {
        if (firstDone) return resolve(raw);
        var t = setTimeout(function () { resolve(raw); }, maxMs || 1500);
        firstWaiters.push(function (r) { clearTimeout(t); resolve(r); });
      });
    },
    load: function () { return firstDone ? Promise.resolve(raw) : (inflight || refresh()); },
    refresh: refresh,
    raw: function () { return raw; },
    onChange: function (fn) { listeners.push(fn); },
    now: now,
    highLoad: function () { return firstDone ? readHighLoad(raw) : null; },
    // True while the gate stops this person (sync makes no calls then).
    gated: function () { return maintState().s === 'active'; },
    heading: heading,
    _state: function () { return maintState().s; }
  };
  refresh();
})();
