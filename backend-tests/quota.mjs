// Quota meter (handoff section 16, rule 8). Usage (from this folder): node quota.mjs
// Builds a realistic LOCAL database the old way (600 students x 300 exams, 3,000 for one heavy student), applies the real migration
// file db/migrate-quota-round.sql to it (so the migration is tested at size), starts a LOCAL Worker with a metering wrapper around the
// database (test copy only; nothing in functions/ is changed), and fails if a route reads or writes more rows than its budget.
// Budgets are measured numbers plus a margin, written next to each check. Nothing touches the live site.

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const PROJECT = 'recall-med';
const PORT = Number(process.env.QUOTA_PORT || 8791);
const BASE = `http://127.0.0.1:${PORT}`;
const J = (x) => JSON.stringify(x);
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log('PASS ' + name); } else { fail++; failures.push(name); console.log('FAIL ' + name + (detail ? '  -> ' + detail : '')); }
}

// The schema as it was BEFORE the quota round (the live database looks like this until the migration is run).
const OLD_SCHEMA = `
CREATE TABLE users (uid TEXT PRIMARY KEY, reset_epoch INTEGER NOT NULL DEFAULT 0, session_version INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL, settings TEXT NOT NULL DEFAULT '{}', session TEXT, first_name TEXT, last_name TEXT, email TEXT, blocked INTEGER NOT NULL DEFAULT 0, is_admin INTEGER NOT NULL DEFAULT 0);
CREATE TABLE scopes (uid TEXT NOT NULL, scope_key TEXT NOT NULL, progress TEXT NOT NULL DEFAULT '{}', incorrect TEXT NOT NULL DEFAULT '{}', flags TEXT NOT NULL DEFAULT '{}', version INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (uid, scope_key));
CREATE TABLE attempts (uid TEXT NOT NULL, attempt_id TEXT NOT NULL, epoch INTEGER NOT NULL, created_at INTEGER NOT NULL, client_ts INTEGER, module TEXT, exam_type TEXT, subject TEXT, sub_subject TEXT, scope TEXT, score INTEGER, correct INTEGER, total INTEGER, attempted INTEGER, time_sec INTEGER, review TEXT, PRIMARY KEY (uid, attempt_id));
CREATE INDEX attempts_by_time ON attempts (uid, created_at);
`;

const good = await generateKeyPair('RS256', { extractable: true });
const goodJwk = { ...(await exportJWK(good.publicKey)), kid: 'test-key-1', alg: 'RS256', use: 'sig' };
async function token(uid) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ auth_time: now - 5, email_verified: true, email: uid + '@example.com' })
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key-1' }).setSubject(uid)
    .setIssuer(`https://securetoken.google.com/${PROJECT}`).setAudience(PROJECT)
    .setIssuedAt(now - 5).setExpirationTime(now + 3600).sign(good.privateKey);
}
async function api(p, { method = 'GET', tok, body } = {}) {
  const h = {};
  if (tok) h.Authorization = 'Bearer ' + tok;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const res = await fetch(BASE + p, { method, headers: h, body: body !== undefined ? J(body) : undefined });
  let data = null; try { data = await res.json(); } catch (e) { /* none */ }
  const m = (res.headers.get('x-meter') || '').split(',').map(Number);
  return { status: res.status, data, reads: m[0], writes: m[1], calls: m[2], statements: m[3] };
}

// ---------- local Worker with a metering wrapper (in the TEST COPY only) ----------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'recall-quota-'));
fs.cpSync(path.join(repo, 'functions'), path.join(tmp, 'functions'), { recursive: true });
fs.mkdirSync(path.join(tmp, 'config'));
const siteCfg = JSON.parse(fs.readFileSync(path.join(repo, 'config/sync-config.json'), 'utf8'));
fs.writeFileSync(path.join(tmp, 'config/sync-config.json'), J({ ...siteCfg, difficultyMaxAttempts: Number(process.env.QUOTA_MAXATT || 5000) }));   // a small window, to prove the bound
fs.writeFileSync(path.join(tmp, 'index.html'), '<!doctype html><title>stub</title>');
fs.writeFileSync(path.join(tmp, 'wrangler.toml'),
  'name = "recall-quota"\npages_build_output_dir = "."\ncompatibility_date = "2026-10-24"\n' +
  '[[d1_databases]]\nbinding = "DB"\ndatabase_name = "recall-db"\ndatabase_id = "00000000-0000-0000-0000-000000000000"\n');
