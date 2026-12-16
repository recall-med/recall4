// Public. GET /api/health -> {ok:true}. Add ?db=1 to also test the database binding; that answer also carries
// maintenance:{on,active}, the server switch as the middleware sees it (the same 30-second cached read, so no extra database read).
// The watchdog (scripts/watchdog.mjs) compares it with the maintenance setting of config/sync-config.json.

import { json, errorResponse } from '../_lib/http.js';
import { readFlag, isActive } from '../_lib/maintenance.js';

export async function onRequest({ request, env }) {
  try {
    if (request.method !== 'GET') return json({ ok: false, error: 'method_not_allowed' }, 405);
    const out = { ok: true };
    if (new URL(request.url).searchParams.get('db') === '1') {
      if (!env.DB) { out.db = false; }
      else {
        const r = await env.DB.prepare('SELECT 1 AS one').first(); out.db = r && r.one === 1;
        const f = await readFlag(env);   // fails open (a missing table means off); the cached flag the middleware already uses
        out.maintenance = { on: f.on, active: isActive(f, Date.now()) };
      }
    }
    return json(out);
  } catch (err) {
    return errorResponse(err);
  }
}
