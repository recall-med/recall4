// Database helpers shared by the routes.

import { dropOlderEpoch } from './merge.js';
import { HttpError } from './http.js';

export async function touchUser(db, uid, now, email) {
  await db.batch([
    db.prepare('INSERT OR IGNORE INTO users (uid, created_at, last_seen) VALUES (?, ?, ?)').bind(uid, now, now),
    // Throttled: writes at most once per 10 minutes per user.
    db.prepare('UPDATE users SET last_seen = ? WHERE uid = ? AND last_seen < ?').bind(now, uid, now - 600000),
    // The email comes from the verified token; written only when it is new or changed.
    db.prepare('UPDATE users SET email = ? WHERE uid = ? AND ? != \'\' AND COALESCE(email, \'\') != ?').bind(email || '', uid, email || '', email || ''),
  ]);
  const user = await db.prepare('SELECT * FROM users WHERE uid = ?').bind(uid).first();
  if (user && user.blocked) throw new HttpError(403, 'account_blocked', 'This account has been disabled by the administrator');
  return user;
}

export function parseJson(text, fallback) {
  try { const v = JSON.parse(text); return v === null || v === undefined ? fallback : v; }
  catch (e) { return fallback; }
}

// Totals for the current reset epoch come from the running totals on the users row (kept by the attempts_rollup trigger and
// zeroed by a reset), so the cost no longer grows with the number of attempts a student has saved.
export function statsOf(row) {
  const a = row.stat_attempted || 0, c = row.stat_correct || 0;
  return {
    totalAttempted: a,
    totalCorrect: c,
    totalIncorrect: a - c,
    completedExams: row.stat_exams || 0,
    totalTimeSpentSec: row.stat_time || 0,
  };
}

// One row read: the fresh totals and data version after a write.
export async function readCounters(db, uid) {
  const r = await db.prepare(
    'SELECT data_version, stat_exams, stat_attempted, stat_correct, stat_time FROM users WHERE uid = ?'
  ).bind(uid).first();
  return { version: r ? r.data_version : 0, stats: statsOf(r || {}) };
}

// Converts a scopes row into the shape sent to the client, hiding
// anything from before the user's current reset epoch. Flags survive resets.
export function shapeScope(row, epoch) {
  const progress = parseJson(row.progress, {});
  return {
    progress: progress && progress.epoch >= epoch ? progress : null,
    incorrect: dropOlderEpoch(parseJson(row.incorrect, {}), epoch),
    flags: parseJson(row.flags, {}),
    version: row.version,
  };
}

export const SESSION_TTL = 14 * 86400000;

export function closeSession(db, uid, key, now) {
  return db.prepare("INSERT INTO sessions (uid, key, updated_at, payload) VALUES (?, ?, ?, '{}') " +
    "ON CONFLICT (uid, key) DO UPDATE SET updated_at = excluded.updated_at, payload = '{}'").bind(uid, key, now);
}

export async function buildState(db, user) {
  const uid = user.uid;
  const epoch = user.reset_epoch;
  // The attempts themselves are no longer part of the pull: a device downloads them through POST /api/history.
  const scopeRows = await db.prepare('SELECT scope_key, progress, incorrect, flags, version FROM scopes WHERE uid = ?').bind(uid).all();
  const scopes = {};
  for (const row of scopeRows.results) scopes[row.scope_key] = shapeScope(row, epoch);
  const open = await db.prepare("SELECT key, updated_at, json_extract(payload, '$.summary') AS summary FROM sessions WHERE uid = ? AND updated_at > ?")
    .bind(uid, Date.now() - SESSION_TTL).all();
  const settings = parseJson(user.settings, {});
  return {
    epoch,
    sessionVersion: user.session_version,
    settings: settings && settings.data ? settings : null,
    sessions: open.results.map((r) => ({ key: r.key, updatedAt: r.updated_at, ...parseJson(r.summary, {}) })),
    profile: user.first_name ? { firstName: user.first_name, lastName: user.last_name || '' } : null,
    scopes,
    stats: statsOf(user),
    dataVersion: user.data_version,
    lastExamAt: user.last_exam_at || null,
    serverTime: Date.now(),
  };
}
