// POST /api/send-reset  { email }  -> { ok: true } or { fallback: true }
// The branded password reset email. The person is signed out, so this route is open to anyone and is limited:
// one per minute and 3 per day per address, 30 per hour per network, 200 per day in all. Past a limit, or on any
// failure, it answers { fallback: true } and the app asks Firebase to send its own email instead.
// It answers the same way for an address with no account.
import { json, errorResponse, readJson, HttpError } from '../_lib/http.js';
import { isLocalHost } from '../_lib/auth.js';
import { mailConfigured, smtpTarget, sendMail, cloudflareConnect } from '../_lib/mail.js';
import { parseServiceAccount, createOobLink } from '../_lib/googleauth.js';
import { loadServerConfig } from '../_lib/config.js';
import { resetEmailContent } from '../_lib/verifymail.js';
import { createLink, countSend, uncountSend, sentWithin, hashKey, OWN_SENDS } from '../_lib/emaillinks.js';

export async function onRequest({ request, env }) {
  try {
    if (request.method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Use POST');
    const from = request.headers.get('Origin');
    if (from && from !== new URL(request.url).origin) throw new HttpError(403, 'bad_origin', 'Wrong origin');
    const body = await readJson(request);
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (email.length > 254 || !/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(email)) throw new HttpError(400, 'bad_email', 'Enter a valid email address');
    const cfg = await loadServerConfig(env, request);
    if (!mailConfigured(env) || !parseServiceAccount(env) || !env.FIREBASE_PROJECT_ID) return json({ fallback: true });
    let key = '';
    try {
      const who = 'r:' + await hashKey(email);
      if (await sentWithin(env.DB, who, 60000)) return json({ error: 'too_soon' }, 429);
      const ip = await hashKey(request.headers.get('CF-Connecting-IP') || 'local');
      if (await countSend(env.DB, 'ip:' + ip, 3600000) > 30) return json({ fallback: true });
      if (await countSend(env.DB, who) > OWN_SENDS) return json({ fallback: true });
      if (await countSend(env.DB, 'reset:all') > 200) return json({ fallback: true });
      key = who;
      const origin = isLocalHost(request) ? new URL(request.url).origin : cfg.siteUrl;
      let code;
      try { ({ code } = await createOobLink(env, request, email, origin + '/', 'PASSWORD_RESET')); }
      catch (e) {
        if (e.message !== 'no_user') throw e;
        await new Promise((r) => setTimeout(r, 1200 + Math.random() * 1200));   // about as long as a real send
        return json({ ok: true });
      }
      const link = `${origin}/auth-action?mode=resetPassword&t=${await createLink(env.DB, code)}`;
      const t = smtpTarget(env, request);
      await sendMail({
        connect: await cloudflareConnect(), host: t.host, port: t.port, tls: t.tls,
        user: env.MAIL_USER, pass: env.MAIL_PASSWORD, from: env.MAIL_USER, fromName: 'Recall', to: email,
        ...resetEmailContent({ link })
      });
      return json({ ok: true });
    } catch (e) {
      if (key) await uncountSend(env.DB, key).catch(() => {});
      console.error('send-reset failed:', String(e && e.message || e).slice(0, 80));
      return json({ fallback: true });
    }
  } catch (err) {
    return errorResponse(err);
  }
}
