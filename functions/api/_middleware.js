// Runs before every /api route. Everything except /api/health needs a
// valid Firebase token with a verified email address; the user id is taken
// from the token only. An unverified token is refused here, before any route
// (and so before touchUser) runs: unverified sign-ups create no D1 rows. The only exception is
// /api/send-verification, which writes no user row and emails only the address inside the token.
//
// Order (do not change it): 1. verify the token, 2. maintenance mode (everyone but administrators gets 503 `maintenance` while the
// switch in app_settings is on), 3. the email-verification rule. The maintenance check costs at most one row read per running
// instance per 30 seconds and fails open (see _lib/maintenance.js).

import { verifyClaims } from '../_lib/auth.js';
import { HttpError, errorResponse } from '../_lib/http.js';
import { readFlag, isActive, mayPass } from '../_lib/maintenance.js';

export async function onRequest(context) {
  const { request, env, next, data } = context;
  try {
    const path = new URL(request.url).pathname.replace(/\/+$/, '');
    if (path === '/api/health') return await next();
    if (!env.DB) throw new HttpError(500, 'server_misconfigured', 'Database is not bound');
    // Signed-out routes: the reset email (rate limited) and trading an emailed token for its code.
    if (path === '/api/send-reset' || path === '/api/email-link') return await next();
    const claims = await verifyClaims(request, env);
    if (isActive(await readFlag(env), Date.now()) && !(await mayPass(env, claims.sub))) {
      throw new HttpError(503, 'maintenance', 'Recall is under maintenance. Your progress is saved on this device.');
    }
    // The one route an UNVERIFIED person may call: asking for their own verification email (it only ever emails the token's address).
    const verifyRoute = path === '/api/send-verification';
    if (claims.email_verified !== true && !verifyRoute) {
      throw new HttpError(403, 'email_not_verified', 'Verify your email address to use cloud sync.');
    }
    data.uid = claims.sub;
    data.emailVerified = claims.email_verified === true;
    data.email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase().slice(0, 254) : '';
    data.authTime = typeof claims.auth_time === 'number' ? claims.auth_time : 0;   // seconds; when the person last signed in
    return await next();
  } catch (err) {
    return errorResponse(err);
  }
}
