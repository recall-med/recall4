// POST /api/send-verification   (no body)
// Emails the signed-in person a verification link from the project's own Gmail account, in Recall's look.
// The ONLY route an unverified person may call. It writes nothing to D1 and emails ONLY the address inside the
// verified token (a body is never read, so a caller cannot pick another recipient).
//
// Any failure answers a plain error and the app falls back to Firebase's own email, so nobody is ever stuck.
//   503 custom_email_unavailable  the secrets are not set (the feature is simply not switched on)
//   429 too_soon                  one email per minute per person (a soft limit kept in the edge cache)
//   502 email_failed              Firebase, Gmail or the network refused; nothing sensitive is returned

import { json, errorResponse, HttpError } from '../_lib/http.js';
import { isLocalHost } from '../_lib/auth.js';
import { mailConfigured, smtpTarget, sendMail, cloudflareConnect } from '../_lib/mail.js';
import { parseServiceAccount, createVerifyLink, pickVerifyLink } from '../_lib/googleauth.js';
import { loadServerConfig } from '../_lib/config.js';
import { verifyEmailContent } from '../_lib/verifymail.js';

const COOLDOWN_SECONDS = 60;

export async function onRequest({ request, env, data }) {
  try {
    if (request.method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Use POST');
    if (data.emailVerified) return json({ ok: true, alreadyVerified: true });
    if (!data.email) throw new HttpError(400, 'no_email', 'This account has no email address');
    if (!mailConfigured(env) || !parseServiceAccount(env) || !env.FIREBASE_PROJECT_ID) {
      throw new HttpError(503, 'custom_email_unavailable', 'Custom verification email is not switched on');
    }
    const cache = caches.default, key = new Request('https://verify-cooldown.invalid/' + encodeURIComponent(data.uid));
    if (await cache.match(key)) throw new HttpError(429, 'too_soon', 'An email was sent a moment ago');
    await cache.put(key, new Response('1', { headers: { 'Cache-Control': 'max-age=' + COOLDOWN_SECONDS } }));   // reserve first: two fast taps send one email
    try {
      const cfg = await loadServerConfig(env, request);
      const origin = isLocalHost(request) ? new URL(request.url).origin : cfg.siteUrl;
      const { code, oobLink } = await createVerifyLink(env, request, data.email, origin + '/');
      const link = pickVerifyLink({ mode: cfg.verifyLinkMode, oobLink, code, siteUrl: origin });
      const t = smtpTarget(env, request);
      await sendMail({
        connect: await cloudflareConnect(), host: t.host, port: t.port, tls: t.tls,
        user: env.MAIL_USER, pass: env.MAIL_PASSWORD, from: env.MAIL_USER, fromName: 'Recall', to: data.email,
        ...verifyEmailContent({ link, variant: cfg.emailVariant })   // { subject, text, html?, images? }
      });
    } catch (err) {
      await cache.delete(key);                                  // a failed send does not use up the minute
      console.error('send-verification failed:', String(err && err.message || err).slice(0, 80));   // codes only, never a secret
      throw new HttpError(502, 'email_failed', 'Could not send the email');
    }
    return json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
