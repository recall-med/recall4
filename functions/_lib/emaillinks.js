// 1-hour email links and send counters (tables email_links and email_sends).
// The link carries a random token. The database holds only its hash, and Firebase's one-time code encrypted with a key
// made from the token, so the stored rows are useless without the email. After an hour the code is never released.

import { HttpError } from './http.js';

export const LINK_MS = 3600000, DAY_MS = 86400000;
export const OWN_SENDS = 3;   // per day: the first email and two Resends are ours; from the 3rd Resend it is Firebase's

const enc = new TextEncoder();
const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const digest = (s) => crypto.subtle.digest('SHA-256', enc.encode(s));
export const hashKey = async (s) => b64(await digest(s));
const sealKey = async (token) => crypto.subtle.importKey('raw', await digest('seal:' + token), 'AES-GCM', false, ['encrypt', 'decrypt']);

export async function createLink(db, code, now = Date.now()) {
  const token = b64(crypto.getRandomValues(new Uint8Array(24))).replace(/\+/g, '-').replace(/\//g, '_');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await sealKey(token), enc.encode(code));
  await db.batch([
    db.prepare('DELETE FROM email_links WHERE expires < ?').bind(now),
    db.prepare('INSERT INTO email_links (id, sealed, expires) VALUES (?, ?, ?)').bind(await hashKey('link:' + token), b64(iv) + '.' + b64(data), now + LINK_MS),
  ]);
  return token;
}

export async function openLink(db, token, now = Date.now()) {
  const row = await db.prepare('SELECT sealed, expires FROM email_links WHERE id = ?').bind(await hashKey('link:' + token)).first();
  if (!row || row.expires < now) throw new HttpError(410, 'link_expired', 'This link has expired');
  const [iv, data] = row.sealed.split('.').map(unb64);
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await sealKey(token), data));
}

// Adds one to a counter that restarts `windowMs` after its first use; returns the new number. One atomic statement.
export async function countSend(db, k, windowMs = DAY_MS, now = Date.now()) {
  const r = await db.prepare(
    'INSERT INTO email_sends (k, n, since, last) VALUES (?1, 1, ?2, ?2) ON CONFLICT(k) DO UPDATE SET ' +
    'n = CASE WHEN since <= ?3 THEN 1 ELSE n + 1 END, since = CASE WHEN since <= ?3 THEN ?2 ELSE since END, last = ?2 RETURNING n'
  ).bind(k, now, now - windowMs).first();
  return r.n;
}
export const uncountSend = (db, k) => db.prepare('UPDATE email_sends SET n = n - 1, last = 0 WHERE k = ? AND n > 0').bind(k).run();
export async function sentWithin(db, k, ms, now = Date.now()) {
  const r = await db.prepare('SELECT last FROM email_sends WHERE k = ?').bind(k).first();
  return !!r && r.last > now - ms;
}
