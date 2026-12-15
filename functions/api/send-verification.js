// POST /api/send-verification   (no body)
// Emails the signed-in person a verification link from the project's own Gmail account, in Recall's look.
// The ONLY route an unverified person may call. It writes no user row (only a send counter and a 1-hour link) and emails ONLY the address inside the
// verified token (a body is never read, so a caller cannot pick another recipient).
//
// Any failure answers a plain error and the app falls back to Firebase's own email, so nobody is ever stuck.
//   503 custom_email_unavailable  the secrets are not set (the feature is simply not switched on)
//   429 too_soon                  one email per minute per person (a soft limit kept in the edge cache)
//   200 { fallback: true }        3 of our emails already went out today: the app sends Firebase's
//   502 email_failed              Firebase, Gmail or the network refused; nothing sensitive is returned

import { json, errorResponse, HttpError } from '../_lib/http.js';
import { isLocalHost } from '../_lib/auth.js';
import { mailConfigured, smtpTarget, sendMail, cloudflareConnect } from '../_lib/mail.js';
import { parseServiceAccount, createOobLink, pickVerifyLink } from '../_lib/googleauth.js';
import { loadServerConfig } from '../_lib/config.js';
import { verifyEmailContent } from '../_lib/verifymail.js';
import { createLink, countSend, uncountSend, hashKey, OWN_SENDS } from '../_lib/emaillinks.js';

const COOLDOWN_SECONDS = 60;

export async function onRequest({ request, env, data }) {
  try {
    if (request.method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Use POST');
    if (data.emailVerified) return json({ ok: true, alreadyVerified: true });
    if (!data.email) throw new HttpError(400, 'no_email', 'This account has no email address');
    if (!mailConfigured(env) || !parseServiceAccount(env) || !env.FIREBASE_PROJECT_ID) {
      throw new HttpError(503, 'custom_email_unavailable', 'Custom verification email is not switched on');
    }
    const cache = caches.default, cool = new Request('https://verify-cooldown.invalid/' + encodeURIComponent(data.uid));
    if (await cache.match(cool)) throw new HttpError(429, 'too_soon', 'An email was sent a moment ago');
    await cache.put(cool, new Response('1', { headers: { 'Cache-Control': 'max-age=' + COOLDOWN_SECONDS } }));   // reserve first: two fast taps send one email
    let key = '';
    try {
      const who = 'v:' + await hashKey(data.uid);
      if (await countSend(env.DB, who) > OWN_SENDS) return json({ fallback: true });
      key = who;
      const cfg = await loadServerConfig(env, request);
      const origin = isLocalHost(request) ? new URL(request.url).origin : cfg.siteUrl;
      const { code, oobLink } = await createOobLink(env, request, data.email, origin + '/', 'VERIFY_EMAIL');
      const token = cfg.verifyLinkMode === 'branded' ? await createLink(env.DB, code) : '';
      const link = pickVerifyLink({ mode: cfg.verifyLinkMode, oobLink, token, siteUrl: origin });
      const t = smtpTarget(env, request);
      await sendMail({
        connect: await cloudflareConnect(), host: t.host, port: t.port, tls: t.tls,
        user: env.MAIL_USER, pass: env.MAIL_PASSWORD, from: env.MAIL_USER, fromName: 'Recall', to: data.email,
        ...verifyEmailContent({ link })   // { subject, text, html, images }
      });
    } catch (err) {
      await cache.delete(new Request('https://verify-cooldown.invalid/' + encodeURIComponent(data.uid)));   // a failed send does not use up the minute
      if (key) await uncountSend(env.DB, key).catch(() => {});
      console.error('send-verification failed:', String(err && err.message || err).slice(0, 80));   // codes only, never a secret
      throw new HttpError(502, 'email_failed', 'Could not send the email');
    }
    return json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
