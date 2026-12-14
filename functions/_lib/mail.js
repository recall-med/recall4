// Sending the verification email through the project's own Gmail account (SMTP, implicit TLS on port 465).
// No npm dependency: Cloudflare's `cloudflare:sockets` is loaded only when an email is actually sent, so a problem
// here can never take the other routes down. Outbound port 25 is blocked by Cloudflare; 465 is allowed.
//
// Secrets (set ONLY in the Cloudflare dashboard, never in the repo): MAIL_USER (the Gmail address) and
// MAIL_PASSWORD (a Google "App password" for it, not the account password).

import { isLocalHost } from './auth.js';

const enc = new TextEncoder();
const dec = new TextDecoder();

export function mailConfigured(env) {
  return !!(env && typeof env.MAIL_USER === 'string' && env.MAIL_USER && typeof env.MAIL_PASSWORD === 'string' && env.MAIL_PASSWORD);
}

// Where to connect. Production is always Gmail over TLS; the test overrides are honoured ONLY on localhost.
export function smtpTarget(env, request) {
  if (env.MAIL_HOST && request && isLocalHost(request)) {
    return { host: env.MAIL_HOST, port: Number(env.MAIL_PORT) || 2525, tls: env.MAIL_TLS !== 'off' };
  }
  return { host: 'smtp.gmail.com', port: 465, tls: true };
}

function toB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const noBreaks = (s) => !/[\r\n]/.test(String(s));
const addrOk = (a) => typeof a === 'string' && a.length <= 254 && /^[^\s<>"',;:()\\]+@[^\s<>"',;:()\\]+\.[^\s<>"',;:()\\]+$/.test(a);
// Quoted-printable for the text parts (plain ASCII text stays readable and is not flagged as "base64 text" by spam filters).
function qpLine(line) {
  const bytes = enc.encode(line);
  let out = '', cur = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    const plain = (b >= 33 && b <= 126 && b !== 61) || ((b === 32 || b === 9) && i !== bytes.length - 1);   // a space or tab at the end of a line must be encoded
    const tok = plain ? String.fromCharCode(b) : '=' + b.toString(16).toUpperCase().padStart(2, '0');
    if (cur.length + tok.length > 75) { out += cur + '=\r\n'; cur = ''; }
    cur += tok;
  }
  return out + cur;
}
export const qpEncode = (str) => str.replace(/\r\n?/g, '\n').split('\n').map(qpLine).join('\r\n');

function mimeHeader(s) { return /^[\x20-\x7e]*$/.test(s) ? s : '=?UTF-8?B?' + toB64(enc.encode(s)) + '?='; }

// The complete message (CRLF lines), in the usual nesting: text only, or alternative(text, html), or
// alternative(text, related(html, images)). All text parts are quoted-printable UTF-8.
export function buildMessage({ from, fromName, to, subject, text, html, date, id, images = [] }) {
  if (!addrOk(from) || !addrOk(to)) throw new Error('bad_address');
  if (![fromName, subject].every(noBreaks)) throw new Error('bad_header');
  const part = (type, body) => `Content-Type: ${type}; charset=UTF-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n${qpEncode(body)}\r\n`;
  const multi = (type, boundary, parts) => `Content-Type: ${type}; boundary="${boundary}"\r\n\r\n`
    + parts.map((p) => `--${boundary}\r\n${p}\r\n`).join('') + `--${boundary}--\r\n`;
  const b64Lines = (b64) => b64.replace(/(.{76})/g, '$1\r\n').replace(/\r\n$/, '');
  const image = (im) => `Content-Type: ${im.type}; name="${im.filename}"\r\nContent-Transfer-Encoding: base64\r\nContent-ID: <${im.cid}>\r\nContent-Disposition: inline; filename="${im.filename}"\r\n\r\n${b64Lines(im.base64)}\r\n`;
  let entity = part('text/plain', text);
  if (html) {
    const page = images.length ? multi('multipart/related; type="text/html"', '=_recall_rel_' + id, [part('text/html', html), ...images.map(image)]) : part('text/html', html);
    entity = multi('multipart/alternative', '=_recall_' + id, [entity, page]);
  }
  return [
    `From: ${mimeHeader(fromName || '')} <${from}>`,
    `To: <${to}>`,
    `Subject: ${mimeHeader(subject)}`,
    `Date: ${date.toUTCString().replace('GMT', '+0000')}`,
    'Auto-Submitted: auto-generated',
    'MIME-Version: 1.0',
    entity
  ].join('\r\n');
}

// One SMTP conversation. `connect` is injectable so the protocol can be tested without a network.
export async function sendMail({ connect, host, port, tls, user, pass, from, fromName, to, subject, text, html, images, ehlo = '[127.0.0.1]', timeoutMs = 8000 }) {
  const id = crypto.randomUUID().replace(/-/g, '');
  const message = buildMessage({ from, fromName, to, subject, text, html, images, date: new Date(), id });
  const socket = connect({ hostname: host, port }, { secureTransport: tls ? 'on' : 'off', allowHalfOpen: false });
  const reader = socket.readable.getReader();
  const writer = socket.writable.getWriter();
  let buf = '';
  const withTimeout = (p) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('smtp_timeout')), timeoutMs))]);
  async function reply() {
    for (;;) {
      const m = /(?:^|\r\n)(\d{3}) [^\r\n]*\r\n/.exec(buf);        // the last line of a reply has a space after the code
      if (m && buf.endsWith('\r\n')) { const code = Number(m[1]); buf = ''; return code; }
      const { value, done } = await withTimeout(reader.read());
      if (done) throw new Error('smtp_closed');
      buf += dec.decode(value, { stream: true });
    }
  }
  const send = (line) => writer.write(enc.encode(line + '\r\n'));
  async function expect(ok, line, secret) {
    if (line != null) await send(line);
    const code = await reply();
    if (!ok.includes(code)) throw new Error('smtp_' + code + (secret ? '_auth' : ''));
  }
  try {
    await expect([220]);
    await expect([250], 'EHLO ' + ehlo);   // what mail programs send: never a name this connection does not own
    await expect([235], 'AUTH PLAIN ' + toB64(enc.encode('\0' + user + '\0' + pass)), true);
    await expect([250], `MAIL FROM:<${from}>`);
    await expect([250, 251], `RCPT TO:<${to}>`);
    await expect([354], 'DATA');
    await writer.write(enc.encode(message.replace(/\r\n\./g, '\r\n..') + '\r\n.\r\n'));
    const code = await reply();
    if (code !== 250) throw new Error('smtp_' + code);
    try { await send('QUIT'); } catch (e) { /* the message is already accepted */ }
  } finally {
    try { await socket.close(); } catch (e) { /* ignore */ }
  }
}

// The Cloudflare connect function, loaded on demand.
export async function cloudflareConnect() {
  const mod = await import('cloudflare:sockets');
  return mod.connect;
}
