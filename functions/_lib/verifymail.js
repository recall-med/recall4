// The wording and look of the verification email: a clean light card, the Recall logo (not a link), one big button.
// English only. Both logo versions travel INSIDE the message as inline attachments. Email-safe HTML: tables and inline
// styles; the <style> block adds dark colours and swaps the logo in mail apps that honour prefers-color-scheme (or
// Outlook's data-ogsc). Gmail ignores both and shows the light-mode logo.

import { LOGO_PNG_BASE64, LOGO_DARK_PNG_BASE64, LOGO_WIDTH, LOGO_HEIGHT } from './emaillogo.js';

export const LOGO_CID = 'recall-logo';
export const LOGO_DARK_CID = 'recall-logo-dark';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function verifyEmailContent({ link }) {
  const subject = 'Verify your email for Recall';
  const text = [
    'Verify your email',
    '',
    'Thanks for creating your Recall account. Confirm this email address to turn on cloud sync, so your progress follows you from one device to the next.',
    '',
    'Open this link to verify:',
    link,
    '',
    'Did not create a Recall account? You can safely ignore this email. Nothing is shared, and the account stays unverified.',
    '',
    'Recall - ZNU Medicine'
  ].join('\n');
  const sans = "font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";
  const serif = "font-family:Georgia,'Times New Roman',Times,serif;";
  const img = (cid, cls, extra) => `<img class="${cls}" src="cid:${cid}" width="${LOGO_WIDTH / 2}" height="${LOGO_HEIGHT / 2}" alt="Recall by Kareem Farouk" draggable="false" style="margin:0 auto;border:0;outline:none;width:${LOGO_WIDTH / 2}px;max-width:100%;height:auto;color:#2a5298;${serif}font-size:26px;font-weight:bold;-webkit-user-drag:none;user-select:none;pointer-events:none;${extra}">`;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${esc(subject)}</title>
<style>
@media (prefers-color-scheme: dark) {
  .bg { background:#0c1117 !important; }
  .card { background:#141b26 !important; border-color:#263349 !important; }
  .h1 { color:#f2f6fb !important; }
  .rule { border-color:#263349 !important; }
  .p { color:#c3d0e2 !important; }
  .muted { color:#8da2bd !important; }
  .btn { background:#2a5298 !important; }
  .lnk { color:#9db9e8 !important; }
  .logo-light { display:none !important; }
  .logo-dark { display:block !important; max-height:none !important; }
}
[data-ogsc] .logo-light { display:none !important; }
[data-ogsc] .logo-dark { display:block !important; max-height:none !important; }
</style></head>
<body class="bg" style="margin:0;padding:0;background:#eef2f8;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="bg" style="background:#eef2f8;"><tr><td align="center" style="padding:36px 14px 28px;">
 <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="card" style="max-width:560px;background:#ffffff;border:1px solid #dbe4f0;border-radius:18px;">
  <tr><td align="center" style="padding:28px 20px 12px;">${img(LOGO_CID, 'logo-light', 'display:block;')}<!--[if !mso]><!-->${img(LOGO_DARK_CID, 'logo-dark', 'display:none;max-height:0;overflow:hidden;')}<!--<![endif]--></td></tr>
  <tr><td style="padding:0 32px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td class="rule" style="border-top:1px solid #e3eaf4;font-size:0;line-height:0;height:1px;">&nbsp;</td></tr></table></td></tr>
  <tr><td style="padding:38px 36px 8px;${sans}">
    <h1 class="h1" style="margin:0 0 14px;${serif}font-size:29px;line-height:1.25;font-weight:normal;color:#14233b;">Verify your email</h1>
    <p class="p" style="margin:0;font-size:16px;line-height:1.65;color:#3d4f6b;${sans}">Thanks for creating your Recall account. Confirm this email address to turn on cloud sync, so your progress follows you from one device to the next.</p>
    <table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:32px auto 32px;"><tr><td class="btn" align="center" bgcolor="#1b3a6b" style="border-radius:12px;background:#1b3a6b;"><a href="${esc(link)}" style="display:inline-block;padding:16px 46px;${sans}font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:12px;">Verify email</a></td></tr></table>
    <p class="muted" style="margin:0 0 6px;font-size:13px;line-height:1.5;color:#6a7d97;${sans}">Button not working? Copy this link into your browser:</p>
    <p class="muted" style="margin:0 0 30px;font-size:12px;line-height:1.55;color:#6a7d97;word-break:break-all;${sans}"><a href="${esc(link)}" class="lnk" style="color:#2a5298;text-decoration:underline;">${esc(link)}</a></p>
  </td></tr>
  <tr><td style="padding:0 32px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td class="rule" style="border-top:1px solid #e3eaf4;font-size:0;line-height:0;height:1px;">&nbsp;</td></tr></table></td></tr>
  <tr><td style="padding:22px 36px 34px;${sans}"><p class="muted" style="margin:0;font-size:13px;line-height:1.6;color:#6a7d97;${sans}">Did not create a Recall account? You can safely ignore this email. Nothing is shared, and the account stays unverified.</p></td></tr>
 </table>
 <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;"><tr><td align="center" class="muted" style="padding:22px 8px 0;${sans}font-size:12px;letter-spacing:0.06em;color:#6a7d97;">Recall &middot; ZNU Medicine</td></tr></table>
</td></tr></table>
</body></html>`;
  return { subject, text, html, images: [
    { cid: LOGO_CID, type: 'image/png', filename: 'recall-logo.png', base64: LOGO_PNG_BASE64 },
    { cid: LOGO_DARK_CID, type: 'image/png', filename: 'recall-logo-dark.png', base64: LOGO_DARK_PNG_BASE64 }
  ] };
}
