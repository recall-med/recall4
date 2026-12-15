// Asking Firebase for a verification LINK (so our own email can carry it). Uses a service account that only the
// owner creates and stores as an encrypted Cloudflare secret (FIREBASE_SERVICE_ACCOUNT, the whole JSON text).
// WebCrypto only, no dependency. Nothing here is ever logged or returned to a browser.

import { isLocalHost } from './auth.js';

const enc = new TextEncoder();
const SCOPE = 'https://www.googleapis.com/auth/identitytoolkit https://www.googleapis.com/auth/cloud-platform';
let cached = { token: null, exp: 0 };

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const jsonB64url = (o) => b64url(enc.encode(JSON.stringify(o)));

export function parseServiceAccount(env) {
  try {
    const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
    if (sa && typeof sa.client_email === 'string' && typeof sa.private_key === 'string') return sa;
  } catch (e) { /* fall through */ }
  return null;
}

export function endpoints(env, request) {
  const local = request && isLocalHost(request);
  return {
    token: (local && env.GOOGLE_TOKEN_URL) || 'https://oauth2.googleapis.com/token',
    idtk: (local && env.IDTK_URL) || 'https://identitytoolkit.googleapis.com'
  };
}

async function signJwt(sa, aud) {
  const iat = Math.floor(Date.now() / 1000);
  const head = jsonB64url({ alg: 'RS256', typ: 'JWT' });
  const body = jsonB64url({ iss: sa.client_email, scope: SCOPE, aud, iat, exp: iat + 3600 });
  const der = Uint8Array.from(atob(sa.private_key.replace(/-----[A-Z ]+-----|\s/g, '')), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(head + '.' + body));
  return head + '.' + body + '.' + b64url(sig);
}

export async function getAccessToken(env, request) {
  if (cached.token && cached.exp > Date.now() + 300000) return cached.token;
  const sa = parseServiceAccount(env);
  if (!sa) throw new Error('no_service_account');
  const url = endpoints(env, request).token;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + encodeURIComponent(await signJwt(sa, url)),
    signal: AbortSignal.timeout(8000)
  });
  if (!res.ok) throw new Error('token_' + res.status);
  const j = await res.json();
  if (!j || typeof j.access_token !== 'string') throw new Error('token_bad');
  cached = { token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3000) * 1000 };
  return cached.token;
}

// Returns Firebase's one-time code and its ready-made link for this address (it does not send anything itself).
export async function createOobLink(env, request, email, continueUrl, requestType) {
  const token = await getAccessToken(env, request);
  const res = await fetch(`${endpoints(env, request).idtk}/v1/projects/${encodeURIComponent(env.FIREBASE_PROJECT_ID)}/accounts:sendOobCode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ requestType, email, returnOobLink: true, ...(continueUrl ? { continueUrl } : {}) }),
    signal: AbortSignal.timeout(8000)
  });
  if (!res.ok) {
    const why = await res.text().catch(() => '');
    throw new Error(/EMAIL_NOT_FOUND|USER_NOT_FOUND/.test(why) ? 'no_user' : 'idtk_' + res.status);
  }
  const j = await res.json();
  let code = '';
  try { code = new URL(j.oobLink).searchParams.get('oobCode') || ''; } catch (e) { /* ignore */ }
  if (!code || code.length > 500) throw new Error('idtk_nocode');
  return { code, oobLink: String(j.oobLink) };
}

// Which link goes in the email. 'firebase' = Firebase's own hosted page; 'branded' = our page (auth-action.html) with a
// 1-hour token (see emaillinks.js).
export function pickVerifyLink({ mode, oobLink, token, siteUrl }) {
  if (mode !== 'branded' && /^https:\/\//.test(oobLink || '')) return oobLink;
  return `${siteUrl}/auth-action?mode=verifyEmail&t=${token}`;
}

export function _resetTokenCache() { cached = { token: null, exp: 0 }; }
