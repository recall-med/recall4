// GET /api/admin/summary[?refresh=1]
// Admin only (an owner in ADMIN_UIDS or users.is_admin). Aggregates only; the per-person list is /api/admin/students.
// Cost: reads the small `daily` rollup, one pass over `users` and a few bounded lookups, so one uncached run reads
// roughly (rollup rows in 30 days + accounts) rows and does NOT grow with the number of exams stored. The answer is cached
// (default 30 min) and "Refresh" recomputes at most once per adminRefreshGapMinutes (config/sync-config.json).
// The per-question answer statistics and saved counts moved to /api/admin/difficulty (loaded only when the Content tab opens).

import { json, errorResponse, HttpError } from '../../_lib/http.js';
import { requireAdmin } from '../../_lib/admin.js';
import { loadServerConfig } from '../../_lib/config.js';

export async function onRequest({ request, env, data }) {
  try {
    if (request.method !== 'GET') throw new HttpError(405, 'method_not_allowed', 'Use GET');
    await requireAdmin(env, data);

    const url = new URL(request.url);
    const cfgFile = await loadServerConfig(env, request);
    const ttlSec = cfgFile.adminSummaryCacheMinutes * 60 * (cfgFile.lowLoadMode ? 3 : 1);
    const gapMs = cfgFile.adminRefreshGapMinutes * 60000 * (cfgFile.lowLoadMode ? 3 : 1);
    const cacheKey = new Request(url.origin + '/api/admin/summary?v=3');
    const cache = typeof caches !== 'undefined' ? caches.default : null;
    if (cache) {
      const hit = await cache.match(cacheKey);
      if (hit) {
        const body = await hit.json();
        const age = Date.now() - (body.generatedAt || 0);
        const wantsNew = url.searchParams.get('refresh') === '1';
        // A refresh inside the gap (or any request in low-load mode) is answered from the cache and says when a new one is allowed.
        if (!wantsNew || age < gapMs || cfgFile.lowLoadMode) {
          const nextRefreshAt = (body.generatedAt || 0) + (cfgFile.lowLoadMode ? ttlSec * 1000 : gapMs);
          return json({ ...body, cached: true, refreshedTooSoon: wantsNew && age < gapMs, retryAfterSec: wantsNew ? Math.max(0, Math.ceil((gapMs - age) / 1000)) : 0, serverNow: Date.now(), nextRefreshAt });
        }
      }
    }

    const db = env.DB;
    const now = Date.now();
    const day = 86400000, W = 7 * day;
    const sinceDay = Math.floor((now - 30 * day) / day);
    const q = (sql, ...args) => db.prepare(sql).bind(...args);
    // The ops usage card shows what this recount cost: D1 reports the exact rows read for each statement.
    let cost = 0;
    const meter = (r) => { cost += (r && r.meta && Number(r.meta.rows_read)) || 0; return r; };
    const one = async (stmt) => (meter(await stmt.all()).results[0] || null);
    const many = async (stmt) => meter(await stmt.all());
    const [people, rollup, allExams, scopeRows, signups, weekly] = await Promise.all([
      // ONE pass over users (bounded by the number of accounts) answers accounts, activity, new sign-ups and who studied.
      one(q('SELECT COUNT(*) AS n, SUM(last_seen > ?) AS d1, SUM(last_seen > ?) AS d7, SUM(created_at > ?) AS new1, SUM(created_at > ?) AS new7, ' +
        'SUM(last_exam_at > ?) AS s1, SUM(last_exam_at > ?) AS s7, SUM(last_exam_at > ?) AS s30 FROM users',
        now - day, now - 7 * day, now - day, now - 7 * day, now - day, now - 7 * day, now - 30 * day)),
      // The last 30 days from the rollup (a few hundred rows), instead of eight scans of every exam ever stored.
      many(q('SELECT day, hour, module, subject, exams, attempted, correct, time_sec FROM daily WHERE day >= ?', sinceDay)),
      one(q('SELECT COALESCE(SUM(exams), 0) AS n FROM daily')),
      // An upper bound that needs no scan: rows are numbered in the order they were written (deleted accounts leave gaps).
      one(q('SELECT COALESCE(MAX(rowid), 0) AS n FROM scopes')),
      many(q('SELECT uid, created_at, first_exam_at FROM users WHERE created_at > ?', now - 8 * W)),
      many(q('SELECT w.uid AS uid, w.week AS w FROM user_weeks w WHERE w.uid IN (SELECT uid FROM users WHERE created_at > ?)', now - 8 * W)),
    ]);

    // Everything the old eight queries produced, from the one rollup result.
    const dayMap = new Map(), modMap = new Map(), subMap = new Map(), hourMap = new Map();
    let exams30 = 0, timeSum = 0;
    for (const r of rollup.results) {
      exams30 += r.exams; timeSum += r.time_sec;
      const dKey = new Date(r.day * day).toISOString().slice(0, 10);
      dayMap.set(dKey, (dayMap.get(dKey) || 0) + r.exams);
      modMap.set(r.module, (modMap.get(r.module) || 0) + r.exams);
      const sKey = r.module + '\u0000' + r.subject;
      const s = subMap.get(sKey) || { module: r.module, subject: r.subject, exams: 0, attempted: 0, correct: 0 };
      s.exams += r.exams; s.attempted += r.attempted; s.correct += r.correct; subMap.set(sKey, s);
      hourMap.set(r.hour, (hourMap.get(r.hour) || 0) + r.exams);
    }
    const perDay = [...dayMap.entries()].sort((x, y) => (x[0] < y[0] ? -1 : 1)).map(([d, exams]) => ({ day: d, exams }));
    const perModule = [...modMap.entries()].sort((x, y) => y[1] - x[1]).map(([module, exams]) => ({ module, exams }));
    const accuracy = [...subMap.values()].sort((x, y) => (x.module + x.subject < y.module + y.subject ? -1 : 1));
    const perHour = [...hourMap.entries()].sort((x, y) => x[0] - y[0]).map(([h, n]) => ({ h, n }));

    // weekly signup cohorts: how many came back to study in week 0..3 after signing up
    const curW = Math.floor(now / W);
    const studiedWeeks = new Map();
    for (const r of weekly.results) { if (!studiedWeeks.has(r.uid)) studiedWeeks.set(r.uid, new Set()); studiedWeeks.get(r.uid).add(r.w); }
    const cohorts = new Map();
    for (const u of signups.results) {
      const w = Math.floor(u.created_at / W);
      const c = cohorts.get(w) || { weekStart: w * W, size: 0, retained: [0, 0, 0, 0] };
      c.size++;
      for (let o = 0; o < 4; o++) if (studiedWeeks.has(u.uid) && studiedWeeks.get(u.uid).has(w + o)) c.retained[o]++;
      cohorts.set(w, c);
    }
    const cohortRows = [...cohorts.entries()].sort((x, y) => x[0] - y[0]).map(([w, c]) => ({
      weekStart: c.weekStart, size: c.size, retained: c.retained.map((n, o) => (w + o <= curW ? n : null)),
    }));
    // activation: signed up -> first exam (only people old enough for the window being measured)
    const first = new Map(signups.results.filter((r) => r.first_exam_at != null).map((r) => [r.uid, r.first_exam_at]));
    const act = { signups: signups.results.length, ever: 0, within24h: 0, within7d: 0, eligible24h: 0, eligible7d: 0, medianHours: null };
    const gaps = [];
    for (const u of signups.results) {
      const f = first.get(u.uid);
      if (now - u.created_at > day) act.eligible24h++;
      if (now - u.created_at > 7 * day) act.eligible7d++;
      if (f === undefined) continue;
      act.ever++; gaps.push((f - u.created_at) / 3600000);
      if (f - u.created_at <= day && now - u.created_at > day) act.within24h++;
      if (f - u.created_at <= 7 * day && now - u.created_at > 7 * day) act.within7d++;
    }
    gaps.sort((x, y) => x - y);
    if (gaps.length) act.medianHours = Math.round(gaps[Math.floor(gaps.length / 2)] * 10) / 10;

    const body = {
      ok: true,
      generatedAt: now,
      rangeDays: 30,
      accounts: people.n,
      newToday: people.new1 || 0,
      newWeek: people.new7 || 0,
      activeToday: people.d1 || 0,
      activeWeek: people.d7 || 0,
      studyingToday: people.s1 || 0,
      studyingWeek: people.s7 || 0,
      studyingMonth: people.s30 || 0,
      examsTotal: exams30,
      avgTimeSec: exams30 ? Math.round(timeSum / exams30) : 0,
      examsPerDay: perDay,
      examsPerModule: perModule,
      examsPerHourUtc: perHour,
      accuracy: accuracy.map((r) => ({
        module: r.module, subject: r.subject, exams: r.exams, attempted: r.attempted, correct: r.correct,
        accuracyPct: r.attempted ? Math.round((r.correct / r.attempted) * 100) : null,
      })),
      totals: { users: people.n, attempts: allExams.n, scopes: scopeRows.n },
      cohorts: cohortRows,
      activation: act,
      note: 'Approximate: counters come from client-submitted attempts. Totals keep exams of deleted accounts (no identity is kept); Topic rows is an upper bound.',
      configProblem: cfgFile.problem,
      lowLoadMode: cfgFile.lowLoadMode,
      refreshCostRows: cost,   // exact rows read by THIS recount (shown on the System tab usage card)
    };
    if (cache) {
      await cache.put(cacheKey, new Response(JSON.stringify(body), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=' + ttlSec },
      }));
    }
    return json({ ...body, cached: false, refreshedTooSoon: false, retryAfterSec: 0, serverNow: Date.now(), nextRefreshAt: body.generatedAt + (cfgFile.lowLoadMode ? ttlSec * 1000 : gapMs) });
  } catch (err) {
    return errorResponse(err);
  }
}
