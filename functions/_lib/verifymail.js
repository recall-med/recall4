// The wording and look of the verification email, following the app: DM Sans, the navy accent, soft contrast, one
// primary action. A navy header carries the logo in BOTH colour modes; only the card body changes in dark mode (apps
// that honour prefers-color-scheme or data-ogsc; others, such as Gmail, recolour it themselves). Email-safe HTML:
// tables and inline styles. English only.

import { LOGO_PNG_BASE64 } from './emaillogo.js';

export const LOGO_CID = 'recall-logo';

const WORDS = {
  verify: { subject: 'Verify your email for Recall', head: 'Verify your email', button: 'Verify email', open: 'Open this link to verify:',
    body: 'Thanks for creating your Recall account. Confirm this email address to turn on cloud sync, so your progress follows you from one device to the next.',
    ignore: 'Did not create a Recall account? You can safely ignore this email. Nothing is shared, and the account stays unverified.' },
  reset: { subject: 'Reset your Recall password', head: 'Reset your password', button: 'Choose a new password', open: 'Open this link to choose a new password:',
    body: 'We received a request to reset the password of your Recall account. Use the button below to choose a new one.',
    ignore: 'Did not ask for this? You can safely ignore this email. Your password stays the same.' }
};
const FALLBACK = 'Button not working? Copy this link into your browser:';
const HOUR = 'This link works for 1 hour.';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const FONT = "font-family:'DM Sans','Segoe UI',Roboto,Helvetica,Arial,sans-serif;";

export const verifyEmailContent = ({ link }) => content(WORDS.verify, link);
export const resetEmailContent = ({ link }) => content(WORDS.reset, link);

function content(w, link) {
  const href = esc(link);
  const hour = /[?&]t=/.test(link) ? HOUR : '';   // Firebase's own link (firebase mode) lasts longer
  const text = [w.head, '', w.body, '', w.open, link, ...(hour ? ['', hour] : []), '', w.ignore, '', 'Recall - ZNU Medicine'].join('\n');
  const brand = `<img src="cid:${LOGO_CID}" width="100%" alt="Recall by Kareem Farouk" style="display:block;margin:0 auto;border:0;width:100%;max-width:260px;height:auto;color:#ffffff;${FONT}font-size:16px;text-align:center;">`;
  const p = (cls, extra, inner) => `<p class="${cls}" style="margin:0;${FONT}${extra}">${inner}</p>`;

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${w.subject}</title>
<style>
@media (prefers-color-scheme: dark) {
  .bg { background:#0c1117 !important; }
  .card { background:#1a2230 !important; border-color:#2b3a55 !important; }
  .h1 { color:#e8eef6 !important; }
  .p { color:#b8c8dc !important; }
  .muted { color:#8da2bd !important; }
  .btn { background:#2a5298 !important; }
  .lnk { color:#9db9e8 !important; }
}
[data-ogsc] .card { background:#1a2230 !important; }
[data-ogsc] .h1 { color:#e8eef6 !important; }
[data-ogsc] .p { color:#b8c8dc !important; }
[data-ogsc] .muted { color:#8da2bd !important; }
[data-ogsc] .lnk { color:#9db9e8 !important; }
</style></head>
<body class="bg" style="margin:0;padding:0;background:#f0f4f9;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="bg" style="background:#f0f4f9;"><tr><td align="center" style="padding:24px 12px;">
 <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="card" style="max-width:520px;background:#ffffff;border:1px solid #dbe4f0;border-radius:20px;">
  <tr><td align="center" bgcolor="#1b3a6b" style="background:#1b3a6b;padding:18px 16px;border-radius:19px 19px 0 0;">${brand}</td></tr>
  <tr><td style="padding:30px 24px 28px;">
    <h1 class="h1" style="margin:0 0 12px;${FONT}font-size:22px;line-height:1.3;color:#0d1b2e;">${w.head}</h1>
    ${p('p', 'font-size:16px;line-height:1.6;color:#253858;', w.body)}
    <table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:28px auto;"><tr><td class="btn" align="center" bgcolor="#1b3a6b" style="border-radius:9px;background:#1b3a6b;"><a href="${href}" style="display:inline-block;padding:14px 40px;${FONT}font-size:16px;line-height:20px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:9px;">${w.button}</a></td></tr></table>
    ${p('muted', 'font-size:13px;line-height:1.5;color:#5a6e87;', FALLBACK)}
    ${p('muted', 'font-size:12px;line-height:1.55;color:#5a6e87;word-break:break-all;margin-top:6px;', `<a href="${href}" class="lnk" style="color:#2a5298;text-decoration:underline;">${href}</a>`)}
    ${p('muted', 'font-size:13px;line-height:1.6;color:#5a6e87;margin-top:22px;', (hour ? hour + ' ' : '') + w.ignore)}
  </td></tr>
 </table>
 ${p('muted', 'font-size:12px;color:#5a6e87;padding-top:16px;', 'Recall &middot; ZNU Medicine')}
</td></tr></table>
</body></html>`;

  const images = [{ cid: LOGO_CID, type: 'image/png', filename: 'recall-logo.png', base64: LOGO_PNG_BASE64 }];
  return { subject: w.subject, text, html, images };
}
