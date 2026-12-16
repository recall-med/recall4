// The server side of maintenance mode: one row `maintenance` in app_settings, value {"on":bool,"from":<ms>|absent}.
// The API middleware reads it (at most one row read per running instance per 30 seconds) and refuses everyone but administrators
// while it is active. It FAILS OPEN: a missing table (the SQL was not run yet), a bad value or a database error means "not in
// maintenance", so a mistake here can never take the site down. The static gate in config/sync-config.json is the page students see.
import { isOwner } from './admin.js';

const KEY = 'maintenance';
const OK_TTL_MS = 30000, FAIL_TTL_MS = 5000, ADMIN_TTL_MS = 60000, ADMIN_CAP = 400;
let memo = null;                 // { at, ttl, flag }
const admins = new Map();        // uid -> { at, is }: who is an admin, kept 60 s while maintenance is on (so a blocked tab costs no read each time)

export function _resetMaintenanceMemo() { memo = null; admins.clear(); }

export function parseFlag(text) {
  try {
    const v = JSON.parse(text);
    if (v && typeof v === 'object' && !Array.isArray(v) && v.on === true) {
      const from = Number.isFinite(v.from) && v.from > 0 ? Math.floor(v.from) : 0;
      return { on: true, from };
    }
  } catch (e) { /* fall through: unreadable means off */ }
  return { on: false, from: 0 };
}

// "Active" = switched on and (not scheduled, or the scheduled moment has come). `now` is the server's clock.
export const isActive = (flag, now) => !!(flag && flag.on && (!flag.from || now >= flag.from));

function ttlMs(env) {
  const s = Number(env && env.MAINTENANCE_CACHE_SECONDS);   // optional owner/test override (0 to 300 seconds)
  return Number.isFinite(s) && s >= 0 && s <= 300 ? s * 1000 : OK_TTL_MS;
}

export async function readFlag(env, now = Date.now()) {
  if (memo && now - memo.at < memo.ttl) return memo.flag;
  let flag = { on: false, from: 0 }, ttl = ttlMs(env);
  try {
    const row = await env.DB.prepare('SELECT value FROM app_settings WHERE key = ?').bind(KEY).first();
    if (row) flag = parseFlag(row.value);
  } catch (e) {
    console.warn('maintenance flag unreadable, treating as off:', String((e && e.message) || e).slice(0, 120));
    ttl = FAIL_TTL_MS;
  }
  memo = { at: now, ttl, flag };
  return flag;
}

// Used by the admin endpoint. Takes effect at once in this instance; other instances catch up within 30 seconds.
export async function writeFlag(env, flag) {
  const value = JSON.stringify(flag.on ? (flag.from ? { on: true, from: flag.from } : { on: true }) : { on: false });
  await env.DB.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(KEY, value).run();
  memo = null; admins.clear();
  return parseFlag(value);
}

// Owners (ADMIN_UIDS) need no read; others cost one row read, kept for 60 seconds.
export async function mayPass(env, uid, now = Date.now()) {
  if (isOwner(env, uid)) return true;
  const hit = admins.get(uid);
  if (hit && now - hit.at < ADMIN_TTL_MS) return hit.is;
  let is = false;
  try {
    const r = await env.DB.prepare('SELECT is_admin FROM users WHERE uid = ?').bind(uid).first();
    is = !!(r && r.is_admin);
  } catch (e) { is = false; }
  if (admins.size >= ADMIN_CAP) admins.clear();
  admins.set(uid, { at: now, is });
  return is;
}
