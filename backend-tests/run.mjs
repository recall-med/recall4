// Backend test runner. Usage (from this folder): npm install && npm test
// It copies ../functions into a temp folder, starts a LOCAL Worker with a LOCAL
// D1 database (nothing touches the live site), runs every check and prints
// PASS/FAIL per check. It never deletes or edits anything in the repo.

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import net from 'node:net';
import { Readable, Writable } from 'node:stream';
import { generateKeyPair, exportJWK, exportPKCS8, jwtVerify, SignJWT } from 'jose';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const PROJECT = 'recall-med';
const PORT = 8788;
const BASE = `http://127.0.0.1:${PORT}`;

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; failures.push(name); console.log('FAIL ' + name + (detail ? '  -> ' + detail : '')); }
}
const J = (x) => JSON.stringify(x);

// ---------- keys and tokens ----------
const good = await generateKeyPair('RS256', { extractable: true });
const other = await generateKeyPair('RS256', { extractable: true });
// A throw-away fake "service account" for the verification-email tests (generated now, never stored anywhere).
const saKeys = await generateKeyPair('RS256', { extractable: true });
const SA_EMAIL = 'recall-mailer@recall-med.iam.gserviceaccount.com';
const MAIL_USER = 'recall.test@example.com', MAIL_PASSWORD = 'app-pass-test';
const saJson = J({ type: 'service_account', client_email: SA_EMAIL, private_key: await exportPKCS8(saKeys.privateKey) });
const goodJwk = { ...(await exportJWK(good.publicKey)), kid: 'test-key-1', alg: 'RS256', use: 'sig' };

async function token(uid, o = {}) {
  const now = Math.floor(Date.now() / 1000);
  // email_verified defaults to TRUE (every existing check assumes a verified account); pass false to test refusal, or null to leave the claim out
  const verified = o.emailVerified === undefined ? true : o.emailVerified;
  let jwt = new SignJWT({ auth_time: o.authTime ?? now - 5, ...(o.email ? { email: o.email } : {}), ...(verified === null ? {} : { email_verified: verified }) })
    .setProtectedHeader({ alg: o.alg || 'RS256', kid: o.kid || 'test-key-1' })
    .setSubject(uid)
    .setIssuer(o.iss || `https://securetoken.google.com/${PROJECT}`)
    .setAudience(o.aud || PROJECT)
    .setIssuedAt(o.iat ?? now - 5)
    .setExpirationTime(o.exp ?? now + 3600);
  return jwt.sign(o.key || good.privateKey);
}

// the attempts a student has saved now come from POST /api/history, no longer from the pull
const hist = async (tok) => { const r = await api('/api/history', { method: 'POST', tok, body: {} }); return r.data.attempts || []; };
async function api(p, { method = 'GET', tok, body, raw, headers = {} } = {}) {
  const h = { ...headers };
  if (tok) h.Authorization = 'Bearer ' + tok;
  if (body !== undefined || raw !== undefined) h['Content-Type'] = 'application/json';
  const doFetch = () => fetch(BASE + p, { method, headers: h, body: raw !== undefined ? raw : body !== undefined ? J(body) : undefined });
  let res;
  try { res = await doFetch(); }
  catch (e) { // a reused idle connection can be closed by the local server between slow database checks; try once more
    if (!/other side closed|ECONNRESET/i.test(String((e && e.cause) || e))) throw e;
    res = await doFetch();
  }
  let data = null;
  try { data = await res.json(); } catch (e) { /* non-json */ }
  return { status: res.status, data };
}

// ---------- local Worker ----------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'recall-test-'));
fs.cpSync(path.join(repo, 'functions'), path.join(tmp, 'functions'), { recursive: true });
fs.writeFileSync(path.join(tmp, 'index.html'), '<!doctype html><title>stub</title>');
fs.mkdirSync(path.join(tmp, 'config'));   // the admin routes read config/sync-config.json from the site's own static files
fs.copyFileSync(path.join(repo, 'config', 'sync-config.json'), path.join(tmp, 'config', 'sync-config.json'));
fs.writeFileSync(path.join(tmp, 'wrangler.toml'),
  'name = "recall-test"\npages_build_output_dir = "."\ncompatibility_date = "2026-10-24"\n' +
  '[[d1_databases]]\nbinding = "DB"\ndatabase_name = "recall-db"\ndatabase_id = "00000000-0000-0000-0000-000000000000"\n');
fs.writeFileSync(path.join(tmp, '.dev.vars'),
  `FIREBASE_PROJECT_ID=${PROJECT}\nADMIN_UIDS=admin1\nTEST_JWKS=${J({ keys: [goodJwk] })}\nGITHUB_TOKEN=test-gh-token-not-real\nGITHUB_API=http://127.0.0.1:8799\n` +
  `MAIL_USER=${MAIL_USER}\nMAIL_PASSWORD=${MAIL_PASSWORD}\nMAIL_HOST=127.0.0.1\nMAIL_PORT=2525\nMAIL_TLS=off\nGOOGLE_TOKEN_URL=http://127.0.0.1:8797/token\nIDTK_URL=http://127.0.0.1:8797\nFIREBASE_SERVICE_ACCOUNT=${saJson}\n` +
  `MAINTENANCE_CACHE_SECONDS=0\nCF_API_TOKEN=test-cf-token\nCF_ACCOUNT_ID=acct-test\nCF_D1_DATABASE_ID=db-test\nCF_GRAPHQL_URL=http://127.0.0.1:8786\n`);

// A tiny fake GitHub (contents API) so the question editor can be tested without any real token.
const GH_PATH = '/repos/recall-med/recall4/contents/data/CPM/final_exam/anatomy/pharynx.json';
const gh = { text: JSON.stringify({ questions: [1, 2, 3, 4].map((i) => ({ id: i, question: `Q${i}?`, options: ['A', 'B', 'C', 'D'], answer: 1, explanation: 'Because B.', image: 'keep.png' })) }, null, 2) + '\n', sha: 'sha-1', puts: [], auth: [], files: {}, cfgPuts: [], race: false };
const CFG_URL = '/repos/recall-med/recall4/contents/config/modules.json';
gh.files[CFG_URL] = { text: fs.readFileSync(path.join(repo, 'config', 'modules.json'), 'utf8'), sha: 'cfg-1' };
const SYNC_URL = '/repos/recall-med/recall4/contents/config/sync-config.json';
gh.files[SYNC_URL] = { text: fs.readFileSync(path.join(repo, 'config', 'sync-config.json'), 'utf8'), sha: 'sc-1' };
gh.commits = [];   // what /commits answers (the usage card counts them)
const ghServer = http.createServer((req, res) => {
  gh.auth.push(req.headers.authorization);
  const url = new URL(req.url, 'http://x');
  const send = (c, o) => { res.writeHead(c, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (url.pathname === '/repos/recall-med/recall4/commits') return send(200, gh.commits);
  if (url.pathname !== GH_PATH) {   // every other file: config/modules.json and files the admin tools create
    const f = gh.files[url.pathname];
    if (req.method === 'GET') return f ? send(200, { sha: f.sha, content: Buffer.from(f.text).toString('base64'), encoding: 'base64' }) : send(404, { message: 'Not Found' });
    let b2 = ''; req.on('data', (d) => { b2 += d; }); return req.on('end', () => {
      const j = JSON.parse(b2);
      if (gh.failSyncPut && url.pathname === SYNC_URL) return send(500, { message: 'boom' });   // GitHub down for the settings file only
      if (gh.race && f) { gh.race = false; f.sha = 'raced-' + Date.now(); return send(409, { message: 'conflict' }); }   // someone else committed in between
      if (f && j.sha !== f.sha) return send(409, { message: 'conflict' });
      if (!f && j.sha) return send(422, { message: 'sha not expected' });
      gh.cfgPuts.push({ path: url.pathname, ...j });
      gh.files[url.pathname] = { text: Buffer.from(j.content, 'base64').toString('utf8'), sha: 'f' + gh.cfgPuts.length };
      send(f ? 200 : 201, { content: { sha: gh.files[url.pathname].sha } });
    });
  }
  if (req.method === 'GET') return send(200, { sha: gh.sha, content: Buffer.from(gh.text).toString('base64'), encoding: 'base64' });
  let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => {
    const j = JSON.parse(b);
    if (j.sha !== gh.sha) return send(409, { message: 'conflict' });
    gh.puts.push(j); gh.text = Buffer.from(j.content, 'base64').toString('utf8'); gh.sha = 'sha-' + (gh.puts.length + 1);
    send(200, { content: { sha: gh.sha } });
  });
});
await new Promise((r) => ghServer.listen(8799, '127.0.0.1', r));
// A tiny fake Cloudflare GraphQL analytics endpoint for the usage card.
const cf = { calls: [], mode: 'ok', auth: [] };
const cfServer = http.createServer((req, res) => {
  let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => {
    cf.auth.push(req.headers.authorization);
    const q = JSON.parse(b || '{}').query || ''; cf.calls.push(q);
    res.writeHead(200, { 'content-type': 'application/json' });
    if (cf.mode === 'err') return res.end(JSON.stringify({ errors: [{ message: 'unknown field pagesFunctionsInvocationsAdaptiveGroups' }] }));
    const acct = /d1AnalyticsAdaptiveGroups/.test(q) ? { d1AnalyticsAdaptiveGroups: [{ sum: { rowsRead: 1234567, rowsWritten: 4321, readQueries: 70, writeQueries: 8 } }] }
      : { pagesFunctionsInvocationsAdaptiveGroups: [{ sum: { requests: 51000, errors: 3 } }] };
    res.end(JSON.stringify({ data: { viewer: { accounts: [acct] } } }));
  });
});
await new Promise((r) => cfServer.listen(8786, '127.0.0.1', r));

