// The watchdog: checks that the live site, its settings and its question files are healthy, and says so only when something CHANGES.
// Dependency-free (Node 18 or newer). Run by .github/workflows/watchdog.yml on every push and every few hours (BACKEND_GUIDE 5o).
//
//   node scripts/watchdog.mjs --site https://recall-med.pages.dev --state state.json
//   node scripts/watchdog.mjs --fixtures test.json --state state.json     dry run: answers come from a fixture file, nothing is sent
//
// Checks (each one is ok, warn, fail or skip):
//   repo-files        scripts/validate-config.mjs on the checked-out files
//   live-config       the LIVE config/sync-config.json and config/modules.json are reachable and pass the shared schema (functions/_lib/schema.mjs)
//   site              the home page answers
//   api               /api/health?db=1 answers and the database binding works
//   maintenance-match the server's maintenance switch (from /api/health?db=1) agrees with the maintenance setting in the live file;
//                     a mismatch is re-checked for up to 10 minutes first (a deploy takes a minute or two) and fails only if it persists
//   d1-usage          today's D1 rows read / written against the free caps, from the read-only Cloudflare analytics token (a secret): 50% warns, 70% fails
//   questions-live    every topic file listed in the live modules.json is reachable and passes the question-file schema
// ALERTING: the exit code is 1 only when a failure appears that was not failing at the last run (state file). A long outage therefore
// emails once, not every run; the run that finds everything fine again reports "recovered" and exits 0.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { validateRepo } from './validate-config.mjs';
import { syncConfigErrors, modulesConfigErrors, questionFileErrors, topicFiles, isoMs } from '../functions/_lib/schema.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const CAPS = { reads: 5000000, writes: 100000 };   // the free D1 limits per day; backend-tests/watchdog.mjs checks they match functions/_lib/opsusage.js
export const WARN_AT = 0.5, FAIL_AT = 0.7;
export const D1_Q = 'query($a:String!,$db:String!,$d:Date!){viewer{accounts(filter:{accountTag:$a}){d1AnalyticsAdaptiveGroups(limit:10,filter:{date_geq:$d,date_leq:$d,databaseId:$db}){sum{rowsRead rowsWritten readQueries writeQueries}}}}}';
const GRAPHQL = 'https://api.cloudflare.com/client/v4/graphql';
const parse = (text) => JSON.parse(String(text).replace(/^\uFEFF/, ''));
const short = (e) => String((e && e.message) || e).slice(0, 120);
const res = (id, status, detail, keys) => ({ id, status, detail, keys: keys && keys.length ? keys : [id] });

// A fetch that reads its answers from a fixture object: { "GET https://site/path": { status, body } | [ ...answers in turn, the last repeats ] }.
export function fixtureFetch(fx) {
  const turn = {};
  return async (url, init = {}) => {
    const method = String(init.method || 'GET').toUpperCase();
    const key = method + ' ' + String(url).replace(/\?.*$/, '') + (/[?&]db=1/.test(String(url)) ? '?db=1' : '');
    const entry = fx[key];
    if (entry === undefined) throw new Error('fixture has no answer for ' + key);   // an unknown address behaves like a site that is down
    const list = Array.isArray(entry) ? entry : [entry];
    const a = list[Math.min(turn[key] = (turn[key] === undefined ? 0 : turn[key] + 1), list.length - 1)];
    if (a.error) throw new Error(a.error);
    const body = typeof a.body === 'string' ? a.body : JSON.stringify(a.body === undefined ? {} : a.body);
    return { ok: (a.status || 200) < 400, status: a.status || 200, text: async () => body, json: async () => JSON.parse(body) };
  };
}

async function get(ctx, url) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), 20000);
  try {
    const r = await ctx.fetch(url, { cache: 'no-store', signal: ac.signal, headers: { 'user-agent': 'recall-watchdog' } });
    return { status: r.status, text: await r.text() };
  } finally { clearTimeout(t); }
}
const bust = (ctx, url) => url + (url.includes('?') ? '&' : '?') + 'w=' + ctx.now();

