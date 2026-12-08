// The wording and look of the verification email (dark card, Recall logo, one big button), English and Arabic.
// Email-safe HTML: tables and inline styles only. The logo is loaded from the site, so some mail apps
// ask before showing it; the alt text covers that.

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function verifyEmailContent({ link, origin }) {
  const logo = origin + '/assets/images/brand-dark.png';
  const subject = 'Verify your email for Recall';
  const text = [
    'Verify your email for Recall',
    '',
    'Open this link to finish creating your account. Cloud sync turns on once you do:',
    link,
    '',
    'If you did not create a Recall account, ignore this email. Nothing is shared and the account stays unverified.',
    '',
    'تأكيد بريدك الإلكتروني في Recall',
    'افتح الرابط أعلاه لإكمال إنشاء حسابك، وستبدأ المزامنة السحابية بعد التأكيد.',
    'إذا لم تنشئ حسابًا في Recall فتجاهل هذه الرسالة.',
    '',
    'Recall · ZNU Medicine'
  ].join('\n');
  const font = "font-family:'DM Sans','Segoe UI',Tahoma,Arial,sans-serif;";
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark light"><meta name="supported-color-schemes" content="dark light"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#0a1a33;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">Open the button to finish creating your Recall account.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0a1a33;"><tr><td align="center" style="padding:28px 14px;">
 <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;">
  <tr><td align="center" style="padding:6px 0 22px;"><img src="${esc(logo)}" alt="Recall by Kareem Farouk" width="230" style="display:block;width:230px;max-width:80%;height:auto;border:0;"></td></tr>
  <tr><td style="background:#121821;border-radius:18px;padding:32px 28px;${font}color:#e8eef6;">
    <h1 style="margin:0 0 6px;font-size:26px;line-height:1.25;font-weight:700;color:#ffffff;${font}">Verify your email</h1>
    <p style="margin:0 0 18px;font-size:16px;line-height:1.5;color:#b8c8dc;direction:rtl;text-align:right;${font}">تأكيد بريدك الإلكتروني</p>
    <p style="margin:0 0 22px;font-size:16px;line-height:1.6;color:#d3deec;${font}">Open the button below to finish creating your Recall account. Cloud sync turns on as soon as you do.</p>
    <table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:0 auto 22px;"><tr><td align="center" bgcolor="#2a5298" style="border-radius:12px;"><a href="${esc(link)}" style="display:inline-block;padding:15px 34px;font-size:17px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:12px;${font}">Verify email</a></td></tr></table>
    <p style="margin:0 0 18px;font-size:16px;line-height:1.7;color:#b8c8dc;direction:rtl;text-align:right;${font}">افتح الزر أعلاه لإكمال إنشاء حسابك في Recall، وستبدأ المزامنة السحابية بعد التأكيد.</p>
    <p style="margin:0 0 6px;font-size:13px;line-height:1.5;color:#7a91aa;${font}">Button not working? Copy this link into your browser:</p>
    <p style="margin:0 0 20px;font-size:12px;line-height:1.5;color:#7a91aa;word-break:break-all;${font}"><a href="${esc(link)}" style="color:#8fb0e6;">${esc(link)}</a></p>
    <p style="margin:0;font-size:13px;line-height:1.6;color:#7a91aa;${font}">If you did not create a Recall account, you can ignore this email. Nothing is shared and the account stays unverified.<br><span dir="rtl" style="display:block;text-align:right;margin-top:6px;">إذا لم تنشئ حسابًا في Recall فتجاهل هذه الرسالة.</span></p>
  </td></tr>
  <tr><td align="center" style="padding:18px 8px 4px;${font}font-size:12px;letter-spacing:.06em;color:#6f87a6;">Recall · ZNU Medicine</td></tr>
 </table>
</td></tr></table>
</body></html>`;
  return { subject, text, html };
}
