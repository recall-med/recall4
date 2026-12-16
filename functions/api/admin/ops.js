// Admin only. The ops tools on the System tab.
//   GET  /api/admin/ops   -> { ok, serverNow, flag:{on,from,active}, file:{highLoad,notice,maintenance}|null, fileError?, usage }
//        `file` is read fresh from GitHub (never a stale deployed copy). `usage` is cached 30 minutes (builds 60), so opening the tab
//        again and again costs nothing; it holds the Cloudflare numbers when CF_API_TOKEN / CF_ACCOUNT_ID / CF_D1_DATABASE_ID exist.
//   POST /api/admin/ops   { action:'save', highLoad?, notice?, maintenance? }
//        Any subset of the three blocks. Each is checked strictly (opsconfig.js), merged into config/sync-config.json, and the WHOLE
//        file is checked again before anything is committed: a bad edit is refused and nothing changes.
//        Maintenance also moves the server switch (app_settings). Order: turning ON writes the server switch first (instant), then the
//        file; turning OFF writes the file first, then the switch, so a failed commit never leaves students locked out by a stale page.
import { json, readJson, errorResponse, HttpError } from '../../_lib/http.js';
import { requireAdmin } from '../../_lib/admin.js';
import { gh, readFile, writeFile } from '../../_lib/github.js';
import { cached, analytics, builds, lastRefresh, CAPS, USAGE_TTL_MS, BUILDS_TTL_MS } from '../../_lib/opsusage.js';
import { parseSyncConfig, checkHighLoad, checkNotice, checkMaintenance, isoMs } from '../../_lib/schema.mjs';   // the one schema also used by the build check and the watchdog
import { readFlag, writeFlag, isActive } from '../../_lib/maintenance.js';

const FILE = 'config/sync-config.json';
const tidy = (p) => (p.ar ? { en: p.en, ar: p.ar } : { en: p.en });
function shape(block, kind) {
  if (kind === 'highLoad') return { on: block.on, sync: block.sync, ...(block.until ? { until: block.until } : {}) };
  if (kind === 'notice') return { on: block.on, title: tidy(block.title), subtitle: tidy(block.subtitle), ...(block.until ? { until: block.until } : {}) };
  return { on: block.on, mode: block.mode, ...(block.from ? { from: block.from } : {}), ...(block.back ? { back: block.back } : {}), title: tidy(block.title), message: tidy(block.message) };
}

async function readConfigFile(g) {
  const f = await readFile(g, FILE);
  let file; try { file = JSON.parse(f.text); } catch (e) { throw new HttpError(422, 'bad_file', 'config/sync-config.json is not valid JSON'); }
  if (!file || typeof file !== 'object' || Array.isArray(file)) throw new HttpError(422, 'bad_file', 'config/sync-config.json is not an object');
  return { file, sha: f.sha };
}

async function save(request, env, b) {
  const errs = [], blocks = {};
  if (b.highLoad !== undefined) blocks.highLoad = checkHighLoad(b.highLoad, errs);
  if (b.notice !== undefined) blocks.notice = checkNotice(b.notice, errs);
  if (b.maintenance !== undefined) blocks.maintenance = checkMaintenance(b.maintenance, errs);
  if (!Object.keys(blocks).length) throw new HttpError(400, 'bad_request', 'Nothing to save');
  if (errs.length) throw new HttpError(400, 'bad_request', errs.slice(0, 3).join('. ') + '.');

  const m = blocks.maintenance;
  const wantFlag = m ? { on: m.on, from: m.on && m.mode === 'scheduled' ? isoMs(m.from) : 0 } : null;
  const before = m ? await readFlag(env) : null;
  const turningOn = !!(m && m.on);
  let flagDone = false;

  // ON: the server switch first, so the stop is instant even if GitHub is slow or down.
  if (turningOn) { await writeFlag(env, wantFlag); flagDone = true; }

  let sha = null, committed = false;
  try {
    const g = gh(request, env);
    for (let attempt = 0; attempt < 2; attempt++) {
      const cur = await readConfigFile(g);
      const next = { ...cur.file };
      for (const k of Object.keys(blocks)) next[k] = shape(blocks[k], k);
      const check = parseSyncConfig(next);
      if (check.bad.length) throw new HttpError(422, 'invalid_config', 'The settings file would not be valid, so nothing was saved: ' + check.bad.slice(0, 3).join('; ') + '.');
      const text = JSON.stringify(next, null, 2) + '\n';
      if (JSON.stringify(cur.file) === JSON.stringify(next)) { sha = cur.sha; break; }
      const parts = Object.keys(blocks).map((k) => (k === 'highLoad' ? 'high-load mode' : k === 'notice' ? 'dashboard notice' : 'maintenance ' + (m.on ? 'on' : 'off')));
      try { sha = await writeFile(g, FILE, text, cur.sha, 'Admin: ' + parts.join(', ')); committed = true; break; }
      catch (e) { if (!(e instanceof HttpError) || e.code !== 'file_changed' || attempt === 1) throw e; }
    }
  } catch (e) {
    if (flagDone) {
      const msg = 'The server switch is now ON, so students are blocked at the server, but the page change could not be saved (' + (e.message || 'error') + '). Students will see the quiet paused state, not the maintenance page. Try Save again.';
      throw new HttpError(502, 'partial', msg);
    }
    throw e;
  }

  // OFF: the file is saved; now release the server switch.
  if (m && !turningOn) await writeFlag(env, wantFlag);
  const flag = m ? await readFlag(env) : before;
  return { ok: true, committed, sha, flag: flag ? { on: flag.on, from: flag.from, active: isActive(flag, Date.now()) } : undefined, saved: Object.fromEntries(Object.keys(blocks).map((k) => [k, shape(blocks[k], k)])) };
}

export async function onRequest({ request, env, data }) {
  try {
    await requireAdmin(env, data);
    if (request.method === 'POST') return json(await save(request, env, await readJson(request)));
    if (request.method !== 'GET') throw new HttpError(405, 'method_not_allowed', 'Use GET or POST');
    const force = new URL(request.url).searchParams.get('refresh') === '1';
    const flag = await readFlag(env);
    let file = null, fileError = null;
    try { file = (await readConfigFile(gh(request, env))).file; } catch (e) { fileError = e.message || 'could not read the file'; }
    const [an, bu] = await Promise.all([
      cached(request, 'analytics', USAGE_TTL_MS, force, () => analytics(env, request)),
      cached(request, 'builds', BUILDS_TTL_MS, force, () => builds(env, request)),
    ]);
    const usage = { caps: CAPS, analytics: an, builds: bu, lastRefresh: await lastRefresh(request) };
    const clean = file ? {
      highLoad: shape(checkHighLoad(file.highLoad, []), 'highLoad'),
      notice: shape(checkNotice(file.notice, []), 'notice'),
      maintenance: shape(checkMaintenance(file.maintenance, []), 'maintenance'),
    } : null;
    return json({ ok: true, serverNow: Date.now(), flag: { on: flag.on, from: flag.from, active: isActive(flag, Date.now()) }, file: clean, fileError, usage });
  } catch (e) { return errorResponse(e); }
}
