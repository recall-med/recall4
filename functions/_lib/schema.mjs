// THE schema of every file the owner or an admin can break: config/sync-config.json, config/modules.json and the question files
// under data/. ONE pure, dependency-free file (no imports, no Cloudflare or Node APIs) so that:
//   - the admin endpoints (ops.js, config.js, commit.js, question.js) check every file BEFORE they commit it, and
//   - scripts/validate-config.mjs (the Pages build command) and scripts/watchdog.mjs (GitHub Actions) check the same files with the
//     same rules, so what the admin accepts is what the build accepts and the two cannot drift.
// It is a .mjs file on purpose: Node runs it as an ES module whatever the Node version or package.json of the build machine.
// functions/_lib/opsconfig.js and the check helpers of functions/_lib/config.js only re-export from here.
// Strictness rule: a check may only refuse something that would really break or confuse the app. Unknown extra keys are allowed
// (config/sync-config.json carries a `note`), and a count in `meta` that does not match is a warning, never an error.

export const LIMITS = { noticeTitle: 80, noticeSubtitle: 140, maintTitle: 80, maintMessage: 300 };
export const SYNC_LEVELS = ['slow', 'off'];
export const MAINT_MODES = ['scheduled', 'now'];

const CONTROL = /[\u0000-\u001f\u007f]/;
const ANGLE = /[<>]/;
// 2026-12-20T22:00:00Z or with an offset (+02:00). The date must be real and sensible.
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

export function isoMs(v) {
  if (typeof v !== 'string' || !ISO.test(v)) return NaN;
  const t = Date.parse(v);
  if (!Number.isFinite(t)) return NaN;
  const y = new Date(t).getUTCFullYear();
  return y >= 2024 && y <= 2100 ? t : NaN;
}

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

// A { en, ar } text pair. `en` is required when `needEn`; `ar` is optional and only ever typed by the owner. Returns the cleaned pair.
function pair(v, name, max, needEn, errs) {
  if (v === undefined || v === null) { if (needEn) errs.push(name + '.en is required'); return { en: '', ar: '' }; }
  if (!isObj(v)) { errs.push(name + ' must be an object with en (and optionally ar)'); return { en: '', ar: '' }; }
  const out = { en: '', ar: '' };
  for (const k of Object.keys(v)) if (k !== 'en' && k !== 'ar') errs.push(name + '.' + k + ' is not a known language (use en or ar)');
  for (const lang of ['en', 'ar']) {
    const raw = v[lang];
    if (raw === undefined || raw === null) continue;
    if (typeof raw !== 'string') { errs.push(name + '.' + lang + ' must be text'); continue; }
    const t = raw.replace(/\s+/g, ' ').trim();
    if (CONTROL.test(t)) { errs.push(name + '.' + lang + ' contains an invisible control character'); continue; }
    if (ANGLE.test(t)) { errs.push(name + '.' + lang + ' cannot contain < or >'); continue; }
    if ([...t].length > max) { errs.push(name + '.' + lang + ' is too long (' + max + ' characters at most)'); continue; }
    out[lang] = t;
  }
  if (needEn && !out.en && !(typeof v.en === 'string' && v.en.trim())) errs.push(name + '.en is required');   // (a text that was refused above is not also "missing")
  return out;
}

function untilOf(v, name, errs) {
  if (v === undefined || v === null || v === '') return null;
  if (!Number.isFinite(isoMs(v))) { errs.push(name + ' must be a date like 2026-12-20T22:00:00Z'); return null; }
  return v;
}

export function checkHighLoad(v, errs) {
  if (v === undefined) return { on: false, sync: 'slow', until: null };
  if (!isObj(v)) { errs.push('highLoad must be an object'); return { on: false, sync: 'slow', until: null }; }
  const out = { on: false, sync: 'slow', until: null };
  for (const k of Object.keys(v)) if (!['on', 'sync', 'until'].includes(k)) errs.push('highLoad.' + k + ' is not a known setting');
  if (typeof v.on !== 'boolean') errs.push('highLoad.on must be true or false'); else out.on = v.on;
  if (v.sync !== undefined) { if (SYNC_LEVELS.includes(v.sync)) out.sync = v.sync; else errs.push('highLoad.sync must be "slow" or "off"'); }
  out.until = untilOf(v.until, 'highLoad.until', errs);
  return out;
}