async function loadLive(ctx) {
  const out = { sync: null, modules: null, errors: [], keys: [] };
  for (const [name, check, slot] of [['config/sync-config.json', syncConfigErrors, 'sync'], ['config/modules.json', modulesConfigErrors, 'modules']]) {
    try {
      const r = await get(ctx, bust(ctx, ctx.site + '/' + name));
      if (r.status !== 200) { out.errors.push(name + ': answered HTTP ' + r.status); out.keys.push('live-config:' + name); continue; }
      let doc; try { doc = parse(r.text); } catch (e) { out.errors.push(name + ': is not valid JSON on the live site'); out.keys.push('live-config:' + name); continue; }
      const errs = check(doc, ctx.now());
      if (errs.length) { out.errors.push(...errs.slice(0, 3).map((m) => name + ': ' + m)); out.keys.push('live-config:' + name); continue; }
      out[slot] = doc;
    } catch (e) { out.errors.push(name + ': could not be fetched (' + short(e) + ')'); out.keys.push('live-config:' + name); }
  }
  return out;
}

async function health(ctx) {
  let last = 'no answer';
  for (let i = 0; i < 2; i++) {
    try {
      const r = await get(ctx, ctx.site + '/api/health?db=1');
      let j = null; try { j = parse(r.text); } catch (e) { /* handled below */ }
      if (r.status === 200 && j && j.ok === true && j.db === true) return { ok: true, json: j };
      last = r.status !== 200 ? 'HTTP ' + r.status : j && j.db === false ? 'the database binding is not working' : 'unexpected answer';
    } catch (e) { last = 'could not be reached (' + short(e) + ')'; }
    if (i === 0) await ctx.sleep(5000);   // one retry: a single dropped request is not an outage
  }
  return { ok: false, detail: last };
}

// What the live file says about maintenance, as "should students be stopped right now".
export function wantsMaintenance(file, nowMs) {
  const m = file && file.maintenance;
  if (!m || m.on !== true) return false;
  if (m.mode !== 'scheduled') return true;
  const from = isoMs(m.from);
  return Number.isFinite(from) && nowMs >= from;
}

async function maintenanceMatch(ctx, live, h) {
  if (!live.sync || !h.ok) return res('maintenance-match', 'skip', 'needs the live settings file and the API health answer');
  const polls = ctx.mismatchWaitMs > 0 ? Math.floor(ctx.mismatchWaitMs / ctx.pollMs) + 1 : 1;
  let file = live.sync, json = h.json, want, have;
  for (let i = 0; i < polls; i++) {
    want = wantsMaintenance(file, ctx.now()); have = !!(json.maintenance && json.maintenance.active);
    // Right after the push that ships the new health endpoint, the old one is still live for a minute or two: wait like for a mismatch.
    if (json.maintenance === undefined) { if (i === polls - 1) return res('maintenance-match', 'fail', '/api/health?db=1 does not report the maintenance switch (is the new health endpoint deployed?)'); }
    else if (want === have) return res('maintenance-match', 'ok', 'both say maintenance is ' + (have ? 'ON' : 'off') + (i ? ' (matched after ' + Math.round(i * ctx.pollMs / 1000) + ' s)' : ''));
    if (i === polls - 1) break;
    await ctx.sleep(ctx.pollMs);   // a deploy or a toggle may still be settling: look again
    const again = await loadLive(ctx), hh = await health(ctx);
    if (again.sync) file = again.sync;
    if (hh.ok) json = hh.json;
  }
  return res('maintenance-match', 'fail', 'the settings file says maintenance is ' + (want ? 'ON' : 'off') + ' but the server switch is ' + (have ? 'ON' : 'off') + ' (still different after ' + Math.round(ctx.mismatchWaitMs / 60000) + ' minutes)');
}

