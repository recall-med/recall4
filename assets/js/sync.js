/**
 * ============================================================
 * Recall — sync.js  (cloud sync layer)
 * ============================================================
 * Local storage stays the source of truth for the interface. This file
 * mirrors changes to the signed-in account and pulls changes made on other
 * devices. Guests are never affected: nothing here talks to the network
 * unless a person is signed in, and the whole feature stays hidden until
 * config/sync-config.json says "cloudEnabled": true.
 *
 * It wraps a few Storage / ExamEngine methods instead of editing them, so
 * storage.js, exam.js and app.js are unchanged.
 * ============================================================
 */
(function () {
  'use strict';

  // ─── Constants ───────────────────────────────────────────────────────────
  var API = '/api';
  var STORE_KEY = 'dqb_sync';
  var FLAG_KEY = 'dqb_cloud_flag';
  var PREVIEW_KEY = 'dqb_cloud_preview';
  var DEVICE_KEY = 'dqb_device_id';
  var ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
  var QID_RE = /^\d{1,6}$/;
  var SCOPE_RE = /^[A-Za-z0-9_-]{1,40}(\|[A-Za-z0-9_-]{1,40}){3}$/;
  var MAX_ENTRIES = 200;      // server limit per call
  var MAX_SCOPES = 40;
  var MAX_ATTEMPTS = 30;
  var MAX_ATTEMPT_CHARS = 180000;   // the server refuses a body over 256 KB
  var PULL_MIN_GAP_MS = 60 * 1000;   // overridden by pullGapSeconds in config/sync-config.json
  // Quota switches (config/sync-config.json; every one has a safe default if the file is old or unreadable).
  var lowLoadMode = false;           // true: pulls are spaced 5 times further apart and the tab-return refresh waits 15 minutes
  var conditionalPull = true;        // false: every pull asks for the full state (the old behaviour)
  var FULL_PULL_MS = 24 * 3600 * 1000;   // a full pull at least this often as a self-check, even when the version never changes
  // High-load mode (config/sync-config.json "highLoad", switched from the admin System tab; read through assets/js/ops.js).
  // "slow": pulls at least 5 minutes apart, the tab-return refresh waits 15 minutes, uploads are batched at least 30 seconds.
  // "off": no sync calls at all; progress stays on the device and uploads when the mode ends. A wrong setting means normal.
  function highLoad() { try { return window.Ops && Ops.highLoad ? Ops.highLoad() : null; } catch (e) { return null; } }
  function opsBlocked() {   // no calls at all: high-load "off", or the maintenance gate is stopping this person
    var h = highLoad();
    try { if (window.Ops && Ops.gated && Ops.gated()) return true; } catch (e) { /* ignore */ }
    return !!(h && h.sync === 'off');
  }
  function pullGapMs() { var g = PULL_MIN_GAP_MS * (lowLoadMode ? 5 : 1); return highLoad() ? Math.max(g, 5 * 60 * 1000) : g; }
  function returnGapMs() { return (lowLoadMode || highLoad() ? 15 : 5) * 60 * 1000; }
  var REFRESHABLE = ['dashboard', 'module', 'subject', 'subsubject', 'wide-exam-start'];

  // ─── Small helpers ───────────────────────────────────────────────────────
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } }
  function parseJson(t, fb) { try { var v = JSON.parse(t); return v == null ? fb : v; } catch (e) { return fb; } }
  function now() { return Date.now(); }
  function isObj(x) { return x !== null && typeof x === 'object' && !Array.isArray(x); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    var b = new Uint8Array(16); crypto.getRandomValues(b);
    b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    var h = Array.prototype.map.call(b, function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }
  function deviceId() {
    var d = lsGet(DEVICE_KEY);
    if (!d || !/^[A-Za-z0-9-]{8,64}$/.test(d)) { d = uuid(); lsSet(DEVICE_KEY, d); }
    return d;
  }
  function cmp(a, b) { // positive when a beats b (same rule as the server)
    if (a.epoch !== b.epoch) return a.epoch - b.epoch;
    if (a.rev !== b.rev) return a.rev - b.rev;
    return a.updatedAt - b.updatedAt;
  }

  // ─── Persistent sync store (separate from the app's own keys) ───────────
  function freshStore() {
    return {
      v: 1, uid: null, profile: null, baseEpoch: 0,
      meta: { progress: {}, incorrect: {}, flags: {} },
      dirty: {}, outbox: [], pendingReset: null,
      settingsAt: 0, lastPull: 0, lastSync: 0,
      histSince: 0, histBefore: null, histNewest: 0, histWant: 0, histLog: [], accDelta: {}, accSig: null   // history download: how far this device has caught up
    };
  }
  function loadStore() {
    var s = parseJson(lsGet(STORE_KEY), null);
    if (!isObj(s) || s.v !== 1 || !isObj(s.meta) || !isObj(s.dirty) || !Array.isArray(s.outbox)) return freshStore();
    s.meta.progress = s.meta.progress || {}; s.meta.incorrect = s.meta.incorrect || {}; s.meta.flags = s.meta.flags || {};
    return s;
  }
  var S = loadStore();
  function save() { lsSet(STORE_KEY, JSON.stringify(S)); }

  // ─── Feature flag ────────────────────────────────────────────────────────
  (function readPreviewParam() {
    try {
      var q = new URLSearchParams(location.search);
      if (q.has('cloud')) {
        if (q.get('cloud') === '1') lsSet(PREVIEW_KEY, '1'); else lsDel(PREVIEW_KEY);
        history.replaceState(history.state, '', location.pathname + location.hash);
      }
    } catch (e) { /* ignore */ }
  })();
  var active = lsGet(FLAG_KEY) === '1' || lsGet(PREVIEW_KEY) === '1';

  // ─── Runtime state ───────────────────────────────────────────────────────
  var provider = null;          // set by auth.js (or a test double)
  var user = null;              // { uid, email, providerId } from the auth provider
  var syncing = false, again = false, timer = null, backoff = 0;
  var status = { kind: 'idle', detail: '' };
  var authLoadFailed = false;
  var unavailable = {};         // question uids whose question file no longer has them
  var fileCache = {};           // scope -> Promise of question list
  var busy = false;
  var deleting = false;         // true while an account deletion is running: no syncing allowed
  var loadingEl = null, loadingTimer = null;
  // Account name: a sign-up name waits here until the server has saved it (kept in storage so a reload cannot lose it).
  var PENDING_NAME_KEY = 'dqb_pending_name';
  var pendingName = parseJson(lsGet(PENDING_NAME_KEY), null), nameFlushing = false;
  // The "Sync now" button only: at most one press every 30 s. Automatic syncing is not affected.
  var MANUAL_SYNC_GAP_MS = 30000, MANUAL_SYNC_KEY = 'dqb_manual_sync_at';
  var lastManualSync = Number(lsGet(MANUAL_SYNC_KEY)) || 0, cooldownTimer = null, lastView = null;
  if (lastManualSync > Date.now()) lastManualSync = 0;   // clock was changed: ignore a time in the future

  // Email verification: an email/password account that has not verified its address studies as a guest (no sync, no /api calls).
  var VERIFY_SENT_KEY = 'dqb_verify_sent', VERIFY_POPUP_KEY = 'dqb_verify_popup';
  var VERIFY_COOLDOWN_MS = 60000, VERIFY_POLL_MS = 4000, VERIFY_POLL_MAX_MS = 10 * 60 * 1000, VERIFY_FOCUS_GAP_MS = 5000;
  // The verify window can be read in Arabic (a small button in that window only; the choice is remembered on this device).
  var VERIFY_LANG_KEY = 'dqb_verify_lang';
  var VT = {
    en: { title: 'Verify your email', sub: 'We sent a link to {e}. Open it, then come back here. It can take a few minutes.',
      spam: 'Not in your inbox? Check your Spam or Junk folder. If it is there, press Not spam so the next emails arrive normally.',
      note: 'You can keep studying meanwhile. Your progress stays on this device, and cloud sync starts once you verify.',
      check: 'I have verified', resend: 'Resend email', resendWait: 'Resend email ({n}s)', signout: 'Sign out',
      sent: 'Email sent. Check your inbox and your spam folder.', notYet: 'Not verified yet. Open the link in the email, then try again.', other: '\u0627\u0644\u0639\u0631\u0628\u064a\u0629' },
    ar: { title: '\u062a\u0623\u0643\u064a\u062f \u0628\u0631\u064a\u062f\u0643 \u0627\u0644\u0625\u0644\u0643\u062a\u0631\u0648\u0646\u064a', sub: '\u0623\u0631\u0633\u0644\u0646\u0627 \u0631\u0627\u0628\u0637\u064b\u0627 \u0625\u0644\u0649 {e}. \u0627\u0641\u062a\u062d\u0647 \u062b\u0645 \u0639\u064f\u062f \u0625\u0644\u0649 \u0647\u0646\u0627. \u0642\u062f \u064a\u0633\u062a\u063a\u0631\u0642 \u0648\u0635\u0648\u0644\u0647 \u0628\u0636\u0639 \u062f\u0642\u0627\u0626\u0642.', spam: '\u0644\u0645 \u064a\u0635\u0644\u0643 \u0627\u0644\u0628\u0631\u064a\u062f\u061f \u062a\u062d\u0642\u0642 \u0645\u0646 \u0645\u062c\u0644\u062f \u0627\u0644\u0631\u0633\u0627\u0626\u0644 \u063a\u064a\u0631 \u0627\u0644\u0645\u0631\u063a\u0648\u0628 \u0641\u064a\u0647\u0627. \u0648\u0625\u0646 \u0648\u062c\u062f\u062a\u0647 \u0647\u0646\u0627\u0643 \u0641\u0627\u0636\u063a\u0637 \u00ab\u0644\u064a\u0633\u062a \u0631\u0633\u0627\u0644\u0629 \u063a\u064a\u0631 \u0645\u0631\u063a\u0648\u0628 \u0641\u064a\u0647\u0627\u00bb \u0644\u062a\u0635\u0644 \u0627\u0644\u0631\u0633\u0627\u0626\u0644 \u0627\u0644\u0642\u0627\u062f\u0645\u0629 \u0625\u0644\u0649 \u0635\u0646\u062f\u0648\u0642 \u0627\u0644\u0648\u0627\u0631\u062f.', note: '\u064a\u0645\u0643\u0646\u0643 \u0645\u062a\u0627\u0628\u0639\u0629 \u0627\u0644\u0645\u0630\u0627\u0643\u0631\u0629 \u0641\u064a \u0647\u0630\u0647 \u0627\u0644\u0623\u062b\u0646\u0627\u0621. \u064a\u0628\u0642\u0649 \u062a\u0642\u062f\u0645\u0643 \u0639\u0644\u0649 \u0647\u0630\u0627 \u0627\u0644\u062c\u0647\u0627\u0632\u060c \u0648\u062a\u0628\u062f\u0623 \u0627\u0644\u0645\u0632\u0627\u0645\u0646\u0629 \u0627\u0644\u0633\u062d\u0627\u0628\u064a\u0629 \u0628\u0639\u062f \u0627\u0644\u062a\u0623\u0643\u064a\u062f.', check: '\u0644\u0642\u062f \u0623\u0643\u062f\u062a \u0628\u0631\u064a\u062f\u064a', resend: '\u0625\u0639\u0627\u062f\u0629 \u0625\u0631\u0633\u0627\u0644 \u0627\u0644\u0628\u0631\u064a\u062f', resendWait: '\u0625\u0639\u0627\u062f\u0629 \u0627\u0644\u0625\u0631\u0633\u0627\u0644 ({n} \u062b)', signout: '\u062a\u0633\u062c\u064a\u0644 \u0627\u0644\u062e\u0631\u0648\u062c',
      sent: '\u062a\u0645 \u0625\u0631\u0633\u0627\u0644 \u0627\u0644\u0628\u0631\u064a\u062f. \u062a\u062d\u0642\u0642 \u0645\u0646 \u0635\u0646\u062f\u0648\u0642 \u0627\u0644\u0648\u0627\u0631\u062f \u0648\u0645\u0646 \u0645\u062c\u0644\u062f \u0627\u0644\u0631\u0633\u0627\u0626\u0644 \u063a\u064a\u0631 \u0627\u0644\u0645\u0631\u063a\u0648\u0628 \u0641\u064a\u0647\u0627.', notYet: '\u0644\u0645 \u064a\u062a\u0645 \u0627\u0644\u062a\u0623\u0643\u064a\u062f \u0628\u0639\u062f. \u0627\u0641\u062a\u062d \u0627\u0644\u0631\u0627\u0628\u0637 \u0641\u064a \u0627\u0644\u0628\u0631\u064a\u062f \u062b\u0645 \u062d\u0627\u0648\u0644 \u0645\u0631\u0629 \u0623\u062e\u0631\u0649.', other: 'English' }
  };
  function verifyLang() { return view === 'verify-email' && lsGet(VERIFY_LANG_KEY) === 'ar' ? 'ar' : 'en'; }   // only inside the verify window
  function vt(key) { return VT[verifyLang()][key]; }
  var ICON_INFO = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5.2"/><path d="M12 7.6v.1"/></svg>';
  var ICON_GLOBE = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.6 2.6 4 5.7 4 9s-1.4 6.4-4 9c-2.6-2.6-4-5.7-4-9s1.4-6.4 4-9z"/></svg>';
  var customVerifyEmail = false;   // from config/sync-config.json: send the verification email from Recall's own Gmail (falls back to Firebase's email on any problem)
  var verifyPoll = null, verifyPollStart = 0, verifyChecking = false, verifyRetried = false, verifyLastCheck = 0, verifyCdTimer = null;
  function ssGet(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }
  function ssSet(k, v) { try { sessionStorage.setItem(k, v); } catch (e) { /* ignore */ } }
  function ssDel(k) { try { sessionStorage.removeItem(k); } catch (e) { /* ignore */ } }

  // Full-screen "Loading your progress" cover shown only while a freshly signed-in device fetches its account,
  // so the empty dashboard never flashes. Always removed when the pull ends (success or failure) and after 8 s.
  function showLoading() {
    if (loadingEl || typeof document === 'undefined' || !document.body) return;
    var el = document.createElement('div');
    el.id = 'sync-loading'; el.className = 'sync-loading'; el.setAttribute('role', 'status');
    el.innerHTML = '<div class="sync-loading__box"><span class="sync-loading__spin" aria-hidden="true"></span><span>Loading your progress\u2026</span></div>';
    document.body.appendChild(el);
    loadingEl = el;
    clearTimeout(loadingTimer);
    loadingTimer = setTimeout(hideLoading, 8000);
  }
  function hideLoading() {
    clearTimeout(loadingTimer);
    if (loadingEl) { loadingEl.remove(); loadingEl = null; }
  }
  var Orig = {};                // the unwrapped methods

  function tracking() { return !!S.uid; }

  // ─── Scope / key helpers ─────────────────────────────────────────────────
  function scopeOf(e) {
    if (!e) return null;
    var s = [e.module, e.examType, e.subject, e.subSubject].join('|');
    return SCOPE_RE.test(s) ? s : null;
  }
  function qidOf(e) { var q = String(e.id); return QID_RE.test(q) ? q : null; }
  function mark(kind, scope, qid, rev) {
    S.dirty[kind + '|' + scope + (qid ? '|' + qid : '')] = rev;
  }
  function metaMap(kind, scope) {
    var root = kind === 'i' ? S.meta.incorrect : S.meta.flags;
    if (!root[scope]) root[scope] = {};
    return root[scope];
  }

  // ─── Change tracking (wrappers around Storage) ──────────────────────────
  function trackIncorrect(entry, removed) {
    var scope = scopeOf(entry), qid = qidOf(entry);
    if (!scope || !qid) return;
    var m = metaMap('i', scope), prev = m[qid];
    var ua = Number.isInteger(entry.userAnswer) && entry.userAnswer >= -1 && entry.userAnswer <= 9 ? entry.userAnswer : (prev ? prev.userAnswer : -1);
    var e = {
      epoch: S.baseEpoch, rev: (prev ? prev.rev : 0) + 1, updatedAt: now(),
      userAnswer: ua, addedAt: (prev && prev.addedAt) || now(), removed: !!removed
    };
    m[qid] = e;
    mark('i', scope, qid, e.rev);
  }
  function trackIncorrectUid(uid, removed) {
    var p = String(uid).split('|');
    if (p.length !== 5) return;
    trackIncorrect({ module: p[0], examType: p[1], subject: p[2], subSubject: p[3], id: p[4] }, removed);
  }
  function trackFlag(entry, flaggedNow) {
    var scope = scopeOf(entry), qid = qidOf(entry);
    if (!scope || !qid) return;
    var m = metaMap('f', scope), prev = m[qid];
    var e = { epoch: 0, rev: (prev ? prev.rev : 0) + 1, updatedAt: now(), flaggedAt: now(), removed: !flaggedNow };
    m[qid] = e;
    mark('f', scope, qid, e.rev);
  }
  function progressEntry(obj, prev) {
    var e = { epoch: S.baseEpoch, rev: (prev ? prev.rev : 0) + 1, updatedAt: Math.min(Number(obj.updatedAt) || now(), now()) };
    var n = 0;
    Object.keys(obj).forEach(function (k) {
      var v = obj[k];
      if (k === 'updatedAt' || k === 'epoch' || k === 'rev' || n >= 14) return;
      if (!/^[A-Za-z0-9_]{1,30}$/.test(k)) return;
      if ((typeof v === 'number' && isFinite(v)) || typeof v === 'boolean' || (typeof v === 'string' && v.length <= 60)) { e[k] = v; n++; }
    });
    return e;
  }

  var lastAttemptId = null;

  function installWrappers() {
    if (typeof Storage === 'undefined' || typeof Storage.addIncorrect !== 'function') return;

    function wrap(obj, name, fn) { Orig[name] = obj[name]; obj[name] = fn; }
    Orig.resetAll = Storage.resetAll;   // used to clear this device on sign-in / sign-out (not wrapped)

    wrap(Storage, 'addIncorrect', function (entry) {
      var r = Orig.addIncorrect.apply(this, arguments);
      if (tracking() && entry) { trackIncorrect(entry, false); save(); schedule(4000); }
      return r;
    });
    wrap(Storage, 'removeIncorrect', function (uid) {
      var r = Orig.removeIncorrect.apply(this, arguments);
      if (tracking()) { trackIncorrectUid(uid, true); save(); schedule(4000); }
      return r;
    });
    wrap(Storage, 'clearAllIncorrect', function () {
      var list = tracking() ? Storage.getIncorrect() : [];
      var r = Orig.clearAllIncorrect.apply(this, arguments);
      if (tracking()) { list.forEach(function (q) { trackIncorrect(q, true); }); save(); schedule(4000); }
      return r;
    });
    wrap(Storage, 'toggleFlag', function (entry) {
      var r = Orig.toggleFlag.apply(this, arguments);
      if (tracking() && entry) { trackFlag(entry, r); save(); schedule(4000); }
      return r;
    });
    wrap(Storage, 'setSubjectProgress', function (module, examType, subject, subSubject) {
      var r = Orig.setSubjectProgress.apply(this, arguments);
      if (tracking()) {
        var scope = [module, examType, subject, subSubject].join('|');
        var obj = Storage.getProgress()[scope];
        if (SCOPE_RE.test(scope) && obj) {
          var e = progressEntry(obj, S.meta.progress[scope]);
          S.meta.progress[scope] = e; mark('p', scope, null, e.rev); save(); schedule(4000);
        }
      }
      return r;
    });
    wrap(Storage, 'addExamResult', function (result) {
      var r = Orig.addExamResult.apply(this, arguments);
      if (tracking()) {
        lastAttemptId = uuid();
        var h = Storage.getExamHistory();
        if (h.length) { h[0].attemptId = lastAttemptId; Storage._set(STORAGE_KEYS.EXAM_HISTORY, h); }
      }
      return r;
    });
    wrap(Storage, 'saveSetting', function () {
      var r = Orig.saveSetting.apply(this, arguments);
      if (tracking()) { S.settingsAt = now(); S.settingsDirty = true; save(); schedule(6000); }
      return r;
    });
    wrap(Storage, 'wipeHistory', function () {
      var r = Orig.wipeHistory.apply(this, arguments);
      if (tracking()) onLocalReset();
      return r;
    });

    if (typeof ExamEngine !== 'undefined' && typeof ExamEngine.submit === 'function') {
      wrap(ExamEngine, 'submit', function () {
        lastAttemptId = null;
        this.lastRun = null;
        var res = Orig.submit.apply(this, arguments);
        if (res && tracking()) {
          // a retry returns the merged topic result for the page; what is uploaded is the run itself (its own questions, answers and totals)
          try { enqueueAttempt(this.lastRun || res); } catch (e) { console.warn('[Sync] could not queue attempt', e); }
        }
        return res;
      });
    }
  }

  function enqueueAttempt(res) {
    var cfg = res.config || {};
    var id = lastAttemptId || uuid();
    function idOrNull(v) { return typeof v === 'string' && ID_RE.test(v) ? v : null; }
    var keys = [], answers = [], correct = '', solution = '', ok = true;
    (res.questions || []).forEach(function (q, i) {
      var k = [q._module || cfg.module, q._examType || cfg.examType, q._subject || cfg.subject, q._subSubject || cfg.subSubject, q.id].join('|');
      if (!/^[A-Za-z0-9_-]{1,40}(\|[A-Za-z0-9_-]{1,40}){3}\|\d{1,6}$/.test(k)) ok = false;
      keys.push(k);
      var a = res.answers ? res.answers[i] : undefined;
      var picked = Number.isInteger(a) && a >= 0 && a <= 9 ? a : -1;
      var right = Number.isInteger(q.answer) && q.answer >= 0 && q.answer <= 9 ? q.answer : null;
      answers.push(picked);
      correct += picked === -1 ? '-' : (picked === right ? '1' : '0');
      solution += right === null ? '-' : String(right);
    });
    var attempted = res.total - res.unanswered;
    // Mixed runs (custom exams, multi-topic Master exams) have no single module or exam type: they upload as 'mixed',
    // and each question key in review carries its own module and exam type. A partial full exam (topics unticked) gets a
    // '_partial' scope suffix so stats do not mix it with a complete one.
    var scope = typeof cfg.scope === 'string' && /^[A-Za-z0-9_|-]{1,60}$/.test(cfg.scope) ? cfg.scope : null;
    if (scope && cfg.partial && scope !== 'custom' && scope.length <= 50) scope += '_partial';
    var a = {
      attemptId: id,
      module: cfg.module || 'mixed', examType: cfg.examType || 'mixed',
      subject: idOrNull(cfg.subject), subSubject: idOrNull(cfg.subSubject),
      scope: scope,
      score: res.score, correct: res.correct, total: res.total, attempted: attempted,
      timeSec: Math.min(res.timeSec || 0, 86400), clientTs: res.completedAt,
      review: ok && keys.length > 0 && keys.length <= 2000 ? { keys: keys, answers: answers, correct: correct, solution: solution,
        meta: { title: String(cfg.title || '').slice(0, 60), partial: !!cfg.partial, retry: !!cfg.retryOf } } : null
    };
    if (!ID_RE.test(String(a.module)) || !ID_RE.test(String(a.examType))) return;
    S.outbox.push(a);
    save();
    schedule(1500);
  }

  // ─── Local reset (Reset Progress) ────────────────────────────────────────
  function onLocalReset() {
    // Flags survive a reset (same as wipeHistory). Everything else is now from an old epoch.
    S.pendingReset = { fromEpoch: S.pendingReset ? S.pendingReset.fromEpoch : S.baseEpoch };
    S.baseEpoch = S.pendingReset.fromEpoch + 1;
    S.meta.progress = {}; S.meta.incorrect = {};
    Object.keys(S.dirty).forEach(function (k) { if (k.charAt(0) !== 'f') delete S.dirty[k]; });
    S.outbox = [];
    S.histSince = 0; S.histBefore = null; S.histNewest = 0; S.histWant = 0; S.accDelta = {}; S.accSig = null;
    S.settingsAt = 0; S.settingsDirty = false;
    save();
    schedule(800);
  }

  // ─── Network ─────────────────────────────────────────────────────────────
  function SyncError(code, httpStatus, data) { this.code = code; this.status = httpStatus; this.data = data || null; }

  async function api(path, method, body, opts) {
    opts = opts || {};
    var token = await provider.getToken(!!opts.forceRefresh);
    var init = { method: method, headers: { Authorization: 'Bearer ' + token } };
    if (body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
    if (opts.keepalive && init.body && init.body.length < 60000) init.keepalive = true;
    var res = await fetch(API + path, init);
    var ct = (res.headers.get('content-type') || '');
    var data = null;
    if (ct.indexOf('application/json') !== -1) { try { data = await res.json(); } catch (e) { data = null; } }
    // An HTML page or anything without an explicit ok flag is never treated as success.
    if (!data || typeof data.ok !== 'boolean') throw new SyncError('bad_response', res.status);
    if (!data.ok) throw new SyncError(data.error || 'error', res.status, data);
    return data;
  }

  // ─── Building the payload ────────────────────────────────────────────────
  function buildPayload() {
    var scopes = {}, nEntries = 0, nScopes = 0, sent = [];
    var keys = Object.keys(S.dirty).sort();
    for (var i = 0; i < keys.length && nEntries < MAX_ENTRIES; i++) {
      var k = keys[i], p = k.split('|'), kind = p[0];
      var scope = p.slice(1, 5).join('|'), qid = p[5];
      var entry = kind === 'p' ? S.meta.progress[scope]
        : kind === 'i' ? (S.meta.incorrect[scope] || {})[qid]
        : (S.meta.flags[scope] || {})[qid];
      if (!entry || !SCOPE_RE.test(scope)) { delete S.dirty[k]; continue; }
      if (!scopes[scope]) { if (nScopes >= MAX_SCOPES) continue; scopes[scope] = {}; nScopes++; }
      var sc = scopes[scope];
      if (kind === 'p') sc.progress = entry;
      else if (kind === 'i') { sc.incorrect = sc.incorrect || {}; sc.incorrect[qid] = entry; }
      else { sc.flags = sc.flags || {}; sc.flags[qid] = entry; }
      sent.push({ key: k, rev: entry.rev });
      nEntries++;
    }
    var attempts = [], chars = 0;
    for (var j = 0; j < S.outbox.length && attempts.length < MAX_ATTEMPTS; j++) {
      chars += JSON.stringify(S.outbox[j]).length;
      if (attempts.length && chars > MAX_ATTEMPT_CHARS) break;
      attempts.push(S.outbox[j]);
    }
    var body = { baseEpoch: S.baseEpoch, deviceId: deviceId() };
    if (canSkipPull()) body.knownVersion = S.dataVersion;   // lets the server say this device is still up to date after its own write
    if (nEntries) body.scopes = scopes;
    if (attempts.length) body.attempts = attempts;
    if (S.settingsDirty) {
      var data = sanitizeSettings(Storage.getSettings());
      if (data) body.settings = { data: data, updatedAt: S.settingsAt || now() };
    }
    var empty = !nEntries && !attempts.length && !body.settings;
    if (window.Resume && attempts.length) body.endSessions = Resume.ended().slice(0, 10);
    return { body: body, sent: sent, attempts: attempts, empty: empty };
  }
  function sanitizeSettings(obj) {
    var out = {}, n = 0;
    Object.keys(obj || {}).forEach(function (k) {
      var v = obj[k];
      if (!/^[A-Za-z0-9_]{1,40}$/.test(k) || n >= 30) return;
      if (typeof v === 'number' && isFinite(v) || typeof v === 'boolean' || (typeof v === 'string' && v.length <= 100)) { out[k] = v; n++; }
    });
    return JSON.stringify(out).length > 1800 ? null : out;
  }
  function pendingCount() {
    var n = Object.keys(S.dirty).length + S.outbox.length + (S.pendingReset ? 1 : 0);
    return n;
  }

  // ─── Accuracy that follows corrected answer keys ───────────────────────────
  // The server's totals count answers as they were given. While the history is downloaded, every attempt is compared with
  // config/corrections.json and its difference is kept (S.accDelta, only attempts that differ); the dashboard adds the sum.
  // When the corrections change (S.accSig), the history is read once more, so nothing stale is left.
  function corrSig() {
    var m = typeof UI !== "undefined" && UI._corr;
    if (!m || !m.size) return null;
    var n = 0, t = 0; m.forEach(function (c) { n++; t += (c.at || 0) + c.to; });
    return n + ':' + t;
  }
  function accDeltaSum() { var s = 0, m = S.accDelta || {}; for (var k in m) s += m[k]; return s; }
  function accDeltaOf(a) {
    var rv = a.review, m = typeof UI !== "undefined" && UI._corr, at = a.client_ts || a.created_at, d = 0;
    if (!m || !m.size || !rv || !Array.isArray(rv.keys) || !Array.isArray(rv.answers)) return 0;
    for (var i = 0; i < rv.keys.length; i++) {
      var c = m.get(rv.keys[i]), pick = rv.answers[i];
      if (!c || !(pick >= 0)) continue;
      var seen = typeof rv.solution === 'string' && /[0-9]/.test(rv.solution.charAt(i)) ? Number(rv.solution.charAt(i)) : (at < (c.at || 0) ? c.from : c.to);
      if (seen === c.to) continue;   // taken under the new key already
      var was = typeof rv.correct === 'string' && /[01]/.test(rv.correct.charAt(i)) ? rv.correct.charAt(i) === '1' : pick === seen;
      d += (pick === c.to ? 1 : 0) - (was ? 1 : 0);
    }
    return d;
  }
  function histNeeded() { return S.histWant > (S.histSince || 0) || !!S.histBefore || typeof S.histSince !== 'number' || (corrSig() || null) !== (S.accSig || null); }

  // ─── Applying server data locally ────────────────────────────────────────
  function setLocalStats(serverStats) {
    S.lastStats = serverStats;
    var pend = S.outbox.reduce(function (a, x) {
      a.att += x.attempted; a.cor += x.correct; a.n += 1; a.t += x.timeSec; return a;
    }, { att: 0, cor: 0, n: 0, t: 0 });
    var fix = accDeltaSum();   // answers whose key was corrected since: right to wrong is -1, wrong to right is +1
    Storage._set(STORAGE_KEYS.STATS, {
      totalAttempted: serverStats.totalAttempted + pend.att,
      totalCorrect: Math.max(0, serverStats.totalCorrect + pend.cor + fix),
      totalIncorrect: Math.max(0, serverStats.totalIncorrect + (pend.att - pend.cor) - fix),
      completedExams: serverStats.completedExams + pend.n,
      totalTimeSpentSec: serverStats.totalTimeSpentSec + pend.t
    });
  }

  function labelFor(m, et, sub, ss) {
    try {
      var mod = App.config.modules.filter(function (x) { return x.id === m; })[0];
      var f = mod.subSubjects[et][sub].filter(function (x) { return x.id === ss; })[0];
      return f ? f.label : ss;
    } catch (e) { return ss; }
  }

  function applyScopes(scopes) {
    var progress = Storage.getProgress(), progCh = false;
    var inc = Storage.getIncorrect(), flg = Storage.getFlagged(), incCh = false, flgCh = false;
    var incIdx = {}, flgIdx = {};
    inc.forEach(function (q) { incIdx[q.uid] = q; });
    flg.forEach(function (q) { flgIdx[q.uid] = q; });
    var incRemoved = {}, flgRemoved = {};

    Object.keys(scopes || {}).forEach(function (scope) {
      if (!SCOPE_RE.test(scope)) return;
      var sc = scopes[scope] || {};
      var p = sc.progress;
      if (p && isObj(p)) {
        var mp = S.meta.progress[scope];
        if (!mp || cmp(p, mp) > 0) {
          S.meta.progress[scope] = p; delete S.dirty['p|' + scope];
          var o = {}; Object.keys(p).forEach(function (k) { if (k !== 'epoch' && k !== 'rev') o[k] = p[k]; });
          progress[scope] = o; progCh = true;
        }
      }
      Object.keys(sc.incorrect || {}).forEach(function (qid) {
        var e = sc.incorrect[qid], m = metaMap('i', scope), cur = m[qid], uid = scope + '|' + qid;
        if (cur && cmp(e, cur) <= 0) return;
        m[qid] = e; delete S.dirty['i|' + scope + '|' + qid];
        if (e.removed) { if (incIdx[uid]) { incRemoved[uid] = true; incCh = true; } }
        else if (incIdx[uid]) { incIdx[uid].userAnswer = e.userAnswer; incCh = true; }
      });
      Object.keys(sc.flags || {}).forEach(function (qid) {
        var e = sc.flags[qid], m = metaMap('f', scope), cur = m[qid], uid = scope + '|' + qid;
        if (cur && cmp(e, cur) <= 0) return;
        m[qid] = e; delete S.dirty['f|' + scope + '|' + qid];
        if (e.removed && flgIdx[uid]) { flgRemoved[uid] = true; flgCh = true; }
      });
    });

    if (progCh) Storage._set(STORAGE_KEYS.PROGRESS, progress);
    if (incCh) Storage._set(STORAGE_KEYS.INCORRECT, inc.filter(function (q) { return !incRemoved[q.uid]; }));
    if (flgCh) Storage._set(STORAGE_KEYS.FLAGGED, flg.filter(function (q) { return !flgRemoved[q.uid]; }));
    return progCh || incCh || flgCh;
  }

  function loadQuestions(scope) {
    if (!fileCache[scope]) {
      var p = scope.split('|');
      fileCache[scope] = fetch('data/' + p[0] + '/' + p[1] + '/' + p[2] + '/' + p[3] + '.json')
        .then(function (r) { if (!r.ok) throw new Error('missing'); return r.json(); })
        .then(function (d) { return Array.isArray(d.questions) ? d.questions : []; })
        .catch(function (e) { delete fileCache[scope]; throw e; });
    }
    return fileCache[scope];
  }

  // Rebuilds list entries that the account has but this device does not (question text comes from the static files).
  async function hydrateMissing() {
    var inc = Storage.getIncorrect(), flg = Storage.getFlagged(), have = {};
    inc.forEach(function (q) { have['i|' + q.uid] = 1; });
    flg.forEach(function (q) { have['f|' + q.uid] = 1; });
    var need = {};
    function collect(kind, root) {
      Object.keys(root).forEach(function (scope) {
        Object.keys(root[scope]).forEach(function (qid) {
          var e = root[scope][qid], uid = scope + '|' + qid;
          if (e.removed || have[kind + '|' + uid] || unavailable[uid]) return;
          (need[scope] = need[scope] || []).push({ kind: kind, qid: qid, e: e, uid: uid });
        });
      });
    }
    collect('i', S.meta.incorrect); collect('f', S.meta.flags);
    var scopeKeys = Object.keys(need), changed = false;
    for (var i = 0; i < scopeKeys.length; i++) {
      var scope = scopeKeys[i], qs;
      try { qs = await loadQuestions(scope); } catch (err) { continue; } // offline: try again at the next pull
      var p = scope.split('|');
      need[scope].forEach(function (n) {
        var q = qs.filter(function (x) { return String(x.id) === n.qid; })[0];
        if (!q) { unavailable[n.uid] = true; return; }
        var base = { module: p[0], examType: p[1], subject: p[2], subSubject: p[3], id: q.id, question: q.question,
          options: q.options, answer: q.answer, explanation: q.explanation, uid: n.uid };
        if (n.kind === 'i') {
          base.subSubjectLabel = labelFor(p[0], p[1], p[2], p[3]);
          base.userAnswer = n.e.userAnswer; base.addedAt = n.e.addedAt || n.e.updatedAt;
          inc.push(base);
        } else { base.flaggedAt = n.e.flaggedAt || n.e.updatedAt; flg.push(base); }
        changed = true;
      });
    }
    if (changed) { Storage._set(STORAGE_KEYS.INCORRECT, inc); Storage._set(STORAGE_KEYS.FLAGGED, flg); }
    return changed;
  }

  function mergeHistory(attempts) {
    if (!attempts || !attempts.length) return false;
    var hist = Storage.getExamHistory(), ids = {};
    hist.forEach(function (h) { if (h.attemptId) ids[h.attemptId] = 1; });
    var added = false;
    attempts.forEach(function (a) {
      if (ids[a.attempt_id]) return;
      hist.push({
        module: a.module, examType: a.exam_type, subject: a.subject, subSubject: a.sub_subject, scope: a.scope,
        score: a.score, correct: a.correct, total: a.total, attempted: a.attempted, timeSec: a.time_sec,
        id: a.created_at, attemptId: a.attempt_id,
        retry: a.review && a.review.meta && a.review.meta.retry ? true : undefined
      });
      added = true;
    });
    if (!added) return false;
    hist.sort(function (x, y) { return y.id - x.id; });
    if (hist.length > Storage.caps().history) hist.length = Storage.caps().history;
    Storage._set(STORAGE_KEYS.EXAM_HISTORY, hist);
    return true;
  }

  // ─── History download ────────────────────────────────────────────────────
  // Another device's exams come in through POST /api/history (newest first, 100 a page). The cursor is kept on this device;
  // each run asks from 5 minutes before it, and attempts already here are skipped by attemptId. Quiet on every failure:
  // the next pull tries again. The full result of the newest exams is rebuilt from the review plus the question files.
  var HIST_OVERLAP_MS = 5 * 60 * 1000, HIST_REBUILD = 40 /* the older limit; Storage.caps().results applies */, histRunning = false, histAgain = false, histFails = 0;

  // Why a result could not be rebuilt (last 10), readable at /?histdiag=1 so a problem can be diagnosed on a phone.
  function whyNot(a, why) {
    S.histLog = (S.histLog || []).concat([{ id: String(a.attempt_id || '').slice(0, 8), scope: a.scope || '-', et: a.exam_type, n: a.review && a.review.keys ? a.review.keys.length : 0, why: why }]).slice(-10);
    return false;
  }
  // A retry done on another device folds into the topic's stored result the way it does on the device that ran it:
  // every question keeps its newest outcome (compared by the time it was answered), so the order in which retries and the
  // original exam arrive does not matter, and repeating one changes nothing. A retry that arrives before its exam waits in S.retryQ.
  function retryKey(a) { return Storage.resultsKey({ module: a.module, examType: a.exam_type, subject: a.subject || undefined, subSubject: a.sub_subject || undefined }); }
  function foldRetry(key, at, rv) {
    var all = Storage._get(STORAGE_KEYS.LAST_RESULTS) || {}, rec = all[key];
    if (!rec || !Array.isArray(rec.perQuestion)) return null;
    var idx = {}, per = rec.perQuestion.map(function (p, i) { idx[(p._subject || '') + '|' + (p._subSubject || '') + '|' + p.id] = i; return Object.assign({}, p); }), n = 0;
    rv.keys.forEach(function (k, i) {
      var p = k.split('|'), j = idx[p[2] + '|' + p[3] + '|' + p[4]], pick = rv.answers[i];
      if (j === undefined || !(pick >= 0) || at <= (per[j].at || rec.completedAt || 0)) return;
      per[j].userAnswer = pick; per[j].correct = pick === per[j].answer; per[j].answered = true; per[j].at = at; n++;
    });
    if (!n) return false;
    var correct = per.filter(function (p) { return p.correct; }).length, unanswered = per.filter(function (p) { return !p.answered; }).length;
    Storage.saveLastResults(key, Object.assign({}, rec, { perQuestion: per, correct: correct, unanswered: unanswered, incorrect: per.length - correct - unanswered,
      score: Math.round(correct / per.length * 100), completedAt: Math.max(rec.completedAt || 0, at) }));
    return true;
  }
  function takeRetry(a) {
    var rv = a.review || {}, at = a.client_ts || a.created_at, key = retryKey(a);
    if (!Array.isArray(rv.keys) || !Array.isArray(rv.answers)) return false;
    var r = foldRetry(key, at, rv);
    if (r === null) {   // no result for this topic here yet: keep it until the exam itself arrives
      var q = S.retryQ = S.retryQ || {}, list = q[key] = q[key] || [];
      if (!list.some(function (x) { return x.at === at; })) list.push({ at: at, keys: rv.keys, answers: rv.answers });
      if (list.length > 10) list.shift();
      var ks = Object.keys(q); if (ks.length > 20) delete q[ks[0]];
      return false;
    }
    return r;
  }
  function drainRetries(key) {
    var list = S.retryQ && S.retryQ[key], ch = false;
    if (!list) return false;
    list.forEach(function (x) { if (foldRetry(key, x.at, x)) ch = true; });
    delete S.retryQ[key];
    return ch;
  }
  async function rebuildResult(a) {
    var rv = a.review || {}, meta = rv.meta || {};
    if (meta.retry) return !a.scope && takeRetry(a);   // only a topic's retry folds into its result (the same rule as on the device that ran it)
    if (!Array.isArray(rv.keys) || !rv.keys.length) return whyNot(a, 'no review stored');
    if (a.module === 'mixed' && a.scope !== 'custom') return whyNot(a, 'mixed run');
    var partial = !!meta.partial || /_partial$/.test(a.scope || '');
    var cfg = { module: a.module, examType: a.exam_type, subject: a.subject || undefined, subSubject: a.sub_subject || undefined,
      scope: (a.scope || '').replace(/_partial$/, '') || undefined, partial: partial || undefined, title: meta.title || undefined };
    if (!cfg.scope && cfg.subject && cfg.subSubject) cfg.subSubjectLabel = labelFor(cfg.module, cfg.examType, cfg.subject, cfg.subSubject);
    var key = Storage.resultsKey(cfg), at = a.client_ts || a.created_at;
    var all = Storage._get(STORAGE_KEYS.LAST_RESULTS) || {};
    if (cfg.scope ? all[key + '#' + at] : (all[key] && (all[key].completedAt || 0) >= at)) return false;
    var per = [], files = {}, correct = 0, unanswered = 0, skipped = 0;
    for (var i = 0; i < rv.keys.length; i++) {
      var p = rv.keys[i].split('|'), scope = p.slice(0, 4).join('|');
      if (!files[scope]) { try { files[scope] = await loadQuestions(scope); } catch (e) { files[scope] = e.message === 'missing' ? [] : null; } }
      if (files[scope] === null) return whyNot(a, 'offline');   // retried at the next pull
      var q = files[scope].filter(function (x) { return String(x.id) === p[4]; })[0];
      if (!q) { skipped++; continue; }                          // edited or removed since the exam: the rest is still shown
      var picked = rv.answers[i], answered = Number.isInteger(picked) && picked >= 0, right = answered && picked === q.answer;
      if (right) correct++; if (!answered) unanswered++;
      per.push({ id: q.id, question: q.question, options: q.options, answer: q.answer, explanation: q.explanation,
        userAnswer: answered ? picked : undefined, correct: right, answered: answered, flagged: false, at: at,
        _module: p[0], _examType: p[1], _subject: p[2], _subSubject: p[3], _subSubjectLabel: labelFor(p[0], p[1], p[2], p[3]) });
    }
    if (!per.length) return whyNot(a, 'none of its ' + rv.keys.length + ' questions exist now');
    if (skipped) whyNot(a, 'rebuilt without ' + skipped + ' edited or removed questions');
    var rec = { config: cfg, score: Math.round(correct / per.length * 100), total: per.length, correct: correct, incorrect: per.length - correct - unanswered,
      unanswered: unanswered, timeSec: a.time_sec || 0, completedAt: at, perQuestion: per };
    if (cfg.scope) Storage.saveAttempt(key, rec); else { Storage.saveLastResults(key, rec); drainRetries(key); }
    return true;
  }

  async function runHistory() {
    if (histRunning) { histAgain = true; return; }   // a newer exam arrived during a download: go round again, never skip it
    if (!canSync()) return;
    histRunning = true; histAgain = false;
    var built = 0, want = S.histWant || 0, accChanged = false, restoring = !S.histSince && !S.histBefore && Storage.getExamHistory().length === 0, restored = false;
    try { if (typeof UI !== "undefined" && UI._corrReady) await UI._corrReady; } catch (e) { /* the file is optional */ }
    var sig = corrSig();
    if (sig !== (S.accSig || null)) { S.accSig = sig; S.accDelta = {}; S.histSince = 0; S.histBefore = null; S.histNewest = 0; accChanged = true; save(); }
    try {
      for (var page = 0; page < 200; page++) {
        if (opsBlocked() || !canSync()) break;   // high-load 'off' or maintenance: paused, resumes at the next pull
        var first = !S.histBefore, body = { since: Math.max(0, (S.histSince || 0) - HIST_OVERLAP_MS) };
        if (S.histBefore) body.before = S.histBefore;
        var res = await authed(function (force) { return api('/history', 'POST', body, { forceRefresh: force }); });
        if (res.epoch !== S.baseEpoch) { whyNot({ scope: '-', exam_type: '-' }, 'epoch differs: server ' + res.epoch + ', device ' + S.baseEpoch); break; }
        var rows = res.attempts || [];
        if (first && rows.length) S.histNewest = rows[0].created_at;
        var ch = mergeHistory(rows);
        if (sig) rows.forEach(function (r) { var d = accDeltaOf(r), had = (S.accDelta || {})[r.attempt_id] || 0; if (d !== had) { (S.accDelta = S.accDelta || {})[r.attempt_id] = d; if (!d) delete S.accDelta[r.attempt_id]; accChanged = true; } });
        for (var i = 0; i < rows.length && built < Storage.caps().results; i++) {
          if (!rows[i].review) continue;
          try { if (await rebuildResult(rows[i])) { built++; ch = true; } } catch (e) { /* file not available now */ }
        }
        if (restoring && res.next && typeof UI !== 'undefined' && UI.restoreBar) { restored = true; UI.restoreBar(Storage.getExamHistory().length, (Storage.getStats() || {}).completedExams || 0); }
        if (res.next) S.histBefore = res.next;
        else { S.histSince = Math.max(S.histSince || 0, S.histNewest || 0, want); S.histBefore = null; S.histNewest = 0; S.histVer = S.dataVersion; }
        save();
        if (accChanged && S.lastStats) { accChanged = false; setLocalStats(S.lastStats); ch = true; }
        if (ch) refreshView();
        if (!res.next) break;
        var h = highLoad();
        await new Promise(function (r) { setTimeout(r, h && h.sync === 'slow' ? 5000 : 300); });
      }
      histFails = 0; if (S.histErr) { S.histErr = null; save(); }
    } catch (err) {
      // Quiet for the student, but remembered (S.histErr) and retried a few times, then at the next pull.
      S.histErr = { code: (err && err.code) || 'error', status: (err && err.status) || 0, at: now() }; save();
      if (histFails < 3 && !(err && err.status === 401)) setTimeout(runHistory, 20000 * (++histFails));
    }
    finally { if (restored && typeof UI !== 'undefined' && UI.restoreBar) UI.restoreBar(null); histRunning = false; if (histAgain) { histAgain = false; setTimeout(runHistory, 300); } }
  }

  // Remembers on this device that the signed-in person is an admin, so the app can show hidden topics (a display convenience only).
  function setAdminFlag(on) {
    var was = lsGet('dqb_is_admin') === '1';
    if (on) lsSet('dqb_is_admin', '1'); else lsDel('dqb_is_admin');
    if (was !== !!on) { try { window.dispatchEvent(new Event('recall:admin')); } catch (e) {} }
  }

  async function applyState(state) {
    if (window.Resume) Resume.merge(state.sessions);
    S.baseEpoch = state.epoch;
    if (typeof state.isAdmin === 'boolean') { S.isAdmin = state.isAdmin; setAdminFlag(state.isAdmin); }   // only /api/state says; the server still checks every admin call
    if (state.profile && state.profile.firstName) S.name = { firstName: state.profile.firstName, lastName: state.profile.lastName || '' };
    var ch = applyScopes(state.scopes);
    ch = mergeHistory(state.attempts) || ch;
    if (state.settings && state.settings.updatedAt > (S.settingsAt || 0) && !S.settingsDirty) {
      Storage._set(STORAGE_KEYS.SETTINGS, state.settings.data); S.settingsAt = state.settings.updatedAt; ch = true;
    }
    setLocalStats(state.stats);
    ch = (await hydrateMissing()) || ch;
    S.lastPull = now();
    if (Number.isInteger(state.dataVersion)) { S.dataVersion = state.dataVersion; S.lastFullPull = S.lastPull; }
    // The server says when the last exam was saved. If that field is missing (older database), any version change triggers a check.
    var haveLast = Number.isInteger(state.lastExamAt), verChanged = !haveLast && Number.isInteger(state.dataVersion) && state.dataVersion !== S.histVer;
    if (haveLast && state.lastExamAt > (S.histSince || 0)) S.histWant = state.lastExamAt;
    save();
    if (ch) refreshView();
    if (S.histWant > (S.histSince || 0) || S.histBefore || typeof S.histSince !== 'number' || verChanged || (corrSig() || null) !== (S.accSig || null)) setTimeout(runHistory, 300);
  }

  // Another device reset the account: mirror that here (flags are kept).
  async function adoptRemoteReset(state) {
    var keep = Storage.getFlagged();
    wipeLocalData();
    if (keep.length) Storage._set(STORAGE_KEYS.FLAGGED, keep);
    S.meta.progress = {}; S.meta.incorrect = {};
    Object.keys(S.dirty).forEach(function (k) { if (k.charAt(0) !== 'f') delete S.dirty[k]; });
    S.outbox = []; S.settingsAt = 0; S.settingsDirty = false;
    S.histSince = 0; S.histBefore = null; S.histNewest = 0; S.histWant = 0; S.accDelta = {}; S.accSig = null;
    await applyState(state);
    if (typeof UI !== 'undefined' && UI.toast) UI.toast('Progress was reset on another device.', 'success');
  }

  function refreshView() {
    try {
      if (typeof App === 'undefined' || typeof UI === 'undefined') return;
      var p = App.currentPage;
      if (REFRESHABLE.indexOf(p) === -1) return;
      UI._silent = true;
      Promise.resolve(App._renderPage(p, App.currentParams)).catch(function () {}).then(function () { UI._silent = false; });
    } catch (e) { /* never break the page */ }
  }

  // ─── Sync loop ───────────────────────────────────────────────────────────
  function canSync() {
    return !!(active && !opsBlocked() && !deleting && provider && user && user.emailVerified !== false && S.uid && user.uid === S.uid && navigator.onLine !== false);
  }
  function schedule(ms) {
    if (!tracking() || !active) { renderStatusIfOpen(); return; }
    clearTimeout(timer);
    if (highLoad()) ms = Math.max(ms, 30000);   // high-load mode batches uploads
    timer = setTimeout(function () { syncNow(); }, ms);
    renderStatusIfOpen();
  }

  async function syncNow(reason) {
    if (!canSync()) { setStatus(navigator.onLine === false ? 'offline' : (active && opsBlocked() ? 'highload' : 'idle')); return false; }
    if (syncing) { again = true; return false; }
    syncing = true; setStatus('syncing');
    try {
      await runSync(reason);
      backoff = 0; verifyRetried = false; setStatus('idle');
      return true;
    } catch (err) {
      handleSyncError(err);
      return false;
    } finally {
      syncing = false;
      if (again) { again = false; schedule(1000); }
    }
  }

  async function authed(fn) { // one retry with a fresh token on 401
    try { return await fn(false); }
    catch (e) { if (e instanceof SyncError && e.status === 401) return await fn(true); throw e; }
  }

  async function runSync(reason) {
    var hiding = reason === 'hide';
    if (S.pendingReset) {
      var r = await authed(function (force) { return api('/reset', 'POST', { fromEpoch: S.pendingReset.fromEpoch }, { forceRefresh: force, keepalive: hiding }); });
      S.baseEpoch = r.epoch; S.pendingReset = null; save();
    }
    for (var round = 0; round < 20; round++) {
      var pl = buildPayload();
      if (pl.empty) break;
      var res;
      try { res = await authed(function (force) { return api('/sync', 'POST', pl.body, { forceRefresh: force, keepalive: hiding }); }); }
      catch (err) {
        // One refused exam must not block everything behind it: set it aside (kept on this device) and carry on.
        var m = err && err.status === 400 && err.data && /^attempts\[(\d+)\]/.exec(err.data.message || '');
        var refused = m && pl.attempts[Number(m[1])];
        if (!refused) throw err;
        S.parked = (S.parked || []).concat(refused).slice(-20);
        S.outbox = S.outbox.filter(function (a) { return a !== refused; });
        save(); continue;
      }
      var accepted = {};
      (res.acceptedAttempts || []).forEach(function (id) { accepted[id] = 1; });
      if (window.Resume && pl.body.endSessions) Resume.cleared(pl.body.endSessions);
      var rejectedStale = {};
      (res.rejectedAttempts || []).forEach(function (x) { if (x.reason === 'stale_epoch') rejectedStale[x.attemptId] = 1; });
      S.outbox = S.outbox.filter(function (a) { return !accepted[a.attemptId] && !rejectedStale[a.attemptId]; });
      var rateLimited = (res.rejectedAttempts || []).some(function (x) { return x.reason === 'rate_limited'; });
      if (res.droppedStale) { await adoptRemoteReset(res.state); save(); break; }
      pl.sent.forEach(function (s) { if (S.dirty[s.key] === s.rev) delete S.dirty[s.key]; });
      if (pl.body.settings) S.settingsDirty = false;
      S.baseEpoch = res.epoch;
      applyScopes(res.scopes);
      setLocalStats(res.stats);
      // The server confirms nothing else changed the account since this device last pulled: our own write is the only
      // difference, and we already hold it, so the next pull can be the cheap "unchanged" answer.
      if (res.inSync === true && Number.isInteger(res.dataVersion)) S.dataVersion = res.dataVersion;
      S.lastSync = now(); save();
      if (rateLimited) { schedule(10 * 60 * 1000); break; }
    }
    if (!hiding && (now() - S.lastPull > pullGapMs() || reason === 'force')) await pull();
    refreshView();
  }

  // True when this device may send the data version it holds (it did a full pull recently and the switch is on).
  function canSkipPull() {
    return conditionalPull && Number.isInteger(S.dataVersion) && S.lastFullPull > 0 && now() - S.lastFullPull < FULL_PULL_MS && !S.pendingReset;
  }

  async function pull(forceFull) {
    var path = '/state' + (!forceFull && canSkipPull() ? '?v=' + S.dataVersion : '');
    var res = await authed(function (force) { return api(path, 'GET', undefined, { forceRefresh: force }); });
    if (res.unchanged === true) {
      // Nothing changed since the last full pull: keep everything, only note the time (and the admin flag, which the server still reports).
      if (res.epoch !== S.baseEpoch) return pull(true);   // should not happen (a reset raises the version); take the full state to be safe
      if (typeof res.isAdmin === 'boolean') { S.isAdmin = res.isAdmin; setAdminFlag(res.isAdmin); }
      S.lastPull = now(); save();
      // An interrupted download carries on; a device that signed in before this feature existed (no cursor yet) starts it once.
      if (histNeeded()) setTimeout(runHistory, 300);
      return res;
    }
    // A device that has never pulled this account yet (just signed in) is empty anyway: no 'reset on another device' notice.
    if (res.epoch > S.baseEpoch && !S.pendingReset && S.lastPull > 0) { await adoptRemoteReset(res); return res; }
    await applyState(res);
    return res;
  }

  function handleSyncError(err) {
    var code = err && err.code, st = err && err.status;
    if (st === 403 && code === 'email_not_verified') { setStatus('unverified'); clearTimeout(timer); backstopUnverified(); return; }   // no backoff retry
    if (code === 'resource_exhausted' || (st === 503 && code !== 'busy')) setStatus('paused');
    else if (st === 401) setStatus('auth');
    else if (code === 'account_blocked') { setStatus('blocked'); return; }   // removed by the administrator: nothing to retry
    else if (navigator.onLine === false || !(err instanceof SyncError)) setStatus('offline');
    else setStatus('error', code);
    if (st === 401) return; // needs the person; do not hammer
    backoff = backoff ? Math.min(backoff * 2, 5 * 60 * 1000) : 5000;
    var jitter = backoff * (0.5 + Math.random());
    clearTimeout(timer);
    timer = setTimeout(function () { syncNow(); }, jitter);
  }

  function setStatus(kind, detail) {
    status = { kind: kind, detail: detail || '' };
    renderStatusIfOpen();
  }

  // ─── Local data helpers ──────────────────────────────────────────────────
  function wipeLocalData() { // clears ALL of the app's own progress keys, flags included
    Orig.resetAll.call(Storage);
  }
  function hasLocalData() {
    return Storage.getExamHistory().length > 0 || Storage.getIncorrect().length > 0 || Storage.getFlagged().length > 0 ||
      Object.keys(Storage.getProgress()).length > 0 || (Storage.getStats().completedExams || 0) > 0;
  }
  function snapshotLocal(label) {
    var snap = { at: now(), label: label, data: {} };
    Object.keys(STORAGE_KEYS).forEach(function (k) {
      if (k === 'LAST_RESULTS' || k === 'TOPIC_EXAMS') return;   // bulky, device-local and re-creatable: not part of the safety backup
      var v = k === 'EXAM_HISTORY' ? (Storage.getExamHistory().length ? JSON.stringify(Storage.getExamHistory()) : null) : lsGet(STORAGE_KEYS[k]);   // the history may live in IndexedDB
      if (v != null) snap.data[STORAGE_KEYS[k]] = v;
    });
    var key = 'dqb_backup_' + label;
    var prev = lsGet(key);
    if (prev && label === 'guest') lsSet('dqb_backup_guest_prev', prev);
    lsSet(key, JSON.stringify(snap));
  }
  function guestBackupExists() { return !!lsGet('dqb_backup_guest'); }

  // ─── Guest progress import (Phase 4) ─────────────────────────────────────
  // The copy of the guest's progress lives in dqb_backup_guest (made at sign-in).
  // Rules: a brand-new (empty, never reset) account receives it automatically;
  // an account that already has data only receives it when the person asks, and
  // import only ADDS what the account does not have. It never overwrites.
  var BACKUP_KEY = 'dqb_backup_guest', BACKUP_DONE_KEY = 'dqb_backup_guest_imported';

  function readBackup() {
    var snap = parseJson(lsGet(BACKUP_KEY), null);
    if (!isObj(snap) || !isObj(snap.data)) return null;
    function g(k) { return parseJson(snap.data[STORAGE_KEYS[k]], null); }
    var prog = g('PROGRESS'), inc = g('INCORRECT'), flg = g('FLAGGED'), hist = g('EXAM_HISTORY');
    return {
      at: snap.at || 0,
      progress: isObj(prog) ? prog : {},
      incorrect: Array.isArray(inc) ? inc : [],
      flagged: Array.isArray(flg) ? flg : [],
      history: Array.isArray(hist) ? hist.slice(0, 100) : []
    };
  }
  function backupCounts() {
    var b = readBackup();
    if (!b) return null;
    var c = { exams: b.history.length, incorrect: b.incorrect.length, flagged: b.flagged.length, topics: Object.keys(b.progress).length };
    return (c.exams || c.incorrect || c.flagged || c.topics) ? c : null;
  }
  function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }
  function countsText(c) {
    var parts = [];
    if (c.exams) parts.push(plural(c.exams, 'exam'));
    if (c.incorrect) parts.push(plural(c.incorrect, 'incorrect question'));
    if (c.flagged) parts.push(plural(c.flagged, 'saved question'));
    if (c.topics) parts.push('progress in ' + plural(c.topics, 'topic'));
    return parts.join(', ');
  }

  function importGuest() {
    var b = readBackup();
    if (!b || !tracking()) return null;
    var raw = lsGet(BACKUP_KEY);
    var done = { exams: 0, incorrect: 0, flagged: 0, topics: 0 };
    function idOrNull(v) { return typeof v === 'string' && ID_RE.test(v) ? v : null; }
    function has(root, scope, qid) { return !!(root[scope] && root[scope][qid]); }

    // progress (one entry per topic)
    Object.keys(b.progress).forEach(function (scope) {
      var o = b.progress[scope];
      if (!SCOPE_RE.test(scope) || !isObj(o) || S.meta.progress[scope]) return;
      var p = scope.split('|'), data = {};
      Object.keys(o).forEach(function (k) { if (k !== 'updatedAt' && k !== 'epoch' && k !== 'rev') data[k] = o[k]; });
      Storage.setSubjectProgress(p[0], p[1], p[2], p[3], data);
      done.topics++;
    });

    // incorrect questions
    var haveInc = {};
    Storage.getIncorrect().forEach(function (q) { haveInc[q.uid] = 1; });
    b.incorrect.forEach(function (q) {
      if (!isObj(q)) return;
      var scope = scopeOf(q), qid = qidOf(q);
      if (!scope || !qid) return;
      var uid = scope + '|' + qid;
      if (haveInc[uid] || has(S.meta.incorrect, scope, qid)) return; // cloud wins, including removals
      Storage.addIncorrect(q); haveInc[uid] = 1; done.incorrect++;
    });

    // flags
    var haveFlg = {};
    Storage.getFlagged().forEach(function (q) { haveFlg[q.uid] = 1; });
    b.flagged.forEach(function (q) {
      if (!isObj(q)) return;
      var scope = scopeOf(q), qid = qidOf(q);
      if (!scope || !qid) return;
      var uid = scope + '|' + qid;
      if (haveFlg[uid] || has(S.meta.flags, scope, qid)) return;
      if (Storage.toggleFlag(q)) { haveFlg[uid] = 1; done.flagged++; }
    });

    // exam history -> attempts (stats are derived on the server from these)
    var hist = Storage.getExamHistory(), haveHist = {}, queued = {};
    hist.forEach(function (h) { if (h.attemptId) haveHist[h.attemptId] = 1; });
    S.outbox.forEach(function (a) { queued[a.attemptId] = 1; });
    var dev = deviceId().replace(/[^A-Za-z0-9]/g, '').slice(0, 8);
    b.history.forEach(function (h) {
      if (!isObj(h) || !Number.isInteger(h.id) || h.id < 0) return;
      var id = 'imp-' + dev + '-' + h.id;       // same exam imported twice = same id = stored once
      if (haveHist[id] || queued[id]) return;
      var total = h.total, correct = h.correct;
      var attempted = Number.isInteger(h.attempted) ? h.attempted : total;
      var timeSec = Number.isInteger(h.timeSec) ? Math.min(Math.max(h.timeSec, 0), 86400) : 0;
      if (!Number.isInteger(total) || total < 0 || total > 1000) return;
      if (!Number.isInteger(attempted) || attempted < 0 || attempted > total) return;
      if (!Number.isInteger(correct) || correct < 0 || correct > attempted) return;
      if (!Number.isInteger(h.score) || h.score < 0 || h.score > 100) return;
      if (!ID_RE.test(String(h.module)) || !ID_RE.test(String(h.examType))) return;
      S.outbox.push({
        attemptId: id, module: h.module, examType: h.examType,
        subject: idOrNull(h.subject), subSubject: idOrNull(h.subSubject),
        scope: typeof h.scope === 'string' && /^[A-Za-z0-9_|-]{1,60}$/.test(h.scope) ? h.scope : null,
        score: h.score, correct: correct, total: total, attempted: attempted,
        timeSec: timeSec, clientTs: h.id, review: null
      });
      hist.push({
        module: h.module, examType: h.examType, subject: h.subject, subSubject: h.subSubject, scope: h.scope,
        score: h.score, correct: correct, total: total, attempted: attempted, timeSec: timeSec,
        id: h.id, attemptId: id
      });
      done.exams++;
    });
    hist.sort(function (x, y) { return y.id - x.id; });
    if (hist.length > 100) hist.length = 100;
    Storage._set(STORAGE_KEYS.EXAM_HISTORY, hist);

    // the copy is kept under a new name (never deleted) so the offer disappears
    if (raw) lsSet(BACKUP_DONE_KEY, raw);
    lsDel(BACKUP_KEY);
    S.lastImport = { at: now(), exams: done.exams, incorrect: done.incorrect, flagged: done.flagged, topics: done.topics };
    save();
    setLocalStats(S.lastStats || { totalAttempted: 0, totalCorrect: 0, totalIncorrect: 0, completedExams: 0, totalTimeSpentSec: 0 });
    schedule(500);
    refreshView();
    return done;
  }

  // Runs once, right after the first pull following a sign-in that found guest data on the device.
  function handleGuestAfterPull(state) {
    S.guestPending = false;
    save();
    var empty = !!state && state.epoch === 0 && !Object.keys(state.scopes || {}).length && !(state.attempts || []).length;
    if (!empty) return;                       // existing account: offer only (button in the account window)
    var done = importGuest();
    if (done && (done.exams || done.incorrect || done.flagged || done.topics) && typeof UI !== 'undefined' && UI.toast) {
      UI.toast('Your progress from before signing in was added to this account.', 'success');
    }
  }

  // ─── Auth hooks ──────────────────────────────────────────────────────────
  async function onAuth(u) {
    user = u ? { uid: u.uid, email: u.email || '', providerId: u.providerId || '', displayName: u.displayName || '', emailVerified: u.emailVerified !== false } : null;
    if (!u) { stopVerifyPoll(); renderHeader(); renderStatusIfOpen(); return; }
    if (!user.emailVerified) { await onUnverified(u); return; }   // strict: only an explicit false counts as unverified
    stopVerifyPoll(); verifyRetried = false;
    try {
      if (S.uid && S.uid !== u.uid) {
        // Leftovers from a different account on this device: keep a copy, never mix.
        snapshotLocal('account_' + S.uid.slice(0, 12));
        wipeLocalData(); S = freshStore();
      }
      if (!S.uid) {
        var hadGuest = hasLocalData();
        if (hadGuest) snapshotLocal('guest');
        wipeLocalData();
        S = freshStore(); S.uid = u.uid;
        S.guestPending = hadGuest;   // decided right after the first pull (see handleGuestAfterPull)
      }
      S.profile = { email: u.email || '', providerId: u.providerId || '' };
      save();
      renderHeader();
      setStatus('syncing');
      var firstLoad = !S.lastPull;
      if (firstLoad) showLoading();
      var first;
      try { first = await pull(); } finally { hideLoading(); }
      if (S.guestPending) handleGuestAfterPull(first);
      setStatus('idle');
      refreshView();
      if (pendingCount()) schedule(500);
    } catch (err) {
      handleSyncError(err);
    }
    flushPendingName();
    renderHeader();
    renderStatusIfOpen();
  }

  // ─── Unverified email accounts ───────────────────────────────────────────
  function isUnverified() { return !!(user && user.emailVerified === false); }
  function liveUser() { try { return provider && provider.currentUser ? provider.currentUser() : null; } catch (e) { return null; } }

  // The device stays in guest mode: S.uid is NOT set, so nothing is queued or synced and local progress is untouched.
  async function onUnverified(u) {
    if (S.uid && S.uid !== u.uid) {
      // Leftovers from a different account on this device: same safeguard as for a verified sign-in. (Never the guest's data: a guest has no S.uid.)
      snapshotLocal('account_' + S.uid.slice(0, 12));
      wipeLocalData(); S = freshStore(); save();
    }
    renderHeader(); renderStatusIfOpen();
    if (modalOpen() && view === 'account') renderAccount();
    if (await checkVerified(false)) return;   // the link may already have been opened elsewhere
    maybeShowVerifyPopup();
  }

  // Once per sign-in session (per browser tab), and never over an exam.
  function maybeShowVerifyPopup() {
    if (!active || !isUnverified()) return;
    if (ssGet(VERIFY_POPUP_KEY) === user.uid) return;
    if (typeof App !== 'undefined' && (App.currentPage === 'exam' || App.currentPage === 'resume-exam')) return;
    ssSet(VERIFY_POPUP_KEY, user.uid);
    openModal('verify-email');
  }

  async function checkVerified(manual) {
    if (verifyChecking || !provider || !provider.refreshVerified || !isUnverified()) return false;
    if (!manual && now() - verifyLastCheck < VERIFY_FOCUS_GAP_MS) return false;
    verifyChecking = true; verifyLastCheck = now();
    if (manual) { setFormError(''); verifyHint(''); setBusyUi(true); }
    var ok = false, failed = false;
    try { ok = await provider.refreshVerified(); }
    catch (e) { failed = true; if (manual) setFormError(authMessage(e)); }
    verifyChecking = false;
    if (manual) setBusyUi(false);
    if (ok) { await becameVerified(); return true; }
    if (manual && !failed) verifyHint(vt('notYet'));
    return false;
  }

  // The claim changed after a token refresh and onAuthStateChanged does not fire for that: run the normal sign-in path by hand.
  async function becameVerified() {
    stopVerifyPoll();
    var u = liveUser() || (user && { uid: user.uid, email: user.email, providerId: user.providerId, displayName: user.displayName });
    if (!u) return;
    await onAuth(Object.assign({}, u, { emailVerified: true }));   // snapshots guest data, pulls, merge rules apply
    if (typeof UI !== 'undefined' && UI.toast && typeof document !== 'undefined' && !document.querySelector('.toast')) UI.toast('Email verified. Cloud sync is on.', 'success');
    if (modalOpen()) { if (view === 'verify-email') closeModal(); else renderAccount(); }
  }

  // The same check backs the sync path: a 403 from a stale client first tries one refresh, then one retry.
  async function backstopUnverified() {
    if (verifyRetried || !provider || !provider.refreshVerified) return;
    verifyRetried = true;
    var ok = false;
    try { ok = await provider.refreshVerified(); } catch (e) { ok = false; }
    if (ok) { schedule(300); return; }
    var u = liveUser();
    if (u && u.emailVerified === false) onAuth(u);
  }

  function ensureVerifyPoll() {
    if (verifyPoll || (verifyPollStart && now() - verifyPollStart > VERIFY_POLL_MAX_MS)) return;
    if (!verifyPollStart) verifyPollStart = now();
    verifyPoll = setInterval(function () {
      if (!modalOpen() || view !== 'verify-email' || !isUnverified() || now() - verifyPollStart > VERIFY_POLL_MAX_MS) { stopVerifyPoll(); return; }
      if (!document.hidden) checkVerified(false);
    }, VERIFY_POLL_MS);
  }
  function stopVerifyPoll() { if (verifyPoll) { clearInterval(verifyPoll); verifyPoll = null; } }

  function verifyHint(msg) { var el = $('acct-verify-hint'); if (el) { el.textContent = msg || ''; el.setAttribute('dir', verifyLang() === 'ar' ? 'rtl' : 'ltr'); } }
  function verifyCooldownLeft() {
    var r = parseJson(lsGet(VERIFY_SENT_KEY), null);
    var email = String((user && user.email) || '').toLowerCase();
    if (!r || r.e !== email || !r.t || r.t > now()) return 0;
    var left = VERIFY_COOLDOWN_MS - (now() - r.t);
    return left > 0 ? Math.ceil(left / 1000) : 0;
  }
  function markVerifySent(email) { lsSet(VERIFY_SENT_KEY, JSON.stringify({ e: String(email || '').toLowerCase(), t: now() })); }
  function applyVerifyCooldownUi() {
    var btn = $('acct-resend-btn');
    var left = btn ? verifyCooldownLeft() : 0;
    if (btn) {
      btn.disabled = !!busy || left > 0;
      btn.textContent = left > 0 ? vt('resendWait').replace('{n}', left) : vt('resend');
    }
    if (left > 0 && btn && !verifyCdTimer) verifyCdTimer = setInterval(applyVerifyCooldownUi, 1000);
    if ((left <= 0 || !btn || !modalOpen()) && verifyCdTimer) { clearInterval(verifyCdTimer); verifyCdTimer = null; }
  }
  // One verification email, from our own server when switched on, otherwise (or if anything goes wrong) from Firebase.
  // A "too soon" answer means one was just sent: no second email from the fallback.
  async function sendVerificationEmail() {
    if (customVerifyEmail && provider.getToken) {
      try {
        var r = await Promise.race([api('/send-verification', 'POST'), new Promise(function (_, rej) { setTimeout(function () { rej(new SyncError('timeout', 0)); }, 20000); })]);
        if (!(r && r.fallback)) return 'custom';   // fallback: our 3 emails for today are used up
      }
      catch (e) { if (e && e.code === 'too_soon') return 'custom'; /* any other problem: Firebase's own email */ }
    }
    await provider.sendVerification();
    return 'firebase';
  }
  // Password reset: Recall's own email, with Firebase's as the back-up (on any problem, or after 3 in a day).
  async function sendResetEmail(email) {
    if (customVerifyEmail) {
      try {
        var stop = new AbortController(), timer = setTimeout(function () { stop.abort(); }, 20000);
        var res = await fetch('/api/send-reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email }), signal: stop.signal });
        clearTimeout(timer);
        if (res.status === 429) return 'custom';   // one went out less than a minute ago
        var d = await res.json();
        if (res.ok && d && d.ok) return 'custom';
      } catch (e) { /* Firebase's own email */ }
    }
    await provider.resetPassword(email);
    return 'firebase';
  }
  var langBusy = false;
  function switchVerifyLang() {
    if (langBusy) return;
    var view0 = $('account-view'), box = view0 && view0.closest('.modal-box');
    function swap() { lsSet(VERIFY_LANG_KEY, verifyLang() === 'ar' ? 'en' : 'ar'); renderAccount(); }
    if (!box || !box.animate) { swap(); return; }
    langBusy = true;
    var h0 = box.offsetHeight, ease = 'cubic-bezier(.23, 1, .32, 1)';
    var out = box.animate([{ filter: 'blur(0)', opacity: 1 }, { filter: 'blur(0.5rem)', opacity: 0.8 }], { duration: 220, easing: 'ease-in', fill: 'forwards' });
    var done = function () {
      swap();
      var h1 = box.offsetHeight;   // the two languages differ in height: glide between them while blurred
      var back = box.animate([{ filter: 'blur(0.5rem)', opacity: 0.8, height: h0 + 'px' }, { filter: 'blur(0)', opacity: 1, height: h1 + 'px' }], { duration: 380, easing: ease });
      out.cancel();
      back.onfinish = back.oncancel = function () { langBusy = false; };
    };
    out.onfinish = done;
    out.oncancel = function () { langBusy = false; };
  }
  async function sendVerify() {
    if (!provider || !isUnverified() || busy || verifyCooldownLeft() > 0) return;
    setFormError(''); verifyHint(''); setBusyUi(true);
    try {
      await sendVerificationEmail();   // the server counts: from the 3rd Resend it is Firebase's email
      markVerifySent(user && user.email);
      setBusyUi(false);
      verifyHint(vt('sent'));
    } catch (e) { setBusyUi(false); setFormError(authMessage(e)); }
    applyVerifyCooldownUi();
  }

  function attachAuth(p) {
    provider = p;
    authLoadFailed = false;
    p.onChange(onAuth);
    renderHeader();
  }

  async function loadAuthModule() {
    if (provider || !active) return;
    try {
      await import('./auth.js');
      authLoadFailed = false;
    } catch (e) {
      console.warn('[Sync] sign-in module did not load', e);
      authLoadFailed = true;
    }
    renderHeader();
  }

  // ─── Sign-out ────────────────────────────────────────────────────────────
  async function doSignOut(force) {
    if (!provider) return;
    busy = true; renderAccount();
    if (isUnverified()) {   // nothing to flush and NOTHING to wipe: the progress on this device is what they have been studying with
      try {
        await provider.signOut();
        user = null; stopVerifyPoll(); ssDel(VERIFY_POPUP_KEY);   // the pending name is kept: it only flushes for a matching verified account
        busy = false; closeModal(); renderHeader();
        if (typeof UI !== 'undefined' && UI.toast) UI.toast('Signed out. Your progress on this device was kept.', 'success');
      } catch (e) { busy = false; view = 'account'; renderAccount(); setFormError(authMessage(e)); }
      return;
    }
    try {
      if (window.Resume) { await Promise.race([Resume.save(), new Promise(function (r) { setTimeout(r, 4000); })]); Resume.reset(); }
      if (!force && S.uid && canSync() && pendingCount()) {
        await Promise.race([syncNow('force'), new Promise(function (r) { setTimeout(r, 8000); })]);
      }
      if (!force && pendingCount()) { busy = false; view = 'confirm-signout'; renderAccount(); return; }
      await provider.signOut();
      wipeLocalData();
      lsDel(STORE_KEY); clearPendingName(); setAdminFlag(false); S = freshStore(); user = null; fileCache = {}; unavailable = {};
      busy = false; closeModal();
      renderHeader();
      if (typeof UI !== 'undefined' && UI.toast) UI.toast('Signed out.', 'success');
      if (typeof App !== 'undefined') App.navigate('dashboard', {}, { replace: true });
    } catch (e) {
      busy = false; view = 'account'; renderAccount(); setFormError(authMessage(e));
    }
  }

  // ─── Account name (first name required, last name optional) ──────────────
  function setPendingName(email, nm) {
    pendingName = { email: String(email || '').toLowerCase(), first: nm.firstName, last: nm.lastName };
    lsSet(PENDING_NAME_KEY, JSON.stringify(pendingName));
  }
  function clearPendingName() { pendingName = null; lsDel(PENDING_NAME_KEY); }
  function displayName() {
    var n = S.name;
    return n && n.firstName ? 'Dr. ' + n.firstName + (n.lastName ? ' ' + n.lastName : '') : '';
  }
  function nameDraft() { // what the edit form starts with: the saved name, else the Google name split in two
    if (S.name && S.name.firstName) return { first: S.name.firstName, last: S.name.lastName || '' };
    var parts = String((user && user.displayName) || '').trim().split(/\s+/).filter(Boolean);
    return { first: parts[0] || '', last: parts.slice(1).join(' ') };
  }
  async function saveName(nm) { // throws on failure; keeps the name in the sync store on success
    var r = await authed(function (force) { return api('/profile', 'POST', { firstName: nm.firstName, lastName: nm.lastName }, { forceRefresh: force }); });
    S.name = { firstName: r.profile.firstName, lastName: r.profile.lastName || '' };
    save();
    return S.name;
  }
  // Saves the name typed at sign-up. Failures are quiet: it stays queued and is retried at the next sign-in or page load.
  async function flushPendingName() {
    var p = pendingName;
    if (!p || nameFlushing || !provider || !user || !S.uid || user.uid !== S.uid) return;
    if (String(user.email || '').toLowerCase() !== p.email) return;   // never give one person's name to another account
    nameFlushing = true;
    try {
      await saveName({ firstName: p.first, lastName: p.last });
      clearPendingName();
      if (modalOpen() && view === 'account') renderAccount();
    } catch (e) {
      if (e instanceof SyncError && e.status === 400) clearPendingName();   // refused for good: do not retry forever
    } finally { nameFlushing = false; }
  }
  async function doSaveName(form) {
    var nm = window.RecallNames.clean(form.elements.first.value, form.elements.last.value);
    if (!nm.ok) { setFormError(nm.error); return; }
    if (!provider || !user || !S.uid || navigator.onLine === false) { setFormError('Connect to the internet to save your name.'); return; }
    setFormError(''); setBusyUi(true);
    try {
      await saveName(nm);
      setBusyUi(false); view = 'account'; renderAccount();
      if (typeof UI !== 'undefined' && UI.toast) UI.toast('Name saved.', 'success');
    } catch (e) {
      setBusyUi(false);
      setFormError(e instanceof SyncError && e.code === 'bad_name' ? ((e.data && e.data.message) || 'Please choose a different name.')
        : 'Could not save your name. Check your connection and try again.');
    }
  }

  // ─── \"Sync now\" cooldown (button only) ────────────────────────────────────
  function cooldownLeft() {
    var left = MANUAL_SYNC_GAP_MS - (now() - lastManualSync);
    return left > 0 ? Math.ceil(left / 1000) : 0;
  }
  function applyCooldownUi() {
    var btn = $('acct-sync-btn');
    var left = btn ? cooldownLeft() : 0;
    if (btn) {
      btn.disabled = !!busy || left > 0;
      btn.textContent = left > 0 ? 'Sync now (' + left + 's)' : 'Sync now';
    }
    if (left > 0 && btn && !cooldownTimer) cooldownTimer = setInterval(applyCooldownUi, 1000);
    if ((left <= 0 || !btn || !modalOpen()) && cooldownTimer) { clearInterval(cooldownTimer); cooldownTimer = null; }
  }

  // ─── Interface ───────────────────────────────────────────────────────────
  var view = 'signin';
  var $ = function (id) { return document.getElementById(id); };

  var ICON_USER = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>';
  var ICON_MAIL = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/></svg>';
  var ICON_CLOSE = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>';
  var ICON_G = '<svg class="acct-google__g" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z"/><path fill="#FBBC05" d="M10.5 28.7a14.5 14.5 0 010-9.4l-7.9-6.1a24 24 0 000 21.6l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2 1.4-4.9 2.3-8.5 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z"/></svg>';

  function renderHeader() {
    var signIn = $('signin-btn'), acct = $('account-btn'), wipe = $('wipe-history-btn');
    if (!signIn || !acct) return;
    if (!active) { signIn.hidden = true; acct.hidden = true; if (wipe) wipe.hidden = false; return; }
    var signedIn = !!(S.uid || user);
    if (wipe) wipe.hidden = signedIn && !isUnverified();   // signed-in people reset from the account window instead; an unverified account is still local-only
    signIn.hidden = signedIn; acct.hidden = !signedIn;
    var hEmail = (S.profile && S.profile.email) || (user && user.email) || '';
    acct.title = signedIn ? 'Account' + (hEmail ? ' (' + hEmail + ')' : '') : '';
    // A small dot on the account button while the email is not verified (the pop-up is shown only once per session)
    acct.classList.toggle('has-dot', isUnverified());
    acct.setAttribute('aria-label', isUnverified() ? 'Account, email not verified' : 'Account');
    if (isUnverified()) acct.title = 'Account, email not verified';
  }

  function openModal(v) {
    if (!active) return;
    var m = $('account-modal'); if (!m) return;
    view = v || ((S.uid || user) ? 'account' : 'signin');
    lastView = view;
    if (window.RecallLayers) window.RecallLayers.show(m); else m.style.display = 'flex';
    renderAccount();
    if (!provider && !authLoadFailed) loadAuthModule().then(renderAccount);
    var first = m.querySelector('input'); if (first) first.focus();
  }
  function closeModal() {
    var m = $('account-modal'); if (m) { if (window.RecallLayers) window.RecallLayers.hide(m); else m.style.display = 'none'; }
    view = 'signin'; stopVerifyPoll(); verifyPollStart = 0;
  }
  function modalOpen() { var m = $('account-modal'); return !!m && m.style.display !== 'none' && !m.classList.contains('is-closing'); }

  function ago(t) {
    if (!t) return 'not yet';
    var s = Math.round((now() - t) / 1000);
    if (s < 10) return 'just now';
    if (s < 60) return s + ' seconds ago';
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago';
    return Math.round(s / 86400) + ' d ago';
  }
  function statusText() {
    var n = pendingCount();
    var hl0 = highLoad();
    var kind = status.kind;
    if (hl0 && hl0.sync === 'off' && kind === 'idle') kind = 'highload';   // the sign-in pull may have just ended 'idle'
    switch (kind) {
      case 'syncing': return 'Syncing…';
      case 'offline': return 'Offline. ' + (n ? n + ' change' + (n === 1 ? '' : 's') + ' will upload when you are back online.' : 'Changes will upload when you are back online.');
      case 'highload': return 'High-load mode: cloud sync is paused for a while. Your progress is saved on this device and uploads automatically afterwards.';
      case 'paused': return 'Cloud sync is paused. Your progress is saved on this device and will upload automatically.';
      case 'auth': return 'Please sign in again to continue syncing.';
      case 'unverified': return 'Verify your email to enable cloud sync.';
      case 'blocked': return 'This account has been disabled by the administrator. Your progress stays on this device.';
      case 'error': return 'Sync hit a problem and will retry shortly.';
      default:
        if (highLoad()) return 'High-load mode: cloud sync is running slowly' + (n ? ', ' + n + ' change' + (n === 1 ? '' : 's') + ' waiting to upload' : '') + '. Your progress is saved on this device.';
        if (n) return n + ' change' + (n === 1 ? '' : 's') + ' waiting to upload.';
        return 'Up to date. Last sync ' + ago(S.lastSync || S.lastPull) + '.' + (S.histErr ? ' History download problem (' + S.histErr.code + (S.histErr.status ? ', ' + S.histErr.status : '') + '); it will retry.' : '');
    }
  }
  function renderStatusIfOpen() {
    renderHeader();
    if (modalOpen() && view === 'account') {
      var el = $('acct-status'); if (el) el.textContent = statusText();
    }
  }

  var ERR = {
    'auth/invalid-credential': 'Incorrect email or password.',
    'auth/wrong-password': 'Incorrect email or password.',
    'auth/user-not-found': 'Incorrect email or password.',
    'auth/invalid-email': 'Enter a valid email address.',
    'auth/missing-password': 'Enter your password.',
    'auth/email-already-in-use': 'An account with this email already exists. Try signing in.',
    'auth/weak-password': 'Use a password with at least 6 characters.',
    'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
    'auth/network-request-failed': 'No connection. Check your internet and try again.',
    'auth/user-disabled': 'This account has been disabled.',
    'auth/popup-blocked': 'Your browser blocked the sign-in window. Allow pop-ups for this site and try again.',
    'auth/popup-closed-by-user': 'Sign-in was cancelled.',
    'auth/cancelled-popup-request': 'Sign-in was cancelled.',
    'auth/operation-not-supported-in-this-environment': 'Google sign-in does not work inside this browser. Open the site in Chrome or Safari, or use email and password.',
    'auth/web-storage-unsupported': 'This browser blocks the storage sign-in needs. Turn off private mode or use another browser.',
    'auth/unauthorized-domain': 'This address is not allowed for sign-in yet.',
    'auth/operation-not-allowed': 'This sign-in method is not turned on.',
    'auth/user-mismatch': 'That is not the account you are signed in with.',
    'auth/requires-recent-login': 'Please sign in again, then try once more.'
  };
  function authMessage(e) {
    var c = e && e.code;
    return ERR[c] || 'Something went wrong. Please try again.';
  }
  function setFormError(msg) { var el = $('acct-error'); if (el) el.textContent = msg || ''; }
  function setBusyUi(on) {
    busy = on;
    var m = $('account-modal'); if (!m) return;
    m.querySelectorAll('button, input').forEach(function (b) { if (b.id !== 'account-close') b.disabled = on; });
    applyCooldownUi(); applyVerifyCooldownUi();
  }

  function googleBtn(label) {
    return '<button class="btn btn--ghost acct-google" type="button" data-acct="google">' + ICON_G + '<span>' + label + '</span></button>' +
      '<div class="acct-or"><span>or</span></div>';
  }
  function field(label, name, type, auto, extra, optional, value) {
    return '<label class="acct-field"><span>' + label + '</span><input class="acct-input" name="' + name + '" type="' + type +
      '" autocomplete="' + auto + '" ' + (extra || '') + (value ? ' value="' + esc(value) + '"' : '') + (optional ? '' : ' required') + '></label>';
  }
  function nameFields(first, last) {
    return '<div class="acct-row">' +
      field('First name', 'first', 'text', 'given-name', 'maxlength="30" autocapitalize="words"', false, first) +
      field('Last name (optional)', 'last', 'text', 'family-name', 'maxlength="30" autocapitalize="words"', true, last) + '</div>';
  }

  function guestImportHtml() {
    var c = backupCounts();
    if (c) {
      return '<p class="acct-note">Progress you made before signing in (' + esc(countsText(c)) + ') is saved on this device and is not in this account yet.</p>' +
        '<div class="acct-actions"><button class="btn btn--ghost btn--sm" type="button" data-acct="to-import">Add it to this account</button></div>';
    }
    if (S.lastImport) {
      var li = S.lastImport, parts = [];
      if (li.exams) parts.push(plural(li.exams, 'exam'));
      if (li.incorrect) parts.push(plural(li.incorrect, 'incorrect question'));
      if (li.flagged) parts.push(plural(li.flagged, 'saved question'));
      if (li.topics) parts.push('progress in ' + plural(li.topics, 'topic'));
      return '<p class="acct-note">' + (parts.length ? 'Added from this device: ' + esc(parts.join(', ')) + '.' : 'Nothing new to add from this device. This account already had it.') + '</p>';
    }
    return '';
  }

  // Privacy notice (hardening round). A native <details>: opening it never redraws the window, so nothing typed is lost.
  // Keep it true: change it together with what the server stores, what admins see and what deleting removes (README "Privacy").
  function privacyHtml() {
    return '<details class="acct-privacy"><summary>What Recall stores about you</summary><div class="acct-privacy__body">' +
      '<p>With a verified account, Recall stores:</p><ul>' +
      '<li>Your display name and email address.</li>' +
      '<li>Your exam attempts, including your answers, scores and times.</li>' +
      '<li>Your progress, incorrect and saved questions, and settings.</li>' +
      '<li>Unfinished exams, so you can resume them on another device for up to 14 days.</li></ul>' +
      '<p><strong>Admins can see</strong> your name, email address, join date, last exam date, number of exams and percentage correct. The person who runs Recall can also open the database itself.</p>' +
      '<p><strong>Deleting:</strong> Delete account removes your account and the items above. Backups can hold a copy for up to 7 days. Daily totals with no names stay, and Recall\u2019s mailbox keeps the emails it sent you. Reset progress only hides old exams.</p>' +
      '<p>If an admin removes you, your study data is deleted, but your name and email stay on a blocked record.</p>' +
      '<p>Google Firebase handles sign-in. Recall never receives your password. Without an account, your study data stays on this device.</p>' +
      '</div></details>';
  }

  function renderAccount() {
    var box = $('account-view'); if (!box) return;
    var h = '';
    if (view === 'verify-email' && !isUnverified()) view = (S.uid || user) ? 'account' : 'signin';
    if (!provider && authLoadFailed && view !== 'account') {
      h = '<h2 class="acct-title" id="account-title">Sign in</h2>' +
        '<p class="acct-sub">Sign-in could not load. Check your connection and try again.</p>' +
        '<div class="acct-actions"><button class="btn btn--primary" type="button" data-acct="retry-load">Try again</button></div>';
    } else if (!provider && view !== 'account') {
      h = '<h2 class="acct-title" id="account-title">Sign in</h2><p class="acct-sub">Loading…</p>';
    } else if (view === 'signin') {
      h = '<h2 class="acct-title" id="account-title">Sign in</h2>' +
        '<p class="acct-sub">Keep your progress on all your devices. Studying without an account still works.</p>' +
        googleBtn('Continue with Google') +
        '<form id="acct-form" data-mode="signin" novalidate>' +
        field('Email', 'email', 'email', 'email', 'inputmode="email" autocapitalize="off"') +
        field('Password', 'password', 'password', 'current-password') +
        '<p class="acct-error" id="acct-error" role="alert" aria-live="polite"></p>' +
        '<button class="btn btn--primary acct-submit" type="submit">Sign in</button></form>' +
        '<div class="acct-links"><button class="acct-link" type="button" data-acct="to-reset">Forgot password?</button>' +
        '<button class="acct-link" type="button" data-acct="to-signup">Create account</button></div>' + privacyHtml();
    } else if (view === 'signup') {
      h = '<h2 class="acct-title" id="account-title">Create account</h2>' +
        '<p class="acct-sub">Free. Your progress will sync across your devices.</p>' +
        googleBtn('Sign up with Google') +
        '<form id="acct-form" data-mode="signup" novalidate>' +
        nameFields('', '') +
        field('Email', 'email', 'email', 'email', 'inputmode="email" autocapitalize="off"') +
        field('Password', 'password', 'password', 'new-password', 'minlength="6"') +
        field('Confirm password', 'confirm', 'password', 'new-password', 'minlength="6"') +
        '<p class="acct-error" id="acct-error" role="alert" aria-live="polite"></p>' +
        '<button class="btn btn--primary acct-submit" type="submit">Create account</button></form>' +
        '<div class="acct-links acct-links--center"><button class="acct-link" type="button" data-acct="to-signin">Already have an account? Sign in</button></div>' + privacyHtml();
    } else if (view === 'reset') {
      h = '<h2 class="acct-title" id="account-title">Reset password</h2>' +
        '<p class="acct-sub">Enter your email and we will send you a link to choose a new password.</p>' +
        '<form id="acct-form" data-mode="reset" novalidate>' +
        field('Email', 'email', 'email', 'email', 'inputmode="email" autocapitalize="off"') +
        '<p class="acct-error" id="acct-error" role="alert" aria-live="polite"></p>' +
        '<button class="btn btn--primary acct-submit" type="submit">Send reset link</button></form>' +
        '<div class="acct-links acct-links--center"><button class="acct-link" type="button" data-acct="to-signin">Back to sign in</button></div>';
    } else if (view === 'edit-name') {
      var nd = nameDraft();
      h = '<h2 class="acct-title" id="account-title">Your name</h2>' +
        '<p class="acct-sub">Shown on your account as Dr. followed by your name. It does not have to be unique, and you can change it any time.</p>' +
        '<form id="acct-form" data-mode="name" novalidate>' + nameFields(nd.first, nd.last) +
        '<p class="acct-error" id="acct-error" role="alert" aria-live="polite"></p>' +
        '<div class="acct-actions acct-actions--row"><button class="btn btn--ghost" type="button" data-acct="to-account">Cancel</button>' +
        '<button class="btn btn--primary" type="submit">Save</button></div></form>';
    } else if (view === 'reset-sent') {
      h = '<h2 class="acct-title" id="account-title">Check your email</h2>' +
        '<p class="acct-sub">If an account exists for that address, a reset link is on its way. It can take a few minutes, and it may land in spam.</p>' +
        '<div class="acct-actions"><button class="btn btn--primary" type="button" data-acct="to-signin">Back to sign in</button></div>';
    } else if (view === 'verify-email') {
      var vd = verifyLang() === 'ar' ? ' dir="rtl" lang="ar"' : '';
      var vemail = '<strong><bdi dir="ltr">' + esc((user && user.email) || '') + '</bdi></strong>';
      h = '<h2 class="acct-title" id="account-title"' + vd + '>' + vt('title') + '</h2>' +
        '<div class="acct-langrow"' + vd + '><button class="acct-lang" type="button" data-acct="verify-lang"' + (verifyLang() === 'ar' ? ' lang="en"' : ' lang="ar"') + '>' + ICON_GLOBE + '<span>' + VT[verifyLang()].other + '</span></button></div>' +
        '<p class="acct-sub"' + vd + '>' + vt('sub').replace('{e}', vemail) + '</p>' +
        '<div class="acct-spam"' + vd + ' role="note">' + ICON_INFO + '<span>' + vt('spam') + '</span></div>' +
        '<p class="acct-note"' + vd + '>' + vt('note') + '</p>' +
        '<p class="acct-hint" id="acct-verify-hint" role="status" aria-live="polite"' + vd + '></p>' +
        '<p class="acct-error" id="acct-error" role="alert" aria-live="polite"></p>' +
        '<div class="acct-actions acct-actions--tall"><button class="btn btn--primary" type="button" data-acct="verify-check">' + vt('check') + '</button></div>' +
        '<div class="acct-actions acct-actions--row acct-actions--tall"><button class="btn btn--ghost" type="button" id="acct-resend-btn" data-acct="verify-resend">' + vt('resend') + '</button>' +
        '<button class="btn btn--ghost acct-signout" type="button" data-acct="signout">' + vt('signout') + '</button></div>';
    } else if (view === 'confirm-delete') {
      var dpid = (S.profile && S.profile.providerId) || (user && user.providerId) || '';
      var dg = dpid === 'google.com' && !isUnverified();
      h = '<h2 class="acct-title" id="account-title">Delete account?</h2>' +
        (isUnverified()
          ? '<p class="acct-sub">This permanently deletes your account. Your progress saved on this device is kept. This cannot be undone.</p>'
          : '<p class="acct-sub">This permanently deletes your account and everything stored for it: exams, progress, incorrect questions and flags. Progress saved on this device is removed too. This cannot be undone.</p>') +
        (dg ? '<p class="acct-sub">You will be asked to sign in with Google again to confirm.</p>'
            : field('Enter your password to confirm', 'password', 'password', 'current-password')) +
        '<p class="acct-error" id="acct-error" role="alert" aria-live="polite"></p>' +
        '<div class="acct-actions acct-actions--row"><button class="btn btn--ghost" type="button" data-acct="to-account">Cancel</button>' +
        '<button class="btn btn--danger" type="button" data-acct="delete-go">Delete account</button></div>';
    } else if (view === 'confirm-import') {
      var ic = backupCounts();
      h = '<h2 class="acct-title" id="account-title">Add progress from this device?</h2>' +
        '<p class="acct-sub">' + (ic ? 'This device has ' + esc(countsText(ic)) + ' from before you signed in. ' : '') +
        'They will be added to this account. Anything this account already has is kept as it is and is never overwritten.</p>' +
        '<div class="acct-actions acct-actions--row"><button class="btn btn--ghost" type="button" data-acct="to-account">Cancel</button>' +
        '<button class="btn btn--primary" type="button" data-acct="import-go">Add progress</button></div>';
    } else if (view === 'confirm-signout') {
      var n = pendingCount();
      h = '<h2 class="acct-title" id="account-title">Sign out?</h2>' +
        '<p class="acct-sub">' + n + ' change' + (n === 1 ? ' has' : 's have') + ' not uploaded yet. If you sign out now, ' + (n === 1 ? 'it' : 'they') + ' will be lost. Staying signed in until you are online keeps your progress.</p>' +
        '<div class="acct-actions acct-actions--row"><button class="btn btn--ghost" type="button" data-acct="to-account">Stay signed in</button>' +
        '<button class="btn btn--danger" type="button" data-acct="signout-force">Sign out anyway</button></div>';
    } else if (isUnverified()) { // account, not verified yet: a reduced view (no cloud sync, no name, no reset, no admin link)
      h = '<h2 class="acct-title" id="account-title">Account</h2>' +
        '<div class="acct-head"><div class="acct-avatar" aria-hidden="true">' + ICON_USER + '</div>' +
        '<div class="acct-id"><div class="acct-email">' + esc((user && user.email) || 'Signed in') + '</div>' +
        '<div class="acct-meta">Signed in with email, not verified</div></div></div>' +
        '<div class="acct-banner" role="note">' + ICON_MAIL + '<div><span class="acct-banner__title">Verify your account to enable cloud sync</span>' +
        '<span class="acct-banner__text">Until then, studying works as usual and your progress stays on this device.</span></div></div>' +
        '<p class="acct-hint" id="acct-verify-hint" role="status" aria-live="polite"></p>' +
        '<p class="acct-error" id="acct-error" role="alert" aria-live="polite"></p>' +
        '<div class="acct-actions acct-actions--tall"><button class="btn btn--primary" type="button" data-acct="verify-check">I have verified</button></div>' +
        '<div class="acct-actions acct-actions--row acct-actions--tall"><button class="btn btn--ghost" type="button" id="acct-resend-btn" data-acct="verify-resend">Resend email</button>' +
        '<button class="btn btn--ghost acct-signout" type="button" data-acct="signout">Sign out</button></div>' +
        '<div class="acct-manage"><div class="acct-card__label">Your data</div>' +
        '<p class="acct-note">Delete account removes only your sign-in. Progress saved on this device is kept.</p>' +
        '<div class="acct-actions acct-actions--row acct-actions--tall"><button class="btn btn--ghost acct-danger" type="button" data-acct="to-delete">Delete account</button></div></div>' + privacyHtml();
    } else { // account
      var email = (S.profile && S.profile.email) || (user && user.email) || '';
      var pid = (S.profile && S.profile.providerId) || (user && user.providerId) || '';
      var viaGoogle = pid === 'google.com';
      var dn = displayName();
      h = '<h2 class="acct-title" id="account-title">Account</h2>' +
        '<div class="acct-head"><div class="acct-avatar" aria-hidden="true">' + ICON_USER + '</div>' +
        '<div class="acct-id">' + (dn ? '<div class="acct-name">' + esc(dn) + '</div>' : '') +
        '<div class="acct-email">' + esc(email || 'Signed in') + '</div>' +
        '<div class="acct-meta">' + (viaGoogle ? 'Signed in with Google' : 'Signed in with email') + '</div>' +
        '<button class="acct-link acct-editname" type="button" data-acct="to-edit-name">' + (dn ? 'Edit name' : 'Add your name') + '</button></div></div>' +
        (S.isAdmin ? '<a class="btn btn--primary acct-adminlink" href="admin.html">Open admin dashboard</a>' : '') +
        '<div class="acct-card"><div class="acct-card__label">Cloud sync</div>' +
        '<div class="acct-card__value" id="acct-status" aria-live="polite">' + esc(statusText()) + '</div>' +
        '<button class="btn btn--ghost btn--sm" type="button" id="acct-sync-btn" data-acct="sync-now">Sync now</button></div>' +
        guestImportHtml() +
        '<p class="acct-note">Admins can see your name, email and exam results summary. Your progress is kept until you delete your account.</p>' +
        privacyHtml() +
        '<p class="acct-error" id="acct-error" role="alert" aria-live="polite"></p>' +
        '<div class="acct-actions acct-actions--row">' +
        (!viaGoogle && email ? '<button class="btn btn--ghost" type="button" data-acct="send-reset">Reset password</button>' : '') +
        '<button class="btn btn--ghost acct-signout" type="button" data-acct="signout">Sign out</button></div>' +
        '<div class="acct-manage"><div class="acct-card__label">Your data</div>' +
        '<p class="acct-note">Reset progress clears your exam scores, progress and incorrect questions on all your devices. Saved questions are kept. Delete account removes your account and everything stored for it.</p>' +
        '<div class="acct-actions acct-actions--row">' +
        '<button class="btn btn--ghost acct-danger" type="button" data-acct="reset-progress">Reset progress</button>' +
        '<button class="btn btn--ghost acct-danger" type="button" data-acct="to-delete">Delete account</button></div></div>';
    }
    box.innerHTML = h;
    box.classList.remove('acct-swap');
    if (lastView !== view) {   // a quick settle-in only when the window changes view (not on first open, busy or status redraws)
      lastView = view;
      void box.offsetWidth; box.classList.add('acct-swap');
    }
    if (busy) setBusyUi(true);
    applyCooldownUi(); applyVerifyCooldownUi();
    if (view === 'verify-email' && isUnverified()) ensureVerifyPoll(); else stopVerifyPoll();
  }

  async function submitForm(form) {
    var mode = form.getAttribute('data-mode');
    if (mode === 'name') { doSaveName(form); return; }
    var email = (form.elements.email.value || '').trim();
    var pw = form.elements.password ? form.elements.password.value : '';
    setFormError('');
    var nm = null;
    if (mode === 'signup') {
      nm = window.RecallNames.clean(form.elements.first.value, form.elements.last.value);
      if (!nm.ok) { setFormError(nm.error); return; }
    }
    if (!email) { setFormError('Enter your email address.'); return; }
    if (mode !== 'reset' && !pw) { setFormError('Enter your password.'); return; }
    if (mode === 'signup') {
      if (pw.length < 6) { setFormError('Use a password with at least 6 characters.'); return; }
      if (pw !== form.elements.confirm.value) { setFormError('The two passwords do not match.'); return; }
    }
    setBusyUi(true);
    try {
      if (mode === 'signin') await provider.signInEmail(email, pw);
      else if (mode === 'signup') { setPendingName(email, nm); await provider.signUpEmail(email, pw); }
      else { await sendResetEmail(email); setBusyUi(false); view = 'reset-sent'; renderAccount(); return; }
      if (mode === 'signup') {   // a new email account must prove the address: send the link, then explain
        var sendErr = null;
        try { await sendVerificationEmail(); markVerifySent(email); } catch (e2) { sendErr = e2; }
        setBusyUi(false);
        var nu = liveUser(); if (nu) ssSet(VERIFY_POPUP_KEY, nu.uid);
        view = 'verify-email'; renderAccount();
        if (sendErr) setFormError(authMessage(sendErr));
        return;
      }
      var lu = liveUser();
      if (lu && lu.emailVerified === false) {   // signed in, but the address is not verified yet
        setBusyUi(false); ssSet(VERIFY_POPUP_KEY, lu.uid);
        view = 'verify-email'; renderAccount();
        return;
      }
      setBusyUi(false); closeModal();
      if (typeof UI !== 'undefined' && UI.toast) UI.toast('Signed in.', 'success');
    } catch (e) {
      setBusyUi(false);
      if (mode === 'signup') clearPendingName();
      if (mode === 'reset' && e && (e.code === 'auth/user-not-found')) { view = 'reset-sent'; renderAccount(); return; }
      setFormError(authMessage(e));
    }
  }

  async function googleSignIn() {
    setFormError(''); setBusyUi(true);
    try {
      await provider.signInGoogle();
      setBusyUi(false); closeModal();
      if (typeof UI !== 'undefined' && UI.toast) UI.toast('Signed in.', 'success');
    } catch (e) { setBusyUi(false); setFormError(authMessage(e)); }
  }

  // Delete account: confirm identity, delete the cloud data, delete the sign-in, then clear this device.
  // An unverified account has no cloud data: only the sign-in is removed, and the progress on this device is kept.
  async function doDeleteUnverified() {
    var pwEl = $('account-view') && $('account-view').querySelector('input[name=password]');
    var pw = pwEl ? pwEl.value : '';
    if (!pw) { setFormError('Enter your password to confirm.'); return; }
    var email = String((user && user.email) || '').toLowerCase();
    setFormError(''); setBusyUi(true);
    try { await provider.reauthEmail(pw); } catch (e) { setBusyUi(false); setFormError(authMessage(e)); return; }
    try { await provider.deleteAccount(); } catch (e) { setBusyUi(false); setFormError('Could not delete your account. Nothing was deleted. Check your connection and try again.'); return; }
    if (pendingName && pendingName.email === email) clearPendingName();
    stopVerifyPoll(); ssDel(VERIFY_POPUP_KEY);
    user = null; busy = false; closeModal(); renderHeader();
    if (typeof UI !== 'undefined' && UI.toast) UI.toast('Your account was deleted. Your progress on this device was kept.', 'success');
  }

  async function doDeleteAccount() {
    if (!provider || busy) return;
    if (isUnverified()) { await doDeleteUnverified(); return; }
    if (!tracking()) return;
    var pid = (S.profile && S.profile.providerId) || (user && user.providerId) || '';
    var viaGoogle = pid === 'google.com';
    var pwEl = $('account-view') && $('account-view').querySelector('input[name=password]');
    var pw = pwEl ? pwEl.value : '';
    if (!viaGoogle && !pw) { setFormError('Enter your password to confirm.'); return; }
    setFormError(''); setBusyUi(true);
    deleting = true; clearTimeout(timer);
    try {
      if (viaGoogle) await provider.reauthGoogle(); else await provider.reauthEmail(pw);
    } catch (e) {
      deleting = false; setBusyUi(false); setFormError(authMessage(e)); return;
    }
    for (var i = 0; i < 60 && syncing; i++) await new Promise(function (r) { setTimeout(r, 100); });
    try {
      await authed(function (force) { return api('/account', 'POST', { confirm: 'delete' }, { forceRefresh: true }); });
    } catch (e) {
      deleting = false; setBusyUi(false);
      setFormError(e instanceof SyncError && e.code === 'recent_login_required'
        ? 'For your safety, sign out, sign in again, then delete your account. Nothing was deleted.'
        : 'Could not delete your account data. Nothing was deleted. Check your connection and try again.');
      if (pendingCount()) schedule(3000);
      return;
    }
    var uid = S.uid, signInRemoved = true;
    try { await provider.deleteAccount(); } catch (e) {
      signInRemoved = false;
      try { await provider.signOut(); } catch (e2) { /* ignore */ }
    }
    wipeLocalData();
    lsDel(STORE_KEY); clearPendingName();
    if (uid) lsDel('dqb_backup_account_' + String(uid).slice(0, 12));
    S = freshStore(); user = null; fileCache = {}; unavailable = {};
    deleting = false; busy = false; closeModal(); renderHeader();
    if (typeof UI !== 'undefined' && UI.toast) {
      UI.toast(signInRemoved ? 'Your account was deleted.' : 'Your data was deleted, but removing the sign-in itself failed. Sign in again and choose Delete account to finish.', 'success');
    }
    if (typeof App !== 'undefined') App.navigate('dashboard', {}, { replace: true });
  }

  // Manual import: first bring in the account's latest data (so nothing newer is overwritten), then add.
  async function doImportClick() {
    if (!tracking() || busy) return;
    setBusyUi(true);
    try {
      if (!canSync()) throw new SyncError('offline', 0);
      await pull();
    } catch (e) {
      setBusyUi(false); view = 'account'; renderAccount();
      setFormError('Could not reach your account. Connect to the internet and try again.');
      return;
    }
    var r = importGuest();
    setBusyUi(false); view = 'account'; renderAccount();
    if (UI && UI.toast) UI.toast(r && (r.exams || r.incorrect || r.flagged || r.topics) ? 'Progress added to this account.' : 'Nothing new to add.', 'success');
  }

  function onClick(e) {
    var t = e.target;
    if (t.closest('#signin-btn')) { openModal('signin'); return; }
    if (t.closest('#account-btn')) { openModal('account'); return; }
    if (t.closest('#account-close')) { if (!busy) closeModal(); return; }
    var b = t.closest('[data-acct]');
    if (!b || !$('account-modal') || !$('account-modal').contains(b)) return;
    var a = b.getAttribute('data-acct');
    if (a === 'google') googleSignIn();
    else if (a === 'to-signin') { view = 'signin'; renderAccount(); }
    else if (a === 'to-signup') { view = 'signup'; renderAccount(); }
    else if (a === 'to-reset') { view = 'reset'; renderAccount(); }
    else if (a === 'to-account') { view = 'account'; renderAccount(); }
    else if (a === 'to-edit-name') { view = 'edit-name'; renderAccount(); var fi = $('account-view').querySelector('input'); if (fi) fi.focus(); }
    else if (a === 'to-import') { view = 'confirm-import'; renderAccount(); }
    else if (a === 'to-delete') { view = 'confirm-delete'; renderAccount(); }
    else if (a === 'delete-go') doDeleteAccount();
    else if (a === 'reset-progress') {
      closeModal();
      var wm = document.getElementById('wipe-modal');
      if (wm) wm.style.display = 'flex';   // the same confirmation the old header button opened
    }
    else if (a === 'import-go') doImportClick();
    else if (a === 'retry-load') { authLoadFailed = false; renderAccount(); loadAuthModule().then(renderAccount); }
    else if (a === 'sync-now') {
      if (cooldownLeft() > 0) return;   // button is disabled during the cooldown; this also covers a stray click
      lastManualSync = now(); lsSet(MANUAL_SYNC_KEY, String(lastManualSync)); applyCooldownUi();
      setStatus('syncing'); syncNow('force');
    }
    else if (a === 'verify-lang') switchVerifyLang();
    else if (a === 'verify-check') checkVerified(true);
    else if (a === 'verify-resend') sendVerify();
    else if (a === 'signout') doSignOut(false);
    else if (a === 'signout-force') doSignOut(true);
    else if (a === 'send-reset') {
      var email = (S.profile && S.profile.email) || (user && user.email) || '';
      setBusyUi(true);
      sendResetEmail(email).then(function () { setBusyUi(false); setFormError(''); if (UI && UI.toast) UI.toast('Reset link sent. Check your email.', 'success'); })
        .catch(function (err) { setBusyUi(false); setFormError(authMessage(err)); });
    }
  }

  function bindUi() {
    document.addEventListener('click', onClick);
    document.addEventListener('submit', function (e) {
      if (e.target && e.target.id === 'acct-form') { e.preventDefault(); if (!busy && provider) submitForm(e.target); }
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && modalOpen() && !busy) closeModal();
    });
    window.addEventListener('online', function () { if (tracking()) schedule(Math.random() * 5000); });
    window.addEventListener('offline', function () { if (tracking()) setStatus('offline'); });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && isUnverified()) checkVerified(false);   // the link is often opened in another browser: look again when the tab comes back
      if (!tracking()) return;
      if (document.hidden) { if (pendingCount() && canSync()) syncNow('hide'); }
      else if (now() - S.lastPull > returnGapMs() && canSync()) syncNow('force');
    });
    window.addEventListener('pagehide', function () { if (tracking() && pendingCount() && canSync()) syncNow('hide'); });
  }

  if (window.Resume) Resume.connect({
    tracking: function () { return tracking() && canSync(); },
    api: function (path, method, body, opts) { return authed(function (force) { return api(path, method, body, Object.assign({ forceRefresh: force }, opts)); }); },
    epoch: function () { return S.baseEpoch; },
    saved: function (v) { if (v === S.dataVersion + 1) { S.dataVersion = v; save(); } },
    questions: loadQuestions, label: labelFor
  });

  // ─── Start ───────────────────────────────────────────────────────────────
  function applyFlag(on) {
    on = !!on;
    lsSet(FLAG_KEY, on ? '1' : '0');
    var was = active;
    active = on || lsGet(PREVIEW_KEY) === '1';
    renderHeader();
    if (active && !was) loadAuthModule();
  }

  function start() {
    installWrappers();
    bindUi();
    renderHeader();
    if (active) loadAuthModule();
    // One shared fetch of config/sync-config.json lives in assets/js/ops.js (which refetches it every 15 minutes while the page is
    // visible); without it (an old page) this file reads the file itself, once.
    var wasBlocked = false;
    function applyConfig(c) {
      if (c && typeof c.customVerifyEmail === 'boolean') customVerifyEmail = c.customVerifyEmail;
      if (c && typeof c.lowLoadMode === 'boolean') lowLoadMode = c.lowLoadMode;
      if (c && typeof c.conditionalPull === 'boolean') conditionalPull = c.conditionalPull;
      if (c && Number.isFinite(c.pullGapSeconds)) PULL_MIN_GAP_MS = Math.min(3600, Math.max(30, Math.floor(c.pullGapSeconds))) * 1000;
      if (c && Number.isFinite(c.fullPullHours)) FULL_PULL_MS = Math.min(168, Math.max(1, c.fullPullHours)) * 3600 * 1000;
      if (c && typeof c.cloudEnabled === 'boolean') applyFlag(c.cloudEnabled);
      var blocked = opsBlocked();
      if (blocked !== wasBlocked) {   // the mode just started or ended: show it, and catch up at once when it ended
        wasBlocked = blocked;
        if (!blocked && canSync() && pendingCount()) schedule(2000 + Math.floor(Math.random() * 8000));
        renderStatusIfOpen();
      }
    }
    if (window.Ops && Ops.load) {
      Ops.onChange(function () { applyConfig(Ops.raw()); });
      Ops.load().then(function (c) { applyConfig(c); });
    } else {
      fetch('config/sync-config.json', { cache: 'no-store' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(applyConfig)
        .catch(function () { /* offline: keep the last known setting */ });
    }
  }

  // /?histdiag=1 shows the history download state on the screen (for diagnosing on a phone); a tap closes it.
  function histDiag() {
    if (!/[?&]histdiag(=|&|$)/.test(location.search)) return;
    setTimeout(function () {
      var all = Storage._get(STORAGE_KEYS.LAST_RESULTS) || {};
      var H = Storage._heavy || {};
      var info = { storage: Storage.heavyMode ? Storage.heavyMode() : 'unknown', storageNote: H.note || null, limits: Storage.caps ? Storage.caps() : null, signedIn: !!S.uid, since: S.histSince, want: S.histWant, before: S.histBefore, error: S.histErr || null, log: S.histLog || [],
        attemptsList: (Storage.getExamHistory() || []).length, results: Object.keys(all).map(function (k) { return k.replace(/^[^|]*\|/, ''); }) };
      var pre = document.createElement('pre');
      pre.style.cssText = 'position:fixed;inset:0;z-index:99999;margin:0;padding:16px;overflow:auto;background:#0b1220;color:#e6edf7;font:12px/1.5 monospace;white-space:pre-wrap';
      pre.textContent = JSON.stringify(info, null, 1);
      pre.addEventListener('click', function () { pre.remove(); });
      document.body.appendChild(pre);
    }, 4000);
  }

  window.Sync = {
    attachAuth: attachAuth,
    syncNow: function () { return syncNow('force'); },
    isActive: function () { return active; },
    owner: function () { return S.uid || 'guest'; },
    pending: pendingCount,
    status: function () { return status.kind; },
    // test hooks (read-only views of internal state)
    _state: function () { return S; },
    _flush: function () { return syncNow('force'); }
  };

  // The header exists already (this script is loaded at the end of <body>, before app.js).
  histDiag();
  function startWhenReady() { Promise.resolve(window.Storage ? Storage.heavyReady : null).catch(function () {}).then(start); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startWhenReady); else startWhenReady();
})();