export function checkNotice(v, errs) {
  const empty = { on: false, title: { en: '', ar: '' }, subtitle: { en: '', ar: '' }, until: null };
  if (v === undefined) return empty;
  if (!isObj(v)) { errs.push('notice must be an object'); return empty; }
  for (const k of Object.keys(v)) if (!['on', 'title', 'subtitle', 'until'].includes(k)) errs.push('notice.' + k + ' is not a known setting');
  const out = { on: false, title: null, subtitle: null, until: null };
  if (typeof v.on !== 'boolean') errs.push('notice.on must be true or false'); else out.on = v.on;
  out.title = pair(v.title, 'notice.title', LIMITS.noticeTitle, out.on, errs);
  out.subtitle = pair(v.subtitle, 'notice.subtitle', LIMITS.noticeSubtitle, false, errs);
  out.until = untilOf(v.until, 'notice.until', errs);
  return out;
}

export function checkMaintenance(v, errs) {
  const empty = { on: false, mode: 'now', from: null, back: null, title: { en: '', ar: '' }, message: { en: '', ar: '' } };
  if (v === undefined) return empty;
  if (!isObj(v)) { errs.push('maintenance must be an object'); return empty; }
  for (const k of Object.keys(v)) if (!['on', 'mode', 'from', 'back', 'title', 'message'].includes(k)) errs.push('maintenance.' + k + ' is not a known setting');
  const out = { on: false, mode: 'now', from: null, back: null, title: null, message: null };
  if (typeof v.on !== 'boolean') errs.push('maintenance.on must be true or false'); else out.on = v.on;
  if (v.mode !== undefined) { if (MAINT_MODES.includes(v.mode)) out.mode = v.mode; else errs.push('maintenance.mode must be "scheduled" or "now"'); }
  out.from = untilOf(v.from, 'maintenance.from', errs);
  out.back = untilOf(v.back, 'maintenance.back', errs);
  out.title = pair(v.title, 'maintenance.title', LIMITS.maintTitle, out.on, errs);
  out.message = pair(v.message, 'maintenance.message', LIMITS.maintMessage, out.on, errs);
  if (out.on && out.mode === 'scheduled' && !out.from) errs.push('maintenance.from is required for scheduled maintenance');
  if (out.from && out.back && isoMs(out.back) <= isoMs(out.from)) errs.push('maintenance.back must be later than maintenance.from');
  return out;
}

// Checks the three ops blocks of a whole parsed file. Returns { errors: [text], value: { highLoad, notice, maintenance } }.
export function checkOps(file) {
  const errors = [];
  const value = {
    highLoad: checkHighLoad(file.highLoad, errors),
    notice: checkNotice(file.notice, errors),
    maintenance: checkMaintenance(file.maintenance, errors),
  };
  return { errors, value };
}

// A setting that is on and not past its end date, judged by `nowMs` (the server's clock).
export const notExpired = (until, nowMs) => !until || isoMs(until) > nowMs;


// ───────────────────────── config/sync-config.json (the part outside the ops blocks) ─────────────────────────
export const DEFAULTS = {
  lowLoadMode: false,
  adminSummaryCacheMinutes: 30,    // how long the dashboard summary is kept
  adminRefreshGapMinutes: 10,      // the Refresh button recomputes at most this often
  difficultyCacheMinutes: 60,      // question statistics (answers and saved counts) are kept this long
  difficultyMaxAttempts: 3000,    // question statistics read at most this many of the newest exams
  adminStudentsCacheMinutes: 2,   // the Students list is kept this long (and dropped when an admin removes or promotes someone)
  verifyLinkMode: 'branded',      // verification email link: 'firebase' (Firebase's own page) or 'branded' (our auth-action page)
  siteUrl: 'https://recall-med.pages.dev',   // the site address used in the verification email (https, no trailing slash)
};
const RANGE = {
  adminSummaryCacheMinutes: [1, 1440], adminRefreshGapMinutes: [1, 1440],
  difficultyCacheMinutes: [5, 1440], difficultyMaxAttempts: [500, 50000], adminStudentsCacheMinutes: [1, 60],
};

// Values only the browser reads (sync.js): checked here too so a typo is reported instead of silently ignored.
const CLIENT_RANGE = { pullGapSeconds: [30, 3600], fullPullHours: [1, 168] };