async function d1Usage(ctx) {
  const e = ctx.env;
  if (!e.CF_API_TOKEN || !e.CF_ACCOUNT_ID || !e.CF_D1_DATABASE_ID) return res('d1-usage', 'skip', 'CF_API_TOKEN, CF_ACCOUNT_ID and CF_D1_DATABASE_ID are not all set as GitHub secrets');
  try {
    const day = new Date(ctx.now()).toISOString().slice(0, 10);
    const r = await ctx.fetch(GRAPHQL, { method: 'POST', headers: { Authorization: 'Bearer ' + e.CF_API_TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify({ query: D1_Q, variables: { a: e.CF_ACCOUNT_ID, db: e.CF_D1_DATABASE_ID, d: day } }) });
    if (r.status !== 200) return res('d1-usage', 'fail', 'Cloudflare analytics answered HTTP ' + r.status + ' (is the token still valid?)');
    const j = await r.json();
    if (j.errors && j.errors.length) return res('d1-usage', 'fail', 'Cloudflare analytics refused the query: ' + String(j.errors[0].message || '').slice(0, 100));
    const acct = j.data && j.data.viewer && j.data.viewer.accounts && j.data.viewer.accounts[0];
    if (!acct) return res('d1-usage', 'fail', 'Cloudflare analytics returned no data for this account id');
    let reads = 0, writes = 0;
    for (const g of acct.d1AnalyticsAdaptiveGroups || []) { reads += Number(g.sum && g.sum.rowsRead) || 0; writes += Number(g.sum && g.sum.rowsWritten) || 0; }
    const pr = reads / CAPS.reads, pw = writes / CAPS.writes, worst = Math.max(pr, pw);
    const detail = 'today (UTC): ' + reads.toLocaleString('en-US') + ' rows read (' + Math.round(pr * 100) + '% of the free cap), ' + writes.toLocaleString('en-US') + ' rows written (' + Math.round(pw * 100) + '%)';
    return res('d1-usage', worst >= FAIL_AT ? 'fail' : worst >= WARN_AT ? 'warn' : 'ok', detail + (worst >= FAIL_AT ? ': above 70%, turn on High-load mode' : worst >= WARN_AT ? ': above 50%, keep an eye on it' : ''));
  } catch (err) { return res('d1-usage', 'fail', 'the usage check could not run (' + short(err) + ')'); }
}

async function questionsLive(ctx, live) {
  if (!live.modules) return res('questions-live', 'skip', 'needs the live modules.json');
  const files = topicFiles(live.modules), bad = [];
  let next = 0;
  const worker = async () => {
    while (next < files.length) {
      const t = files[next++];
      try {
        const r = await get(ctx, ctx.site + '/' + t.path);
        if (r.status !== 200) { bad.push({ file: t.path, msg: 'answered HTTP ' + r.status }); continue; }
        let doc; try { doc = parse(r.text); } catch (e) { bad.push({ file: t.path, msg: 'is not valid JSON on the live site' }); continue; }
        const q = questionFileErrors(doc); if (q.errors.length) bad.push({ file: t.path, msg: q.errors[0] });
      } catch (e) { bad.push({ file: t.path, msg: 'could not be fetched (' + short(e) + ')' }); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, files.length) }, worker));
  bad.sort((a, b) => (a.file < b.file ? -1 : 1));
  if (bad.length) return res('questions-live', 'fail', bad.length + ' of ' + files.length + ' question files are broken: ' + bad.slice(0, 3).map((b) => b.file + ' ' + b.msg).join('; '), bad.map((b) => 'questions-live:' + b.file));
  return res('questions-live', 'ok', files.length + ' question files fetched and checked');
}

export async function runChecks(ctx) {
  const out = [];
  const rr = validateRepo(ctx.root);
  out.push(rr.errors.length ? res('repo-files', 'fail', rr.errors.length + ' problem(s): ' + rr.errors.slice(0, 3).map((x) => x.file + ' ' + x.msg).join('; '), rr.errors.map((x) => 'repo-files:' + x.file)) : res('repo-files', 'ok', rr.checked.config + ' config and ' + rr.checked.data + ' question files in the repository are fine'));
  const mw = rr.warnings.filter((x) => x.file === 'manifest.webmanifest');
  out.push(mw.length ? res('manifest', 'warn', mw.slice(0, 3).map((x) => x.file + ' ' + x.msg).join('; ')) : res('manifest', 'ok', 'install manifest and its icons are fine'));
  const live = await loadLive(ctx);
  out.push(live.errors.length ? res('live-config', 'fail', live.errors.slice(0, 3).join('; '), live.keys) : res('live-config', 'ok', 'both live settings files pass the schema'));
  try { const r = await get(ctx, ctx.site + '/'); out.push(r.status === 200 && /<html/i.test(r.text) ? res('site', 'ok', 'home page answers') : res('site', 'fail', 'home page answered HTTP ' + r.status)); }
  catch (e) { out.push(res('site', 'fail', 'home page could not be reached (' + short(e) + ')')); }
  const h = await health(ctx);
  out.push(h.ok ? res('api', 'ok', 'API and database answer') : res('api', 'fail', 'API health ' + h.detail));
  out.push(await maintenanceMatch(ctx, live, h));
  out.push(await d1Usage(ctx));
  out.push(await questionsLive(ctx, live));
  return out;
}

