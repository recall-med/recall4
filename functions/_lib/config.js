// Reads config/sync-config.json from the site's own static files (env.ASSETS: not a new request, not a database read).
// Only the admin routes use it, never the student routes, so it adds nothing to the per-student cost.
// A missing, unreadable or invalid file falls back to the defaults below, and `problem` says so.
// Ops round: also reads highLoad / notice / maintenance (see opsconfig.js). A high-load window that is on and not expired makes
// `lowLoadMode` true here, so the admin caches stretch the same way the students' pulls do.

import { checkOps, notExpired } from './opsconfig.js';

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

// Where the admin Students list is cached; student.js drops it after any action.
export const studentsCacheKey = (origin) => new Request(origin + '/api/admin/students?v=2');
export async function dropStudentsCache(origin) { try { if (typeof caches !== 'undefined') await caches.default.delete(studentsCacheKey(origin)); } catch (e) { /* a missing cache only means the next list is built fresh */ } }

let memo = null;   // { at, value }: kept 60 seconds inside one running instance
export function _resetConfigMemo() { memo = null; }

// Checks a parsed config/sync-config.json. Returns { out, bad } where `out` is the usable values (defaults where a value is wrong)
// and `bad` names every wrong value. Used by loadServerConfig and by the admin save, which refuses a file with anything in `bad`.
export function parseSyncConfig(c, nowMs = Date.now()) {
  const out = { ...DEFAULTS, problem: '' };
  if (c === null || typeof c !== 'object' || Array.isArray(c)) return { out, bad: ['the file is not an object'] };
  const bad = [];
  if (c.lowLoadMode !== undefined) { if (typeof c.lowLoadMode === 'boolean') out.lowLoadMode = c.lowLoadMode; else bad.push('lowLoadMode'); }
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

export async function loadServerConfig(env, request) {
  if (memo && Date.now() - memo.at < 60000) return memo.value;
  let out = { ...DEFAULTS, problem: '', highLoadActive: false, highLoadSync: 'slow' };
  try {
    if (!env.ASSETS) throw new Error('no static files binding');
    const res = await env.ASSETS.fetch(new URL('/config/sync-config.json', request.url));
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const c = await res.json();
    if (c === null || typeof c !== 'object' || Array.isArray(c)) throw new Error('not an object');
    const r = parseSyncConfig(c);
    out = r.out;
    if (r.bad.length) out.problem = 'Ignored invalid value(s) in sync-config.json, using the defaults for: ' + r.bad.join(', ') + '.';
  } catch (e) {
    out.problem = 'Could not read config/sync-config.json (' + String((e && e.message) || e).slice(0, 80) + '); using the defaults.';
  }
  memo = { at: Date.now(), value: out };
  return out;
}
