// The ops settings of config/sync-config.json: high-load mode, the dashboard notice and the maintenance page.
// ONE strict checker, used by the admin save (a bad edit is refused and nothing is committed) and by loadServerConfig (which reports
// a bad file in the admin dashboard). The browser has its own tolerant reader in assets/js/ops.js: it treats anything wrong as
// "normal" so a typo can never lock students out. Nothing here touches the database or GitHub.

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