// Alert only on a state change. `prev` is the list of failing keys at the last run.
export function decide(prev, results) {
  const failing = [...new Set(results.filter((r) => r.status === 'fail').flatMap((r) => r.keys))].sort();
  const fresh = failing.filter((k) => !prev.includes(k));
  return { failing, fresh, alert: fresh.length > 0, recovered: prev.length > 0 && failing.length === 0, still: failing.length > 0 && fresh.length === 0 };
}

export async function notifyTelegram(fetchImpl, env, text) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return false;
  try {
    const r = await fetchImpl('https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/sendMessage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text }) });
    return r.status === 200;
  } catch (e) { console.log('Telegram message could not be sent (' + short(e).replace(env.TELEGRAM_BOT_TOKEN, '***') + ')'); return false; }
}

const ICON = { ok: 'OK  ', warn: 'WARN', fail: 'FAIL', skip: 'skip' };
export function report(results, d) {
  const lines = results.map((r) => ICON[r.status] + '  ' + r.id.padEnd(18) + r.detail);
  const head = d.alert ? 'NEW PROBLEM: ' + d.fresh.join(', ') : d.recovered ? 'RECOVERED: everything is fine again' : d.still ? 'STILL FAILING (already reported): ' + d.failing.join(', ') : 'All checks pass';
  return { head, lines, md: '### Recall watchdog: ' + head + '\n\n| Check | Result | Detail |\n| --- | --- | --- |\n' + results.map((r) => '| ' + r.id + ' | ' + r.status + ' | ' + r.detail.replace(/\|/g, '/') + ' |').join('\n') + '\n' };
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const opt = (n, d) => { const i = argv.indexOf('--' + n); return i > -1 && argv[i + 1] !== undefined ? argv[i + 1] : d; };
  const fixtures = opt('fixtures', null), dry = !!fixtures || argv.includes('--dry-run');
  const ctx = {
    site: String(opt('site', env.SITE_URL || 'https://recall-med.pages.dev')).replace(/\/+$/, ''),
    root: path.resolve(opt('root', path.join(here, '..'))),
    env, fetch: fixtures ? fixtureFetch(parse(fs.readFileSync(fixtures, 'utf8'))) : fetch,
    now: opt('now', null) ? (() => Date.parse(opt('now'))) : Date.now,
    sleep: fixtures ? async () => {} : (ms) => new Promise((r) => setTimeout(r, ms)),
    mismatchWaitMs: Number(opt('mismatch-wait', 600)) * 1000, pollMs: Number(opt('poll', 60)) * 1000,
  };
  const stateFile = opt('state', null);
  let prev = []; try { if (stateFile) prev = parse(fs.readFileSync(stateFile, 'utf8')).failing || []; } catch (e) { prev = []; }
  const results = await runChecks(ctx), d = decide(prev, results), rep = report(results, d);
  console.log(rep.head + '\n' + rep.lines.join('\n'));
  if (env.GITHUB_STEP_SUMMARY) { try { fs.appendFileSync(env.GITHUB_STEP_SUMMARY, rep.md); } catch (e) { /* the log above still has it */ } }
  if (d.alert) results.filter((r) => r.status === 'fail').forEach((r) => console.log('::error title=Recall watchdog: ' + r.id + '::' + r.detail));
  else if (d.still) console.log('::warning title=Recall watchdog::still failing, not repeated: ' + d.failing.join(', '));
  if (d.alert || d.recovered) {
    const msg = d.alert ? 'Recall watchdog: ' + d.fresh.join(', ') + ' failing.\n' + results.filter((r) => r.status === 'fail').map((r) => r.id + ': ' + r.detail).join('\n') : 'Recall watchdog: everything is fine again.';
    if (dry) console.log('[dry run] would send: ' + msg.split('\n')[0]); else await notifyTelegram(ctx.fetch, env, msg);
  }
  if (stateFile) fs.writeFileSync(stateFile, JSON.stringify({ failing: d.failing, at: new Date(ctx.now()).toISOString() }) + '\n');
  return d.alert ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main().then((c) => process.exit(c), (e) => { console.error('watchdog crashed: ' + short(e)); process.exit(1); });
