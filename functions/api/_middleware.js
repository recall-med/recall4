// Runs before every /api route. Everything except /api/health needs a
// valid Firebase token with a verified email address; the user id is taken
// from the token only. An unverified token is refused here, before any route
// (and so before touchUser) runs: unverified sign-ups create no D1 rows.

import { verifyClaims } from '../_lib/auth.js';
import { HttpError, errorResponse } from '../_lib/http.js';

export async function onRequest(context) {
  const { request, env, next, data } = context;
  try {
    const path = new URL(request.url).pathname.replace(/\/+$/, '');
    if (path === '/api/health') return await next();
    if (!env.DB) throw new HttpError(500, 'server_misconfigured', 'Database is not bound');
    const claims = await verifyClaims(request, env);
    if (claims.email_verified !== true) {
      throw new HttpError(403, 'email_not_verified', 'Verify your email address to use cloud sync.');
    }
    data.uid = claims.sub;
    data.email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase().slice(0, 254) : '';
    data.authTime = typeof claims.auth_time === 'number' ? claims.auth_time : 0;   // seconds; when the person last signed in
    return await next();
  } catch (err) {
    return errorResponse(err);
  }
}