// Checks a parsed config/sync-config.json. Returns { out, bad } where `out` is the usable values (defaults where a value is wrong)
// and `bad` names every wrong value. Used by loadServerConfig and by the admin save, which refuses a file with anything in `bad`.
export function parseSyncConfig(c, nowMs = Date.now()) {
  const out = { ...DEFAULTS, problem: '' };
  if (c === null || typeof c !== 'object' || Array.isArray(c)) return { out, bad: ['the file is not an object'] };
  const bad = [];
  if (c.lowLoadMode !== undefined) { if (typeof c.lowLoadMode === 'boolean') out.lowLoadMode = c.lowLoadMode; else bad.push('lowLoadMode'); }
  for (const k of ['cloudEnabled', 'customVerifyEmail', 'conditionalPull']) if (c[k] !== undefined && typeof c[k] !== 'boolean') bad.push(k);   // switches the app reads: a wrong type must be reported, not silently read as false
  for (const [k, [lo, hi]] of Object.entries(CLIENT_RANGE)) if (c[k] !== undefined && !(Number.isFinite(c[k]) && c[k] >= lo && c[k] <= hi)) bad.push(k);
  for (const [k, [lo, hi]] of Object.entries(RANGE)) {
    if (c[k] === undefined) continue;
    if (Number.isFinite(c[k]) && c[k] >= lo && c[k] <= hi) out[k] = Math.floor(c[k]); else bad.push(k);
  }
  out.customVerifyEmail = c.customVerifyEmail === true;   // Recall's own emails; otherwise Firebase's
  if (c.verifyLinkMode !== undefined) { if (c.verifyLinkMode === 'firebase' || c.verifyLinkMode === 'branded') out.verifyLinkMode = c.verifyLinkMode; else bad.push('verifyLinkMode'); }
  if (c.siteUrl !== undefined) { if (typeof c.siteUrl === 'string' && /^https:\/\/[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{2,5})?$/i.test(c.siteUrl)) out.siteUrl = c.siteUrl; else bad.push('siteUrl'); }
  const ops = checkOps(c);
  for (const e of ops.errors) bad.push(e);
  out.highLoadActive = !ops.errors.some((e) => e.startsWith('highLoad')) && ops.value.highLoad.on && notExpired(ops.value.highLoad.until, nowMs);
  out.highLoadSync = ops.value.highLoad.sync;
  if (out.highLoadActive) out.lowLoadMode = true;
  return { out, bad };
}


// Every problem of a whole parsed sync-config.json as a list of plain strings (empty = fine).
export function syncConfigErrors(c, nowMs = Date.now()) {
  return parseSyncConfig(c, nowMs).bad.map(String);
}

// ───────────────────────── config/modules.json ─────────────────────────
export const SAFE_ID = /^[\w-]{1,40}$/;
const isStr = (x) => typeof x === 'string';
const text = (x) => isStr(x) && x.trim().length > 0;

// The file name of one topic's questions, from its place in modules.json. One rule for the admin, the build check and the watchdog.
export const topicPath = (m, exam, subject, id) => 'data/' + String(m.dataPath || m.id) + '/' + exam + '/' + subject + '/' + id + '.json';

