// POST /api/history  body: { since?: <ms>, before?: { at: <ms>, id: <attemptId> } }
// The signed-in student's own attempts of the current reset epoch, newest first, with their reviews. Read only.
// `before` is the `next` of the previous page (time AND id, because attempts uploaded together share a time).
// The uid comes only from the verified token. Cursors travel in the body, never in a URL.

import { json, readJson, errorResponse, HttpError } from '../_lib/http.js';
import { touchUser, parseJson } from '../_lib/db.js';
import { reqInt, reqId } from '../_lib/validate.js';

const PAGE = 100;
const MAX_REVIEW_CHARS = 300000; // keeps one answer small (Workers CPU)

export async function onRequest({ request, env, data }) {
  try {
    if (request.method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Use POST');
    const body = await readJson(request);
    const since = body.since === undefined ? 0 : reqInt(body.since, 'since', 0, 1e14);
    let at = 1e14, id = '';
    if (body.before !== undefined) {
      if (!body.before || typeof body.before !== 'object') throw new HttpError(400, 'bad_request', 'before is invalid');
      at = reqInt(body.before.at, 'before.at', 0, 1e14);
      id = reqId(body.before.id, 'before.id');
    }
    const user = await touchUser(env.DB, data.uid, Date.now(), data.email);
    const { results } = await env.DB.prepare(
      'SELECT attempt_id, created_at, client_ts, module, exam_type, subject, sub_subject, scope, score, correct, total, ' +
      'attempted, time_sec, review FROM attempts WHERE uid = ? AND created_at >= ? AND created_at <= ? AND epoch = ? ' +
      'AND (created_at < ? OR attempt_id < ?) ORDER BY created_at DESC, attempt_id DESC LIMIT ' + (PAGE + 1)
    ).bind(data.uid, since, at, user.reset_epoch, at, id).all();
    const attempts = [];
    let size = 0;
    for (const r of results.slice(0, PAGE)) {
      size += (r.review || '').length;
      if (attempts.length && size > MAX_REVIEW_CHARS) break;
      attempts.push({ ...r, review: parseJson(r.review, null) });
    }
    const last = attempts[attempts.length - 1];
    const more = attempts.length < results.length;
    return json({ ok: true, epoch: user.reset_epoch, attempts, next: more ? { at: last.created_at, id: last.attempt_id } : null });
  } catch (err) {
    return errorResponse(err);
  }
}
