// Numbers for the admin usage card: Cloudflare's own analytics (D1 rows and Pages Functions requests, today, UTC), GitHub commits this
// month, and the cost of the last Overview recount. Every part fails on its own: one missing number never hides the others.
// Results are cached (30 minutes; builds 60) so opening the System tab repeatedly costs nothing.
import { HttpError } from './http.js';
import { gh } from './github.js';
import { isLocalHost } from './auth.js';

export const CAPS = { d1ReadsPerDay: 5000000, d1WritesPerDay: 100000, requestsPerDay: 100000, buildsPerMonth: 500 };
export const USAGE_TTL_MS = 30 * 60 * 1000, BUILDS_TTL_MS = 60 * 60 * 1000;
const REFRESH_MIN_MS = 5 * 60 * 1000;
const mem = {};   // fallback cache when the Cache API is not available

export async function cached(request, name, ttl, force, make) {
  const key = new Request(new URL('/__ops/' + name, request.url).toString());
  const now = Date.now();
  let hit = null;
  try { if (typeof caches !== 'undefined') { const r = await caches.default.match(key); if (r) hit = await r.json(); } } catch (e) { hit = null; }
  if (!hit && mem[name]) hit = mem[name];
  if (hit && now - hit.at < ttl && !(force && now - hit.at > REFRESH_MIN_MS)) return hit.value;
  const value = await make();
  const rec = { at: now, value };
  mem[name] = rec;
  try { if (typeof caches !== 'undefined') await caches.default.put(key, new Response(JSON.stringify(rec), { headers: { 'Cache-Control': 'max-age=' + Math.floor(ttl / 1000) } })); } catch (e) { /* the memory copy still works */ }
  return value;
}

async function gql(env, request, query, variables) {
  const url = env.CF_GRAPHQL_URL && isLocalHost(request) ? env.CF_GRAPHQL_URL : 'https://api.cloudflare.com/client/v4/graphql';
  const r = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + env.CF_API_TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify({ query, variables }) });
  if (!r.ok) throw new Error('Cloudflare answered ' + r.status);
  const j = await r.json();
  if (j.errors && j.errors.length) throw new Error(String(j.errors[0].message || 'query refused').slice(0, 140));
  const acct = j.data && j.data.viewer && j.data.viewer.accounts && j.data.viewer.accounts[0];
  if (!acct) throw new Error('no data for this account id');
  return acct;
}

const D1_Q = 'query($a:String!,$db:String!,$d:Date!){viewer{accounts(filter:{accountTag:$a}){d1AnalyticsAdaptiveGroups(limit:10,filter:{date_geq:$d,date_leq:$d,databaseId:$db}){sum{rowsRead rowsWritten readQueries writeQueries}}}}}';
const FN_Q = 'query($a:String!,$s:Time!,$e:Time!){viewer{accounts(filter:{accountTag:$a}){pagesFunctionsInvocationsAdaptiveGroups(limit:100,filter:{datetime_geq:$s,datetime_lt:$e}){sum{requests errors}}}}}';

// Today (UTC, which is when the daily limits reset). D1 and function requests are asked separately so one failing never hides the other.
export async function analytics(env, request) {
  const now = new Date(), day = now.toISOString().slice(0, 10), start = day + 'T00:00:00Z';
  const out = { day, at: now.toISOString(), d1: { available: false }, functions: { available: false } };
  if (!env.CF_API_TOKEN || !env.CF_ACCOUNT_ID) { out.d1.error = out.functions.error = 'CF_API_TOKEN and CF_ACCOUNT_ID are not set'; return out; }
  if (env.CF_D1_DATABASE_ID) {
    try {
      const a = await gql(env, request, D1_Q, { a: env.CF_ACCOUNT_ID, db: env.CF_D1_DATABASE_ID, d: day });
      const rows = a.d1AnalyticsAdaptiveGroups || [];
      const s = { rowsRead: 0, rowsWritten: 0, readQueries: 0, writeQueries: 0 };
      for (const r of rows) for (const k of Object.keys(s)) s[k] += Number(r.sum && r.sum[k]) || 0;
      out.d1 = { available: true, ...s };
    } catch (e) { out.d1.error = String(e.message || e).slice(0, 140); }
  } else out.d1.error = 'CF_D1_DATABASE_ID is not set';
  try {
    const a = await gql(env, request, FN_Q, { a: env.CF_ACCOUNT_ID, s: start, e: now.toISOString() });
    const rows = a.pagesFunctionsInvocationsAdaptiveGroups || [];
    let requests = 0, errors = 0;
    for (const r of rows) { requests += Number(r.sum && r.sum.requests) || 0; errors += Number(r.sum && r.sum.errors) || 0; }
    out.functions = { available: true, requests, errors };
  } catch (e) { out.functions.error = String(e.message || e).slice(0, 140); }
  return out;
}

// Commits to main this month: Cloudflare builds at most once per push, so this is an upper bound on builds used.
export async function builds(env, request) {
  const month = new Date().toISOString().slice(0, 7), out = { month, available: false };
  try {
    const g = gh(request, env);
    let n = 0;
    for (let page = 1; page <= 5; page++) {
      const r = await fetch(g.api('/commits?sha=main&per_page=100&page=' + page + '&since=' + month + '-01T00:00:00Z'), { headers: g.headers });
      if (!r.ok) throw new Error('GitHub answered ' + r.status);
      const list = await r.json();
      n += Array.isArray(list) ? list.length : 0;
      if (!Array.isArray(list) || list.length < 100) break;
    }
    return { month, available: true, commits: n };
  } catch (e) { out.error = String(e.message || e).slice(0, 140); return out; }
}

// What the last recount of the Overview cost, read from the cached summary (no database read of our own).
export async function lastRefresh(request) {
  try {
    if (typeof caches === 'undefined') return null;
    const r = await caches.default.match(new Request(new URL(request.url).origin + '/api/admin/summary?v=3'));
    if (!r) return null;
    const s = await r.json();
    const sum = s && (s.summary || s);
    if (!sum || !Number.isFinite(sum.refreshCostRows)) return null;
    return { rowsRead: sum.refreshCostRows, accounts: sum.totals && sum.totals.users, generatedAt: sum.generatedAt || null };
  } catch (e) { return null; }
}

