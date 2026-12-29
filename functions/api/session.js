// PUT  /api/session { baseEpoch, key, updatedAt, summary, data }  save one half-finished exam
// PUT  /api/session { baseEpoch, key, data: null }                clear it (abandoned)
// POST /api/session { key }                                       fetch one, only when Resume is tapped
// The newer updatedAt wins. Keys travel in the body, never in a URL.
import { json, readJson, errorResponse, HttpError } from '../_lib/http.js';
import { touchUser, parseJson, readCounters, SESSION_TTL } from '../_lib/db.js';
import { LIMITS, reqInt } from '../_lib/validate.js';
import { loadServerConfig } from '../_lib/config.js';

const MAX_ROWS = 10;

export async function onRequest({ request, env, data }) {
  try {
    if (request.method !== 'PUT' && request.method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Use PUT or POST');
    const now = Date.now();
    const body = await readJson(request);
    const key = body.key;
    if (typeof key !== 'string' || !key || key.length > 200) throw new HttpError(400, 'bad_request', 'key is required');
    const db = env.DB, uid = data.uid;
    const user = await touchUser(db, uid, now, data.email);
    if (request.method === 'POST') {
      const row = await db.prepare('SELECT updated_at, payload FROM sessions WHERE uid = ? AND key = ? AND updated_at > ?')
        .bind(uid, key, now - SESSION_TTL).first();
      return json({ ok: true, session: row ? { key, updatedAt: row.updated_at, ...parseJson(row.payload, {}) } : null });
    }
    if (reqInt(body.baseEpoch, 'baseEpoch', 0, 1e6) !== user.reset_epoch) {
      return json({ ok: false, error: 'stale_epoch', epoch: user.reset_epoch }, 409);
    }
    if (body.data === null) {
      const del = await db.prepare('DELETE FROM sessions WHERE uid = ? AND key = ?').bind(uid, key).run();
      if (del.meta.changes) await db.prepare('UPDATE users SET data_version = data_version + 1 WHERE uid = ?').bind(uid).run();
    } else {
      // High-load mode: clears still work, saves are refused.
      if ((await loadServerConfig(env, request)).highLoadActive) return json({ ok: true, skipped: 'high_load' });
      if (!body.data || typeof body.data !== 'object' || Array.isArray(body.data)) throw new HttpError(400, 'bad_request', 'data must be an object');
      const m = body.summary || {};
      const payload = JSON.stringify({
        summary: { answered: reqInt(m.answered, 'answered', 0, 2000), total: reqInt(m.total, 'total', 1, 2000), title: String(m.title || '').slice(0, 120),
          index: reqInt(m.index || 0, 'index', 0, 2000), config: JSON.stringify(m.config || null).length <= 2000 ? m.config : null },
        data: body.data,
      });
      if (payload.length > LIMITS.maxSessionBytes) throw new HttpError(413, 'too_large', 'Session too large');
      const at = Math.min(reqInt(body.updatedAt, 'updatedAt', 0, 1e14), now);
      await db.batch([
        db.prepare('INSERT INTO sessions (uid, key, updated_at, payload) VALUES (?, ?, ?, ?) ON CONFLICT (uid, key) ' +
          'DO UPDATE SET updated_at = excluded.updated_at, payload = excluded.payload WHERE excluded.updated_at > sessions.updated_at')
          .bind(uid, key, at, payload),
        db.prepare('DELETE FROM sessions WHERE uid = ? AND key IN (SELECT key FROM sessions WHERE uid = ? ORDER BY updated_at DESC LIMIT -1 OFFSET ?)')
          .bind(uid, uid, MAX_ROWS),
      ]);
    }
    return json({ ok: true, dataVersion: (await readCounters(db, uid)).version });
  } catch (err) {
    return errorResponse(err);
  }
}