// Lists every problem of a parsed modules.json (empty = fine). Each line names the place, for example
// "modules[1].subSubjects.tbl_exam.anatomy[0].label must be text".
export function modulesConfigErrors(c) {
  const e = [];
  if (!isObj(c)) return ['the file is not a JSON object'];
  for (const k of ['siteTitle', 'siteSubtitle', 'version']) if (c[k] !== undefined && !isStr(c[k])) e.push(k + ' must be text');
  if (c.dashboardTitle !== undefined) { if (!text(c.dashboardTitle)) e.push('dashboardTitle must be text and not empty'); else if ([...c.dashboardTitle].length > 80) e.push('dashboardTitle is too long (80 characters at most)'); }
  if (c.dashboardSubtitle !== undefined) { if (!isStr(c.dashboardSubtitle)) e.push('dashboardSubtitle must be text'); else if ([...c.dashboardSubtitle].length > 140) e.push('dashboardSubtitle is too long (140 characters at most)'); }
  if (c.examSettings !== undefined && !isObj(c.examSettings)) e.push('examSettings must be an object');
  const uniq = (list, name) => {
    if (!Array.isArray(list) || !list.length) { e.push(name + ' must be a list with at least one entry'); return new Map(); }
    const seen = new Map();
    list.forEach((x, i) => {
      if (!isObj(x)) { e.push(name + '[' + i + '] must be an object'); return; }
      if (!isStr(x.id) || !SAFE_ID.test(x.id)) { e.push(name + '[' + i + '].id must be letters, digits, _ or - (40 at most)'); return; }
      if (seen.has(x.id)) e.push(name + '[' + i + '].id "' + x.id + '" is used twice');
      seen.set(x.id, x);
      if (!text(x.label) && name !== 'modules') e.push(name + '[' + i + '].label must be text and not empty');
    });
    return seen;
  };
  const exams = uniq(c.examTypes, 'examTypes'), subjects = uniq(c.subjects, 'subjects');
  for (const [id, x] of exams) if (x.variantOf !== undefined && !(isStr(x.variantOf) && exams.has(x.variantOf))) e.push('examTypes "' + id + '".variantOf must name another exam type');
  const mods = uniq(c.modules, 'modules');
  let ongoing = 0;
  (Array.isArray(c.modules) ? c.modules : []).forEach((m, i) => {
    if (!isObj(m) || !isStr(m.id) || !SAFE_ID.test(m.id)) return;
    const at = 'modules[' + i + ']';
    for (const k of ['title', 'fullTitle', 'shortTitle', 'description', 'color']) if (m[k] !== undefined && !isStr(m[k])) e.push(at + '.' + k + ' must be text');
    if (!text(m.title) && !text(m.shortTitle) && !text(m.fullTitle)) e.push(at + ' needs a title');
    if (m.dataPath !== undefined && !(isStr(m.dataPath) && SAFE_ID.test(m.dataPath))) e.push(at + '.dataPath is not a usable folder name');
    for (const k of ['ongoing', 'hidden']) if (m[k] !== undefined && typeof m[k] !== 'boolean') e.push(at + '.' + k + ' must be true or false');
    if (m.ongoing === true) ongoing++;
    if (m.redlineLinks !== undefined) {
      if (!isObj(m.redlineLinks)) e.push(at + '.redlineLinks must be an object');
      else for (const [k, v] of Object.entries(m.redlineLinks)) if (!(isStr(v) && /^https:\/\/[^\s<>"'`\\]{3,480}$/i.test(v))) e.push(at + '.redlineLinks.' + k + ' must be a link starting with https://');
    }
    if (!isObj(m.subSubjects)) { e.push(at + '.subSubjects must be an object'); return; }
    for (const [exam, bySubject] of Object.entries(m.subSubjects)) {
      const et = exams.get(exam), here = at + '.subSubjects.' + exam;
      if (!et) { e.push(here + ' is not a known exam type'); continue; }
      if (!isObj(bySubject)) { e.push(here + ' must be an object'); continue; }
      for (const [subject, list] of Object.entries(bySubject)) {
        const where = here + '.' + subject;
        if (subject !== 'exam' && !subjects.has(subject)) { e.push(where + ' is not a known subject'); continue; }
        if (!Array.isArray(list)) { e.push(where + ' must be a list'); continue; }
        const ids = new Set();
        list.forEach((t, j) => {
          const tw = where + '[' + j + ']';
          if (!isObj(t)) { e.push(tw + ' must be an object'); return; }
          if (!isStr(t.id) || !SAFE_ID.test(t.id)) e.push(tw + '.id must be letters, digits, _ or - (40 at most)');
          else if (ids.has(t.id)) e.push(tw + '.id "' + t.id + '" is used twice in this list'); else ids.add(t.id);
          if (!text(t.label)) e.push(tw + '.label must be text and not empty');
          if (t.professor !== undefined && !isStr(t.professor)) e.push(tw + '.professor must be text');
          if (t.hidden !== undefined && typeof t.hidden !== 'boolean') e.push(tw + '.hidden must be true or false');
        });
      }
    }
  });
  if (ongoing > 1) e.push('more than one module is marked ongoing');
  return e;
}

// Every topic of a parsed modules.json that is shaped well enough to name a file: [{ path, hidden, label }]. Used by the build check
// (does each registered topic have its file?) and by the watchdog (fetch each file from the live site).
export function topicFiles(c) {
  const out = [];
  if (!isObj(c) || !Array.isArray(c.modules)) return out;
  for (const m of c.modules) {
    if (!isObj(m) || !isStr(m.id) || !isObj(m.subSubjects)) continue;
    for (const [exam, bySubject] of Object.entries(m.subSubjects)) {
      if (!isObj(bySubject)) continue;
      for (const [subject, list] of Object.entries(bySubject)) {
        if (!Array.isArray(list)) continue;
        for (const t of list) if (isObj(t) && isStr(t.id) && SAFE_ID.test(t.id) && SAFE_ID.test(String(m.dataPath || m.id)) && SAFE_ID.test(exam) && SAFE_ID.test(subject)) out.push({ path: topicPath(m, exam, subject, t.id), hidden: t.hidden === true || m.hidden === true, label: String(t.label || t.id) });
      }
    }
  }
  return out;
}

// ───────────────────────── question files (data/**/*.json) ─────────────────────────
// A question file is { meta?, questions: [...], nextId? } (or a bare list). Returns { errors, warnings }: errors would break the app for
// students, warnings (a count or nextId that is out of date) never block anything.
export function questionFileErrors(doc) {
  const errors = [], warnings = [];
  const list = Array.isArray(doc) ? doc : isObj(doc) && Array.isArray(doc.questions) ? doc.questions : null;
  if (!list) return { errors: ['the file has no "questions" list'], warnings };
  if (isObj(doc)) {
    if (doc.meta !== undefined && !isObj(doc.meta)) errors.push('meta must be an object');
    if (isObj(doc.meta) && doc.meta.totalQuestions !== undefined && doc.meta.totalQuestions !== list.length) warnings.push('meta.totalQuestions says ' + JSON.stringify(doc.meta.totalQuestions) + ' but the file has ' + list.length + ' questions');
    if (doc.nextId !== undefined && !(Number.isInteger(doc.nextId) && doc.nextId >= 1)) errors.push('nextId must be a whole number of 1 or more');
  }
  const seen = new Set(); let maxId = 0;
  list.forEach((q, i) => {
    const at = 'question ' + (isObj(q) && q.id !== undefined ? '#' + q.id : 'at position ' + (i + 1));
    if (!isObj(q)) { errors.push(at + ' is not an object'); return; }
    if (!Number.isInteger(q.id) || q.id < 1) errors.push(at + ': id must be a whole number of 1 or more');
    else { if (seen.has(q.id)) errors.push(at + ': id is used twice'); seen.add(q.id); if (q.id > maxId) maxId = q.id; }
    if (!text(q.question)) errors.push(at + ': question must be text and not empty');
    if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 8) errors.push(at + ': options needs 2 to 8 entries');
    else if (!q.options.every(text)) errors.push(at + ': every option must be text and not empty');
    if (!Number.isInteger(q.answer) || !Array.isArray(q.options) || q.answer < 0 || q.answer >= q.options.length) errors.push(at + ': answer must be the number of one of the options');
    if (q.explanation !== undefined && !isStr(q.explanation)) errors.push(at + ': explanation must be text');
  });
  if (isObj(doc) && Number.isInteger(doc.nextId) && doc.nextId <= maxId) warnings.push('nextId (' + doc.nextId + ') is not above the highest question id (' + maxId + ')');
  return { errors, warnings };
}

// config/corrections.json: answer keys changed after students may have used them. The admin save adds an entry in the same
// commit as the edit; the review pages use it to show the new key with a note. { version: 1, items: [{ k, from, to, at }] }
// k is "module|examType|subject|topic|questionId" (the same key a stored review uses), from and to are option numbers.
export function correctionsErrors(doc) {
  const errs = [];
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return ['must be an object like {"version":1,"items":[]}'];
  if (doc.version !== 1) errs.push('"version" must be 1');
  if (!Array.isArray(doc.items)) return errs.concat('"items" must be a list');
  if (doc.items.length > 5000) errs.push('has more than 5000 items');
  const seen = new Set();
  doc.items.slice(0, 5000).forEach((x, i) => {
    const w = 'item ' + (i + 1) + ' ';
    if (!x || typeof x !== 'object') return errs.push(w + 'is not an object');
    if (typeof x.k !== 'string' || !/^[\w-]{1,40}(\|[\w-]{1,40}){3}\|\d{1,6}$/.test(x.k)) errs.push(w + 'has an invalid "k"');
    else if (seen.has(x.k)) errs.push(w + 'repeats a question (' + x.k + ')'); else seen.add(x.k);
    for (const f of ['from', 'to']) if (!Number.isInteger(x[f]) || x[f] < 0 || x[f] > 9) errs.push(w + '"' + f + '" must be a number from 0 to 9');
    if (x.from === x.to) errs.push(w + 'does not change the answer');
    if (!Number.isInteger(x.at) || x.at < 0) errs.push(w + '"at" must be a time in milliseconds');
  });
  return errs.slice(0, 20);
}
