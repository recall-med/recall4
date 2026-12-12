// The wording and look of the verification email: a clean light card, a live-text Recall wordmark that links to the app
// (no image to drag, download or have blocked), one big button. English only. Email-safe HTML: tables and inline
// styles; the <style> block only adds dark colours for mail apps that honour prefers-color-scheme (Gmail
// darkens light emails by itself).

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function verifyEmailContent({ link, origin }) {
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
  const home = esc(origin);
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${esc(subject)}</title>
<style>
@media (prefers-color-scheme: dark) {
  .bg { background:#0c1117 !important; }
  .card { background:#141b26 !important; border-color:#263349 !important; }
  .brand, .h1 { color:#f2f6fb !important; }
  .rule { border-color:#263349 !important; }
  .vr { border-color:#6f8fc4 !important; }
  .p { color:#c3d0e2 !important; }
  .muted { color:#8da2bd !important; }
  .btn { background:#2a5298 !important; }
  .lnk { color:#9db9e8 !important; }
}
</style></head>
<body class="bg" style="margin:0;padding:0;background:#eef2f8;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="bg" style="background:#eef2f8;"><tr><td align="center" style="padding:36px 14px 28px;">
 <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="card" style="max-width:560px;background:#ffffff;border:1px solid #dbe4f0;border-radius:18px;">
  <tr><td align="center" style="padding:54px 28px 40px;">
    <table role="presentation" cellpadding="0" cellspacing="0" align="center"><tr>
      <td class="vr" valign="middle" style="padding:2px 18px 2px 0;border-right:2px solid #1b3a6b;"><a href="${home}" class="brand" style="${serif}font-size:40px;line-height:44px;font-weight:bold;letter-spacing:-0.5px;color:#1b3a6b;text-decoration:none;">Recall</a></td>
      <td valign="middle" style="padding:0 0 0 18px;text-align:left;"><a href="${home}" class="brand" style="${sans}font-size:11px;line-height:17px;font-weight:600;letter-spacing:0.16em;color:#1b3a6b;text-decoration:none;">BY<br>KAREEM FAROUK</a></td>
    </tr></table>
  </td></tr>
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
  return { subject, text, html };
}
