// GET /api/state[?v=<dataVersion>] -> the signed-in user's full cloud state.
// Conditional: when v equals the account's current data version, nothing has changed since the device last
// pulled, and the answer is a few bytes (no scope, attempt or total is read). Every accepted change raises
// users.data_version in the same batch that makes it, so a stale v can only cause a full (correct) answer.

import { json, errorResponse, HttpError } from '../_lib/http.js';
import { touchUser, buildState } from '../_lib/db.js';
import { adminList } from '../_lib/admin.js';

export async function onRequest({ request, env, data }) {
  try {
    if (request.method !== 'GET') throw new HttpError(405, 'method_not_allowed', 'Use GET');
    const user = await touchUser(env.DB, data.uid, Date.now(), data.email);
    const isAdmin = adminList(env).includes(data.uid) || !!user.is_admin;
    const v = new URL(request.url).searchParams.get('v');
    if (v !== null && /^\d{1,15}$/.test(v) && Number(v) === user.data_version) {
      return json({ ok: true, unchanged: true, isAdmin, epoch: user.reset_epoch, dataVersion: user.data_version, serverTime: Date.now() });
    }
    return json({ ok: true, isAdmin, ...(await buildState(env.DB, user)) });
  } catch (err) {
    return errorResponse(err);
  }
}
