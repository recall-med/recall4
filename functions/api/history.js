// POST /api/history  body: { since?: <ms>, before?: { at: <ms>, id: <attemptId> } }
// The signed-in student's own attempts of the current reset epoch, newest first, with their reviews. Read only.
// `before` is the `next` of the previous page (time AND id, because attempts uploaded together share a time).
// The uid comes only from the verified token. Cursors travel in the body, never in a URL.

import { readJson, errorResponse, HttpError } from '../_lib/http.js';
import { touchUser } from '../_lib/db.js';
import { reqInt } from '../_lib/validate.js';

const PAGE = 40;
const MAX_REVIEW_CHARS = 150000; // keeps one answer small (free-plan Workers CPU is 10 ms)

export async function onRequest({ request, env, data }) {
  try {
    if (request.method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Use POST');
    const body = await readJson(request);
    const since = body.since === undefined ? 0 : reqInt(body.since, 'since', 0, 1e14);
    let at = 1e14, id = '';
    if (body.before !== undefined) {
      if (!body.before || typeof body.before !== 'object') throw new HttpError(400, 'bad_request', 'before is invalid');
      at = reqInt(body.before.at, 'before.at', 0, 1e14);
      if (typeof body.before.id !== 'string' || body.before.id.length > 64) throw new HttpError(400, 'bad_request', 'before.id is invalid');
      id = body.before.id;   // only compared with stored ids, so any string is safe
    }
    const user = await touchUser(env.DB, data.uid, Date.now(), data.email);
    const { results } = await env.DB.prepare(
      'SELECT attempt_id, created_at, client_ts, module, exam_type, subject, sub_subject, scope, score, correct, total, ' +
      'attempted, time_sec, review FROM attempts WHERE uid = ? AND created_at >= ? AND created_at <= ? AND epoch = ? ' +
      'AND (created_at < ? OR attempt_id < ?) ORDER BY created_at DESC, attempt_id DESC LIMIT ' + (PAGE + 1)
    ).bind(data.uid, since, at, user.reset_epoch, at, id).all();
    // The stored review is already validated JSON text: it is spliced into the answer as it is (no parse, no second encode).
    const parts = [];
    let size = 0, last = null;
    for (const r of results.slice(0, PAGE)) {
      const rev = typeof r.review === 'string' && r.review.charAt(0) === '{' ? r.review : 'null';
      size += rev.length;
      if (parts.length && size > MAX_REVIEW_CHARS) break;
      const { review, ...rest } = r;
      parts.push(JSON.stringify(rest).slice(0, -1) + ',"review":' + rev + '}');
      last = r;
    }
    const next = parts.length < results.length ? JSON.stringify({ at: last.created_at, id: last.attempt_id }) : 'null';
    return new Response('{"ok":true,"epoch":' + Number(user.reset_epoch) + ',"attempts":[' + parts.join(',') + '],"next":' + next + '}', {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
