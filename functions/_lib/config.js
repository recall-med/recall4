// Reads config/sync-config.json from the site's own static files (env.ASSETS: not a new request, not a database read).
// Only the admin routes use it, never the student routes, so it adds nothing to the per-student cost.
// A missing, unreadable or invalid file falls back to the defaults below, and `problem` says so.
// Ops round: also reads highLoad / notice / maintenance (see opsconfig.js). A high-load window that is on and not expired makes
// `lowLoadMode` true here, so the admin caches stretch the same way the students' pulls do.

import { DEFAULTS, parseSyncConfig } from './schema.mjs';
export { DEFAULTS, parseSyncConfig };   // the checks live in schema.mjs (shared with the build check and the watchdog)

// Where the admin Students list is cached; student.js drops it after any action.
export const studentsCacheKey = (origin) => new Request(origin + '/api/admin/students?v=2');
export async function dropStudentsCache(origin) { try { if (typeof caches !== 'undefined') await caches.default.delete(studentsCacheKey(origin)); } catch (e) { /* a missing cache only means the next list is built fresh */ } }

let memo = null;   // { at, value }: kept 60 seconds inside one running instance
export function _resetConfigMemo() { memo = null; }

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
