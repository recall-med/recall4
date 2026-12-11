// GET /api/admin/students  (admin only) -> one row per account: name, email, activity, status.
// Emails are stored from the verified sign-in token, so accounts that have not signed in since that began show none.
// Cost: one pass over `users` (the lifetime exam totals live on the user row, kept by the attempts_rollup trigger), so it no longer
// reads a student's exams, and the answer is cached for adminStudentsCacheMinutes (default 2). The cache is dropped when an
// admin removes or promotes someone (see student.js), so the list never shows an action as undone.
import { json, errorResponse, HttpError } from '../../_lib/http.js';
import { requireAdmin, isOwner } from '../../_lib/admin.js';
import { loadServerConfig, studentsCacheKey } from '../../_lib/config.js';

export async function onRequest({ request, env, data }) {
  try {
    if (request.method !== 'GET') throw new HttpError(405, 'method_not_allowed', 'Use GET');
    await requireAdmin(env, data);   // the cache below is only reached by an admin, and the owner flag is added per caller
    const cfgFile = await loadServerConfig(env, request);
    const ttlSec = cfgFile.adminStudentsCacheMinutes * 60 * (cfgFile.lowLoadMode ? 3 : 1);
    const cache = typeof caches !== 'undefined' ? caches.default : null;
    const key = studentsCacheKey(new URL(request.url).origin);
    let rows = null, generatedAt = 0;
    if (cache) {
      const hit = await cache.match(key);
      if (hit) { const b = await hit.json(); rows = b.rows; generatedAt = b.generatedAt; }
    }
    const cached = !!rows;
    if (!rows) {
      const res = await env.DB.prepare(
        'SELECT uid, email, first_name, last_name, created_at, last_seen, blocked, is_admin, ' +
        'all_exams AS exams, all_attempted AS attempted, all_correct AS correct, last_exam_at AS last_exam ' +
        'FROM users ORDER BY created_at DESC LIMIT 1000'
      ).all();
      rows = res.results; generatedAt = Date.now();
      if (cache) {
        await cache.put(key, new Response(JSON.stringify({ rows, generatedAt }), {
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=' + ttlSec },
        }));
      }
    }
    return json({ ok: true, cached, generatedAt, me: { owner: isOwner(env, data.uid) }, students: rows.map((r) => ({ ...r, owner: isOwner(env, r.uid) })) });
  } catch (err) {
    return errorResponse(err);
  }
}