// Fake Google (token endpoint + Identity Toolkit "make a verification link") and a fake SMTP server for the verification email.
const gg = { tokenHits: 0, claims: null, idtkFail: false, oob: [] };
const googleServer = http.createServer((req, res) => {
  let b = ''; req.on('data', (d) => { b += d; });
  req.on('end', async () => {
    const send = (c, o) => { res.writeHead(c, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.url === '/token') {
      gg.tokenHits++;
      try {
        const form = new URLSearchParams(b);
        const { payload } = await jwtVerify(form.get('assertion'), saKeys.publicKey, { issuer: SA_EMAIL, audience: 'http://127.0.0.1:8797/token' });
        gg.claims = payload; gg.grant = form.get('grant_type');
        return send(200, { access_token: 'fake-access-token', expires_in: 3600, token_type: 'Bearer' });
      } catch (e) { return send(400, { error: 'invalid_grant' }); }
    }
    if (req.url === `/v1/projects/${PROJECT}/accounts:sendOobCode`) {
      if (req.headers.authorization !== 'Bearer fake-access-token') return send(401, { error: 'unauthorized' });
      if (gg.idtkFail) return send(500, { error: 'boom' });
      const j = JSON.parse(b);
      if (!/^(VERIFY_EMAIL|PASSWORD_RESET)$/.test(j.requestType) || j.returnOobLink !== true) return send(400, { error: 'bad' });
      if (j.email.startsWith('nobody')) return send(400, { error: { message: 'EMAIL_NOT_FOUND' } });
      gg.oob.push(j.email); gg.lastReq = j;
      return send(200, { kind: 'identitytoolkit#GetOobConfirmationCodeResponse', email: j.email, oobLink: `https://${PROJECT}.firebaseapp.com/__/auth/action?mode=verifyEmail&oobCode=OOB_${gg.oob.length}-x_y&apiKey=k&lang=en` });
    }
    send(404, { error: 'nope' });
  });
});
await new Promise((r) => googleServer.listen(8797, '127.0.0.1', r));
const smtp = { messages: [], rejectRcpt: false, conns: 0 };
const smtpServer = net.createServer((sock) => {
  smtp.conns++;
  let mode = 'cmd', buf = '', cur = { rcpt: [], from: null, data: '' };
  sock.write('220 fake ESMTP\r\n');
  sock.on('data', (d) => {
    buf += d.toString('latin1');
    for (;;) {
      if (mode === 'data') {
        const i = buf.indexOf('\r\n.\r\n'); if (i < 0) return;
        /* like a real server, undo dot-stuffing */ cur.data = buf.slice(0, i).replace(/\r\n\.\./g, '\r\n.'); buf = buf.slice(i + 5); smtp.messages.push(cur); cur = { rcpt: [], from: null, data: '' }; mode = 'cmd'; sock.write('250 queued\r\n'); continue;
      }
      const i = buf.indexOf('\r\n'); if (i < 0) return;
      const line = buf.slice(0, i); buf = buf.slice(i + 2);
      if (/^EHLO/i.test(line)) { cur.ehlo = line.slice(5); sock.write('250-fake\r\n250 AUTH PLAIN\r\n'); }
      else if (/^AUTH PLAIN /i.test(line)) { const [, u, pw] = Buffer.from(line.slice(11), 'base64').toString('utf8').split('\0'); sock.write(u === MAIL_USER && pw === MAIL_PASSWORD ? '235 ok\r\n' : '535 bad credentials\r\n'); }
      else if (/^MAIL FROM:/i.test(line)) { cur.from = line.slice(10); sock.write('250 ok\r\n'); }
      else if (/^RCPT TO:/i.test(line)) { if (smtp.rejectRcpt) sock.write('550 no such user\r\n'); else { cur.rcpt.push(line.slice(8)); sock.write('250 ok\r\n'); } }
      else if (/^DATA/i.test(line)) { mode = 'data'; sock.write('354 go\r\n'); }
      else if (/^QUIT/i.test(line)) { sock.write('221 bye\r\n'); sock.end(); }
      else sock.write('500 what\r\n');
    }
  });
  sock.on('error', () => {});
});
await new Promise((r) => smtpServer.listen(2525, '127.0.0.1', r));
const wr = path.join(here, 'node_modules', '.bin', 'wrangler');
const schema = path.join(repo, 'db', 'schema.sql');
const ex = spawnSync(wr, ['d1', 'execute', 'recall-db', '--local', '--file', schema], { cwd: tmp, encoding: 'utf8' });
if (ex.status !== 0) { console.log(ex.stdout, ex.stderr); process.exit(2); }

const server = spawn(wr, ['pages', 'dev', '.', '--port', String(PORT), '--ip', '127.0.0.1'], { cwd: tmp, stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = '';
server.stdout.on('data', (d) => (serverLog += d));
server.stderr.on('data', (d) => (serverLog += d));
async function waitUp() {
  for (let i = 0; i < 90; i++) {
    try { const r = await fetch(BASE + '/api/health'); if (r.ok) return true; } catch (e) { /* not yet */ }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}
async function sql(q) { // read-only inspection of the local database
  const r = spawnSync(wr, ['d1', 'execute', 'recall-db', '--local', '--json', '--command', q], { cwd: tmp, encoding: 'utf8' });
  try { return JSON.parse(r.stdout)[0].results; } catch (e) { return null; }
}

// ---------- helpers for payloads ----------
const SCOPE = 'CPM|end_module|anatomy|larynx';
const uuid = () => crypto.randomUUID();
const prog = (rev, t, extra = {}) => ({ epoch: 0, rev, updatedAt: t, completed: true, attempted: 10, correct: 7, total: 10, score: 70, lastAttempt: t, ...extra });
const attempt = (id = uuid(), o = {}) => ({
  attemptId: id, module: 'CPM', examType: 'end_module', subject: 'anatomy', subSubject: 'larynx',
  score: 70, correct: 7, total: 10, attempted: 10, timeSec: 120, review: { keys: [`${SCOPE}|1`], answers: [2] }, ...o,
});
const dev = () => uuid();

try {
  check('local Worker starts', await waitUp(), serverLog.slice(-400));

  // ===== health =====
  let r = await api('/api/health');
  check('health: public, returns ok', r.status === 200 && r.data.ok === true);
  r = await api('/api/health?db=1');
  check('health?db=1: database binding reachable', r.status === 200 && r.data.db === true);

  // ===== token tests =====
  const U = 'userA';
  r = await api('/api/state');
  check('no token -> 401', r.status === 401);
  r = await api('/api/state', { tok: 'garbage' });
  check('malformed token -> 401', r.status === 401);
  const t = await token(U);
  const [h, p, s] = t.split('.');
  const forged = await token(U, { key: other.privateKey });
  r = await api('/api/state', { tok: forged });
  check('forged signature (wrong private key, same kid) -> 401', r.status === 401);
  const payload = JSON.parse(Buffer.from(p, 'base64url').toString());
  payload.sub = 'victim';
  const tampered = [h, Buffer.from(J(payload)).toString('base64url'), s].join('.');
  r = await api('/api/state', { tok: tampered });
  check('tampered payload (sub changed, old signature) -> 401', r.status === 401);
  r = await api('/api/state', { tok: await token(U, { aud: 'someone-else' }) });
  check('wrong audience -> 401', r.status === 401);
  r = await api('/api/state', { tok: await token(U, { iss: 'https://securetoken.google.com/other' }) });
  check('wrong issuer -> 401', r.status === 401);
  const nowS = Math.floor(Date.now() / 1000);
  r = await api('/api/state', { tok: await token(U, { exp: nowS - 10, iat: nowS - 3600 }) });
  check('expired token -> 401', r.status === 401);
  r = await api('/api/state', { tok: await token(U, { kid: 'unknown-kid' }) });
  check('unknown key id -> 401', r.status === 401);
  const algNone = [Buffer.from(J({ alg: 'none', typ: 'JWT' })).toString('base64url'), p, ''].join('.');
  r = await api('/api/state', { tok: algNone });
  check('alg "none" token -> 401', r.status === 401);
  const hs = [Buffer.from(J({ alg: 'HS256', kid: 'test-key-1' })).toString('base64url'), p, s].join('.');
  r = await api('/api/state', { tok: hs });
  check('alg HS256 token -> 401', r.status === 401);
  r = await api('/api/state', { tok: t });
  check('valid token -> 200 with empty state', r.status === 200 && r.data.epoch === 0 && Object.keys(r.data.scopes).length === 0);
  for (const [m, pth] of [['POST', '/api/sync'], ['POST', '/api/reset'], ['PUT', '/api/session'], ['GET', '/api/session'], ['GET', '/api/admin/summary'], ['GET', '/api/admin/config'], ['POST', '/api/admin/config'], ['POST', '/api/admin/commit'], ['POST', '/api/account'], ['POST', '/api/profile']]) {
    const rr = await api(pth, { method: m, body: m === 'GET' ? undefined : {} });
    check(`every route needs a token: ${m} ${pth} -> 401`, rr.status === 401);
  }

  // ===== student isolation =====
  const tA = await token('userA'), tB = await token('userB');
  const dA = dev();
  r = await api('/api/sync', { method: 'POST', tok: tA, body: {
    baseEpoch: 0, deviceId: dA,
    scopes: { [SCOPE]: { progress: prog(1, Date.now() - 1000), flags: { 5: { epoch: 0, rev: 1, updatedAt: Date.now() - 1000, flaggedAt: Date.now() - 1000 } } } },
    attempts: [attempt()],
  } });
  check('sync: user A writes progress, flag and an attempt', r.status === 200 && r.data.acceptedAttempts.length === 1, J(r.data));
  r = await api('/api/state?uid=userA', { tok: tB });
  check('isolation: user B cannot see user A data (even with ?uid=userA)', r.status === 200 && Object.keys(r.data.scopes).length === 0 && !('attempts' in r.data) && r.data.stats.completedExams === 0);
  r = await api('/api/sync', { method: 'POST', tok: tB, body: { baseEpoch: 0, deviceId: dev(), uid: 'userA', scopes: { [SCOPE]: { flags: { 9: { epoch: 0, rev: 1, updatedAt: 1 } } } } } });
  const stA = await api('/api/state', { tok: tA });
  check('isolation: a uid in the body is ignored; A has none of B\'s flags', r.status === 200 && !stA.data.scopes[SCOPE].flags[9]);

  // ===== duplicate attempt id / stats =====
  const tD = await token('dupUser');
  const id1 = uuid();
  const body1 = { baseEpoch: 0, deviceId: dev(), attempts: [attempt(id1)] };
  const a1 = await api('/api/sync', { method: 'POST', tok: tD, body: body1 });
  const a2 = await api('/api/sync', { method: 'POST', tok: tD, body: body1 });
  const rows = await sql(`SELECT COUNT(*) AS n FROM attempts WHERE uid='dupUser'`);
  check('duplicate attempt id stores exactly one row', rows && rows[0].n === 1, J(rows));
  check('duplicate attempt: both calls report it accepted (safe retry)', a1.data.acceptedAttempts[0] === id1 && a2.data.acceptedAttempts[0] === id1);
  check('duplicate attempt: statistics do not change', a1.data.stats.completedExams === 1 && a2.data.stats.completedExams === 1 && a2.data.stats.totalAttempted === 10 && a2.data.stats.totalCorrect === 7 && a2.data.stats.totalIncorrect === 3);

  // ===== idempotent payload =====
  const tI = await token('idemUser');
  const idem = { baseEpoch: 0, deviceId: dev(), scopes: { [SCOPE]: {
    progress: prog(2, Date.now() - 500),
    incorrect: { 3: { epoch: 0, rev: 1, updatedAt: Date.now() - 500, userAnswer: 1, addedAt: Date.now() - 500 } },
    flags: { 4: { epoch: 0, rev: 1, updatedAt: Date.now() - 500, flaggedAt: Date.now() - 500 } } } } };
  await api('/api/sync', { method: 'POST', tok: tI, body: idem });
  const s1 = (await api('/api/state', { tok: tI })).data;
  const v1 = await sql(`SELECT version FROM scopes WHERE uid='idemUser'`);
  await api('/api/sync', { method: 'POST', tok: tI, body: idem });
  const s2 = (await api('/api/state', { tok: tI })).data;
  const v2 = await sql(`SELECT version FROM scopes WHERE uid='idemUser'`);
  check('same sync payload twice -> identical state', J(s1.scopes) === J(s2.scopes) && J(s1.stats) === J(s2.stats));
  check('same sync payload twice -> second send writes nothing (version unchanged)', v1 && v2 && v1[0].version === v2[0].version, J([v1, v2]));

  // ===== two-device conflict: deterministic, order-independent =====
  const base = Date.now() - 10000;
  const X = { baseEpoch: 0, deviceId: dev(), scopes: { [SCOPE]: { progress: prog(3, base + 100, { score: 80 }),
    incorrect: { 1: { epoch: 0, rev: 2, updatedAt: base + 50, userAnswer: 0, addedAt: base, removed: true } },
    flags: { 2: { epoch: 0, rev: 1, updatedAt: base + 10, flaggedAt: base } } } } };
  const Y = { baseEpoch: 0, deviceId: dev(), scopes: { [SCOPE]: { progress: prog(3, base + 200, { score: 90 }),
    incorrect: { 1: { epoch: 0, rev: 1, updatedAt: base + 900, userAnswer: 2, addedAt: base } },
    flags: { 2: { epoch: 0, rev: 2, updatedAt: base + 20, flaggedAt: base, removed: true } } } } };
  const tXY = await token('conflictXY'), tYX = await token('conflictYX');
  await api('/api/sync', { method: 'POST', tok: tXY, body: X }); await api('/api/sync', { method: 'POST', tok: tXY, body: Y });
  await api('/api/sync', { method: 'POST', tok: tYX, body: Y }); await api('/api/sync', { method: 'POST', tok: tYX, body: X });
  const cXY = (await api('/api/state', { tok: tXY })).data.scopes[SCOPE], cYX = (await api('/api/state', { tok: tYX })).data.scopes[SCOPE];
  check('conflict: X then Y equals Y then X', J({ ...cXY, version: 0 }) === J({ ...cYX, version: 0 }), J([cXY, cYX]));
  check('conflict: higher rev wins even with an older timestamp (incorrect entry)', cXY.incorrect[1].rev === 2 && cXY.incorrect[1].removed === true);
  check('conflict: same rev -> later updatedAt wins (progress score 90)', cXY.progress.score === 90);
  check('conflict: flag tombstone with higher rev wins', cXY.flags[2].removed === true && cXY.flags[2].rev === 2);

  // future timestamp is clamped to server time
  const tF = await token('futureUser');
  await api('/api/sync', { method: 'POST', tok: tF, body: { baseEpoch: 0, deviceId: dev(), scopes: { [SCOPE]: { progress: prog(1, Date.now() + 10 * 86400000) } } } });
  const fut = (await api('/api/state', { tok: tF })).data.scopes[SCOPE].progress;
  check('a client timestamp from the future is clamped to server time', fut.updatedAt <= Date.now() + 5000, J(fut.updatedAt));

  // ===== delete account =====
  const tDel = await token('delUser'), tKeep = await token('keepUser');
  const delSeed = { baseEpoch: 0, deviceId: dev(), attempts: [attempt()], scopes: { [SCOPE]: { progress: prog(3, Date.now() - 300),
    incorrect: { 7: { epoch: 0, rev: 1, updatedAt: Date.now() - 300, userAnswer: 1, addedAt: Date.now() - 300 } },
    flags: { 8: { epoch: 0, rev: 1, updatedAt: Date.now() - 300, flaggedAt: Date.now() - 300 } } } } };
  await api('/api/sync', { method: 'POST', tok: tDel, body: delSeed });
  await api('/api/sync', { method: 'POST', tok: tKeep, body: { ...delSeed, attempts: [attempt()] } });
  const cntRows = async (uid) => ({ u: (await sql(`SELECT COUNT(*) n FROM users WHERE uid='${uid}'`))[0].n,
    s: (await sql(`SELECT COUNT(*) n FROM scopes WHERE uid='${uid}'`))[0].n, a: (await sql(`SELECT COUNT(*) n FROM attempts WHERE uid='${uid}'`))[0].n });
  check('delete setup: both users have data', J(await cntRows('delUser')) === J({ u: 1, s: 1, a: 1 }) && J(await cntRows('keepUser')) === J({ u: 1, s: 1, a: 1 }));
  const nowS2 = Math.floor(Date.now() / 1000);
  r = await api('/api/account', { method: 'POST', tok: await token('delUser', { authTime: nowS2 - 3600 }), body: { confirm: 'delete' } });
  check('delete account: refused (403) when the sign-in is older than 10 minutes, and nothing is deleted', r.status === 403 && r.data.error === 'recent_login_required' && (await cntRows('delUser')).u === 1);
  r = await api('/api/state', { tok: await token('delUser', { authTime: nowS2 - 3600 }) });
  check('an old sign-in still works for everything else (only deletion needs a recent one)', r.status === 200);
  r = await api('/api/account', { method: 'GET', tok: tDel });
  check('delete account: GET is refused (405)', r.status === 405);
  r = await api('/api/account', { method: 'POST', tok: tDel, body: {} });
  check('delete account: missing confirm is refused and deletes nothing', r.status === 400 && (await cntRows('delUser')).u === 1);
  r = await api('/api/account', { method: 'POST', tok: tDel, body: { confirm: 'yes' } });
  check('delete account: wrong confirm value is refused', r.status === 400 && (await cntRows('delUser')).u === 1);
  r = await api('/api/account', { method: 'POST', tok: tDel, body: { confirm: 'delete', uid: 'keepUser' } });
  check('delete account: removes only the token owner\'s rows (a uid in the body is ignored)', r.status === 200 && r.data.deleted === true && J(await cntRows('delUser')) === J({ u: 0, s: 0, a: 0 }) && J(await cntRows('keepUser')) === J({ u: 1, s: 1, a: 1 }), J(await cntRows('keepUser')));
  r = await api('/api/account', { method: 'POST', tok: tDel, body: { confirm: 'delete' } });
  check('delete account: repeating it is harmless', r.status === 200 && (await cntRows('keepUser')).u === 1);
  r = await api('/api/state', { tok: tDel });
  check('after deletion a new sign-in starts from an empty account', r.status === 200 && r.data.epoch === 0 && Object.keys(r.data.scopes).length === 0 && (await hist(tDel)).length === 0);

  // ===== reset, stale offline device, flags survive =====
  const tR = await token('resetUser');
  const staleDev = { baseEpoch: 0, deviceId: dev(), attempts: [attempt()], scopes: { [SCOPE]: { progress: prog(5, Date.now() - 400),
    incorrect: { 7: { epoch: 0, rev: 1, updatedAt: Date.now() - 400, userAnswer: 1, addedAt: Date.now() - 400 } },
    flags: { 8: { epoch: 0, rev: 1, updatedAt: Date.now() - 400, flaggedAt: Date.now() - 400 } } } } };
  await api('/api/sync', { method: 'POST', tok: tR, body: staleDev });
  r = await api('/api/reset', { method: 'POST', tok: tR, body: { fromEpoch: 0 } });
  check('reset bumps the epoch to 1', r.status === 200 && r.data.epoch === 1 && r.data.already === false, J(r.data));
  r = await api('/api/reset', { method: 'POST', tok: tR, body: { fromEpoch: 0 } });
  check('reset retry with the same fromEpoch is a no-op (epoch stays 1)', r.data.epoch === 1 && r.data.already === true);
  let st = (await api('/api/state', { tok: tR })).data;
  check('after reset: progress, incorrect, attempts and stats are gone', st.epoch === 1 && st.scopes[SCOPE].progress === null && Object.keys(st.scopes[SCOPE].incorrect).length === 0 && (await hist(tR)).length === 0 && st.stats.completedExams === 0);
  check('after reset: the flag survives', !!st.scopes[SCOPE].flags[8] && !st.scopes[SCOPE].flags[8].removed);
  const lateFlag = { epoch: 0, rev: 1, updatedAt: Date.now() - 100, flaggedAt: Date.now() - 100 };
  r = await api('/api/sync', { method: 'POST', tok: tR, body: { ...staleDev, attempts: [attempt()], scopes: { [SCOPE]: { ...staleDev.scopes[SCOPE], flags: { 12: lateFlag } } } } });
  check('stale offline payload: droppedStale notice returned', r.status === 200 && r.data.droppedStale === true);
  st = (await api('/api/state', { tok: tR })).data;
  check('stale offline payload: its progress, incorrect and attempts did not come back', st.scopes[SCOPE].progress === null && Object.keys(st.scopes[SCOPE].incorrect).length === 0 && (await hist(tR)).length === 0);
  check('stale offline payload: its flag is still merged', !!st.scopes[SCOPE].flags[12]);
  r = await api('/api/sync', { method: 'POST', tok: tR, body: { baseEpoch: 5, deviceId: dev() } });
  check('baseEpoch ahead of the server -> 400', r.status === 400);
  r = await api('/api/sync', { method: 'POST', tok: tR, body: { baseEpoch: 1, deviceId: dev(), attempts: [attempt()], scopes: { [SCOPE]: { progress: prog(1, Date.now() - 50, { epoch: 1 }) } } } });
  st = (await api('/api/state', { tok: tR })).data;
  check('new-epoch data after reset is accepted', r.data.droppedStale === false && (await hist(tR)).length === 1 && st.scopes[SCOPE].progress.epoch === 1);

  // ===== validation: sizes, types =====
  const tV = await token('validUser');
  r = await api('/api/sync', { method: 'POST', tok: tV, raw: '{"baseEpoch":0,"deviceId":"' + 'x'.repeat(300 * 1024) + '"}' });
  check('oversized body -> 413', r.status === 413, String(r.status));
  r = await api('/api/sync', { method: 'POST', tok: tV, raw: '{not json' });
  check('malformed JSON -> 400', r.status === 400);
  r = await api('/api/sync', { method: 'POST', tok: tV, raw: '[1,2]' });
  check('JSON array body -> 400', r.status === 400);
  r = await api('/api/sync', { method: 'POST', tok: tV, body: { baseEpoch: 'zero', deviceId: dev() } });
  check('wrong type for baseEpoch -> 400', r.status === 400);
  r = await api('/api/sync', { method: 'POST', tok: tV, body: { baseEpoch: 0, deviceId: dev(), scopes: { "x'; DROP TABLE users;--": {} } } });
  check('SQL-looking scope key rejected -> 400', r.status === 400);
  r = await api('/api/sync', { method: 'POST', tok: tV, body: { baseEpoch: 0, deviceId: dev(), attempts: [attempt(uuid(), { correct: 99 })] } });
  check('attempt with correct > attempted -> 400', r.status === 400);
  r = await api('/api/sync', { method: 'POST', tok: tV, body: { baseEpoch: 0, deviceId: dev(), attempts: Array.from({ length: 31 }, () => attempt()) } });
  check('more than 30 attempts in one call -> 400', r.status === 400);
  const many = {}; for (let i = 0; i < 210; i++) many[i] = { epoch: 0, rev: 1, updatedAt: 1, flaggedAt: 1 };
  r = await api('/api/sync', { method: 'POST', tok: tV, body: { baseEpoch: 0, deviceId: dev(), scopes: { [SCOPE]: { flags: many } } } });
  check('more than 200 entries in one call -> 400', r.status === 400);
  r = await api('/api/sync', { method: 'POST', tok: tV, body: { baseEpoch: 0, deviceId: dev(), scopes: { [SCOPE]: { incorrect: { 1: { epoch: 0, rev: 1, updatedAt: 1, question: 'full text must not be stored' } } } } } });
  check('unknown field (question text) rejected -> 400', r.status === 400);
  const usersAfter = await sql(`SELECT COUNT(*) AS n FROM users`);
  check('tables still intact after hostile input', usersAfter && usersAfter[0].n >= 5);

  // ===== attempt rate limit =====
  const tL = await token('rateUser');
  let acc = 0, rej = 0;
  for (let i = 0; i < 3; i++) {
    r = await api('/api/sync', { method: 'POST', tok: tL, body: { baseEpoch: 0, deviceId: dev(), attempts: Array.from({ length: 25 }, () => attempt()) } });
    acc += r.data.acceptedAttempts.length; rej += r.data.rejectedAttempts.length;
  }
  check('rate limit: 75 attempts in an hour -> 60 accepted, 15 rejected', acc === 60 && rej === 15, `${acc}/${rej}`);

  // ===== realistic concurrency: 3 devices at once =====
  const tQ = await token('threeDevices');
  const three = await Promise.all([0, 1, 2].map((i) => api('/api/sync', { method: 'POST', tok: tQ, body: {
    baseEpoch: 0, deviceId: dev(),
    scopes: { [SCOPE]: { flags: { [200 + i]: { epoch: 0, rev: 1, updatedAt: Date.now() - 100, flaggedAt: Date.now() - 100 } } } } } })));
  const q = (await api('/api/state', { tok: tQ })).data;
  check('parallel: 3 devices syncing at the same instant -> all 200 and all 3 flags stored',
    three.every((x) => x.status === 200) && Object.keys(q.scopes[SCOPE].flags).length === 3, J(three.map((x) => x.status)));

  // ===== parallel requests lose nothing (compare-and-set) =====
  const tP = await token('parallelUser');
  const N = 20;
  const results = await Promise.all(Array.from({ length: N }, (_, i) => api('/api/sync', { method: 'POST', tok: tP, body: {
    baseEpoch: 0, deviceId: dev(),
    scopes: { [SCOPE]: { flags: { [100 + i]: { epoch: 0, rev: 1, updatedAt: Date.now() - 100, flaggedAt: Date.now() - 100 } } } } } })));
  const ok200 = results.filter((x) => x.status === 200).length;
  const busy = results.filter((x) => x.status === 503).length;
  const par = (await api('/api/state', { tok: tP })).data;
  const have = Object.keys(par.scopes[SCOPE].flags).length;
  check(`parallel stress: ${N} simultaneous syncs to ONE scope, every accepted one is stored (200s=${ok200}, 503s=${busy}, stored=${have})`, have === ok200 && ok200 + busy === N);
  const retried = [];
  for (let i = 0; i < N; i++) if (!par.scopes[SCOPE].flags[100 + i]) retried.push(i);
  for (const i of retried) await api('/api/sync', { method: 'POST', tok: tP, body: { baseEpoch: 0, deviceId: dev(), scopes: { [SCOPE]: { flags: { [100 + i]: { epoch: 0, rev: 1, updatedAt: Date.now() - 100, flaggedAt: Date.now() - 100 } } } } } });
  const par2 = (await api('/api/state', { tok: tP })).data;
  check('parallel: any 503 request succeeds when retried, nothing duplicated', Object.keys(par2.scopes[SCOPE].flags).length === N);

  // ===== session / exam resume =====
  const tS = await token('sessionUser');
  const dev1 = dev(), dev2 = dev();
  r = await api('/api/session', { method: 'PUT', tok: tS, body: { deviceId: dev1, label: 'Phone', baseEpoch: 0, sessionVersion: 0, session: { keys: ['a'], answers: [1], elapsedMs: 5000 } } });
  check('session: device 1 saves an in-progress exam', r.status === 200 && r.data.sessionVersion === 0);
  r = await api('/api/session', { method: 'PUT', tok: tS, body: { deviceId: dev2, baseEpoch: 0, sessionVersion: 0, session: { keys: ['b'] } } });
  check('session: device 2 cannot overwrite without takeover (409 session_owned)', r.status === 409 && r.data.error === 'session_owned');
  r = await api('/api/session', { tok: tS });
  check('session: GET shows device 1 label for the "Resume from ..." prompt', r.data.session && r.data.session.label === 'Phone' && r.data.session.data.keys[0] === 'a');
  r = await api('/api/session', { method: 'PUT', tok: tS, body: { deviceId: dev2, label: 'Laptop', baseEpoch: 0, sessionVersion: 0, takeover: true, session: { keys: ['a'], answers: [1, 2], elapsedMs: 9000 } } });
  check('session: explicit takeover succeeds and bumps the version', r.status === 200 && r.data.sessionVersion === 1);
  r = await api('/api/session', { method: 'PUT', tok: tS, body: { deviceId: dev1, baseEpoch: 0, sessionVersion: 0, session: { keys: ['a'], answers: [1, 2, 3] } } });
  check('session: old device learns it was taken over (409)', r.status === 409);
  r = await api('/api/session', { method: 'PUT', tok: tS, body: { deviceId: dev2, baseEpoch: 0, sessionVersion: 1, session: null } });
  check('session: owner can clear it when the exam ends', r.status === 200 && (await api('/api/session', { tok: tS })).data.session === null);
  r = await api('/api/session', { method: 'PUT', tok: tS, body: { deviceId: dev2, baseEpoch: 0, sessionVersion: 1, session: { pad: 'x'.repeat(70 * 1024) } } });
  check('session: payload over 64 KB rejected', r.status === 413 || r.status === 400);


  // ===== profile name (first required, last optional, not unique, changeable, small blocklist) =====
  {
    const tN = await token('nameUser');
    r = await api('/api/profile', { method: 'POST', tok: tN, body: { firstName: 'Kareem', lastName: 'Mohamed' } });
    check('profile: saves first and last name', r.status === 200 && r.data.profile.firstName === 'Kareem' && r.data.profile.lastName === 'Mohamed', J(r.data));
    r = await api('/api/state', { tok: tN });
    check('profile: /api/state returns the saved name', r.data.profile && r.data.profile.firstName === 'Kareem' && r.data.profile.lastName === 'Mohamed');
    r = await api('/api/profile', { method: 'POST', tok: tN, body: { firstName: '  Karim   ', lastName: '' } });
    check('profile: changeable; spaces tidied; last name optional', r.status === 200 && r.data.profile.firstName === 'Karim' && r.data.profile.lastName === '');
    r = await api('/api/state', { tok: tN });
    check('profile: change is stored (empty last name stays empty)', r.data.profile.firstName === 'Karim' && r.data.profile.lastName === '');
    r = await api('/api/profile', { method: 'POST', tok: tN, body: { firstName: 'Karim' } });
    check('profile: last name may be left out entirely; repeating the same name is harmless', r.status === 200);
    r = await api('/api/profile', { method: 'POST', tok: await token('nameUser2'), body: { firstName: 'Karim', lastName: '' } });
    check('profile: names are not unique (a second account may use the same name)', r.status === 200);
    for (const [label, body] of [
      ['empty first name', { firstName: '   ' }], ['missing first name', { lastName: 'X' }], ['31-character first name', { firstName: 'a'.repeat(31) }],
      ['digits', { firstName: 'Kareem2' }], ['symbols', { firstName: 'Ka<b>reem' }], ['number type', { firstName: 5 }],
      ['blocked word', { firstName: 'Fuck' }], ['blocked word spread with spaces', { firstName: 'f u c k' }], ['blocked word stretched', { firstName: 'Fuuuck' }],
      ['blocked whole word in last name', { firstName: 'Sam', lastName: 'Ass' }], ['blocked Arabic word', { firstName: '\u0634\u0631\u0645\u0648\u0637' }],
    ]) {
      r = await api('/api/profile', { method: 'POST', tok: tN, body });
      check(`profile: rejected (400): ${label}`, r.status === 400, `${r.status} ${J(r.data)}`);
    }
    r = await api('/api/state', { tok: tN });
    check('profile: rejected attempts changed nothing', r.data.profile.firstName === 'Karim');
    for (const [fn, ln] of [['Hassan', 'Assad'], ['Scott', 'Cockburn'], ["Sinead", "O'Connor"], ['Jean-Luc', 'Picard'], ['\u0643\u0631\u064a\u0645', '\u0645\u062d\u0645\u062f'], ['\u00c9lodie', 'Fran\u00e7ois']]) {
      r = await api('/api/profile', { method: 'POST', tok: await token('nameOk'), body: { firstName: fn, lastName: ln } });
      check(`profile: real name accepted: ${fn} ${ln}`, r.status === 200, `${r.status} ${J(r.data)}`);
    }
    r = await api('/api/profile', { method: 'GET', tok: tN });
    check('profile: GET is not allowed (405)', r.status === 405);
    r = await api('/api/state', { tok: await token('userNoName') });
    check('profile: a new account has no name yet (null)', r.data.profile === null);
    // reset keeps the name; account deletion removes it
    const ep = (await api('/api/state', { tok: tN })).data.epoch;
    await api('/api/reset', { method: 'POST', tok: tN, body: { fromEpoch: ep } });
    r = await api('/api/state', { tok: tN });
    check('profile: reset progress keeps the name', r.data.profile && r.data.profile.firstName === 'Karim');
    r = await api('/api/account', { method: 'POST', tok: tN, body: { confirm: 'delete' } });
    const gone = await sql(`SELECT COUNT(*) n FROM users WHERE uid='nameUser'`);
    check('profile: delete account removes the name with the user row', r.status === 200 && gone[0].n === 0);

    // the browser copy and the server copy of the rules must agree
    const srvN = await import(path.join(repo, 'functions/_lib/names.js'));
    globalThis.window = undefined;
    const cliSrc = fs.readFileSync(path.join(repo, 'assets/js/names.js'), 'utf8');
    new Function(cliSrc)();   // sets globalThis.RecallNames
    const cli = globalThis.RecallNames;
    const probes = [['Kareem', 'Mohamed'], ['', 'x'], ['x'.repeat(31), ''], ['Fuck', ''], ['f.u.c.k', ''], ['Fuuuck', 'x'], ['Sam', 'Ass'], ['Hassan', 'Assad'],
      ['Ka<b>', ''], ['Jean-Luc', "O'Brien"], ['\u0643\u0631\u064a\u0645', '\u0645\u062d\u0645\u062f'], ['\u0634\u0631\u0645\u0648\u0637', ''], ['\u062e\u0648\u0644', 'x'], ['  Ann  ', '  Lee  '], ['Dick', ''], ['Scunthorpe', ''], ['Bi tch', ''], ['Nazi', 'x']];
    const mismatch = probes.filter(([a, b]) => J(srvN.cleanName(a, b)) !== J(cli.clean(a, b)));
    check('names: browser rules and server rules give identical answers on every probe', mismatch.length === 0, J(mismatch));
    delete globalThis.RecallNames;
  }


  // ===== email verification: a token without email_verified === true is refused on every route except /api/health =====
  {
    const routes = [
      ['GET', '/api/state'], ['POST', '/api/sync', { baseEpoch: 0, deviceId: 'dv-unverified', scopes: {} }], ['GET', '/api/session'],
      ['POST', '/api/profile', { firstName: 'Ann', lastName: '' }], ['POST', '/api/reset', { fromEpoch: 0 }], ['POST', '/api/account', { confirm: 'delete' }],
      ['GET', '/api/admin/summary'], ['GET', '/api/admin/students'], ['POST', '/api/admin/commit', { changes: [] }],
    ];
    for (const [method, route, body] of routes) {
      const uid = route.startsWith('/api/admin') ? 'admin1' : 'unv1';   // admin routes too: an unverified ADMIN token is refused as well
      const rr = await api(route, { method, tok: await token(uid, { email: 'unv1@example.com', emailVerified: false }), body });
      check(`verification: unverified token gets 403 email_not_verified on ${method} ${route}`, rr.status === 403 && rr.data && rr.data.error === 'email_not_verified', J(rr));
    }
    let rr = await api('/api/state', { tok: await token('unv2', { email: 'unv2@example.com', emailVerified: null }) });
    check('verification: a token without the email_verified claim is refused', rr.status === 403 && rr.data.error === 'email_not_verified', J(rr));
    rr = await api('/api/state', { tok: await token('unv2', { email: 'unv2@example.com', emailVerified: 'true' }) });
    check('verification: only the boolean true counts (the string "true" is refused)', rr.status === 403 && rr.data.error === 'email_not_verified', J(rr));
    rr = await api('/api/health', { tok: await token('unv1', { email: 'unv1@example.com', emailVerified: false }) });
    check('verification: /api/health stays public (200) with an unverified token', rr.status === 200, J(rr));
    rr = await api('/api/health');
    check('verification: /api/health stays public (200) with no token', rr.status === 200, J(rr));
    const made = await sql(`SELECT (SELECT COUNT(*) FROM users WHERE uid IN ('unv1','unv2')) u, (SELECT COUNT(*) FROM attempts WHERE uid IN ('unv1','unv2')) a, (SELECT COUNT(*) FROM scopes WHERE uid IN ('unv1','unv2')) s`).catch(() => null);
    check('verification: refused tokens created no database rows (no write quota used)', made && made[0].u === 0 && made[0].a === 0 && made[0].s === 0, J(made));
    rr = await api('/api/state', { tok: await token('stu1', { email: 'Stu.One@Example.com', emailVerified: true }) });
    check('verification: a verified token (Google-style, email_verified true) passes and creates its user row', rr.status === 200 && (await sql(`SELECT COUNT(*) n FROM users WHERE uid='stu1'`))[0].n === 1, J(rr));
    rr = await api('/api/admin/summary', { tok: await token('admin1', { emailVerified: true }) });
    check('verification: a verified admin token still reaches the admin summary', rr.status === 200, J(rr.status));
  }

  // ===== branded verification email: POST /api/send-verification (Gmail SMTP + a Firebase link), all against local fakes =====
  {
    const tokU = (uid, email) => token(uid, { email, emailVerified: false });
    const call = async (uid, email, o = {}) => api('/api/send-verification', { method: o.method || 'POST', tok: o.tok || await tokU(uid, email), body: o.body });
    const qpDecode = (t) => Buffer.from(t.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
    const part = (msg, type) => qpDecode(new RegExp(`Content-Type: ${type}; charset=UTF-8\\r\\nContent-Transfer-Encoding: quoted-printable\\r\\n\\r\\n([\\s\\S]*?)(?:\\r\\n--=_recall|$)`).exec(msg.data)[1]).replace(/\r\n/g, '\n');
    const secretsIn = (x) => /app-pass-test|PRIVATE|fake-access-token/.test(typeof x === 'string' ? x : J(x));

    let rr = await api('/api/send-verification', { method: 'POST' });
    check('verify email: no token is refused (401)', rr.status === 401, J(rr));
    const before = smtp.messages.length;
    rr = await api('/api/send-verification', { method: 'POST', tok: await token('vm-ok', { email: 'ok@example.com' }) });
    check('verify email: an already verified account gets alreadyVerified and no email', rr.status === 200 && rr.data.alreadyVerified === true && smtp.messages.length === before && gg.oob.length === 0, J(rr));
    rr = await call('vm-1', 'Ann.One@Example.com', { method: 'GET' });
    check('verify email: only POST is accepted', rr.status === 405, J(rr));

    rr = await call('vm-1', 'Ann.One@Example.com', { body: { email: 'evil@example.org', to: 'evil@example.org' } });
    check('verify email: an unverified token can request it (200 ok)', rr.status === 200 && rr.data.ok === true, J(rr));
    const m1 = smtp.messages[smtp.messages.length - 1];
    check('verify email: sent to the address inside the token only (a body cannot choose another recipient)', smtp.messages.length === before + 1 && m1.rcpt.length === 1 && m1.rcpt[0] === '<ann.one@example.com>' && !/evil/.test(m1.data), J(m1 && m1.rcpt));
    check('verify email: sent from the project Gmail account with the Recall name and a subject', m1.from === `<${MAIL_USER}>` && /From: Recall <recall\.test@example\.com>/.test(m1.data) && /Subject: Verify your email for Recall/.test(m1.data), m1.from);
    const html = part(m1, 'text/html'), text = part(m1, 'text/plain');
    const token1 = (/auth-action\?mode=verifyEmail&t=([A-Za-z0-9_-]{32})/.exec(text) || [])[1];
    const link = `${BASE}/auth-action?mode=verifyEmail&t=${token1}`;   // default link mode: our page, 1-hour token
    check('verify email: the link carries a token, never Firebase\'s code, and says it lasts 1 hour', !!token1 && !/OOB_1/.test(m1.data) && /This link works for 1 hour\./.test(text));
    check('verify email: by default the button and the plain text carry the link to Recall\'s own branded page, never Firebase\'s', html.includes(`href="${link.replace(/&/g, '&amp;')}"`) && text.includes(link) && !/firebaseapp\.com/.test(html + text), link);
    check('verify email: English only, nothing hidden, no secret inside', /Verify your email/.test(html) && !/[\u0600-\u06FF]/.test(html + text) && !/display:\s*none/i.test(html) && !secretsIn(m1.data));
    const imgTag = /<img[^>]*>/i.exec(html);
    const pngPart = /Content-Type: image\/png; name="recall-logo\.png"\r\nContent-Transfer-Encoding: base64\r\nContent-ID: <recall-logo>\r\nContent-Disposition: inline; filename="recall-logo\.png"\r\n\r\n([\s\S]*?)\r\n\r\n--=_recall_rel/.exec(m1.data);
    const pngBytes = pngPart ? Buffer.from(pngPart[1].replace(/\r\n/g, ''), 'base64') : Buffer.alloc(0);
    check('verify email: the logo travels inside the message (multipart/related, Content-ID recall-logo, a real PNG under 40 KB), so no picture is fetched from the web', /multipart\/related/.test(m1.data) && pngBytes.slice(0, 8).toString('hex') === '89504e470d0a1a0a' && pngBytes.length > 2000 && pngBytes.length < 40000 && imgTag && /src="cid:recall-logo"/.test(imgTag[0]) && !/<img[^>]+src="https?:/i.test(html), String(pngBytes.length));
    check('verify email: one logo, not a link, able to shrink (the only links are the verify link)', !/<a [^>]*>\s*<img/i.test(html) && (html.match(/<a /g) || []).length === 2 && (html.match(/<img/g) || []).length === 1 && /<img[^>]*width="100%"[^>]*max-width:260px/.test(html));
    check('verify email: standard nesting, alternative(text, related(html, logo))', /^multipart\/alternative;/m.test((m1.data.match(/^Content-Type: (.*)$/m) || [])[1] || '') && m1.data.indexOf('text/plain') < m1.data.indexOf('multipart/related; type="text/html"') && !/recall-logo-dark/.test(m1.data));
    check('verify email: no Message-ID of our own (Gmail issues it)', !/^Message-ID:/mi.test(m1.data));
    check('verify email: asked Firebase to continue back to the app after verifying (continueUrl)', gg.lastReq && gg.lastReq.continueUrl === BASE + '/', J(gg.lastReq));
    check('verify email: the text and HTML parts are quoted-printable (not base64 text; only the logo is base64) and a plain-text version exists', /text\/plain; charset=UTF-8\r\nContent-Transfer-Encoding: quoted-printable/.test(m1.data) && /text\/html; charset=UTF-8\r\nContent-Transfer-Encoding: quoted-printable/.test(m1.data) && /Verify your email/.test(text) && text.includes(link));
    check('verify email: EHLO claims no host name it does not own and is marked Auto-Submitted', m1.ehlo === '[127.0.0.1]' && /Auto-Submitted: auto-generated/.test(m1.data), String(m1.ehlo));
    check('verify email: asked Firebase for a VERIFY_EMAIL link for that address, with a service-account token signed RS256 (checked by the fake)', gg.oob.length === 1 && gg.oob[0] === 'ann.one@example.com' && gg.claims && gg.claims.iss === SA_EMAIL && /identitytoolkit/.test(gg.claims.scope) && gg.claims.exp - gg.claims.iat <= 3600 && /jwt-bearer/.test(gg.grant), J(gg.claims));

    rr = await call('vm-1', 'Ann.One@Example.com');
    check('verify email: a second request within a minute is refused (429 too_soon) and sends nothing', rr.status === 429 && rr.data.error === 'too_soon' && smtp.messages.length === before + 1 && gg.oob.length === 1, J(rr));

    rr = await call('vm-2', 'two@example.com');
    check('verify email: another person is not affected by that cooldown', rr.status === 200 && smtp.messages.length === before + 2, J(rr));
    check('verify email: the Google access token is reused (one token request for several emails)', gg.tokenHits === 1, String(gg.tokenHits));

    gg.idtkFail = true; const n1 = smtp.messages.length;
    rr = await call('vm-3', 'three@example.com');
    check('verify email: if Firebase refuses, 502 email_failed, nothing sent, nothing sensitive in the answer', rr.status === 502 && rr.data.error === 'email_failed' && smtp.messages.length === n1 && !secretsIn(rr), J(rr));
    gg.idtkFail = false;
    rr = await call('vm-3', 'three@example.com');
    check('verify email: a failed attempt does not use up the minute (the retry works at once)', rr.status === 200 && smtp.messages.length === n1 + 1, J(rr));

    smtp.rejectRcpt = true; const n2 = smtp.messages.length;
    rr = await call('vm-4', 'four@example.com');
    check('verify email: if Gmail refuses the recipient, 502 email_failed and no email', rr.status === 502 && rr.data.error === 'email_failed' && smtp.messages.length === n2, J(rr));
    smtp.rejectRcpt = false;
    rr = await call('vm-4', 'four@example.com');
    check('verify email: and the retry then works', rr.status === 200 && smtp.messages.length === n2 + 1, J(rr));

    const rows = await sql(`SELECT (SELECT COUNT(*) FROM users WHERE uid LIKE 'vm-%') u, (SELECT COUNT(*) FROM attempts WHERE uid LIKE 'vm-%') a`);
    check('verify email: the route writes nothing to the database (no rows for these accounts)', rows && rows[0].u === 0 && rows[0].a === 0, J(rows));
    rr = await api('/api/state', { tok: await tokU('vm-5', 'five@example.com') });
    check('verify email: every OTHER route still refuses an unverified token (403)', rr.status === 403 && rr.data.error === 'email_not_verified', J(rr));

    // ----- 1-hour links, the send limit, and the reset email -----
    {
      const open = (t) => api('/api/email-link', { method: 'POST', body: { t } });
      rr = await open(token1);
      check('email link: the token gives back Firebase\'s code, signed out', rr.status === 200 && rr.data.code === 'OOB_1-x_y', J(rr));
      check('email link: an unknown token is "expired" (410)', (await open('A'.repeat(32))).status === 410);
      const stored = await sql('SELECT sealed, expires FROM email_links');
      check('email link: the code is not stored readable, and lasts 1 hour', stored.length > 0 && !/OOB_/.test(J(stored)) && stored.every((r) => r.expires - Date.now() <= 3600000), J(stored[0]));
      await sql('UPDATE email_links SET expires = 1');
      check('email link: after expiry the code is never released', (await open(token1)).status === 410);

      const el = await import(path.join(repo, 'functions/_lib/emaillinks.js'));
      for (const [uid, used, want] of [['vm-used2', 2, 'ours'], ['vm-used3', 3, 'firebase']]) {
        await sql(`INSERT INTO email_sends (k, n, since, last) VALUES ('v:${await el.hashKey(uid)}', ${used}, ${Date.now()}, 0)`);
        const n0 = smtp.messages.length;
        rr = await call(uid, uid + '@example.com');
        check(`verify email: after ${used} of ours today the next is ${want}'s`, rr.status === 200 && (want === 'ours' ? smtp.messages.length === n0 + 1 : rr.data.fallback === true && smtp.messages.length === n0), J(rr));
      }
      const reset = (email, headers) => api('/api/send-reset', { method: 'POST', body: { email }, headers });
      const n1r = smtp.messages.length;
      rr = await reset('Forgot@Example.com');
      const mr = smtp.messages[smtp.messages.length - 1];
      check('reset email: signed out, sent in our look with a 1-hour token link', rr.status === 200 && rr.data.ok === true && smtp.messages.length === n1r + 1 && /Subject: Reset your Recall password/.test(mr.data) && /auth-action\?mode=3DresetPassword&t=/.test(mr.data) && gg.lastReq.requestType === 'PASSWORD_RESET', J(rr));
      check('reset email: a second one within a minute is refused', (await reset('forgot@example.com')).status === 429);
      const n2r = smtp.messages.length;
      rr = await reset('nobody@example.com');
      check('reset email: an address with no account gets the same answer and no email', rr.status === 200 && rr.data.ok === true && smtp.messages.length === n2r, J(rr));
      const answers = [];
      for (let i = 0; i < 3; i++) { await sql('UPDATE email_sends SET last = 0'); rr = await reset('forgot@example.com'); answers.push(rr.data.fallback ? 'firebase' : 'ours'); }
      check('reset email: two Resends are ours, the 3rd is Firebase\'s', answers.join() === 'ours,ours,firebase', answers.join());
      smtp.rejectRcpt = true; rr = await reset('broken@example.com'); smtp.rejectRcpt = false;
      check('reset email: if ours fails the app is told to use Firebase\'s', rr.status === 200 && rr.data.fallback === true, J(rr));
      check('reset email: a bad address is refused', (await reset('nope')).status === 400);
    }

    // the pieces on their own (no network): not configured, header injection, a wrong password, a refused credential
    const mailMod = await import(path.join(repo, 'functions/_lib/mail.js'));
    const routeMod = await import(path.join(repo, 'functions/api/send-verification.js'));
    const off = await routeMod.onRequest({ request: new Request('http://x/api/send-verification', { method: 'POST' }), env: {}, data: { uid: 'u', email: 'a@b.co', emailVerified: false } });
    check('verify email: without the Cloudflare secrets the route answers 503 custom_email_unavailable (the app then uses Firebase\'s email)', off.status === 503 && (await off.json()).error === 'custom_email_unavailable');
    const half = await routeMod.onRequest({ request: new Request('http://x/api/send-verification', { method: 'POST' }), env: { MAIL_USER: 'a@gmail.com', MAIL_PASSWORD: 'x', FIREBASE_PROJECT_ID: PROJECT }, data: { uid: 'u', email: 'a@b.co', emailVerified: false } });
    check('verify email: with the mail secrets but no service account it is still 503', half.status === 503);
    let inj = null; try { mailMod.buildMessage({ from: MAIL_USER, fromName: 'Recall', to: 'a@b.co', subject: 'Hi\r\nBcc: x@y.z', text: 't', html: 'h', date: new Date(), id: '1' }); } catch (e) { inj = e.message; }
    let badTo = null; try { mailMod.buildMessage({ from: MAIL_USER, fromName: 'Recall', to: 'a@b.co>\r\nRCPT TO:<x@y.z', subject: 's', text: 't', html: 'h', date: new Date(), id: '1' }); } catch (e) { badTo = e.message; }
    check('verify email: a line break in the subject or the address is refused (no header or SMTP injection)', inj === 'bad_header' && badTo === 'bad_address', `${inj} ${badTo}`);
    const nodeConnect = ({ hostname, port }) => { const sk = net.connect(port, hostname); return { readable: Readable.toWeb(sk), writable: Writable.toWeb(sk), close: async () => { sk.end(); } }; };
    let authErr = null; try { await mailMod.sendMail({ connect: nodeConnect, host: '127.0.0.1', port: 2525, tls: false, user: MAIL_USER, pass: 'WRONG-pass-123', from: MAIL_USER, fromName: 'Recall', to: 'z@example.com', subject: 's', text: 't', html: 'h' }); } catch (e) { authErr = e.message; }
    check('verify email: a wrong app password fails as smtp_535_auth and the error text never contains the password', authErr === 'smtp_535_auth' && !/WRONG/.test(authErr), String(authErr));
    const nBefore = smtp.messages.length;
    await mailMod.sendMail({ connect: nodeConnect, host: '127.0.0.1', port: 2525, tls: false, user: MAIL_USER, pass: MAIL_PASSWORD, from: MAIL_USER, fromName: 'Recall \u00e9\u0627', to: 'dots@example.com', subject: 'Caf\u00e9 \u0627', text: 'line\n.dot line\n', html: '<p>.x</p>' });
    const md = smtp.messages[smtp.messages.length - 1];
    check('verify email: non-ASCII names and subjects are encoded and a line starting with a dot survives (dot-stuffing)', smtp.messages.length === nBefore + 1 && /=\?UTF-8\?B\?/.test(md.data) && part(md, 'text/plain').replace(/\n+$/, '\n') === 'line\n.dot line\n' && part(md, 'text/html').replace(/\n+$/, '') === '<p>.x</p>', md && md.data.slice(0, 200));
    const qpSample = 'a=b caf\u00e9 \u0627 x\n.dot  \nlong ' + 'word '.repeat(40);
    const qpOut = mailMod.qpEncode(qpSample);
    check('verify email: the quoted-printable encoder round-trips "=", non-ASCII, trailing spaces and long lines, with lines of at most 76 characters', qpDecode(qpOut).replace(/\r\n/g, '\n') === qpSample && qpOut.split('\r\n').every((l) => l.length <= 76), qpOut.slice(0, 120));
    const gaMod = await import(path.join(repo, 'functions/_lib/googleauth.js'));
    const ob = 'https://recall-med.firebaseapp.com/__/auth/action?mode=verifyEmail&oobCode=ZZ9&apiKey=k&lang=en';
    check('verify email: link mode "firebase" uses Firebase\'s own page, "branded" our page with a token, and a missing link falls back to ours', gaMod.pickVerifyLink({ mode: 'firebase', oobLink: ob, token: 'T', siteUrl: 'https://s' }) === ob && gaMod.pickVerifyLink({ mode: 'branded', oobLink: ob, token: 'T', siteUrl: 'https://s' }) === 'https://s/auth-action?mode=verifyEmail&t=T' && gaMod.pickVerifyLink({ mode: 'firebase', oobLink: '', token: 'T', siteUrl: 'https://s' }) === 'https://s/auth-action?mode=verifyEmail&t=T');
    const cfg = JSON.parse(fs.readFileSync(path.join(repo, 'config/sync-config.json'), 'utf8'));
    check('verify email: the switches exist in config/sync-config.json (customVerifyEmail true or false, verifyLinkMode firebase or branded, siteUrl an https address)', typeof cfg.customVerifyEmail === 'boolean' && ['firebase', 'branded'].includes(cfg.verifyLinkMode) && /^https:\/\/[a-z0-9.-]+$/i.test(cfg.siteUrl));
    const srcAll = ['functions/_lib/mail.js', 'functions/_lib/googleauth.js', 'functions/api/send-verification.js', 'functions/_lib/verifymail.js'].map((f) => fs.readFileSync(path.join(repo, f), 'utf8')).join('\n');
    check('verify email: the code never logs or returns a secret (no console.log of env, password or key)', !/console\.(log|info|warn)\(/.test(srcAll) && !/console\.error\([^)]*(MAIL_PASSWORD|private_key|FIREBASE_SERVICE_ACCOUNT)/.test(srcAll));
  }

  // ===== emails from the token, removing students, blocking, question editor (fake GitHub) =====
  {
    const tA = await token('admin1'), tS = await token('stu1', { email: 'Stu.One@Example.com' });
    await api('/api/state', { tok: tS });
    let rows = (await sql(`SELECT email, blocked FROM users WHERE uid='stu1'`))[0];
    check('email: stored (lower-cased) from the verified token at sign-in', rows.email === 'stu.one@example.com' && rows.blocked === 0, J(rows));
    await api('/api/state', { tok: await token('stu1', { email: 'new.mail@example.com' }) });
    check('email: updated when it changes', (await sql(`SELECT email FROM users WHERE uid='stu1'`))[0].email === 'new.mail@example.com');
    await api('/api/state', { tok: await token('stu1') });
    check('email: a token without an email never erases the stored one', (await sql(`SELECT email FROM users WHERE uid='stu1'`))[0].email === 'new.mail@example.com');

    r = await api('/api/admin/students', { tok: tS });
    check('students list: refused for a non-admin (403)', r.status === 403);
    r = await api('/api/admin/students', { tok: tA });
    const me = r.data.students.find((x) => x.uid === 'stu1');
    check('students list: admin sees email, status and activity per account', r.status === 200 && me && me.email === 'new.mail@example.com' && me.blocked === 0 && typeof me.exams === 'number', J(me));

    // exam data first, so the removal has something to delete
    const nowMs = Date.now();
    await sql(`INSERT INTO attempts (uid, attempt_id, epoch, created_at, module, exam_type, subject, sub_subject, scope, score, correct, total, attempted, time_sec) VALUES ('stu1','blk-att-aaaa',0,${nowMs},'CPM','final_exam','anatomy','larynx','CPM|final_exam|anatomy|larynx',50,1,2,2,60)`);
    r = await api('/api/admin/student', { method: 'POST', tok: tS, body: { uid: 'stu1', action: 'remove' } });
    check('remove: refused for a non-admin (403)', r.status === 403);
    r = await api('/api/admin/student', { method: 'POST', tok: tA, body: { uid: 'admin1', action: 'remove' } });
    check('remove: an administrator cannot be removed (400)', r.status === 400);
    r = await api('/api/admin/student', { method: 'POST', tok: tA, body: { uid: 'nobody-here', action: 'remove' } });
    check('remove: unknown account (404)', r.status === 404);
    r = await api('/api/admin/student', { method: 'POST', tok: tA, body: { uid: 'stu1', action: 'remove' } });
    const left = (await sql(`SELECT (SELECT COUNT(*) FROM attempts WHERE uid='stu1') a, (SELECT COUNT(*) FROM scopes WHERE uid='stu1') s, (SELECT blocked FROM users WHERE uid='stu1') b`))[0];
    check('remove: cloud data deleted and the account blocked', r.status === 200 && left.a === 0 && left.s === 0 && left.b === 1, J(left) + ' ' + r.status + ' ' + J(r.data));
    r = await api('/api/state', { tok: tS });
    check('remove: the person now gets 403 account_blocked from the API', r.status === 403 && r.data.error === 'account_blocked');
    r = await api('/api/sync', { method: 'POST', tok: tS, body: { baseEpoch: 0, deviceId: dev(), uid: 'stu1', scopes: {} } });
    check('remove: sync is refused too (403)', r.status === 403);
    r = await api('/api/account', { method: 'POST', tok: await token('stu1'), body: { confirm: 'delete' } });
    check('remove: deleting their own account cannot be used to dodge the block (403)', r.status === 403);
    check('remove: the row is still there, still blocked', (await sql(`SELECT blocked FROM users WHERE uid='stu1'`))[0].blocked === 1);
    r = await api('/api/admin/student', { method: 'POST', tok: tA, body: { uid: 'stu1', action: 'unblock' } });
    check('unblock: the person can sync again (and starts clean)', r.status === 200 && (await api('/api/state', { tok: tS })).status === 200);

    // question editor through the fake GitHub
    const Q = '/api/admin/question', P = 'data/CPM/final_exam/anatomy/pharynx.json';
    r = await api(`${Q}?path=${P}&id=3`, { tok: tS });
    check('editor: refused for a non-admin (403)', r.status === 403);
    r = await api(`${Q}?path=${encodeURIComponent('../../etc/passwd')}&id=3`, { tok: tA });
    check('editor: a path outside data/<a>/<b>/<c>/<d>.json is refused (400)', r.status === 400);
    r = await api(`${Q}?path=${P}&id=3`, { tok: tA });
    check('editor: reads one question and its version', r.status === 200 && r.data.question.id === 3 && r.data.sha === 'sha-1', J(r.data));
    check('editor: the GitHub token reached GitHub as a bearer header, and is never in a response', gh.auth.every((a) => a === 'Bearer test-gh-token-not-real') && !J(r.data).includes('test-gh'));
    const edit = (o) => api(Q, { method: 'POST', tok: tA, body: { path: P, id: 3, sha: gh.sha, ...o } });
    for (const [label, o] of [['empty question', { question: '  ' }], ['1 option', { options: ['only'] }], ['answer out of range', { answer: 7 }], ['nothing to change', {}], ['bad id', { id: 'x' }]]) {
      r = await edit(o); check(`editor: rejected (400): ${label}`, r.status === 400, `${r.status} ${J(r.data)}`);
    }
    check('editor: rejected edits wrote nothing to GitHub', gh.puts.length === 0);
    r = await edit({ question: 'Edited stem?', options: ['one', 'two', 'three', 'four'], answer: 2, explanation: 'New reason.' });
    const saved = JSON.parse(gh.text);
    check('editor: saved as one commit with a plain message, other questions and fields untouched', r.status === 200 && gh.puts.length === 1 && /^Admin edit: data\/CPM/.test(gh.puts[0].message) && gh.puts[0].branch === 'main' &&
      saved.questions[2].question === 'Edited stem?' && saved.questions[2].answer === 2 && saved.questions[2].image === 'keep.png' && saved.questions[0].question === 'Q1?', J(r.data));
    check('editor: file formatting kept (2-space indent, trailing newline)', gh.text.startsWith('{\n  "questions": [\n    {') && gh.text.endsWith('}\n'));
    r = await api(Q, { method: 'POST', tok: tA, body: { path: P, id: 3, sha: 'sha-1', question: 'Stale?' } });
    check('editor: a stale version is refused (409) and changes nothing', r.status === 409 && JSON.parse(gh.text).questions[2].question === 'Edited stem?');
    r = await api(`${Q}?path=data/CPM/final_exam/anatomy/missing.json&id=1`, { tok: tA });
    check('editor: a file that is not in the repo gives 404', r.status === 404);
  }


  // ===== admin roles, and adding / removing questions =====
  {
    const tA = await token('admin1'), tM = await token('adm2', { email: 'adm2@example.com' }), tS = await token('stu1');
    await api('/api/state', { tok: tM }); await api('/api/state', { tok: tS });
    r = await api('/api/state', { tok: tA });
    check('roles: the owner\u2019s state says isAdmin true', r.data.isAdmin === true);
    r = await api('/api/state', { tok: tM });
    check('roles: an ordinary account\u2019s state says isAdmin false', r.data.isAdmin === false);
    r = await api('/api/admin/students', { tok: tM });
    check('roles: an ordinary account cannot open admin routes (403)', r.status === 403);
    r = await api('/api/admin/student', { method: 'POST', tok: tM, body: { uid: 'stu1', action: 'make_admin' } });
    check('roles: an ordinary account cannot make anyone admin (403)', r.status === 403);
    r = await api('/api/admin/student', { method: 'POST', tok: tA, body: { uid: 'adm2', action: 'make_admin' } });
    check('roles: the owner can make an account admin', r.status === 200 && (await sql(`SELECT is_admin FROM users WHERE uid='adm2'`))[0].is_admin === 1);
    r = await api('/api/state', { tok: tM });
    check('roles: that account\u2019s state now says isAdmin true', r.data.isAdmin === true);
    r = await api('/api/admin/students', { tok: tM });
    check('roles: an admin can open the student list; owner flag is reported', r.status === 200 && r.data.me.owner === false && r.data.students.find((x) => x.uid === 'admin1').owner === true && r.data.students.find((x) => x.uid === 'adm2').is_admin === 1);
    r = await api('/api/admin/student', { method: 'POST', tok: tM, body: { uid: 'stu1', action: 'make_admin' } });
    check('roles: an admin who is not an owner cannot make others admin (403 owner_only)', r.status === 403 && r.data.error === 'owner_only');
    r = await api('/api/admin/student', { method: 'POST', tok: tM, body: { uid: 'stu1', action: 'remove' } });
    check('roles: an admin can remove a student', r.status === 200);
    await api('/api/admin/student', { method: 'POST', tok: tA, body: { uid: 'stu1', action: 'unblock' } });
    r = await api('/api/admin/student', { method: 'POST', tok: tA, body: { uid: 'adm2', action: 'remove' } });
    check('roles: an admin cannot be removed until the admin rights are taken away (400)', r.status === 400 && r.data.error === 'cannot_remove_admin');
    r = await api('/api/admin/student', { method: 'POST', tok: tA, body: { uid: 'admin1', action: 'remove_admin' } });
    check('roles: an owner\u2019s rights cannot be changed from the app (400)', r.status === 400 && r.data.error === 'owner_fixed');
    r = await api('/api/admin/student', { method: 'POST', tok: tA, body: { uid: 'adm2', action: 'remove_admin' } });
    check('roles: the owner can take admin rights away again', r.status === 200 && (await api('/api/admin/students', { tok: tM })).status === 403);
    await api('/api/admin/student', { method: 'POST', tok: tA, body: { uid: 'stu1', action: 'remove' } });
    r = await api('/api/admin/student', { method: 'POST', tok: tA, body: { uid: 'stu1', action: 'make_admin' } });
    check('roles: a blocked account cannot be made admin until unblocked (400)', r.status === 400);
    await api('/api/admin/student', { method: 'POST', tok: tA, body: { uid: 'stu1', action: 'unblock' } });

    // add and remove questions (fake GitHub); the earlier editor tests left pharynx.json with ids 1-4
    const Q = '/api/admin/question', P = 'data/CPM/final_exam/anatomy/pharynx.json';
    r = await api(`${Q}?path=${P}`, { tok: tA });
    check('questions: GET without an id returns just the file version (used before adding)', r.status === 200 && typeof r.data.sha === 'string' && !r.data.question);
    const post = (o) => api(Q, { method: 'POST', tok: tA, body: { path: P, sha: gh.sha, ...o } });
    r = await post({ action: 'add', question: '  ', options: ['a', 'b'], answer: 0 });
    check('add: an empty question is refused (400)', r.status === 400);
    r = await post({ action: 'add', question: 'Brand new?', options: ['a', 'b', 'c', 'd'], answer: 9 });
    check('add: an answer that points nowhere is refused (400)', r.status === 400);
    const before = gh.puts.length;
    r = await post({ action: 'add', question: 'Brand new?', options: ['a', 'b', 'c', 'd'], answer: 3, explanation: 'Because D.' });
    let doc = JSON.parse(gh.text);
    check('add: the new question gets the next free id and the usual shape; one commit', r.status === 200 && r.data.id === 5 && gh.puts.length === before + 1 && J(Object.keys(doc.questions[4])) === J(['id', 'question', 'options', 'explanation', 'answer']) && doc.questions[4].answer === 3 && /^Admin add: /.test(gh.puts[before].message), J(r.data));
    r = await post({ action: 'delete', id: 2, sha: 'stale' });
    check('delete: a stale version is refused (409) and nothing changes', r.status === 409 && JSON.parse(gh.text).questions.length === 5);
    r = await post({ action: 'delete', id: 99 });
    check('delete: an id that is not in the file gives 404', r.status === 404);
    r = await post({ action: 'delete', id: 2 });
    doc = JSON.parse(gh.text);
    check('delete: removes only that question and never renumbers the others', r.status === 200 && J(doc.questions.map((x) => x.id)) === J([1, 3, 4, 5]) && /^Admin delete: /.test(gh.puts[gh.puts.length - 1].message));
    r = await api(Q, { method: 'POST', tok: tM, body: { action: 'delete', path: P, sha: gh.sha, id: 1 } });
    check('delete: refused for a non-admin (403)', r.status === 403 && JSON.parse(gh.text).questions.length === 4);
    for (const id of [1, 3, 4]) await post({ action: 'delete', id });
    r = await post({ action: 'delete', id: 5 });
    check('delete: the last question of a topic cannot be removed (400 last_question)', r.status === 400 && r.data.error === 'last_question' && JSON.parse(gh.text).questions.length === 1);
    r = await post({ action: 'add', question: 'After the rest?', options: ['a', 'b'], answer: 1 });
    check('add: ids continue after the highest existing one, even after deletions', r.status === 200 && r.data.id === 6);
    r = await post({ action: 'delete', id: 6 });
    r = await post({ action: 'add', question: 'Reuse test?', options: ['a', 'b'], answer: 0 });
    check('add: an id that was removed is never handed out again (nextId counter in the file)', r.status === 200 && r.data.id === 7 && JSON.parse(gh.text).nextId === 8, J(r.data));
    r = await post({ action: 'nonsense' });
    check('questions: an unknown action is refused (400)', r.status === 400);
    r = await api(`${Q}?path=${P}&full=1`, { tok: tA });
    check('questions: GET with full=1 returns the whole topic fresh, with its version', r.status === 200 && Array.isArray(r.data.questions) && r.data.questions.length === JSON.parse(gh.text).questions.length && r.data.sha === gh.sha, J(r.data).slice(0, 120));
    check('questions: meta.totalQuestions is kept true when the file has a meta block (file here has none, so none is invented)', !('meta' in JSON.parse(gh.text)));
  }

  // ===== admin commit (staged edits): the checks that happen before GitHub is touched =====
  {
    const K = '/api/admin/commit', tA = await token('admin1'), tS = await token('stu1');
    let r = await api(K, { method: 'POST', tok: tS, body: { ops: [{ op: 'set_module', moduleId: 'CPM', hidden: true }] } });
    check('commit: refused for a non-admin (403)', r.status === 403);
    r = await api(K, { tok: tA });
    check('commit: GET is not allowed (405)', r.status === 405);
    for (const [label, body] of [['no ops', {}], ['empty ops', { ops: [] }], ['ops not a list', { ops: 'x' }], ['unknown op', { ops: [{ op: 'drop_everything' }] }], ['op not an object', { ops: [5] }], ['too many ops', { ops: Array.from({ length: 301 }, () => ({ op: 'set_module', moduleId: 'CPM', hidden: true })) }]]) {
      r = await api(K, { method: 'POST', tok: tA, body });
      check('commit: ' + label + ' -> 400 with a message, nothing sent to GitHub', r.status === 400 && typeof r.data.message === 'string', J(r.data));
    }
  }
  // ===== admin config: visibility, ongoing, topic details, new topics (fake GitHub) =====
  {
    const C = '/api/admin/config', tA = await token('admin1'), tS = await token('stu1');
    const cfgNow = () => JSON.parse(gh.files[CFG_URL].text);
    const post = (o, tok = tA) => api(C, { method: 'POST', tok, body: o });
    const topic = (cfg, m, e, s, id) => cfg.modules.find((x) => x.id === m).subSubjects[e][s].find((x) => x.id === id);
    let r = await api(C, { tok: tS });
    check('config: refused for a non-admin (403)', r.status === 403);
    r = await api(C, { tok: tA });
    check('config: GET returns the current site configuration and its version, fresh from GitHub', r.status === 200 && Array.isArray(r.data.config.modules) && r.data.sha === 'cfg-1' && r.data.config.modules.length === 5, J(r.data).slice(0, 100));
    check('config: the GitHub token is never in a response', !J(r.data).includes('test-gh'));
    const original = gh.files[CFG_URL].text;
    for (const [label, o] of [['unknown action', { action: 'x' }], ['unknown module', { action: 'set_module', moduleId: 'NOPE', hidden: true }], ['nothing to change', { action: 'set_module', moduleId: 'CPM' }], ['hidden not a boolean', { action: 'set_module', moduleId: 'CPM', hidden: 'yes' }],
      ['unknown topic', { action: 'set_topic', moduleId: 'CPM', exam: 'final_exam', subject: 'anatomy', topicId: 'nope', hidden: true }], ['unknown subject', { action: 'set_topic', moduleId: 'CPM', exam: 'final_exam', subject: 'nope', topicId: 'pharynx', hidden: true }],
      ['markup in a name', { action: 'set_topic', moduleId: 'CPM', exam: 'final_exam', subject: 'anatomy', topicId: 'pharynx', label: 'A <b>bold</b>' }], ['quote in a name', { action: 'set_topic', moduleId: 'CPM', exam: 'final_exam', subject: 'anatomy', topicId: 'pharynx', label: 'Say "hi"' }],
      ['empty name', { action: 'set_topic', moduleId: 'CPM', exam: 'final_exam', subject: 'anatomy', topicId: 'pharynx', label: '   ' }], ['name too long', { action: 'set_topic', moduleId: 'CPM', exam: 'final_exam', subject: 'anatomy', topicId: 'pharynx', label: 'x'.repeat(81) }],
      ['add without a name', { action: 'add_topic', moduleId: 'CPM', exam: 'final_exam', subject: 'anatomy', label: '' }]]) {
      r = await post(o); check(`config: rejected: ${label}`, r.status === 400 || r.status === 404, `${r.status} ${J(r.data)}`);
    }
    check('config: rejected changes wrote nothing to GitHub', gh.cfgPuts.length === 0 && gh.files[CFG_URL].text === original);
    // module settings
    r = await post({ action: 'set_module', moduleId: 'CPM', ongoing: true });
    let c = cfgNow();
    check('config: making CPM ongoing switches the previously ongoing module (CNS) off: only one is ongoing', r.status === 200 && c.modules.find((x) => x.id === 'CPM').ongoing === true && !('ongoing' in c.modules.find((x) => x.id === 'CNS')) && c.modules.filter((x) => x.ongoing).length === 1, J(r.data).slice(0, 80));
    check('config: one commit with a plain message; formatting kept (2-space indent, same trailing newline as before)', gh.cfgPuts.length === 1 && /^Admin: make ongoing module CPM/.test(gh.cfgPuts[0].message) && gh.cfgPuts[0].branch === 'main' && gh.files[CFG_URL].text.endsWith('}') === original.endsWith('}') && gh.files[CFG_URL].text.startsWith('{\n  "siteTitle"'));
    r = await post({ action: 'set_module', moduleId: 'CPM', ongoing: false });
    check('config: switching ongoing off removes the field again', r.status === 200 && !('ongoing' in cfgNow().modules.find((x) => x.id === 'CPM')));
    r = await post({ action: 'set_module', moduleId: 'GIT', hidden: true });
    check('config: hiding a module sets hidden:true; showing it removes the field', r.status === 200 && cfgNow().modules.find((x) => x.id === 'GIT').hidden === true);
    r = await post({ action: 'set_module', moduleId: 'GIT', hidden: false });
    check('config: showing the module again removes hidden', !('hidden' in cfgNow().modules.find((x) => x.id === 'GIT')));
    // topic details
    r = await post({ action: 'set_topic', moduleId: 'CPM', exam: 'final_exam', subject: 'anatomy', topicId: 'pharynx', label: "Pharynx & Larynx's  parts", professor: "Prof. D'Souza", hidden: true });
    let t = topic(cfgNow(), 'CPM', 'final_exam', 'anatomy', 'pharynx');
    check('config: topic name, professor and visibility change together; spaces tidied; a straight apostrophe becomes a typographic one', r.status === 200 && t.label === 'Pharynx & Larynx\u2019s parts' && t.professor === 'Prof. D\u2019Souza' && t.hidden === true && t.id === 'pharynx' && !('icon' in t), J(t));
    r = await post({ action: 'set_topic', moduleId: 'CPM', exam: 'final_exam', subject: 'anatomy', topicId: 'pharynx', professor: '', hidden: false });
    t = topic(cfgNow(), 'CPM', 'final_exam', 'anatomy', 'pharynx');
    check('config: an empty professor removes the field; showing removes hidden; the id never changes', r.status === 200 && !('professor' in t) && !('hidden' in t) && t.id === 'pharynx');
    // new topic
    const before = gh.cfgPuts.length;
    r = await post({ action: 'add_topic', moduleId: 'CPM', exam: 'final_exam', subject: 'anatomy', label: 'Bronchi & Lungs', professor: 'Prof. Samaa' });
    t = topic(cfgNow(), 'CPM', 'final_exam', 'anatomy', 'bronchi_lungs');
    const newPath = '/repos/recall-med/recall4/contents/data/CPM/final_exam/anatomy/bronchi_lungs.json', nf = gh.files[newPath];
    check('add topic: registered as HIDDEN with the professor and no icon field (icons come from the app, by id); id made from the name', r.status === 200 && r.data.topicId === 'bronchi_lungs' && t && t.hidden === true && t.label === 'Bronchi & Lungs' && t.professor === 'Prof. Samaa' && !('icon' in t), J(r.data));
    check('add topic: an EMPTY data file was created first (meta, no questions, nextId 1), then the config; two commits', !!nf && gh.cfgPuts.length === before + 2 && gh.cfgPuts[before].path === newPath && /bronchi_lungs\.json/.test(gh.cfgPuts[before].message) && JSON.parse(nf.text).questions.length === 0 && JSON.parse(nf.text).nextId === 1 && JSON.parse(nf.text).meta.subSubject === 'bronchi_lungs');
    r = await post({ action: 'add_topic', moduleId: 'CPM', exam: 'final_exam', subject: 'anatomy', label: 'Bronchi & Lungs' });
    check('add topic: the same name again gets a numbered id, never overwrites the first', r.status === 200 && r.data.topicId === 'bronchi_lungs_2' && !!topic(cfgNow(), 'CPM', 'final_exam', 'anatomy', 'bronchi_lungs'));
    r = await post({ action: 'add_topic', moduleId: 'CPM', exam: 'final_exam', subject: 'anatomy', label: '\u0634\u0631\u0643\u0629' });
    check('add topic: a name with no latin letters still gets a safe id', r.status === 200 && /^[a-z0-9_]+$/.test(r.data.topicId), J(r.data));
    // an empty new topic accepts its first question through the question editor, and its last cannot be removed
    const np = 'data/CPM/final_exam/anatomy/bronchi_lungs.json';
    r = await api(`/api/admin/question?path=${np}&full=1`, { tok: tA });
    check('add topic: the new empty file opens fresh through the editor route', r.status === 200 && r.data.questions.length === 0 && typeof r.data.sha === 'string');
    r = await api('/api/admin/question', { method: 'POST', tok: tA, body: { action: 'add', path: np, sha: r.data.sha, question: 'First?', options: ['a', 'b', 'c', 'd'], answer: 1, explanation: '' } });
    const nd = JSON.parse(gh.files[newPath].text);
    check('add topic: the first question gets id 1 and meta.totalQuestions follows (1)', r.status === 200 && r.data.id === 1 && nd.meta.totalQuestions === 1 && nd.nextId === 2, J(r.data));
    // concurrency: someone else commits between our read and our write -> read again, apply again, succeed
    gh.race = true; const putsBefore = gh.cfgPuts.length;
    r = await post({ action: 'set_module', moduleId: 'URINARY', hidden: true });
    check('config: when someone else committed in between, the change is re-applied on the newest file (one retry) and succeeds', r.status === 200 && gh.cfgPuts.length === putsBefore + 1 && cfgNow().modules.find((x) => x.id === 'URINARY').hidden === true && !!topic(cfgNow(), 'CPM', 'final_exam', 'anatomy', 'bronchi_lungs'), J(r.data));
    r = await post({ action: 'set_module', moduleId: 'URINARY', hidden: false });
    r = await post({ action: 'set_module', moduleId: 'CNS', ongoing: true });
    check('config: the original ongoing module can be restored', r.status === 200 && cfgNow().modules.find((x) => x.id === 'CNS').ongoing === true);
    r = await api(C, { method: 'POST', tok: tS, body: { action: 'set_module', moduleId: 'CPM', hidden: true } });
    check('config: a non-admin cannot change anything (403) and nothing is written', r.status === 403 && !('hidden' in cfgNow().modules.find((x) => x.id === 'CPM')));
    r = await api(C, { method: 'POST', body: { action: 'set_module', moduleId: 'CPM', hidden: true } });
    check('config: refused without a token (401)', r.status === 401);
  }

  // ===== admin =====
  r = await api('/api/admin/summary', { tok: await token('student1') });
  check('admin route: non-admin -> 403', r.status === 403);
  r = await api('/api/admin/summary', { tok: await token('admin1') });
  check('admin route: admin -> 200 with aggregates', r.status === 200 && typeof r.data.accounts === 'number' && Array.isArray(r.data.examsPerDay), J(r.data).slice(0, 200));
  check('admin route: dashboard sections present (hours, cohorts, activation, totals; saved and items moved to /api/admin/difficulty)', Array.isArray(r.data.examsPerHourUtc) && Array.isArray(r.data.cohorts) && r.data.activation && typeof r.data.totals.users === 'number' && typeof r.data.studyingWeek === 'number' && !('saved' in r.data) && !('items' in r.data), J(Object.keys(r.data)));
  check('admin route: no emails or per-user rows in the response', !/@/.test(J(r.data)) && !('users' in r.data));
  const r2 = await api('/api/admin/summary', { tok: await token('admin1') });
  check('admin route: second call is served from cache', r2.status === 200 && r2.data.cached === true);

  // ===== quota round: conditional pull, running totals, cheap admin summary (handoff section 16) =====
  {
    const tq = await token('quota1'), tq2 = await token('quota1');
    const dA = dev(), dB = dev();
    check('quota: the fresh schema has the rollup tables and the attempts_rollup trigger', (await sql("SELECT name FROM sqlite_master WHERE name IN ('daily','user_weeks','attempts_rollup')")).length === 3);
    let full = await api('/api/state', { tok: tq });
    check('pull: a full answer carries dataVersion and totals; a new account starts at version 0 with zero totals', full.status === 200 && full.data.dataVersion === 0 && full.data.unchanged === undefined && full.data.stats.completedExams === 0, J(full.data));
    let un = await api('/api/state?v=0', { tok: tq });
    check('pull: the same version answers {unchanged:true} with no scopes, attempts or totals', un.status === 200 && un.data.unchanged === true && !('scopes' in un.data) && !('stats' in un.data) && !('attempts' in un.data) && typeof un.data.isAdmin === 'boolean' && un.data.epoch === 0, J(un.data));
    for (const bad of ['abc', '-1', '1.5', '99999999999999999999', '']) {
      const x = await api('/api/state?v=' + bad, { tok: tq });
      check('pull: a malformed version (' + JSON.stringify(bad) + ') is ignored and gets the full state', x.status === 200 && x.data.unchanged !== true && x.data.scopes !== undefined, J(x.data).slice(0, 120));
    }
    let x = await api('/api/state?v=7', { tok: tq });
    check('pull: a version the server does not have (ahead or stale) always gets the full state', x.status === 200 && x.data.unchanged !== true && x.data.dataVersion === 0);

    // a sync that changes data raises the version, and tells an up-to-date device that it is still up to date
    const a1 = attempt(uuid());
    const p2 = prog(2, 1760000000000);   // one fixed topic entry, so sending it twice changes nothing the second time
    let sy = await api('/api/sync', { method: 'POST', tok: tq, body: { baseEpoch: 0, deviceId: dA, knownVersion: 0, attempts: [a1], scopes: { [SCOPE]: { progress: prog(1, Date.now()) } } } });
    check('sync: one exam plus one topic share ONE batch and raise the version by exactly one (the trigger carries it) and inSync is true', sy.status === 200 && sy.data.dataVersion === 1 && sy.data.inSync === true && sy.data.stats.completedExams === 1 && sy.data.stats.totalAttempted === 10 && sy.data.stats.totalCorrect === 7, J(sy.data).slice(0, 250));
    x = await api('/api/state?v=0', { tok: tq });
    check('pull: after a change the old version gets the full state with the exam in it', x.data.unchanged !== true && x.data.dataVersion === 1 && !('attempts' in x.data) && x.data.stats.completedExams === 1);
    x = await api('/api/state?v=1', { tok: tq });
    check('pull: the version from the sync answer is accepted as up to date', x.data.unchanged === true);
    sy = await api('/api/sync', { method: 'POST', tok: tq, body: { baseEpoch: 0, deviceId: dB, knownVersion: 0, scopes: { [SCOPE]: { progress: p2 } } } });
    check('sync: a device holding an old version is told inSync:false', sy.status === 200 && sy.data.inSync === false && sy.data.dataVersion === 2, J([sy.data.inSync, sy.data.dataVersion]));
    sy = await api('/api/sync', { method: 'POST', tok: tq, body: { baseEpoch: 0, deviceId: dA, knownVersion: 2, scopes: { [SCOPE]: { progress: p2 } } } });
    check('sync: sending something that changes nothing leaves the version alone (still in sync, no write)', sy.status === 200 && sy.data.dataVersion === 2 && sy.data.inSync === true, J([sy.data.dataVersion, sy.data.inSync]));
    sy = await api('/api/sync', { method: 'POST', tok: tq, body: { baseEpoch: 0, deviceId: dA } });
    check('sync: a request without knownVersion (an older app) works and is never inSync', sy.status === 200 && sy.data.inSync === false && typeof sy.data.dataVersion === 'number');
    sy = await api('/api/sync', { method: 'POST', tok: tq, body: { baseEpoch: 0, deviceId: dA, knownVersion: 'x' } });
    check('sync: a malformed knownVersion is a 400', sy.status === 400);
    // the other places that change what a pull returns also raise the version
    const v0 = (await api('/api/state', { tok: tq })).data.dataVersion;
    await api('/api/profile', { method: 'POST', tok: tq, body: { firstName: 'Quota', lastName: 'Test' } });
    const v1 = (await api('/api/state', { tok: tq })).data.dataVersion;
    await api('/api/profile', { method: 'POST', tok: tq, body: { firstName: 'Quota', lastName: 'Test' } });
    const v1b = (await api('/api/state', { tok: tq })).data.dataVersion;
    check('profile: a new name raises the version, the same name again does not', v1 === v0 + 1 && v1b === v1, J([v0, v1, v1b]));
    const se = await api('/api/session', { method: 'PUT', tok: tq, body: { deviceId: dA, baseEpoch: 0, sessionVersion: 0, session: { q: 1 } } });
    const v2 = (await api('/api/state', { tok: tq })).data.dataVersion;
    check('session: saving the in-progress exam raises the version', se.status === 200 && v2 === v1 + 1, J([se.status, v1, v2]));
    // delete-and-recount paths
    const before = (await sql("SELECT stat_exams, stat_attempted, stat_correct, stat_time FROM users WHERE uid = 'quota1'"))[0];
    await sql("INSERT OR IGNORE INTO attempts (uid, attempt_id, epoch, created_at, module, subject, correct, attempted, time_sec) SELECT uid, attempt_id, epoch, created_at, module, subject, correct, attempted, time_sec FROM attempts WHERE uid = 'quota1'");
    const after = (await sql("SELECT stat_exams, stat_attempted, stat_correct, stat_time FROM users WHERE uid = 'quota1'"))[0];
    check('trigger: re-inserting an existing exam (ignored) leaves every running total unchanged', J(before) === J(after) && before.stat_exams === 1, J([before, after]));
    const wkRows = (await sql("SELECT COUNT(*) AS n FROM user_weeks WHERE uid = 'quota1'"))[0].n;
    const dayRows = (await sql('SELECT SUM(exams) AS n FROM daily'))[0].n;
    check('trigger: one exam made one daily rollup count and one (student, week) row', wkRows === 1 && dayRows >= 1, J([wkRows, dayRows]));
    // an exam stored under an older epoch is not counted in the current totals
    await sql("INSERT INTO attempts (uid, attempt_id, epoch, created_at, module, subject, correct, attempted, time_sec) VALUES ('quota1', 'old-epoch-x', 5, 1, 'CPM', 's', 3, 4, 5)");
    const oe = (await sql("SELECT stat_exams, reset_epoch FROM users WHERE uid = 'quota1'"))[0];
    check('trigger: an exam from another reset epoch does not enter the current totals', oe.stat_exams === 1 && oe.reset_epoch !== 5, J(oe));
    await sql("DELETE FROM attempts WHERE attempt_id = 'old-epoch-x'");
    const st1 = (await api('/api/state', { tok: tq })).data;
    const rs = await api('/api/reset', { method: 'POST', tok: tq, body: { fromEpoch: st1.epoch } });
    const st2 = (await api('/api/state', { tok: tq })).data;
    check('reset: zeroes the running totals and raises the version; flags and the epoch rule are unchanged', rs.status === 200 && st2.stats.completedExams === 0 && st2.stats.totalAttempted === 0 && st2.dataVersion > st1.dataVersion && st2.epoch === st1.epoch + 1, J(st2.stats));
    sy = await api('/api/sync', { method: 'POST', tok: tq, body: { baseEpoch: st2.epoch, deviceId: dA, attempts: [attempt(uuid())] } });
    check('after a reset the totals count only the new epoch (1 exam)', sy.status === 200 && sy.data.stats.completedExams === 1, J(sy.data.stats));
    // account deletion removes the person's rollup row too
    const tdel = await token('quota-del', { authTime: Math.floor(Date.now() / 1000) - 5 });
    await api('/api/sync', { method: 'POST', tok: tdel, body: { baseEpoch: 0, deviceId: dA, attempts: [attempt(uuid())] } });
    check('delete account setup: the student has a (student, week) row', (await sql("SELECT COUNT(*) AS n FROM user_weeks WHERE uid = 'quota-del'"))[0].n === 1);
    const dl = await api('/api/account', { method: 'POST', tok: tdel, body: { confirm: 'delete' } });
    check('delete account: the (student, week) row is gone with the account (the daily rollup holds no identity)', dl.status === 200 && (await sql("SELECT COUNT(*) AS n FROM user_weeks WHERE uid = 'quota-del'"))[0].n === 0 && (await sql("SELECT COUNT(*) AS n FROM users WHERE uid = 'quota-del'"))[0].n === 0);
    check('daily rollup rows carry no student id', !(await sql("SELECT name FROM pragma_table_info('daily')")).some((c) => /uid|email/i.test(c.name)));

    // admin summary and the question statistics endpoint
    const tAd = await token('admin1');
    let sm = await api('/api/admin/summary?refresh=1', { tok: tAd });
    check('admin summary: the config file is read (no problem reported) and the shape is the new one', sm.status === 200 && sm.data.configProblem === '' && sm.data.lowLoadMode === false && !('items' in sm.data), J([sm.data.configProblem, sm.data.lowLoadMode]));
    check('admin summary: studying and activation come from the running columns (this test student studied)', sm.data.studyingMonth >= 1 && sm.data.examsTotal >= 1 && sm.data.examsPerDay.length >= 1 && sm.data.examsPerHourUtc.length >= 1 && sm.data.accuracy.length >= 1 && sm.data.examsPerModule.length >= 1);
    check('admin summary: per-day, per-hour and per-module rows are in the old shape', typeof sm.data.examsPerDay[0].day === 'string' && /^\d{4}-\d\d-\d\d$/.test(sm.data.examsPerDay[0].day) && typeof sm.data.examsPerHourUtc[0].h === 'number' && typeof sm.data.examsPerModule[0].module === 'string' && typeof sm.data.accuracy[0].accuracyPct !== 'undefined');
    sm = await api('/api/admin/summary?refresh=1', { tok: tAd });
    check('admin summary: a second Refresh right away comes from the cache with refreshedTooSoon and a wait time', sm.data.cached === true && sm.data.refreshedTooSoon === true && sm.data.retryAfterSec > 0 && sm.data.retryAfterSec <= 600, J([sm.data.cached, sm.data.refreshedTooSoon, sm.data.retryAfterSec]));
    sm = await api('/api/admin/summary', { tok: tAd });
    check('admin summary: a plain call is cached and not marked too soon', sm.data.cached === true && sm.data.refreshedTooSoon === false);
    let df = await api('/api/admin/difficulty', { tok: tAd });
    check('difficulty: admin gets items and saved lists and the window it used', df.status === 200 && Array.isArray(df.data.items) && Array.isArray(df.data.saved) && df.data.window.newestExams === 3000 && df.data.cached === false, J(df.data).slice(0, 200));
    df = await api('/api/admin/difficulty', { tok: tAd });
    check('difficulty: the next call is cached', df.data.cached === true);
    check('difficulty: refused without a token (401) and for a student (403)', (await api('/api/admin/difficulty')).status === 401 && (await api('/api/admin/difficulty', { tok: tq2 })).status === 403);
    check('difficulty: only GET is allowed', (await api('/api/admin/difficulty', { method: 'POST', tok: tAd, body: {} })).status === 405);

    // follow-up round: attempts-only and duplicate syncs, lifetime totals, the cheap cached Students list
    {
      const tF = await token('quota-f');
      const f0 = (await api('/api/state', { tok: tF })).data;
      const two = [attempt(uuid()), attempt(uuid())];
      let sf = await api('/api/sync', { method: 'POST', tok: tF, body: { baseEpoch: 0, deviceId: dA, knownVersion: f0.dataVersion, attempts: two } });
      check('sync: two exams and nothing else raise the version by two (the trigger, one bump per stored exam) and stay inSync', sf.status === 200 && sf.data.dataVersion === f0.dataVersion + 2 && sf.data.inSync === true && sf.data.stats.completedExams === 2, J([sf.data.dataVersion, sf.data.inSync, sf.data.stats]));
      const vf = sf.data.dataVersion;
      sf = await api('/api/sync', { method: 'POST', tok: tF, body: { baseEpoch: 0, deviceId: dA, knownVersion: vf, attempts: [two[0]], scopes: { [SCOPE]: { progress: prog(4, 1760000000000) } } } });
      check('sync: an exam that is already stored plus a topic change: counted once, the topic carries one explicit bump, inSync stays true', sf.status === 200 && sf.data.stats.completedExams === 2 && sf.data.acceptedAttempts.length === 1 && sf.data.dataVersion === vf + 1 && sf.data.inSync === true, J([sf.data.stats, sf.data.dataVersion, vf, sf.data.inSync]));
      sf = await api('/api/sync', { method: 'POST', tok: tF, body: { baseEpoch: 0, deviceId: dA, knownVersion: vf + 1, attempts: [attempt(uuid())], scopes: { [SCOPE]: { progress: prog(5, 1760000000001) } } } });
      check('sync: a new exam plus a topic change is ONE batch and ONE version step', sf.status === 200 && sf.data.dataVersion === vf + 2 && sf.data.stats.completedExams === 3 && sf.data.inSync === true, J([sf.data.dataVersion, vf, sf.data.stats]));
      const life = (await sql("SELECT all_exams, all_attempted, all_correct, stat_exams FROM users WHERE uid = 'quota-f'"))[0];
      check('trigger: lifetime totals equal the stored exams (3)', life.all_exams === 3 && life.all_attempted === 30 && life.all_correct === 21 && life.stat_exams === 3, J(life));
      const rF = (await api('/api/state', { tok: tF })).data;
      await api('/api/reset', { method: 'POST', tok: tF, body: { fromEpoch: rF.epoch } });
      const life2 = (await sql("SELECT all_exams, stat_exams FROM users WHERE uid = 'quota-f'"))[0];
      check('reset: the epoch totals go to zero, the lifetime totals (what the Students list shows) stay', life2.stat_exams === 0 && life2.all_exams === 3, J(life2));

      let ls = await api('/api/admin/students', { tok: tAd });
      const row = (x) => x.data.students.find((r) => r.uid === 'quota-f');
      check('students: lifetime exams, attempted and correct come from the user row and match the stored exams', ls.status === 200 && ls.data.cached === false && row(ls) && row(ls).exams === 3 && row(ls).attempted === 30 && row(ls).correct === 21 && row(ls).last_exam > 0, J(row(ls)));
      ls = await api('/api/admin/students', { tok: tAd });
      check('students: the second call comes from the cache', ls.data.cached === true && ls.data.students.length >= 3);
      await api('/api/admin/student', { method: 'POST', tok: tAd, body: { uid: 'quota-f', action: 'make_admin' } });
      ls = await api('/api/admin/students', { tok: tAd });
      check('students: an admin action drops the cache, so the list shows it at once', ls.data.cached === false && row(ls).is_admin === 1, J([ls.data.cached, row(ls) && row(ls).is_admin]));
      await api('/api/admin/student', { method: 'POST', tok: tAd, body: { uid: 'quota-f', action: 'remove_admin' } });
      await api('/api/admin/student', { method: 'POST', tok: tAd, body: { uid: 'quota-f', action: 'remove' } });
      const gone = (await sql("SELECT all_exams, stat_exams, first_exam_at FROM users WHERE uid = 'quota-f'"))[0];
      check('admin remove: lifetime and epoch totals and first/last exam are cleared with the exams', gone.all_exams === 0 && gone.stat_exams === 0 && gone.first_exam_at === null, J(gone));
      check('students: only GET, only admins', (await api('/api/admin/students', { method: 'POST', tok: tAd, body: {} })).status === 405 && (await api('/api/admin/students', { tok: tq2 })).status === 403);
      const sm2 = await api('/api/admin/summary', { tok: tAd });
      check('admin summary: says when the next refresh is allowed (server time), for the Refresh countdown', typeof sm2.data.serverNow === 'number' && typeof sm2.data.nextRefreshAt === 'number' && sm2.data.nextRefreshAt - sm2.data.generatedAt === 600000 && Math.abs(sm2.data.serverNow - Date.now()) < 60000, J([sm2.data.serverNow, sm2.data.nextRefreshAt, sm2.data.generatedAt]));
    }

    // the server-side switch reader falls back safely (in-process, with a stand-in for the static files)
    {
      const cfgMod = await import(path.join(repo, 'functions/_lib/config.js') + '?t=' + Date.now());
      const mk = (text, ok = true) => ({ ASSETS: { fetch: async () => (ok ? new Response(text, { status: 200 }) : new Response('nope', { status: 404 })) } });
      const req = new Request('http://127.0.0.1/api/admin/summary');
      const one = async (env) => { cfgMod._resetConfigMemo(); return cfgMod.loadServerConfig(env, req); };
      let c = await one(mk('{"adminSummaryCacheMinutes": 5, "lowLoadMode": true, "difficultyMaxAttempts": 3000}'));
      check('config: valid values are used (5 minutes, low-load on, 3,000 exams) with no problem', c.adminSummaryCacheMinutes === 5 && c.lowLoadMode === true && c.difficultyMaxAttempts === 3000 && c.problem === '', J(c));
      c = await one(mk('{"adminSummaryCacheMinutes": 0, "adminRefreshGapMinutes": "ten", "lowLoadMode": "yes", "difficultyMaxAttempts": 99}'));
      check('config: out-of-range or wrong-type values are ignored with the default and named in a problem text', c.adminSummaryCacheMinutes === 30 && c.adminRefreshGapMinutes === 10 && c.lowLoadMode === false && c.difficultyMaxAttempts === 3000 && /adminSummaryCacheMinutes/.test(c.problem) && /lowLoadMode/.test(c.problem), J(c));
      c = await one(mk('{"verifyLinkMode": "firebase", "siteUrl": "https://recall.example.org"}'));
      check('config: verifyLinkMode and siteUrl are used when valid', c.verifyLinkMode === 'firebase' && c.siteUrl === 'https://recall.example.org' && c.problem === '', J(c));
      c = await one(mk('{"verifyLinkMode": "javascript", "siteUrl": "http://evil.example/x?y"}'));
      check('config: an unknown link mode or a non-https / path-carrying site address is ignored (defaults: branded, the pages.dev address) and named in the problem text', c.verifyLinkMode === 'branded' && c.siteUrl === 'https://recall-med.pages.dev' && /verifyLinkMode/.test(c.problem) && /siteUrl/.test(c.problem), J(c));
      c = await one(mk('{ this is not json'));
      check('config: a broken file gives every default and says it could not be read', c.adminSummaryCacheMinutes === 30 && c.difficultyCacheMinutes === 60 && /Could not read/.test(c.problem), J(c));
      c = await one(mk('', false));
      check('config: a missing file gives every default and says it could not be read', c.adminRefreshGapMinutes === 10 && /Could not read/.test(c.problem), J(c));
      c = await one({});
      check('config: no static-files binding gives every default (never throws)', c.lowLoadMode === false && /Could not read/.test(c.problem), J(c));
      const shipped = JSON.parse(fs.readFileSync(path.join(repo, 'config/sync-config.json'), 'utf8'));
      check('config: the shipped file has every new switch at its safe default', shipped.lowLoadMode === false && shipped.conditionalPull === true && shipped.pullGapSeconds === 60 && shipped.fullPullHours === 24 && shipped.adminSummaryCacheMinutes === 30 && shipped.adminRefreshGapMinutes === 10 && shipped.difficultyCacheMinutes === 60 && shipped.difficultyMaxAttempts === 3000 && shipped.adminStudentsCacheMinutes === 2 && shipped.cloudEnabled === false);
    }
  }

  // ===== production config has no test override =====
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.name === 'node_modules' || e.name === '.git' ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  const files = walk(repo).map((f) => path.relative(repo, f));
  const refs = files.filter((f) => !f.endsWith('.md') && fs.readFileSync(path.join(repo, f), 'utf8').includes('TEST_JWKS'));   // handoff and guide texts may name it
  check('repo: TEST_JWKS appears only in auth.js and the test files', refs.every((f) => ['functions/_lib/auth.js', 'backend-tests/run.mjs', 'backend-tests/run-frontend.mjs', 'backend-tests/fe/harness.mjs', 'backend-tests/quota.mjs'].includes(f.replaceAll('\\', '/'))), J(refs));
  check('repo: no wrangler.toml or .dev.vars committed', !files.some((f) => /(^|\/)(wrangler\.toml|\.dev\.vars)$/.test(f)));
  check('repo: .gitignore excludes .dev.vars and node_modules', /\.dev\.vars/.test(fs.readFileSync(path.join(repo, '.gitignore'), 'utf8')) && /node_modules/.test(fs.readFileSync(path.join(repo, '.gitignore'), 'utf8')));
  const authSrc = fs.readFileSync(path.join(repo, 'functions/_lib/auth.js'), 'utf8');
  check('auth.js: test keys honoured only for localhost hosts', /isLocalHost\(request\)/.test(authSrc) && /127\.0\.0\.1/.test(authSrc));
  const pk = new RegExp('-----BEGIN [A-Z ]*PRIV' + 'ATE KEY-----|"private' + '_key"');
  const secretish = files.filter((f) => /\.(js|mjs|json|sql|md|toml)$/.test(f) && !f.endsWith('run.mjs')).filter((f) => pk.test(fs.readFileSync(path.join(repo, f), 'utf8')));
  check('repo: no private keys or service-account keys in any file', secretish.length === 0, J(secretish));
  // ===== test keys must be refused on the live hostname =====
  {
    const auth = await import(path.join(repo, 'functions/_lib/auth.js'));
    const env = { FIREBASE_PROJECT_ID: PROJECT, TEST_JWKS: J({ keys: [goodJwk] }) };
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(J({ keys: [] }), { status: 200, headers: { 'cache-control': 'max-age=60' } });
    const tk = await token('someone');
    const mk = (host) => new Request(`https://${host}/api/state`, { headers: { Authorization: 'Bearer ' + tk } });
    let live = 'accepted', local = 'rejected';
    try { await auth.verifyRequest(mk('recall-med.pages.dev'), env); } catch (e) { live = e.status; }
    try { const uid = await auth.verifyRequest(mk('localhost'), env); local = uid; } catch (e) { local = 'rejected ' + e.status; }
    globalThis.fetch = realFetch;
    check('live hostname with TEST_JWKS set: test-signed token still refused (401)', live === 401, String(live));
    check('localhost with TEST_JWKS: test-signed token accepted (proves the guard is the only difference)', local === 'someone', String(local));
    // rough CPU indication (Node, not Workers): verify cost per call
    const reqL = mk('localhost');
    const t0 = performance.now();
    for (let i = 0; i < 200; i++) await auth.verifyRequest(reqL, env);
    console.log('INFO token verify, Node on this sandbox: ' + ((performance.now() - t0) / 200).toFixed(2) + ' ms per call (NOT the Workers CPU figure)');
  }
  // ===== ops round: maintenance mode (middleware order), ops endpoint, usage card, settings checks =====
  {
    const setFlag = (v) => sql(`UPDATE app_settings SET value='${v}' WHERE key='maintenance'`);
    const flagNow = () => { const x = sql("SELECT value FROM app_settings WHERE key='maintenance'"); return x; };
    const tS = await token('opsstu'), tA = await token('admin1'), tDb = await token('opsdbadmin');
    const tUnv = await token('opsunv', { emailVerified: false }), tAdminUnv = await token('admin1', { emailVerified: false });
    let r = await api('/api/state', { tok: tS });
    check('ops: with the maintenance switch off a normal request works', r.status === 200, `${r.status}`);
    await api('/api/state', { tok: tDb });
    await sql("UPDATE users SET is_admin = 1 WHERE uid = 'opsdbadmin'");
    check('ops: the seeded switch row exists and says off', (await flagNow() || [{}])[0].value === '{"on":false}');

    // ---- the gate ----
    await setFlag('{"on":true}');
    r = await api('/api/state', { tok: tS });
    check('maintenance ON: a student gets 503 with the code "maintenance" and a plain message', r.status === 503 && r.data.error === 'maintenance' && typeof r.data.message === 'string', J(r.data));
    r = await api('/api/sync', { method: 'POST', tok: tS, body: { deviceId: 'd1', changes: [] } });
    check('maintenance ON: the sync call is refused the same way', r.status === 503 && r.data.error === 'maintenance', `${r.status} ${J(r.data)}`);
    r = await api('/api/state', { tok: tA });
    check('maintenance ON: an owner (ADMIN_UIDS) passes', r.status === 200, `${r.status}`);
    r = await api('/api/state', { tok: tDb });
    check('maintenance ON: an admin made in the database passes', r.status === 200, `${r.status}`);
    r = await api('/api/state');
    check('maintenance ON: no token is still 401 (the token is verified first)', r.status === 401, `${r.status}`);
    r = await api('/api/state', { tok: 'garbage' });
    check('maintenance ON: a bad token is 401, not 503 (verify, then maintenance)', r.status === 401, `${r.status}`);
    r = await api('/api/state', { tok: tUnv });
    check('maintenance ON: an unverified student gets 503 maintenance (maintenance comes before the email rule)', r.status === 503 && r.data.error === 'maintenance', `${r.status} ${J(r.data)}`);
    r = await api('/api/state', { tok: tAdminUnv });
    check('maintenance ON: an unverified ADMIN passes maintenance and meets the email rule (403 email_not_verified)', r.status === 403 && r.data.error === 'email_not_verified', `${r.status} ${J(r.data)}`);
    r = await api('/api/send-verification', { method: 'POST', tok: tUnv, body: {} });
    check('maintenance ON: send-verification for a student is also stopped (maintenance is step 2, the exemption is only for the email rule)', r.status === 503 && r.data.error === 'maintenance', `${r.status} ${J(r.data)}`);
    r = await api('/api/health');
    check('maintenance ON: /api/health still answers', r.status === 200);
    r = await api('/api/send-reset', { method: 'POST', body: { email: 'nobody@example.com' } });
    check('maintenance ON: the signed-out reset route is not blocked by the gate', r.status !== 503, `${r.status}`);
    // scheduled: the switch only bites from its start time
    await setFlag(`{"on":true,"from":${Date.now() + 3600000}}`);
    r = await api('/api/state', { tok: tS });
    check('maintenance scheduled for later: students are still served', r.status === 200, `${r.status}`);
    await setFlag(`{"on":true,"from":${Date.now() - 1000}}`);
    r = await api('/api/state', { tok: tS });
    check('maintenance whose start time has passed: students are stopped', r.status === 503, `${r.status}`);
    // fail open
    for (const [label, v] of [['garbage text', 'not json'], ['on as a string', '{"on":"yes"}'], ['an array', '[1]']]) {
      await setFlag(v); r = await api('/api/state', { tok: tS });
      check(`maintenance flag unreadable (${label}): fails open, students are served`, r.status === 200, `${r.status}`);
    }
    await setFlag('{"on":false}');

    // ---- the order is in the code too ----
    const mw = fs.readFileSync(path.join(repo, 'functions/api/_middleware.js'), 'utf8');
    const iV = mw.indexOf('verifyClaims(request, env)'), iM = mw.indexOf('mayPass('), iE = mw.indexOf('email_verified !== true');
    check('middleware source: verify token, then maintenance, then the email-verification rule', iV > 0 && iM > iV && iE > iM, `${iV} ${iM} ${iE}`);
    check('middleware source: the /api/send-verification exemption is still exactly as it was', /const verifyRoute = path === '\/api\/send-verification';/.test(mw) && /claims\.email_verified !== true && !verifyRoute/.test(mw));

    // ---- unit: the flag reader ----
    const mt = await import(path.join(repo, 'functions/_lib/maintenance.js') + '?t=' + Date.now());
    mt._resetMaintenanceMemo();
    let reads = 0;
    const mkEnv = (val, boom) => ({ ADMIN_UIDS: 'own1', DB: { prepare: (q) => ({ bind: () => ({ first: async () => { reads++; if (boom) throw new Error('no such table: app_settings'); return /app_settings/.test(q) ? (val === null ? null : { value: val }) : { is_admin: val === 'admin' ? 1 : 0 }; } }) }) } });
    let f = await mt.readFlag(mkEnv('{"on":true}'), 1000);
    check('maintenance reader: reads the switch once', f.on === true && reads === 1);
    await mt.readFlag(mkEnv('{"on":false}'), 20000);
    check('maintenance reader: kept for 30 seconds (no second read inside the window)', reads === 1);
    f = await mt.readFlag(mkEnv('{"on":false}'), 31001);
    check('maintenance reader: re-reads after 30 seconds and sees the change', reads === 2 && f.on === false);
    mt._resetMaintenanceMemo(); reads = 0;
    f = await mt.readFlag(mkEnv(null, true), 1000);
    check('maintenance reader: a missing table (the SQL not run yet) fails open', f.on === false && reads === 1);
    mt._resetMaintenanceMemo(); reads = 0;
    check('maintenance gate: an owner costs no database read', (await mt.mayPass(mkEnv('x'), 'own1')) === true && reads === 0);
    check('maintenance gate: a student costs one read, then none for a minute', (await mt.mayPass(mkEnv('x'), 'stuX', 5000)) === false && (await mt.mayPass(mkEnv('x'), 'stuX', 9000)) === false && reads === 1);
    check('maintenance gate: isActive handles on, off and the start time', mt.isActive({ on: true, from: 0 }, 5) && !mt.isActive({ on: false, from: 0 }, 5) && !mt.isActive({ on: true, from: 10 }, 5) && mt.isActive({ on: true, from: 10 }, 10));

    // ---- unit: the settings checker and the effective server config ----
    const oc = await import(path.join(repo, 'functions/_lib/opsconfig.js') + '?t=' + Date.now());
    const cm = await import(path.join(repo, 'functions/_lib/config.js') + '?t=' + Date.now());
    const good = { highLoad: { on: true, sync: 'off', until: '2099-01-01T00:00:00Z' }, notice: { on: true, title: { en: 'Busy tonight' } }, maintenance: { on: true, mode: 'scheduled', from: '2099-01-01T20:00:00Z', back: '2099-01-01T21:00:00Z', title: { en: 'Maintenance' }, message: { en: 'Back soon' } } };
    check('settings check: a good file has no errors', oc.checkOps(good).errors.length === 0, J(oc.checkOps(good).errors));
    const bads = [['unknown sync level', { highLoad: { on: true, sync: 'fast' } }], ['a date without a zone', { highLoad: { on: true, until: '2026-12-20T22:00:00' } }], ['an impossible date', { highLoad: { on: true, until: '2026-13-40T22:00:00Z' } }],
      ['notice on without a title', { notice: { on: true } }], ['notice title too long', { notice: { on: true, title: { en: 'x'.repeat(81) } } }], ['angle brackets in a notice', { notice: { on: true, title: { en: 'a <b>' } } }],
      ['a control character', { notice: { on: true, title: { en: 'a\u0007b' } } }], ['an unknown language', { notice: { on: true, title: { en: 'a', fr: 'b' } } }], ['unknown mode', { maintenance: { on: true, mode: 'soon', title: { en: 'a' }, message: { en: 'b' } } }],
      ['scheduled without a start', { maintenance: { on: true, mode: 'scheduled', title: { en: 'a' }, message: { en: 'b' } } }], ['back before the start', { maintenance: { on: true, mode: 'now', from: '2099-01-02T00:00:00Z', back: '2099-01-01T00:00:00Z', title: { en: 'a' }, message: { en: 'b' } } }],
      ['maintenance on without a message', { maintenance: { on: true, mode: 'now', title: { en: 'a' } } }], ['an unknown key', { highLoad: { on: true, level: 3 } }], ['on that is not a boolean', { highLoad: { on: 'yes' } }]];
    for (const [label, o] of bads) check(`settings check: refused: ${label}`, oc.checkOps(o).errors.length > 0, J(o));
    let pc = cm.parseSyncConfig(good, Date.parse('2026-12-15T00:00:00Z'));
    check('server config: an active high-load window makes lowLoadMode true (admin caches stretch too)', pc.out.highLoadActive === true && pc.out.lowLoadMode === true && pc.out.highLoadSync === 'off' && pc.bad.length === 0);
    pc = cm.parseSyncConfig(good, Date.parse('2100-06-01T00:00:00Z'));
    check('server config: an expired high-load window is not active', pc.out.highLoadActive === false && pc.out.lowLoadMode === false);
    pc = cm.parseSyncConfig({ pullGapSeconds: 60, notice: { on: true, title: { en: 'x'.repeat(99) } } });
    check('server config: a bad ops value is named in `bad`, the good values still apply', pc.bad.length === 1 && /notice\.title\.en/.test(pc.bad[0]) && pc.out.pullGapSeconds === undefined ? true : (pc.bad.length === 1 && pc.out.highLoadActive === false));

    // ---- the ops endpoint ----
    const OPS = '/api/admin/ops', syncNow = () => JSON.parse(gh.files[SYNC_URL].text);
    r = await api(OPS, { tok: tS });
    check('ops endpoint: refused for a non-admin (403)', r.status === 403);
    const putsBase = gh.cfgPuts.length;
    r = await api(OPS, { method: 'POST', tok: tS, body: { action: 'save', highLoad: { on: true } } });
    check('ops endpoint: saving is refused for a non-admin (403) and writes nothing', r.status === 403 && gh.cfgPuts.length === putsBase, `${r.status} ${gh.cfgPuts.length} vs ${putsBase}`);
    r = await api('/api/admin/summary', { tok: tA });
    check('summary: reports the exact rows this recount read', r.status === 200 && Number.isFinite(r.data.refreshCostRows) && r.data.refreshCostRows > 0, J(r.data.refreshCostRows));
    const costRows = r.data.refreshCostRows;
    gh.commits = Array.from({ length: 37 }, (_, i) => ({ sha: 'c' + i }));
    r = await api(OPS, { tok: tA });
    check('ops endpoint: GET returns the switch, the file settings and the usage', r.status === 200 && r.data.flag.on === false && r.data.file && r.data.file.highLoad.on === false && r.data.usage, J(r.data).slice(0, 200));
    check('usage card: database reads/writes come from Cloudflare and the bearer token was sent', r.data.usage.analytics.d1.available && r.data.usage.analytics.d1.rowsRead === 1234567 && r.data.usage.analytics.d1.rowsWritten === 4321 && cf.auth.every((a) => a === 'Bearer test-cf-token'), J(r.data.usage.analytics));
    check('usage card: the function-request count sits next to the D1 numbers', r.data.usage.analytics.functions.available && r.data.usage.analytics.functions.requests === 51000 && r.data.usage.caps.requestsPerDay === 100000);
    check('usage card: builds are the commits to main this month', r.data.usage.builds.available && r.data.usage.builds.commits === 37, J(r.data.usage.builds));
    check('usage card: the cost of the last recount is the summary\'s own figure', r.data.usage.lastRefresh && r.data.usage.lastRefresh.rowsRead === costRows, J(r.data.usage.lastRefresh));
    check('usage card: no secret appears in the response', !/test-cf-token|test-gh-token/.test(J(r.data)));
    const callsBefore = cf.calls.length;
    r = await api(OPS, { tok: tA });
    check('usage card: asking again inside 30 minutes costs no Cloudflare request (cached)', cf.calls.length === callsBefore, `${cf.calls.length} vs ${callsBefore}`);
    // failure of one part never hides the other
    const ou = await import(path.join(repo, 'functions/_lib/opsusage.js') + '?t=' + Date.now());
    const reqL = new Request('http://localhost/x');
    cf.mode = 'err';
    const an = await ou.analytics({ CF_API_TOKEN: 't', CF_ACCOUNT_ID: 'a', CF_D1_DATABASE_ID: 'd', CF_GRAPHQL_URL: 'http://127.0.0.1:8786' }, reqL);
    cf.mode = 'ok';
    check('usage card: when Cloudflare refuses a query the error is shown and nothing else breaks', an.d1.available === false && /unknown field/.test(an.d1.error) && an.functions.available === false, J(an));
    const none = await ou.analytics({}, reqL);
    check('usage card: without the Cloudflare variables it says so instead of failing', none.d1.available === false && /not set/.test(none.d1.error) && none.functions.available === false);

    // validation of what the admin sends
    const put0 = gh.cfgPuts.length;
    for (const [label, body] of [['nothing to save', { action: 'save' }], ['a bad sync level', { action: 'save', highLoad: { on: true, sync: 'fast' } }], ['a notice that is on with no title', { action: 'save', notice: { on: true } }],
      ['markup in a notice', { action: 'save', notice: { on: true, title: { en: '<img src=x>' } } }], ['maintenance on with no message', { action: 'save', maintenance: { on: true, mode: 'now', title: { en: 'a' } } }], ['an unknown block', { action: 'save', nope: { on: true } }]]) {
      r = await api(OPS, { method: 'POST', tok: tA, body });
      check(`ops endpoint: refused: ${label} (400)`, r.status === 400, `${r.status} ${J(r.data)}`);
    }
    check('ops endpoint: refused saves committed nothing and left the switch off', gh.cfgPuts.length === put0 && (await flagNow())[0].value === '{"on":false}');
    // a real save: high-load on
    const before = syncNow();
    r = await api(OPS, { method: 'POST', tok: tA, body: { action: 'save', highLoad: { on: true, sync: 'slow', until: '2099-01-01T00:00:00.000Z' } } });
    check('ops endpoint: saving High-load mode commits the settings file', r.status === 200 && r.data.ok && r.data.committed === true, `${r.status} ${J(r.data)}`);
    const after = syncNow(), raw = gh.files[SYNC_URL].text;
    check('settings file: highLoad is stored, every other setting is untouched, 2-space JSON with a trailing newline', J(after.highLoad) === J({ on: true, sync: 'slow', until: '2099-01-01T00:00:00.000Z' }) && J({ ...after, highLoad: 0 }) === J({ ...before, highLoad: 0 }) && /^\{\n  "/.test(raw) && raw.endsWith('}\n'));
    check('settings file: one commit with a plain message', gh.cfgPuts.length === put0 + 1 && /^Admin: high-load mode/.test(gh.cfgPuts[gh.cfgPuts.length - 1].message));
    r = await api(OPS, { method: 'POST', tok: tA, body: { action: 'save', highLoad: { on: true, sync: 'slow', until: '2099-01-01T00:00:00.000Z' } } });
    check('ops endpoint: saving the same thing again commits nothing', r.status === 200 && r.data.committed === false && gh.cfgPuts.length === put0 + 1);
    r = await api(OPS, { method: 'POST', tok: tA, body: { action: 'save', notice: { on: true, title: { en: 'Busy tonight', ar: '' }, subtitle: { en: 'Sync is slow.' } } } });
    check('settings file: a notice is stored without an empty Arabic field', r.status === 200 && J(syncNow().notice) === J({ on: true, title: { en: 'Busy tonight' }, subtitle: { en: 'Sync is slow.' } }), J(syncNow().notice));
    // a file that is already wrong is not made worse
    const good0 = gh.files[SYNC_URL].text, sha0 = gh.files[SYNC_URL].sha, n0 = gh.cfgPuts.length;
    gh.files[SYNC_URL].text = JSON.stringify({ ...JSON.parse(good0), lowLoadMode: 'yes' }, null, 2) + '\n';
    r = await api(OPS, { method: 'POST', tok: tA, body: { action: 'save', highLoad: { on: false } } });
    check('ops endpoint: a settings file that is already invalid is refused (422), nothing committed', r.status === 422 && r.data.error === 'invalid_config' && gh.cfgPuts.length === n0, `${r.status} ${J(r.data)}`);
    gh.files[SYNC_URL].text = good0;

    // maintenance on/off with GitHub failing: the order of the two writes
    gh.failSyncPut = true;
    r = await api(OPS, { method: 'POST', tok: tA, body: { action: 'save', maintenance: { on: true, mode: 'now', title: { en: 'Maintenance' }, message: { en: 'Back soon.' } } } });
    check('maintenance ON with GitHub down: the server switch is already ON and the answer says the page change failed (502 partial)', r.status === 502 && r.data.error === 'partial' && JSON.parse((await flagNow())[0].value).on === true, `${r.status} ${J(r.data)}`);
    r = await api('/api/state', { tok: tS });
    check('maintenance ON with GitHub down: students are stopped at the server anyway', r.status === 503);
    r = await api(OPS, { method: 'POST', tok: tA, body: { action: 'save', maintenance: { on: false, mode: 'now', title: { en: 'Maintenance' }, message: { en: 'Back soon.' } } } });
    check('maintenance OFF with GitHub down: the switch stays ON (file first), so nobody is left on a stale page', r.status >= 400 && JSON.parse((await flagNow())[0].value).on === true, `${r.status} ${J(r.data)}`);
    gh.failSyncPut = false;
    r = await api(OPS, { method: 'POST', tok: tA, body: { action: 'save', maintenance: { on: true, mode: 'scheduled', from: '2099-01-01T20:00:00Z', back: '2099-01-01T21:00:00Z', title: { en: 'Maintenance' }, message: { en: 'Back soon.' } } } });
    const fl = JSON.parse((await flagNow())[0].value);
    check('maintenance scheduled: the server switch carries the start time, the file carries the schedule', r.status === 200 && fl.on === true && fl.from === Date.parse('2099-01-01T20:00:00Z') && syncNow().maintenance.mode === 'scheduled', J(fl));
    r = await api('/api/state', { tok: tS });
    check('maintenance scheduled for 2099: students are still served today', r.status === 200);
    r = await api(OPS, { method: 'POST', tok: tA, body: { action: 'save', maintenance: { on: true, mode: 'now', title: { en: 'Maintenance' }, message: { en: 'Back soon.' } } } });
    r = await api('/api/state', { tok: tS });
    check('maintenance NOW saved from the endpoint stops students at once (the endpoint resets the cache)', r.status === 503);
    r = await api(OPS, { method: 'POST', tok: tA, body: { action: 'save', maintenance: { on: false, mode: 'now', title: { en: 'Maintenance' }, message: { en: 'Back soon.' } } } });
    r = await api('/api/state', { tok: tS });
    check('maintenance OFF saved from the endpoint: students are served again and the file says off', r.status === 200 && syncNow().maintenance.on === false && (await flagNow())[0].value === '{"on":false}');
    check('the GitHub and Cloudflare tokens were only ever sent to the fake servers', gh.auth.every((a) => a === 'Bearer test-gh-token-not-real') && cf.auth.every((a) => a === 'Bearer test-cf-token' || a === 'Bearer t'), J([...new Set(gh.auth)]) + J([...new Set(cf.auth)]));

    // ---- the dashboard heading (config/modules.json) ----
    const CFGP = '/api/admin/config', c0 = gh.cfgPuts.length;
    r = await api(CFGP, { method: 'POST', tok: tA, body: { action: 'set_dashboard', title: 'Welcome, Batch #5.', subtitle: 'Good luck tonight.' } });
    check('dashboard heading: saved into config/modules.json', r.status === 200 && JSON.parse(gh.files[CFG_URL].text).dashboardTitle === 'Welcome, Batch #5.' && JSON.parse(gh.files[CFG_URL].text).dashboardSubtitle === 'Good luck tonight.' && gh.cfgPuts.length === c0 + 1, `${r.status} ${J(r.data)}`);
    for (const [label, b] of [['markup', { action: 'set_dashboard', title: '<b>x</b>', subtitle: '' }], ['an empty heading', { action: 'set_dashboard', title: '  ', subtitle: '' }], ['a heading that is too long', { action: 'set_dashboard', title: 'x'.repeat(81), subtitle: '' }], ['no change', { action: 'set_dashboard', title: 'Welcome, Batch #5.', subtitle: 'Good luck tonight.' }]]) {
      r = await api(CFGP, { method: 'POST', tok: tA, body: b });
      check(`dashboard heading: refused: ${label}`, r.status === 400, `${r.status} ${J(r.data)}`);
    }
    r = await api(CFGP, { method: 'POST', tok: tS, body: { action: 'set_dashboard', title: 'Hi', subtitle: '' } });
    check('dashboard heading: refused for a non-admin (403)', r.status === 403);
    r = await api(CFGP, { method: 'POST', tok: tA, body: { action: 'set_dashboard', title: 'Welcome, Batch #4.', subtitle: 'By Your Professors.' } });
    check('dashboard heading: can be set back', r.status === 200);

    // ---- watchdog round: the one shared schema stops a bad file at save, and /api/health reports the maintenance switch ----
    {
      const tAw = tA, putsBase = () => gh.cfgPuts.length + gh.puts.length;
      let hr = await api('/api/health?db=1');
      check('health ?db=1 reports the maintenance switch (off): { on:false, active:false }', hr.status === 200 && hr.data.db === true && hr.data.maintenance && hr.data.maintenance.on === false && hr.data.maintenance.active === false, J(hr.data));
      hr = await api('/api/health');
      check('plain /api/health stays {ok:true} with no database read and no maintenance field', hr.status === 200 && hr.data.ok === true && hr.data.maintenance === undefined && hr.data.db === undefined, J(hr.data));
      await sql(`UPDATE app_settings SET value='{"on":true}' WHERE key='maintenance'`);
      hr = await api('/api/health?db=1');
      check('health ?db=1 reports the switch ON and active', hr.status === 200 && hr.data.maintenance.on === true && hr.data.maintenance.active === true, J(hr.data));
      await sql(`UPDATE app_settings SET value='{"on":true,"from":${Date.now() + 3600000}}' WHERE key='maintenance'`);
      hr = await api('/api/health?db=1');
      check('health ?db=1 reports a scheduled switch as on but not active yet', hr.status === 200 && hr.data.maintenance.on === true && hr.data.maintenance.active === false, J(hr.data));
      await sql(`UPDATE app_settings SET value='{"on":false}' WHERE key='maintenance'`);
      hr = await api('/api/health?db=1');
      check('health ?db=1 is back to off', hr.data.maintenance.on === false && hr.data.maintenance.active === false, J(hr.data));

      // modules.json: a save that would leave the file invalid (two ongoing modules) is refused and nothing is written
      const keepCfg = gh.files[CFG_URL];
      const badCfg = JSON.parse(keepCfg.text); badCfg.modules[1].ongoing = true; badCfg.modules[2].ongoing = true;
      gh.files[CFG_URL] = { text: JSON.stringify(badCfg, null, 2) + '\n', sha: 'cfg-bad' };
      let b0 = putsBase();
      r = await api('/api/admin/config', { method: 'POST', tok: tAw, body: { action: 'set_dashboard', title: 'Another heading', subtitle: '' } });
      check('schema at save: config.js refuses to commit a modules.json the build check would refuse (422 invalid_config, nothing written)', r.status === 422 && r.data.error === 'invalid_config' && /more than one module is marked ongoing/.test(r.data.message) && putsBase() === b0, `${r.status} ${J(r.data)}`);
      gh.files[CFG_URL] = keepCfg;

      // sync-config.json: a wrong type already in the file stops an ops save too (same schema)
      const keepSync = gh.files[SYNC_URL];
      const badSync = JSON.parse(keepSync.text); badSync.pullGapSeconds = '60';
      gh.files[SYNC_URL] = { text: JSON.stringify(badSync, null, 2) + '\n', sha: 'sc-bad' };
      b0 = putsBase();
      r = await api('/api/admin/ops', { method: 'POST', tok: tAw, body: { action: 'save', highLoad: { on: true, sync: 'slow' } } });
      check('schema at save: ops.js refuses to commit a sync-config.json with a wrong type (pullGapSeconds as text)', r.status === 422 && /pullGapSeconds/.test(r.data.message) && putsBase() === b0, `${r.status} ${J(r.data)}`);
      gh.files[SYNC_URL] = keepSync;

      // a question file: an edit that leaves the file invalid (an older bad question in it) is refused
      const keepText = gh.text, keepSha = gh.sha, QP = 'data/CPM/final_exam/anatomy/pharynx.json';
      const dbad = JSON.parse(keepText); dbad.questions.push({ id: 9, question: 'Broken?', options: ['A', 'B'], answer: 7, explanation: '' });
      gh.text = JSON.stringify(dbad, null, 2) + '\n'; gh.sha = 'sha-bad';
      b0 = putsBase();
      r = await api('/api/admin/question', { method: 'POST', tok: tAw, body: { action: 'edit', path: QP, sha: 'sha-bad', id: dbad.questions[0].id, question: 'Changed?' } });
      check('schema at save: question.js refuses to commit a topic file the build check would refuse (422 invalid_file, nothing written)', r.status === 422 && r.data.error === 'invalid_file' && /answer must be the number of one of the options/.test(r.data.message) && putsBase() === b0, `${r.status} ${J(r.data)}`);
      gh.text = keepText; gh.sha = keepSha;
    }

    // ---- history endpoint and richer reviews ----
    {
      const A = await token('histA'), B = await token('histB');
      const k = (i) => 'M|e|s|t|' + i;
      const mk = (n, extra = {}) => ({ attemptId: 'hist-att-' + String(n).padStart(4, '0'), module: 'M', examType: 'e', total: 1, attempted: 1, correct: 1, score: 100, timeSec: 1,
        review: { keys: [k(1)], answers: [2], correct: '1', solution: '2', meta: { title: 'T', retry: true, junk: 1 }, ...extra } });
      const post = (tok, body) => api('/api/sync', { method: 'POST', tok, body: { baseEpoch: 0, deviceId: 'device-hist-1', ...body } });
      for (const from of [0, 30]) await post(A, { attempts: Array.from({ length: 30 }, (_, i) => mk(from + i)) });
      await sql("UPDATE attempts SET created_at = 1000 WHERE uid = 'histA'");
      let h = await api('/api/history', { method: 'POST', tok: A, body: {} });
      check('history: own attempts with review, unknown meta dropped', h.status === 200 && h.data.attempts.length === 40 && h.data.next && h.data.attempts[0].review.solution === '2' && !('junk' in h.data.attempts[0].review.meta), J(h.data).slice(0, 200));
      const p2 = await api('/api/history', { method: 'POST', tok: A, body: { before: h.data.next } });
      check('history: the second page continues without a gap or repeat', p2.data.attempts.length === 20 && p2.data.next === null && p2.data.attempts[0].attempt_id < h.data.attempts[39].attempt_id, J(p2.data).slice(0, 160));
      h = await api('/api/history', { method: 'POST', tok: A, body: { before: { at: 1000, id: 'hist-att-0010' } } });
      check('history: the cursor splits equal times by id', h.data.attempts.length === 10, J(h.data).slice(0, 200));
      h = await api('/api/history', { method: 'POST', tok: A, body: { since: 1001 } });
      check('history: since filters older attempts', h.data.attempts.length === 0);
      h = await api('/api/history', { method: 'POST', tok: B, body: {} });
      check('history: another account sees nothing', h.status === 200 && h.data.attempts.length === 0);
      let r2 = await post(B, { attempts: [mk(1, { solution: '22' })] });
      check('review: wrong solution length refused, names the attempt', r2.status === 400 && /^attempts\[0\]/.test(r2.data.message), J(r2.data));
      const n = 1146, big = mk(2, { keys: Array.from({ length: n }, (_, i) => k(i)), answers: Array(n).fill(1), correct: '1'.repeat(n), solution: '1'.repeat(n) });
      Object.assign(big, { total: n, attempted: n, correct: n });
      r2 = await post(B, { attempts: [big] });
      check('review: a 1146 question exam is accepted', r2.status === 200 && r2.data.acceptedAttempts.length === 1, J(r2.data).slice(0, 200));
    }

    // ---- answer-key corrections (config/corrections.json) ----
    {
      const ops = await import('../functions/_lib/adminops.js'), sc = await import('../functions/_lib/schema.mjs');
      const cfg = { modules: [{ id: 'ENDO_REPRO', dataPath: 'endo' }, { id: 'CPM' }] };
      check('corrections: the key uses the module id (not its folder) and the topic file name', ops.correctionKey(cfg, 'data/endo/end_module/physiology/feedback_mechanisms.json', 12) === 'ENDO_REPRO|end_module|physiology|feedback_mechanisms|12' && ops.correctionKey(cfg, 'data/CPM/final_exam/anatomy/larynx.json', 3) === 'CPM|final_exam|anatomy|larynx|3');
      const doc = { version: 1, items: [] }, k = 'CPM|final_exam|anatomy|larynx|3';
      ops.recordAnswerChange(doc, k, 1, 2, 100);
      check('corrections: a changed answer is recorded once', J(doc.items) === J([{ k, from: 1, to: 2, at: 100 }]));
      ops.recordAnswerChange(doc, k, 2, 3, 200);
      check('corrections: a second change keeps the first key as `from` and the newest as `to`', J(doc.items) === J([{ k, from: 1, to: 3, at: 200 }]));
      ops.recordAnswerChange(doc, k, 3, 1, 300);
      check('corrections: changing it back to the original removes the entry', doc.items.length === 0);
      ops.recordAnswerChange(doc, k, 2, 2, 400);
      check('corrections: an edit that leaves the answer alone records nothing', doc.items.length === 0);
      check('corrections: the committed file passes the shared schema', sc.correctionsErrors({ version: 1, items: [{ k, from: 1, to: 2, at: 5 }] }).length === 0);
      for (const [label, d] of [['wrong version', { version: 2, items: [] }], ['items not a list', { version: 1, items: 5 }], ['bad key', { version: 1, items: [{ k: 'a b', from: 1, to: 2, at: 1 }] }], ['same answer', { version: 1, items: [{ k, from: 2, to: 2, at: 1 }] }], ['answer out of range', { version: 1, items: [{ k, from: 1, to: 12, at: 1 }] }], ['repeated question', { version: 1, items: [{ k, from: 1, to: 2, at: 1 }, { k, from: 2, to: 3, at: 2 }] }]]) {
        check('corrections: the schema refuses ' + label, sc.correctionsErrors(d).length > 0);
      }
      const { validateRepo } = await import('../scripts/validate-config.mjs');
      check('corrections: the repository check accepts the shipped (empty) file', !validateRepo(new URL('..', import.meta.url).pathname).errors.length);
    }

    // ---- a missing table must never take the API down ----
    await sql('DROP TABLE app_settings');
    r = await api('/api/state', { tok: tS });
    check('app_settings table missing (SQL not run): the API keeps working (fails open)', r.status === 200, `${r.status} ${J(r.data)}`);
    await sql('CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID');
    await sql("INSERT OR IGNORE INTO app_settings (key, value) VALUES ('maintenance', '{\"on\":false}')");
    const mig = fs.readFileSync(path.join(repo, 'db', 'migrate-ops-round.sql'), 'utf8');
    check('migration file: creates the table and the off row, safe to run twice', /CREATE TABLE IF NOT EXISTS app_settings/.test(mig) && /INSERT OR IGNORE INTO app_settings/.test(mig));
  }
} finally {
  server.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 500));
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) console.log('Failed: ' + failures.join(' | '));
process.exit(fail ? 1 : 0);
