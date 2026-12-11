// GET /api/admin/difficulty[?refresh=1]
// Admin only. The per-question statistics the Content tab shows: how often each answer option was chosen (`items`) and how many
// students saved each question (`saved`). Split out of the summary because it is the one part that must open exam answers; it is
// loaded only when the Content tab opens and cached for difficultyCacheMinutes (default 60).
// Bounded cost: reads at most difficultyMaxAttempts of the NEWEST exams (rows are numbered in write order, so this is a rowid range,
// not a scan of the whole table) plus one pass over the topic rows for saved counts. Each question inside an exam's review costs
// about one to two row reads, so the real cost is about (exams in the window x questions per exam).

import { json, errorResponse, HttpError } from '../../_lib/http.js';
import { requireAdmin } from '../../_lib/admin.js';
import { loadServerConfig } from '../../_lib/config.js';

export async function onRequest({ request, env, data }) {
  try {
    if (request.method !== 'GET') throw new HttpError(405, 'method_not_allowed', 'Use GET');
    await requireAdmin(env, data);

    const url = new URL(request.url);
    const cfgFile = await loadServerConfig(env, request);
    const mult = cfgFile.lowLoadMode ? 3 : 1;
    const ttlSec = cfgFile.difficultyCacheMinutes * 60 * mult;
    const cacheKey = new Request(url.origin + '/api/admin/difficulty?v=1');
    const cache = typeof caches !== 'undefined' ? caches.default : null;
    if (cache) {
      const hit = await cache.match(cacheKey);
      if (hit) {
        const body = await hit.json();
        const age = Date.now() - (body.generatedAt || 0);
        // The cached copy is kept for the full cache time; a refresh cannot shorten it (it is the heaviest query in the app).
        if (url.searchParams.get('refresh') !== '1' || age < ttlSec * 1000) return json({ ...body, cached: true });
      }
    }

    const db = env.DB;
    const now = Date.now();
    // The lowest row number to read, found in one cheap lookup, so the exams table is read as a row-number range and never scanned.
    const top = await db.prepare('SELECT COALESCE(MAX(rowid), 0) AS m FROM attempts').first();
    const fromRow = Math.max(0, top.m - cfgFile.difficultyMaxAttempts);
    const [flagged, answers] = await Promise.all([
      // questions flagged by the most distinct students (removed flags are tombstones)
      db.prepare("SELECT s.scope_key || '|' || j.key AS qk, COUNT(*) AS students FROM scopes s, json_each(s.flags) j WHERE s.flags != '{}' AND COALESCE(json_extract(j.value, '$.removed'), 0) != 1 GROUP BY qk ORDER BY students DESC LIMIT 500").all(),
      // how often each answer option was chosen per question (review is stored only for exams of up to 300 questions)
      // The answer for question number k is element k of the answers list. (A join of the two lists costs rows squared per exam.)
      db.prepare("SELECT qk, ans, COUNT(*) AS n FROM (SELECT k.value AS qk, json_extract(t.review, '$.answers[' || k.key || ']') AS ans " +
        "FROM (SELECT review FROM attempts WHERE rowid > ? AND created_at > ? AND review IS NOT NULL) t, json_each(t.review, '$.keys') k) WHERE ans IS NOT NULL GROUP BY qk, ans")
        .bind(fromRow, now - 90 * 86400000).all(),
    ]);

    // per-question answer histograms: only questions with at least 10 responses, busiest 600
    const items = {};
    for (const r of answers.results) {
      const it = items[r.qk] || (items[r.qk] = { key: r.qk, n: 0, counts: {} });
      it.n += r.n; it.counts[r.ans] = r.n;
    }
    const itemList = Object.values(items).filter((x) => x.n >= 10).sort((x, y) => y.n - x.n).slice(0, 600);

    const body = { ok: true, generatedAt: now, saved: flagged.results, items: itemList, window: { newestExams: cfgFile.difficultyMaxAttempts, days: 90 }, configProblem: cfgFile.problem };
    if (cache) {
      await cache.put(cacheKey, new Response(JSON.stringify(body), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=' + ttlSec },
      }));
    }
    return json({ ...body, cached: false });
  } catch (err) {
    return errorResponse(err);
  }
}
