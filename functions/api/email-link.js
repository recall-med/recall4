// POST /api/email-link  { t }  -> { code }
// auth-action.html trades the token from an emailed link for Firebase's one-time code, for 1 hour. No sign-in: the
// token itself (192 random bits) is the proof.
import { json, errorResponse, readJson, HttpError } from '../_lib/http.js';
import { openLink } from '../_lib/emaillinks.js';

export async function onRequest({ request, env }) {
  try {
    if (request.method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Use POST');
    const { t } = await readJson(request);
    if (typeof t !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(t)) throw new HttpError(410, 'link_expired', 'This link has expired');
    return json({ code: await openLink(env.DB, t) });
  } catch (err) {
    return errorResponse(err);
  }
}