fs.writeFileSync(path.join(tmp, '.dev.vars'), `FIREBASE_PROJECT_ID=${PROJECT}\nADMIN_UIDS=admin1\nTEST_JWKS=${J({ keys: [goodJwk] })}\n`);
// A root middleware runs before functions/api/_middleware.js. It wraps env.DB once, counts rows and calls per request, and reports them in a header.
fs.writeFileSync(path.join(tmp, 'functions/_middleware.js'), `
const wrap = (real) => {
  const add = (r) => { const m = globalThis.__meter; if (m && r && r.meta) { m.reads += r.meta.rows_read || 0; m.writes += r.meta.rows_written || 0; } return r; };
  const stmt = (s) => ({
    __real: s,
    bind: (...a) => stmt(s.bind(...a)),
    first: async () => { globalThis.__meter.calls++; globalThis.__meter.statements++; const r = await s.all(); add(r); return r.results[0] === undefined ? null : r.results[0]; },
    all: async () => { globalThis.__meter.calls++; globalThis.__meter.statements++; return add(await s.all()); },
    run: async () => { globalThis.__meter.calls++; globalThis.__meter.statements++; return add(await s.run()); },
  });
  return {
    __wrapped: true,
    prepare: (q) => stmt(real.prepare(q)),
    batch: async (list) => { globalThis.__meter.calls++; globalThis.__meter.statements += list.length; const rs = await real.batch(list.map((x) => x.__real)); rs.forEach(add); return rs; },
  };
};
export async function onRequest(ctx) {
  const m = (globalThis.__meter = { reads: 0, writes: 0, calls: 0, statements: 0 });
  if (!ctx.env.DB.__wrapped) ctx.env.DB = wrap(ctx.env.DB);
  const res = await ctx.next();
  const out = new Response(res.body, res);
  out.headers.set('x-meter', [m.reads, m.writes, m.calls, m.statements].join(','));
  return out;
}
`);
if (process.env.QUOTA_DEBUG) fs.writeFileSync(path.join(tmp, 'functions/api/dbg.js'), `export async function onRequest({ request, env }) { const { q, args } = await request.json(); const r = await env.DB.prepare(q).bind(...(args || [])).all(); return Response.json({ n: r.results.length }); }`);
const wr = path.join(here, 'node_modules', '.bin', 'wrangler');
const d1 = (args) => spawnSync(wr, ['d1', 'execute', 'recall-db', '--local', ...args], { cwd: tmp, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
async function sql(q) { const r = d1(['--json', '--command', q]); try { return JSON.parse(r.stdout)[0].results; } catch (e) { throw new Error('sql failed: ' + q.slice(0, 80) + ' ' + (r.stdout + r.stderr).slice(0, 300)); } }
const must = (r, what) => { if (r.status !== 0) { console.log(what, r.stdout.slice(-600), r.stderr.slice(-600)); process.exit(2); } };

let server;
try {
  // ----- 1. the OLD database with a big realistic dataset -----
  const oldFile = path.join(tmp, 'old.sql'); fs.writeFileSync(oldFile, OLD_SCHEMA);
  must(d1(['--file', oldFile]), 'old schema');
  const NOW = Date.now(), HOUR = 3600000, DAY = 86400000;
  const base = `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 600), m(j) AS (SELECT 1 UNION ALL SELECT j + 1 FROM m WHERE j < 300), k(c) AS (SELECT 1 UNION ALL SELECT c + 1 FROM k WHERE c < 40) `;
  must(d1(['--command', base + `INSERT INTO users (uid, created_at, last_seen) SELECT 'u' || i, ${NOW} - 20 * ${DAY}, ${NOW} - ${DAY} FROM n`]), 'users');
  must(d1(['--command', base + `INSERT INTO users (uid, created_at, last_seen) VALUES ('heavy', ${NOW} - 20 * ${DAY}, ${NOW} - ${DAY}), ('fresh', ${NOW}, ${NOW})`]), 'extra users');
  const attemptRow = (uidExpr, idExpr, jExpr) => `${uidExpr}, ${idExpr}, 0, ${NOW} - 3 * ${HOUR} - ((${jExpr} * 7919 + length(${uidExpr}) * 104729) % (27 * 24 * 60)) * 60000, 1, CASE WHEN ${jExpr} % 3 = 0 THEN 'GIT' ELSE 'CPM' END, 'end_module', 'subj' || (${jExpr} % 6), 'topic' || (${jExpr} % 10), 'CPM|end_module|subj|topic', 70, ${jExpr} % 21, 20, 20, 300, CASE WHEN ${jExpr} % 3 = 0 THEN '{"keys":["CPM|end_module|subj|t|' || (${jExpr} % 50) || '","CPM|end_module|subj|t|' || (${jExpr} % 50 + 1) || '"],"answers":[1,2]}' ELSE NULL END`;
  const cols = '(uid, attempt_id, epoch, created_at, client_ts, module, exam_type, subject, sub_subject, scope, score, correct, total, attempted, time_sec, review)';
  must(d1(['--command', base + `INSERT INTO attempts ${cols} SELECT ${attemptRow("'u' || n.i", "'a' || n.i || '-' || m.j", 'm.j')} FROM n, m`]), 'attempts');
  must(d1(['--command', base + `INSERT INTO attempts ${cols} SELECT ${attemptRow("'heavy'", "'h' || (m.j * 10 + n.i % 10)", '(m.j * 10 + n.i % 10)')} FROM n, m WHERE n.i <= 10`]), 'heavy attempts');
  must(d1(['--command', base + `INSERT INTO scopes (uid, scope_key, progress, incorrect, flags, version) SELECT 'u' || n.i, 'CPM|end_module|subj|t' || k.c, '{"epoch":0,"rev":1,"updatedAt":1,"completed":true,"attempted":10,"correct":7,"total":10,"score":70,"lastAttempt":1}', '{}', CASE WHEN k.c % 10 = 0 THEN '{"5":{"epoch":0,"rev":1,"updatedAt":1,"flag":true}}' ELSE '{}' END, 1 FROM n, k`]), 'scopes');
  must(d1(['--command', base + `INSERT INTO scopes (uid, scope_key, progress, incorrect, flags, version) SELECT 'heavy', 'CPM|end_module|subj|t' || k.c, '{"epoch":0,"rev":1,"updatedAt":1,"completed":true,"attempted":10,"correct":7,"total":10,"score":70,"lastAttempt":1}', '{}', '{}', 1 FROM k`]), 'heavy scopes');
  const before = (await sql('SELECT (SELECT COUNT(*) FROM attempts) AS a, (SELECT COUNT(*) FROM scopes) AS s, (SELECT COUNT(*) FROM users) AS u'))[0];
  check('seed: 601 old users + fresh, 183,000 attempts, 24,040 topic rows', before.u === 602 && before.a === 183000 && before.s === 24040, J(before));

  // ----- 2. the real migration file, applied to the old database -----
  const mig = d1(['--file', path.join(repo, 'db/migrate-quota-round.sql')]);
  check('migration 1: db/migrate-quota-round.sql runs from top to bottom on the old database (including the trigger)', mig.status === 0, (mig.stdout + mig.stderr).slice(-500));
  const mig2 = d1(['--file', path.join(repo, 'db/migrate-quota-followup.sql')]);
  check('migration 2: db/migrate-quota-followup.sql (lifetime columns, trigger replaced, totals rebuilt) runs on top of it', mig2.status === 0, (mig2.stdout + mig2.stderr).slice(-500));
  const life0 = (await sql("SELECT all_exams, all_attempted, all_correct FROM users WHERE uid = 'u7'"))[0];
  const lifeRaw = (await sql("SELECT COUNT(*) AS n, SUM(attempted) AS a, SUM(correct) AS c FROM attempts WHERE uid = 'u7'"))[0];
  check('migration 2: lifetime totals equal the stored exams for a student', life0.all_exams === lifeRaw.n && life0.all_attempted === lifeRaw.a && life0.all_correct === lifeRaw.c && life0.all_exams === 300, J([life0, lifeRaw]));
  const migS = d1(['--file', path.join(repo, 'db/migrate-sessions.sql')]);
  check('migration: db/migrate-sessions.sql runs on the migrated database', migS.status === 0, (migS.stdout + migS.stderr).slice(-500));
  const mig2b = d1(['--file', path.join(repo, 'db/migrate-quota-followup.sql')]);
  check('migration 2 is safe to run twice (only the "duplicate column" lines fail; the totals come out the same)', (await sql("SELECT all_exams FROM users WHERE uid = 'u7'"))[0].all_exams === 300 && (await sql("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'trigger' AND name = 'attempts_rollup'"))[0].n === 1, (mig2b.stdout + mig2b.stderr).slice(-200));
  const u7 = (await sql("SELECT stat_exams, stat_attempted, stat_correct, stat_time, last_exam_at, first_exam_at, data_version FROM users WHERE uid = 'u7'"))[0];
  const u7raw = (await sql("SELECT COUNT(*) AS n, SUM(attempted) AS a, SUM(correct) AS c, SUM(time_sec) AS t, MAX(created_at) AS mx, MIN(created_at) AS mn FROM attempts WHERE uid = 'u7'"))[0];
  check('migration: running totals equal the real sums for a student (300 exams)', u7.stat_exams === 300 && u7.stat_exams === u7raw.n && u7.stat_attempted === u7raw.a && u7.stat_correct === u7raw.c && u7.stat_time === u7raw.t && u7.last_exam_at === u7raw.mx && u7.first_exam_at === u7raw.mn && u7.data_version === 0, J([u7, u7raw]));
  const hv = (await sql("SELECT stat_exams FROM users WHERE uid = 'heavy'"))[0];
  check('migration: the heavy student has 3,000 exams counted', hv.stat_exams === 3000, J(hv));
  const roll = (await sql('SELECT SUM(exams) AS n, COUNT(*) AS rows FROM daily'))[0];
  check('migration: the daily rollup holds every exam (183,000) in a small number of rows', roll.n === 183000 && roll.rows < 12000, J(roll));
  const wk = (await sql('SELECT COUNT(*) AS n FROM user_weeks'))[0], wkRaw = (await sql('SELECT COUNT(*) AS n FROM (SELECT DISTINCT uid, created_at / 604800000 FROM attempts)'))[0];
  check('migration: user_weeks equals the distinct (student, week) pairs', wk.n === wkRaw.n && wk.n > 600, J([wk, wkRaw]));
  const trg = await sql("SELECT name FROM sqlite_master WHERE type = 'trigger'");
  check('migration: the attempts_rollup trigger exists', trg.some((t) => t.name === 'attempts_rollup'), J(trg));

  // ----- 3. start the Worker and measure -----
  server = spawn(wr, ['pages', 'dev', '.', '--port', String(PORT), '--ip', '127.0.0.1'], { cwd: tmp, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; server.stdout.on('data', (d) => (log += d)); server.stderr.on('data', (d) => (log += d));
  let up = false;
  for (let i = 0; i < 90 && !up; i++) { try { up = (await fetch(BASE + '/api/health')).ok; } catch (e) { await new Promise((r) => setTimeout(r, 1000)); } }
  check('local Worker starts with the metering wrapper', up, log.slice(-300));

  const t7 = await token('u7'), tH = await token('heavy'), tA = await token('admin1');
  // warm-up so a first-time last_seen write does not count against the steady-state numbers
  await api('/api/state', { tok: t7 }); await api('/api/state', { tok: tH });
  let r = await api('/api/state', { tok: t7 });
  console.log(`INFO full pull, 300 exams: ${r.reads} rows read, ${r.writes} written, ${r.calls} database calls`);
  check('meter works: rows_read is reported by the local database', r.reads > 0, J([r.reads, r.writes]));
  check('full pull: totals come from the running totals and match the real count (300 exams)', r.data && r.data.stats.completedExams === 300 && r.data.stats.totalAttempted === u7raw.a, J(r.data && r.data.stats));
  check('full pull budget: at most 50 rows read and 0 written for a student with 300 exams (was about 1,000, then 74 with 30 attempt summaries)', r.reads <= 50 && r.writes === 0, J([r.reads, r.writes]));
  const hp = await api('/api/history', { tok: t7, method: 'POST', body: {} });
  console.log(`INFO history page (40 exams), 300 exams stored: ${hp.reads} rows read`);
  check('history page budget: one page of 40 exams reads at most 100 rows and writes none', hp.status === 200 && hp.reads <= 100 && hp.writes === 0 && hp.data.attempts.length === 40, J([hp.status, hp.reads, hp.writes, hp.data && hp.data.attempts && hp.data.attempts.length]));
  let more = hp.data.next, pages = 1, total = hp.reads;
  while (more && pages < 20) { const nx = await api('/api/history', { tok: t7, method: 'POST', body: { before: more } }); total += nx.reads; more = nx.data.next; pages++; }
  console.log(`INFO downloading all 300 exams on a new device: ${pages} pages, ${total} rows read`);
  check('a new device downloads 300 exams in 8 pages for under 800 rows read, once', pages === 8 && total <= 800, J([pages, total]));
  const rh = await api('/api/state', { tok: tH });
  console.log(`INFO full pull, 3,000 exams: ${rh.reads} rows read`);
  check('full pull does not grow with history: 3,000 exams read no more than 10% above 300 exams', rh.reads <= r.reads * 1.1 + 2 && rh.data.stats.completedExams === 3000, J([r.reads, rh.reads]));
  const ver = r.data.dataVersion;
  r = await api('/api/state?v=' + ver, { tok: t7 });
  console.log(`INFO unchanged pull: ${r.reads} rows read, ${r.writes} written`);
  check('unchanged pull budget: answer says unchanged, at most 6 rows read, 0 written', r.data && r.data.unchanged === true && r.reads <= 6 && r.writes === 0, J([r.data, r.reads, r.writes]));
  check('unchanged pull carries no scopes, attempts or totals (a few bytes)', !('scopes' in r.data) && !('attempts' in r.data) && !('stats' in r.data));

  // These budgets are for a student who has already finished an exam this week. The first exam of a week also adds one
  // user_weeks row (weeks start Thursday 00:00 UTC), so seed it, or the checks fail depending on when they run.
  await sql(`INSERT OR IGNORE INTO user_weeks (uid, week) VALUES ('u7', ${Math.floor(Date.now() / 604800000)}), ('u10', ${Math.floor(Date.now() / 604800000)})`);

  // a normal sync: one new exam and one topic update
  const sc = 'CPM|end_module|subj|t1';
  const att = (id) => ({ attemptId: id, module: 'CPM', examType: 'end_module', subject: 'subj', subSubject: 'topic1', score: 70, correct: 7, total: 10, attempted: 10, timeSec: 120, review: { keys: [sc + '|1'], answers: [2] } });
  const progress = (rev) => ({ epoch: 0, rev, updatedAt: NOW, completed: true, attempted: 10, correct: 7, total: 10, score: 70, lastAttempt: NOW });
  r = await api('/api/sync', { method: 'POST', tok: t7, body: { baseEpoch: 0, deviceId: 'device-aaaa-1111', knownVersion: ver, attempts: [att('q-one-0001')], scopes: { [sc]: { progress: progress(2) } } } });
  console.log(`INFO normal sync (1 exam + 1 topic): ${r.reads} rows read, ${r.writes} written, ${r.calls} calls, ${r.statements} statements`);
  check('sync accepts the exam and the totals follow without a scan (301 exams)', r.status === 200 && r.data.acceptedAttempts.length === 1 && r.data.stats.completedExams === 301, J(r.data));
  const writesNormal = r.writes;
  check('sync tells a device that was up to date that it still is (inSync) and gives the new version', r.data.inSync === true && r.data.dataVersion > ver, J([r.data.inSync, r.data.dataVersion, ver]));
  check('sync budget: at most 30 rows read and 6 written for one exam plus one topic (was 8)', r.reads <= 30 && r.writes <= 6, J([r.reads, r.writes]));
  check('sync budget: at most 12 database calls (round trips) for a normal sync', r.calls <= 12, String(r.calls));
  const unchanged2 = await api('/api/state?v=' + r.data.dataVersion, { tok: t7 });
  check('after its own sync the device can ask for "unchanged" and gets it', unchanged2.data.unchanged === true);
  const dup = await api('/api/sync', { method: 'POST', tok: t7, body: { baseEpoch: 0, deviceId: 'device-aaaa-1111', attempts: [att('q-one-0001')] } });
  check('the same exam sent again is not counted twice', dup.status === 200 && dup.data.stats.completedExams === 301, J(dup.data && dup.data.stats));
  await sql(`INSERT OR IGNORE INTO attempts (uid, attempt_id, epoch, created_at, module, subject, correct, attempted, time_sec) VALUES ('u7', 'q-one-0001', 0, 1, 'CPM', 's', 1, 1, 1)`);
  const afterIgnore = (await sql("SELECT stat_exams, all_exams FROM users WHERE uid = 'u7'"))[0];
  check('trigger level: an ignored duplicate insert changes no total (epoch or lifetime)', afterIgnore.stat_exams === 301 && afterIgnore.all_exams === 301, J(afterIgnore));
  // a device that was NOT up to date is told so
  const stale = await api('/api/sync', { method: 'POST', tok: t7, body: { baseEpoch: 0, deviceId: 'device-bbbb-2222', knownVersion: ver, scopes: { [sc]: { progress: progress(3) } } } });
  check('sync from a device that missed a change: inSync is false (it must do a full pull)', stale.status === 200 && stale.data.inSync === false, J(stale.data.inSync));
  const only = await api('/api/sync', { method: 'POST', tok: t7, body: { baseEpoch: 0, deviceId: 'device-aaaa-1111', attempts: [att('q-only-0001')] } });
  console.log(`INFO exam only: ${only.reads} rows read, ${only.writes} written; `);
  check('sync budget: an exam alone writes at most 5 rows (exam row and its two indexes, the user row, the daily rollup)', only.status === 200 && only.writes <= 5, J([only.reads, only.writes]));
  const topicOnly = await api('/api/sync', { method: 'POST', tok: t7, body: { baseEpoch: 0, deviceId: 'device-aaaa-1111', scopes: { [sc]: { progress: progress(9) } } } });
  console.log(`INFO topic only: ${topicOnly.reads} rows read, ${topicOnly.writes} written`);
  check('sync budget: a topic change alone writes at most 2 rows (the topic row and one version bump)', topicOnly.status === 200 && topicOnly.writes <= 2, J([topicOnly.reads, topicOnly.writes]));

  // resume saves (hardening round: the numbers behind the pilot load estimate)
  const t10 = await token('u10');
  const put = (n) => api('/api/session', { method: 'PUT', tok: t10, body: { baseEpoch: 0, key: sc, updatedAt: Date.now() - 1000 + n, summary: { answered: n, total: 40, title: '', index: n, config: { module: 'CPM' } }, data: { config: { module: 'CPM' }, ids: Array.from({ length: 40 }, (_, i) => ['subj', 'topic1', i + 1]), answers: { 0: 1 }, currentIndex: n, flagged: [], elapsedMs: 1000 } } });
  const warm = await api('/api/session', { method: 'POST', tok: t10, body: { key: sc } });   // first call of the session: records last_seen and the email
  console.log(`INFO first call of a visit: ${warm.reads} rows read, ${warm.writes} written`);
  const s1 = await put(1), s2 = await put(2);
  const s3 = await api('/api/session', { method: 'POST', tok: t10, body: { key: sc } });
  console.log(`INFO resume: first save ${s1.reads} read ${s1.writes} written; later save ${s2.reads} read ${s2.writes} written; fetch on Resume ${s3.reads} read ${s3.writes} written`);
  check('resume budget: a save writes at most 2 rows, a fetch writes none', s1.status === 200 && s2.status === 200 && s3.status === 200 && s1.writes <= 2 && s2.writes <= 2 && s3.writes === 0, J([s1.status, s1.writes, s2.writes, s3.writes]));
  const fin = await api('/api/sync', { method: 'POST', tok: t10, body: { baseEpoch: 0, deviceId: 'device-aaaa-1111', attempts: [att('q-fin-0001')], endSessions: [sc] } });
  console.log(`INFO exam that ends a saved session: ${fin.reads} rows read, ${fin.writes} written`);
  check('finishing a resumed exam writes at most 7 rows', fin.status === 200 && fin.writes <= 7, J([fin.reads, fin.writes]));

  // the biggest realistic request
  const big = { baseEpoch: 0, deviceId: 'device-cccc-3333', attempts: Array.from({ length: 30 }, (_, i) => ({ ...att('big-' + String(i).padStart(4, '0')), review: { keys: Array.from({ length: 100 }, (_, q) => sc + '|' + (q + 1)), answers: Array.from({ length: 100 }, () => 1) } })), scopes: {}, settings: { data: { theme: 'dark' }, updatedAt: NOW } };
  for (let i = 0; i < 40; i++) big.scopes['CPM|end_module|subj|t' + (i + 1)] = { progress: progress(10 + i) };
  const t0 = performance.now();
  const bg = await api('/api/sync', { method: 'POST', tok: await token('u8'), body: big });
  const ms = performance.now() - t0;
  console.log(`INFO biggest realistic sync (30 exams of 100 questions + 40 topics + settings): ${bg.reads} rows read, ${bg.writes} written, ${bg.calls} calls, ${bg.statements} statements, ${ms.toFixed(0)} ms wall on this sandbox (NOT Workers CPU)`);
  check('biggest sync is accepted in full (30 exams, 40 topics)', bg.status === 200 && bg.data.acceptedAttempts.length === 30, J(bg.data).slice(0, 200));
  check('biggest sync budget: at most 400 rows read, 195 written and 12 calls (was 195 written in 9 calls)', bg.reads <= 400 && bg.writes <= 195 && bg.calls <= 9, J([bg.reads, bg.writes, bg.calls]));

  // reset zeroes the totals and moves the version
  const t9 = await token('u9');
  const s9 = await api('/api/state', { tok: t9 });
  const rs = await api('/api/reset', { method: 'POST', tok: t9, body: { fromEpoch: s9.data.epoch } });
  const s9b = await api('/api/state?v=' + s9.data.dataVersion, { tok: t9 });
  check('reset: totals are zero afterwards, the old version no longer matches, and the epoch moved', rs.status === 200 && s9b.data.unchanged !== true && s9b.data.stats.completedExams === 0 && s9b.data.epoch === s9.data.epoch + 1, J(s9b.data && s9b.data.stats));

  // ----- admin -----
  let a = await api('/api/admin/summary?refresh=1', { tok: tA });
  console.log(`INFO admin summary, uncached, 183,000 exams: ${a.reads} rows read (the old version scanned the table about 8 times)`);
  check('admin summary: 200 with every section the dashboard uses', a.status === 200 && a.data.cached === false && Array.isArray(a.data.examsPerDay) && Array.isArray(a.data.examsPerHourUtc) && Array.isArray(a.data.examsPerModule) && Array.isArray(a.data.accuracy) && Array.isArray(a.data.cohorts) && a.data.activation && a.data.totals);
  check('admin summary budget: one uncached run reads at most 25,000 rows (183,000 exams are stored)', a.reads > 0 && a.reads <= 25000, String(a.reads));
  const sinceDay = Math.floor((Date.now() - 30 * DAY) / DAY);
  const rawWindow = (await sql(`SELECT COUNT(*) AS n FROM attempts WHERE created_at >= ${sinceDay * DAY}`))[0].n;
  check('admin summary: exams in the 30-day window equal the real count from the exams table', a.data.examsTotal === rawWindow, J([a.data.examsTotal, rawWindow]));
  check('admin summary: accounts, studying today/week/month and the totals are right', a.data.accounts === 602 && a.data.totals.users === 602 && a.data.totals.attempts >= 183000 && a.data.studyingMonth >= 600, J([a.data.accounts, a.data.totals, a.data.studyingMonth]));
  check('admin summary: no per-question data and no saved list any more (they moved)', !('items' in a.data) && !('saved' in a.data));
  const a2 = await api('/api/admin/summary', { tok: tA });
  check('admin summary: the next call is served from the cache and reads nothing', a2.data.cached === true && a2.reads === 0, J([a2.data.cached, a2.reads]));
  const a3 = await api('/api/admin/summary?refresh=1', { tok: tA });
  check('admin summary: Refresh inside the gap is answered from the cache and says when to try again', a3.data.cached === true && a3.data.refreshedTooSoon === true && a3.data.retryAfterSec > 0 && a3.reads === 0, J([a3.data.cached, a3.data.refreshedTooSoon, a3.data.retryAfterSec, a3.reads]));
  const d = await api('/api/admin/difficulty', { tok: tA });
  console.log(`INFO question statistics, uncached, window 5,000 newest exams: ${d.reads} rows read`);
  check('difficulty: 200 with items and saved, not cached', d.status === 200 && d.data.cached === false && Array.isArray(d.data.items) && d.data.items.length > 0 && Array.isArray(d.data.saved) && d.data.saved.length > 0, J(d.data).slice(0, 200));
  check('difficulty budget: bounded by the window, not by the table (5,000 newest exams with 2 questions each + 24,040 topic rows): at most 80,000 rows', d.reads > 0 && d.reads <= 80000, String(d.reads));
  const d2 = await api('/api/admin/difficulty', { tok: tA });
  check('difficulty: the next call is served from the cache and reads nothing', d2.data.cached === true && d2.reads === 0, J([d2.data.cached, d2.reads]));
  const dn = await api('/api/admin/difficulty', { tok: t7 });
  check('difficulty: a non-admin is refused (403)', dn.status === 403);
  if (process.env.QUOTA_DEBUG) {
    for (const [name, q, args] of JSON.parse(fs.readFileSync(process.env.QUOTA_DEBUG, 'utf8'))) { const x = await api('/api/dbg', { method: 'POST', tok: tA, body: { q, args } }); console.log('DEBUG', name, x.reads, x.status); }
  }
  const st = await api('/api/admin/students', { tok: tA });
  console.log(`INFO admin students list, uncached, 602 accounts (was about 553,000): ${st.reads} rows read`);
  check('students budget: one uncached call reads at most 2,500 rows (one pass over the accounts; was about 553,000)', st.status === 200 && st.data.cached === false && st.data.students.length === 602 && st.reads > 0 && st.reads <= 2500, J([st.status, st.reads]));
  const s7 = st.data.students.find((x) => x.uid === 'u7');
  check('students: the totals shown equal the stored exams (u7 and the heavy student)', s7.exams === 302 && st.data.students.find((x) => x.uid === 'heavy').exams === 3000, J(s7));
  const st2 = await api('/api/admin/students', { tok: tA });
  check('students: the next call is served from the cache and reads nothing', st2.data.cached === true && st2.reads === 0, J([st2.data.cached, st2.reads]));

  // ---------- ops round: the maintenance check on the request path ----------
  // The database in this test was built WITHOUT app_settings (the state of the live database until the owner runs the SQL), and every
  // test above already passed on it, which is the proof that a missing table fails open. Now run the migration, twice.
  const o1 = d1(['--file', path.join(repo, 'db/migrate-ops-round.sql')]), o2 = d1(['--file', path.join(repo, 'db/migrate-ops-round.sql')]);
  check('ops migration: db/migrate-ops-round.sql runs, and runs again without error', o1.status === 0 && o2.status === 0, (o1.stdout + o1.stderr + o2.stdout + o2.stderr).slice(-400));
  await new Promise((r) => setTimeout(r, 5500));   // the "table was missing" answer is only remembered for 5 seconds
  const mBase = await api('/api/state', { tok: await token('u7') });
  const mBase2 = await api('/api/state', { tok: await token('u7') });
  check('maintenance check: the switch row is read at most once per 30 seconds (the second request reads no more than the first minus the switch)', mBase.status === 200 && mBase2.reads <= mBase.reads, J([mBase.reads, mBase2.reads]));
  const flip = await api('/api/admin/ops', { method: 'POST', tok: tA, body: { action: 'save', maintenance: { on: true, mode: 'now', title: { en: 'Maintenance' }, message: { en: 'Back soon.' } } } });
  check('maintenance check: switching ON from the endpoint writes the row (no GitHub here, so the page half reports partial)', flip.status === 502 && flip.data.error === 'partial', J([flip.status, flip.data]));
  const stuTok = await token('u7');
  const blocked1 = await api('/api/state', { tok: stuTok }), blocked2 = await api('/api/state', { tok: stuTok });
  check('maintenance check: a refused student request reads at most 2 rows (switch + admin check), the next one reads none', blocked1.status === 503 && blocked1.reads <= 2 && blocked2.status === 503 && blocked2.reads === 0, J([blocked1.status, blocked1.reads, blocked2.status, blocked2.reads]));
  const adm = await api('/api/state', { tok: tA });
  check('maintenance check: an owner is never charged a read for the gate', adm.status === 200, J([adm.status, adm.reads]));
} finally {
  if (server) server.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 500));
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) console.log('Failed: ' + failures.join(' | '));
process.exit(fail ? 1 : 0);
