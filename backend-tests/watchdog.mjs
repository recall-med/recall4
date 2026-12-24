// Watchdog round tests (no wrangler, no browser, a few seconds): scripts/validate-config.mjs on every kind of bad file, the shared schema,
// and a dry run of scripts/watchdog.mjs against fixtures. Run: node watchdog.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.resolve(here, '..');
const VALIDATE = path.join(repo, 'scripts/validate-config.mjs');
const W = await import(pathToFileURL(path.join(repo, 'scripts/watchdog.mjs')).href);
const S = await import(pathToFileURL(path.join(repo, 'functions/_lib/schema.mjs')).href);
let pass = 0, fail = 0;
const check = (name, ok, detail = '') => { if (ok) { pass++; console.log('PASS ' + name); } else { fail++; console.log('FAIL ' + name + (detail ? ' -> ' + String(detail).slice(0, 400) : '')); } };
const read = (f) => fs.readFileSync(path.join(repo, f), 'utf8');
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-'));
let n = 0;

// ---------- a throw-away copy of config/ and data/, changed by `edit`, then checked by the real script ----------
function tree(edit) {
  const d = path.join(tmpRoot, 't' + (++n));
  fs.cpSync(path.join(repo, 'config'), path.join(d, 'config'), { recursive: true });
  fs.cpSync(path.join(repo, 'data'), path.join(d, 'data'), { recursive: true });
  const api = {
    dir: d,
    json: (f, fn) => { const p = path.join(d, f), j = JSON.parse(fs.readFileSync(p, 'utf8')); fn(j); fs.writeFileSync(p, JSON.stringify(j, null, 2) + '\n'); },
    raw: (f, fn) => { const p = path.join(d, f); fs.writeFileSync(p, fn(fs.readFileSync(p, 'utf8'))); },
  };
  if (edit) edit(api);
  return api;
}
const vc = (t) => { const r = spawnSync(process.execPath, [VALIDATE, '--root', t.dir], { encoding: 'utf8' }); return { code: r.status, out: (r.stdout || '') + (r.stderr || '') }; };
const QF = 'data/CPM/final_exam/anatomy/pharynx.json';

// ---------- 1. the real repository passes ----------
{
  const r = spawnSync(process.execPath, [VALIDATE], { encoding: 'utf8' });
  check('validate-config: the real repository passes (exit 0)', r.status === 0 && /OK\. \d+ config file\(s\) and \d+ question file\(s\)/.test(r.stdout), r.stdout + r.stderr);
  check('validate-config: the real repository has no warnings either', !/Warnings/.test(r.stdout), r.stdout);
}

// ---------- 2. every kind of bad file fails with a plain message naming the file ----------
const bad = (name, edit, file, re) => {
  const r = vc(tree(edit));
  check('validate-config rejects ' + name, r.code === 1 && r.out.includes(file) && re.test(r.out), 'exit ' + r.code + ' ' + r.out.slice(0, 500));
};
bad('a truncated sync-config.json', (t) => t.raw('config/sync-config.json', (s) => s.slice(0, s.length >> 1)), 'config/sync-config.json', /not valid JSON/);
bad('a truncated modules.json', (t) => t.raw('config/modules.json', (s) => s.slice(0, 400)), 'config/modules.json', /not valid JSON/);
bad('a truncated question file', (t) => t.raw(QF, (s) => s.slice(0, 300)), QF, /not valid JSON/);
bad('an empty file', (t) => t.raw('config/sync-config.json', () => ''), 'config/sync-config.json', /not valid JSON/);
bad('a missing config file', (t) => fs.rmSync(path.join(t.dir, 'config/sync-config.json')), 'config/sync-config.json', /is missing/);
bad('wrong types: highLoad.on as text', (t) => t.json('config/sync-config.json', (j) => { j.highLoad = { on: 'yes', sync: 'slow' }; }), 'config/sync-config.json', /highLoad\.on must be true or false/);
bad('wrong types: pullGapSeconds as text', (t) => t.json('config/sync-config.json', (j) => { j.pullGapSeconds = '60'; }), 'config/sync-config.json', /pullGapSeconds/);
bad('wrong types: cloudEnabled as text', (t) => t.json('config/sync-config.json', (j) => { j.cloudEnabled = 'false'; }), 'config/sync-config.json', /cloudEnabled/);
bad('wrong types: the whole file is a list', (t) => t.raw('config/sync-config.json', () => '[]'), 'config/sync-config.json', /not a JSON object|not an object/);
bad('an unknown maintenance mode', (t) => t.json('config/sync-config.json', (j) => { j.maintenance = { on: true, mode: 'tonight', title: { en: 'T' }, message: { en: 'M' } }; }), 'config/sync-config.json', /maintenance\.mode must be "scheduled" or "now"/);
bad('an unknown high-load level', (t) => t.json('config/sync-config.json', (j) => { j.highLoad = { on: true, sync: 'half' }; }), 'config/sync-config.json', /highLoad\.sync/);
bad('maintenance on with no message', (t) => t.json('config/sync-config.json', (j) => { j.maintenance = { on: true, mode: 'now', title: { en: 'Down' } }; }), 'config/sync-config.json', /maintenance\.message\.en is required/);
bad('maintenance on with no title', (t) => t.json('config/sync-config.json', (j) => { j.maintenance = { on: true, mode: 'now', message: { en: 'Soon' } }; }), 'config/sync-config.json', /maintenance\.title\.en is required/);
bad('a notice that is on with no title', (t) => t.json('config/sync-config.json', (j) => { j.notice = { on: true }; }), 'config/sync-config.json', /notice\.title\.en is required/);
bad('a bad date in notice.until', (t) => t.json('config/sync-config.json', (j) => { j.notice = { on: false, until: 'tomorrow' }; }), 'config/sync-config.json', /notice\.until must be a date/);
bad('an impossible date in maintenance.from', (t) => t.json('config/sync-config.json', (j) => { j.maintenance = { on: true, mode: 'scheduled', from: '2026-13-45T00:00:00Z', title: { en: 'T' }, message: { en: 'M' } }; }), 'config/sync-config.json', /maintenance\.from must be a date/);
bad('scheduled maintenance with no start', (t) => t.json('config/sync-config.json', (j) => { j.maintenance = { on: true, mode: 'scheduled', title: { en: 'T' }, message: { en: 'M' } }; }), 'config/sync-config.json', /maintenance\.from is required/);
bad('maintenance that ends before it starts', (t) => t.json('config/sync-config.json', (j) => { j.maintenance = { on: false, mode: 'scheduled', from: '2026-12-20T22:00:00Z', back: '2026-12-20T21:00:00Z' }; }), 'config/sync-config.json', /back must be later/);
bad('markup in a notice title', (t) => t.json('config/sync-config.json', (j) => { j.notice = { on: true, title: { en: '<b>x</b>' } }; }), 'config/sync-config.json', /cannot contain < or >/);
bad('an unknown setting inside an ops block', (t) => t.json('config/sync-config.json', (j) => { j.notice = { on: false, colour: 'red' }; }), 'config/sync-config.json', /notice\.colour is not a known setting/);
bad('modules.json: dashboardTitle that is not text', (t) => t.json('config/modules.json', (j) => { j.dashboardTitle = 5; }), 'config/modules.json', /dashboardTitle must be text/);
bad('modules.json: a dashboard heading that is too long', (t) => t.json('config/modules.json', (j) => { j.dashboardTitle = 'x'.repeat(81); }), 'config/modules.json', /dashboardTitle is too long/);
bad('modules.json: two ongoing modules', (t) => t.json('config/modules.json', (j) => { j.modules[0].ongoing = true; j.modules[1].ongoing = true; }), 'config/modules.json', /more than one module is marked ongoing/);
bad('modules.json: a topic id used twice in one list', (t) => t.json('config/modules.json', (j) => { const l = j.modules[0].subSubjects.final_exam.anatomy; l.push({ ...l[0] }); }), 'config/modules.json', /is used twice in this list/);
bad('modules.json: an unknown subject', (t) => t.json('config/modules.json', (j) => { j.modules[0].subSubjects.final_exam.cooking = []; }), 'config/modules.json', /cooking is not a known subject/);
bad('modules.json: an unknown exam type', (t) => t.json('config/modules.json', (j) => { j.modules[0].subSubjects.surprise_exam = {}; }), 'config/modules.json', /surprise_exam is not a known exam type/);
bad('modules.json: a topic without a label', (t) => t.json('config/modules.json', (j) => { delete j.modules[0].subSubjects.final_exam.anatomy[0].label; }), 'config/modules.json', /label must be text/);
bad('modules.json: a topic with hidden as text', (t) => t.json('config/modules.json', (j) => { j.modules[0].subSubjects.final_exam.anatomy[0].hidden = 'true'; }), 'config/modules.json', /hidden must be true or false/);
bad('modules.json: a topic id that cannot be a file name', (t) => t.json('config/modules.json', (j) => { j.modules[0].subSubjects.final_exam.anatomy[0].id = '../x'; }), 'config/modules.json', /id must be letters, digits/);
bad('modules.json: a redline link that is not https', (t) => t.json('config/modules.json', (j) => { j.modules[0].redlineLinks = { final_exam: 'javascript:alert(1)' }; }), 'config/modules.json', /redlineLinks\.final_exam/);
bad('a visible topic whose question file is missing', (t) => fs.rmSync(path.join(t.dir, QF)), QF, /does not exist/);
bad('a question whose answer points outside the options', (t) => t.json(QF, (j) => { j.questions[0].answer = 9; }), QF, /answer must be the number of one of the options/);
bad('a question with one option only', (t) => t.json(QF, (j) => { j.questions[0].options = ['only']; }), QF, /options needs 2 to 8 entries/);
bad('a question with an empty option', (t) => t.json(QF, (j) => { j.questions[0].options[1] = '  '; }), QF, /every option must be text/);
bad('a question with an empty text', (t) => t.json(QF, (j) => { j.questions[0].question = ''; }), QF, /question must be text/);
bad('a question id used twice', (t) => t.json(QF, (j) => { j.questions[1].id = j.questions[0].id; }), QF, /id is used twice/);
bad('a question whose id is text', (t) => t.json(QF, (j) => { j.questions[0].id = '1'; }), QF, /id must be a whole number/);
bad('a question whose explanation is not text', (t) => t.json(QF, (j) => { j.questions[0].explanation = 7; }), QF, /explanation must be text/);
bad('a question file with no questions list', (t) => t.raw(QF, () => '{"meta":{}}'), QF, /no "questions" list/);
bad('a question file whose nextId is text', (t) => t.json(QF, (j) => { j.nextId = 'x'; }), QF, /nextId must be a whole number/);
{
  const r = vc(tree((t) => t.json('config/sync-config.json', (j) => { j.pullGapSeconds = 'x'; j.cloudEnabled = 1; })));
  check('a failing check lists every problem, not only the first', /pullGapSeconds/.test(r.out) && /cloudEnabled/.test(r.out) && /2 problems found/.test(r.out), r.out);
  check('a failing build says plainly that the previous deployment stays live and names the escape hatch', /previous deployment stays live/.test(r.out) && /clearing the Build command/.test(r.out) && /BACKEND_GUIDE 5o/.test(r.out), r.out);
}

// ---------- 3. things that must NOT fail the build ----------
const ok = (name, edit, re) => { const r = vc(tree(edit)); check('validate-config accepts ' + name, r.code === 0 && (!re || re.test(r.out)), 'exit ' + r.code + ' ' + r.out.slice(0, 400)); };
ok('a count in meta that is out of date (a warning only)', (t) => t.json(QF, (j) => { j.meta.totalQuestions = 999; }), /Warnings[\s\S]*totalQuestions says 999/);
ok('an unknown extra key in sync-config.json (the file carries a note)', (t) => t.json('config/sync-config.json', (j) => { j.someFutureSetting = 1; }));
ok('a question with an extra field (images, tags)', (t) => t.json(QF, (j) => { j.questions[0].image = 'x.png'; }));
ok('a question file with a byte-order mark', (t) => t.raw(QF, (s) => '\uFEFF' + s));
ok('a hidden topic whose file does not exist yet (a warning)', (t) => { t.json('config/modules.json', (j) => { j.modules[0].subSubjects.final_exam.anatomy.push({ id: 'new_one', label: 'New one', hidden: true }); }); }, /new_one\.json: is listed in config\/modules\.json/);
ok('a data file nothing lists (a warning)', (t) => fs.writeFileSync(path.join(t.dir, 'data/CPM/final_exam/anatomy/stray.json'), '{"questions":[]}'), /stray\.json: is not listed/);
ok('an empty topic (no questions yet, as the admin creates it)', (t) => t.raw(QF, () => '{"meta":{"module":"CPM","examType":"final_exam","subject":"anatomy","subSubject":"pharynx","totalQuestions":0},"questions":[],"nextId":1}'));
ok('a bare list of questions', (t) => t.raw(QF, (s) => JSON.stringify(JSON.parse(s).questions)), null);
ok('a maintenance block that is complete and on', (t) => t.json('config/sync-config.json', (j) => { j.maintenance = { on: true, mode: 'scheduled', from: '2026-12-20T22:00:00Z', back: '2026-12-21T01:00:00+02:00', title: { en: 'Maintenance tonight', ar: 'x' }, message: { en: 'Back soon.' } }; }));

// ---------- 4. one schema, shared (cannot drift) ----------
{
  const src = (f) => read(f);
  const admin = ['functions/api/admin/ops.js', 'functions/api/admin/config.js', 'functions/api/admin/commit.js', 'functions/api/admin/question.js'];
  check('the four admin endpoints that write files all import the shared schema.mjs', admin.every((f) => /_lib\/schema\.mjs/.test(src(f))), admin.filter((f) => !/_lib\/schema\.mjs/.test(src(f))).join(', '));
  check('config.js and opsconfig.js only re-export from schema.mjs (no second copy of the rules)', /from '\.\/schema\.mjs'/.test(src('functions/_lib/opsconfig.js')) && !/function check(HighLoad|Notice|Maintenance)/.test(src('functions/_lib/opsconfig.js')) && !/function parseSyncConfig/.test(src('functions/_lib/config.js')) && /export \{ DEFAULTS, parseSyncConfig \}/.test(src('functions/_lib/config.js')));
  const defs = ['functions', 'scripts', 'assets'].flatMap((d) => { const out = []; (function walk(p) { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const q = path.join(p, e.name); if (e.isDirectory()) walk(q); else if (/\.(m?js)$/.test(e.name) && /function (parseSyncConfig|checkMaintenance|questionFileErrors|modulesConfigErrors)\b/.test(fs.readFileSync(q, 'utf8'))) out.push(path.relative(repo, q)); } })(path.join(repo, d)); return out; });
  check('the schema functions are defined in exactly one file', defs.length === 1 && defs[0] === 'functions/_lib/schema.mjs', defs.join(', '));
  check('schema.mjs imports nothing (pure, runs on any Node and in Cloudflare)', !/^\s*import\s/m.test(src('functions/_lib/schema.mjs')));
  const usage = src('functions/_lib/opsusage.js');
  check('the watchdog uses the same D1 query and caps as the admin usage card', usage.includes(W.D1_Q) && usage.includes('d1ReadsPerDay: ' + W.CAPS.reads) && usage.includes('d1WritesPerDay: ' + W.CAPS.writes));
  check('the build script and the watchdog use only Node 18 features (no recursive readdir, no globSync, no import attributes)', !/recursive:\s*true|globSync|with \{ type/.test(src('scripts/validate-config.mjs') + src('scripts/watchdog.mjs')));
  check('the real config files pass the shared schema directly', S.syncConfigErrors(JSON.parse(read('config/sync-config.json'))).length === 0 && S.modulesConfigErrors(JSON.parse(read('config/modules.json'))).length === 0);
  check('the schema date reader accepts a full ISO time and refuses an impossible or date-only one', Number.isFinite(S.isoMs('2026-12-20T22:00:00Z')) && Number.isNaN(S.isoMs('2026-13-45T00:00:00Z')) && Number.isNaN(S.isoMs('2026-12-20')));
}

// ---------- 5. the workflow file ----------
{
  const y = read('.github/workflows/watchdog.yml');
  check('workflow: runs on every push to main, every 3 hours, and by hand', /push:\s*\n\s*branches: \[main\]/.test(y) && /cron: '\d+ \*\/3 \* \* \*'/.test(y) && /workflow_dispatch:/.test(y));
  check('workflow: read-only permissions and one run at a time', /permissions:\s*\n\s*contents: read/.test(y) && /concurrency:\s*\n\s*group: recall-watchdog\s*\n\s*cancel-in-progress: false/.test(y));
  const names = [...y.matchAll(/secrets\.([A-Z0-9_]+)/g)].map((m) => m[1]).sort();
  check('workflow: the only secrets it reads are the five documented ones, passed as environment variables of the watchdog step', J(names) === J(['CF_ACCOUNT_ID', 'CF_API_TOKEN', 'CF_D1_DATABASE_ID', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID']) && /- name: Run the watchdog\s*\n\s*env:/.test(y), names.join(','));
  check('workflow: no token or key is written into any workflow or script', ![y, read('scripts/watchdog.mjs'), read('scripts/validate-config.mjs')].some((t) => /\b(cfut_|ghp_|github_pat_|\d{8,}:AA[\w-]{20,})/.test(t)));
  check('workflow: the last result is restored before and saved after (also when the run fails)', /cache\/restore@v4/.test(y) && /if: always\(\)\s*\n\s*uses: actions\/cache\/save@v4/.test(y));
}
function J(x) { return JSON.stringify(x); }

// ---------- 6. the watchdog against fixtures (dry run: nothing real is fetched, sent or saved) ----------
const SITE = 'https://recall-med.pages.dev', NOW = '2026-12-16T12:00:00Z';
const modulesDoc = JSON.parse(read('config/modules.json'));
function base() {
  const fx = {};
  fx['GET ' + SITE + '/'] = { body: '<!doctype html><html><head><title>Recall</title></head><body></body></html>' };
  fx['GET ' + SITE + '/config/sync-config.json'] = { body: read('config/sync-config.json') };
  fx['GET ' + SITE + '/config/modules.json'] = { body: read('config/modules.json') };
  fx['GET ' + SITE + '/api/health?db=1'] = { body: { ok: true, db: true, maintenance: { on: false, active: false } } };
  for (const t of S.topicFiles(modulesDoc)) fx['GET ' + SITE + '/' + t.path] = { body: read(t.path) };
  return fx;
}
const gql = (reads, writes) => ({ body: { data: { viewer: { accounts: [{ d1AnalyticsAdaptiveGroups: [{ sum: { rowsRead: reads, rowsWritten: writes } }] }] } } } });
const GQL = 'POST https://api.cloudflare.com/client/v4/graphql';
const CF = { CF_API_TOKEN: 'cf-secret-token-123', CF_ACCOUNT_ID: 'acct1', CF_D1_DATABASE_ID: 'db1' };
async function runW(fx, { state, env = {}, args = [], root = repo } = {}) {
  const f = path.join(tmpRoot, 'fx' + (++n) + '.json'); fs.writeFileSync(f, JSON.stringify(fx));
  const lines = [], log = console.log; console.log = (...a) => lines.push(a.join(' '));
  let code; try { code = await W.main(['--fixtures', f, '--now', NOW, '--root', root, ...(state ? ['--state', state] : []), ...args, '--mismatch-wait', '0'], env); } finally { console.log = log; }
  return { code, out: lines.join('\n'), state: state && fs.existsSync(state) ? JSON.parse(fs.readFileSync(state, 'utf8')) : null };
}
const st = () => path.join(tmpRoot, 'state' + (++n) + '.json');
const status = (r, id) => (new RegExp('^(OK  |WARN|FAIL|skip)  ' + id.padEnd(18), 'm').exec(r.out) || [])[1];

{
  const s = st();
  let r = await runW(base(), { state: s });
  check('watchdog: everything healthy -> exit 0, "All checks pass", state saved as no failures', r.code === 0 && /All checks pass/.test(r.out) && r.state && r.state.failing.length === 0, r.out);
  check('watchdog: each check reports (repo, live config, site, api, maintenance, usage skipped without secrets, questions)', status(r, 'repo-files') === 'OK  ' && status(r, 'live-config') === 'OK  ' && status(r, 'site') === 'OK  ' && status(r, 'api') === 'OK  ' && status(r, 'maintenance-match') === 'OK  ' && status(r, 'd1-usage') === 'skip' && status(r, 'questions-live') === 'OK  ', r.out);
  check('watchdog: every live question file was fetched and checked', /questions-live\s+\d+ question files fetched and checked/.test(r.out), r.out);

  // a truncated live settings file: alert once, then stay quiet, then recover
  const fx = base(); const good = fx['GET ' + SITE + '/config/sync-config.json'].body;
  fx['GET ' + SITE + '/config/sync-config.json'] = { body: good.slice(0, 300) };
  r = await runW(fx, { state: s });
  check('watchdog: a truncated live sync-config.json -> NEW PROBLEM, exit 1 (this is the run GitHub emails about)', r.code === 1 && /NEW PROBLEM: live-config:config\/sync-config\.json/.test(r.out) && status(r, 'live-config') === 'FAIL' && /::error title=Recall watchdog: live-config/.test(r.out), r.out);
  check('watchdog: the failing key is remembered in the state file', r.state.failing.join() === 'live-config:config/sync-config.json', J(r.state));
  r = await runW(fx, { state: s });
  check('watchdog: the SAME problem at the next run -> exit 0, "STILL FAILING (already reported)", no error annotation (no repeat email)', r.code === 0 && /STILL FAILING \(already reported\)/.test(r.out) && !/::error/.test(r.out) && /::warning/.test(r.out), r.out);
  r = await runW(fx, { state: s, args: [] });
  check('watchdog: a third run is just as quiet', r.code === 0, r.out);
  const fx2 = JSON.parse(J(fx)); fx2['GET ' + SITE + '/api/health?db=1'] = { status: 503, body: { ok: false } };
  r = await runW(fx2, { state: s });
  check('watchdog: a DIFFERENT new failure while one is ongoing -> alert again (exit 1) naming only the new one', r.code === 1 && /NEW PROBLEM: api/.test(r.out) && !/NEW PROBLEM:.*live-config/.test(r.out), r.out);
  fx2['GET ' + SITE + '/api/health?db=1'] = fx['GET ' + SITE + '/api/health?db=1'];
  r = await runW(fx2, { state: s });
  check('watchdog: one problem fixed, the other remains -> exit 0, still failing', r.code === 0 && /STILL FAILING/.test(r.out) && r.state.failing.length === 1, r.out);
  r = await runW(base(), { state: s });
  check('watchdog: everything fixed -> "RECOVERED", exit 0, state cleared', r.code === 0 && /RECOVERED/.test(r.out) && r.state.failing.length === 0 && /\[dry run\] would send: Recall watchdog: everything is fine again/.test(r.out), r.out);
  r = await runW(base(), { state: s });
  check('watchdog: after recovery the next run is plain "All checks pass"', r.code === 0 && /All checks pass/.test(r.out) && !/RECOVERED/.test(r.out), r.out);
}
{
  let fx = base(); fx['GET ' + SITE + '/config/sync-config.json'] = { body: '{"maintenance":{"on":true,"mode":"tonight"}}' };
  let r = await runW(fx);
  check('watchdog: an unknown maintenance mode in the LIVE file fails live-config with the schema message', r.code === 1 && /maintenance\.mode must be "scheduled" or "now"/.test(r.out));
  fx = base(); fx['GET ' + SITE + '/config/modules.json'] = { status: 404, body: 'nope' };
  r = await runW(fx);
  check('watchdog: modules.json missing on the live site (HTTP 404) -> live-config fails, questions-live is skipped (not a second alarm)', r.code === 1 && status(r, 'live-config') === 'FAIL' && status(r, 'questions-live') === 'skip' && /HTTP 404/.test(r.out), r.out);
  fx = base(); delete fx['GET ' + SITE + '/'];
  r = await runW(fx);
  check('watchdog: the site not answering at all -> site fails', r.code === 1 && status(r, 'site') === 'FAIL' && /could not be reached/.test(r.out), r.out);
  fx = base(); fx['GET ' + SITE + '/'] = { status: 200, body: 'Error 1101 worker threw' };
  r = await runW(fx);
  check('watchdog: a 200 page that is not the app -> site fails', status(r, 'site') === 'FAIL', r.out);
  fx = base(); fx['GET ' + SITE + '/api/health?db=1'] = { body: { ok: true, db: false } };
  r = await runW(fx);
  check('watchdog: the API up but the database binding broken -> api fails with that reason', r.code === 1 && status(r, 'api') === 'FAIL' && /database binding is not working/.test(r.out), r.out);
  fx = base(); fx['GET ' + SITE + '/api/health?db=1'] = [{ status: 502, body: 'bad gateway' }, { body: { ok: true, db: true, maintenance: { on: false, active: false } } }];
  r = await runW(fx);
  check('watchdog: one dropped health request is retried once and is not an outage', r.code === 0 && status(r, 'api') === 'OK  ', r.out);
  fx = base(); delete fx['GET ' + SITE + '/api/health?db=1'];
  r = await runW(fx);
  check('watchdog: the API unreachable -> api fails, maintenance-match is skipped (one alarm, not two)', r.code === 1 && status(r, 'api') === 'FAIL' && status(r, 'maintenance-match') === 'skip', r.out);
}
{
  // maintenance match
  const withMaint = (m, health) => { const fx = base(); const c = JSON.parse(read('config/sync-config.json')); c.maintenance = m; fx['GET ' + SITE + '/config/sync-config.json'] = { body: c }; fx['GET ' + SITE + '/api/health?db=1'] = { body: { ok: true, db: true, maintenance: health } }; return fx; };
  const ON = { on: true, mode: 'now', title: { en: 'Down' }, message: { en: 'Soon' } };
  let r = await runW(withMaint(ON, { on: true, active: true }));
  check('maintenance-match: file ON and server ON -> ok', r.code === 0 && status(r, 'maintenance-match') === 'OK  ' && /both say maintenance is ON/.test(r.out), r.out);
  r = await runW(withMaint(ON, { on: false, active: false }));
  check('maintenance-match: file ON but server OFF, still different -> FAIL', r.code === 1 && status(r, 'maintenance-match') === 'FAIL' && /file says maintenance is ON but the server switch is off/.test(r.out), r.out);
  r = await runW(withMaint({ on: false, mode: 'now' }, { on: true, active: true }));
  check('maintenance-match: file OFF but server ON (students locked out) -> FAIL', r.code === 1 && /file says maintenance is off but the server switch is ON/.test(r.out), r.out);
  r = await runW(withMaint({ ...ON, mode: 'scheduled', from: '2026-12-20T22:00:00Z' }, { on: true, active: false }));
  check('maintenance-match: scheduled for later, server on but not active yet -> ok', r.code === 0 && status(r, 'maintenance-match') === 'OK  ', r.out);
  r = await runW(withMaint({ ...ON, mode: 'scheduled', from: '2026-12-16T11:00:00Z' }, { on: true, active: true }));
  check('maintenance-match: scheduled, start time passed, server active -> ok', r.code === 0 && status(r, 'maintenance-match') === 'OK  ', r.out);
  r = await runW(withMaint({ ...ON, mode: 'scheduled', from: '2026-12-16T11:00:00Z' }, { on: true, active: false }));
  check('maintenance-match: scheduled, start time passed, server not active -> FAIL', r.code === 1 && status(r, 'maintenance-match') === 'FAIL', r.out);
  const fx = withMaint(ON, { on: false, active: false });
  fx['GET ' + SITE + '/api/health?db=1'] = [{ body: { ok: true, db: true, maintenance: { on: false, active: false } } }, { body: { ok: true, db: true, maintenance: { on: true, active: true } } }];
  r = await runW(fx, { args: ['--mismatch-wait', '120', '--poll', '60'] });
  check('maintenance-match: a mismatch that settles within the wait (a deploy catching up) is NOT an alarm', r.code === 0 && status(r, 'maintenance-match') === 'OK  ' && /matched after 60 s/.test(r.out), r.out);
  const fy = withMaint(ON, { on: false, active: false });
  r = await runW(fy, { args: ['--mismatch-wait', '600', '--poll', '60'] });
  check('maintenance-match: a mismatch that lasts the whole 10 minutes fails and says so', r.code === 1 && /still different after 10 minutes/.test(r.out), r.out);
  const fz = base(); fz['GET ' + SITE + '/api/health?db=1'] = { body: { ok: true, db: true } };
  r = await runW(fz);
  check('maintenance-match: an API that does not report the switch (old deploy) -> fails with a clear reason', r.code === 1 && /does not report the maintenance switch/.test(r.out), r.out);
  const fw = base(); fw['GET ' + SITE + '/api/health?db=1'] = [{ body: { ok: true, db: true } }, { body: { ok: true, db: true, maintenance: { on: false, active: false } } }];
  r = await runW(fw, { args: ['--mismatch-wait', '120', '--poll', '60'] });
  check('maintenance-match: the first push that ships the new health endpoint is NOT a false alarm (the old one answers for a minute, then the new one)', r.code === 0 && status(r, 'maintenance-match') === 'OK  ' && /matched after 60 s/.test(r.out), r.out);
  check('wantsMaintenance: off, now, scheduled before and after', !W.wantsMaintenance({ maintenance: { on: false } }, 0) && W.wantsMaintenance({ maintenance: { on: true, mode: 'now' } }, 0) && !W.wantsMaintenance({ maintenance: { on: true, mode: 'scheduled', from: '2026-12-20T22:00:00Z' } }, Date.parse(NOW)) && W.wantsMaintenance({ maintenance: { on: true, mode: 'scheduled', from: '2026-12-16T11:00:00Z' } }, Date.parse(NOW)) && !W.wantsMaintenance({}, 0));
}
{
  // D1 usage
  const usage = (reads, writes) => { const fx = base(); fx[GQL] = gql(reads, writes); return fx; };
  let r = await runW(usage(1000000, 20000), { env: CF });
  check('d1-usage: 20% -> ok, with the numbers', r.code === 0 && status(r, 'd1-usage') === 'OK  ' && /1,000,000 rows read \(20%/.test(r.out) && /20,000 rows written \(20%/.test(r.out), r.out);
  r = await runW(usage(3000000, 20000), { env: CF });
  check('d1-usage: 60% -> WARN only, exit 0 (no email)', r.code === 0 && status(r, 'd1-usage') === 'WARN' && /above 50%/.test(r.out), r.out);
  r = await runW(usage(3600000, 20000), { env: CF });
  check('d1-usage: 72% of reads -> FAIL, exit 1, points at High-load mode', r.code === 1 && status(r, 'd1-usage') === 'FAIL' && /High-load mode/.test(r.out), r.out);
  r = await runW(usage(100, 75000), { env: CF });
  check('d1-usage: 75% of WRITES -> FAIL (the scarcer cap counts too)', r.code === 1 && status(r, 'd1-usage') === 'FAIL', r.out);
  r = await runW(usage(3499999, 69999), { env: CF });
  check('d1-usage: just under 70% -> warn, not fail', r.code === 0 && status(r, 'd1-usage') === 'WARN', r.out);
  let fx = base(); fx[GQL] = { status: 403, body: {} };
  r = await runW(fx, { env: CF });
  check('d1-usage: an invalid or expired token (HTTP 403) -> FAIL with that reason', r.code === 1 && /HTTP 403/.test(r.out) && /token still valid/.test(r.out), r.out);
  fx = base(); fx[GQL] = { body: { errors: [{ message: 'unknown field rowsRead' }] } };
  r = await runW(fx, { env: CF });
  check('d1-usage: a refused query (wrong field names) -> FAIL showing the message', r.code === 1 && /refused the query: unknown field rowsRead/.test(r.out), r.out);
  fx = base(); fx[GQL] = { body: { data: { viewer: { accounts: [] } } } };
  r = await runW(fx, { env: CF });
  check('d1-usage: no data for the account id -> FAIL', r.code === 1 && /no data for this account id/.test(r.out), r.out);
  r = await runW(base(), { env: { CF_API_TOKEN: 'x' } });
  check('d1-usage: some secrets missing -> skipped, never a failure', r.code === 0 && status(r, 'd1-usage') === 'skip', r.out);
  r = await runW(usage(3600000, 1), { env: CF });
  check('the Cloudflare token never appears in the output', !r.out.includes('cf-secret-token-123'), r.out);
}
{
  // live question files
  let fx = base(); const p = S.topicFiles(modulesDoc)[0].path;
  fx['GET ' + SITE + '/' + p] = { body: read(p).slice(0, 200) };
  let r = await runW(fx);
  check('questions-live: one truncated live question file -> FAIL naming the file, key per file', r.code === 1 && status(r, 'questions-live') === 'FAIL' && r.out.includes(p) && /1 of \d+ question files are broken/.test(r.out) && /NEW PROBLEM: questions-live:/.test(r.out), r.out);
  fx = base(); const q = S.topicFiles(modulesDoc)[1].path; const d = JSON.parse(read(q)); d.questions[0].answer = 99;
  fx['GET ' + SITE + '/' + q] = { body: d };
  r = await runW(fx);
  check('questions-live: a question whose answer is out of range -> FAIL', r.code === 1 && r.out.includes(q) && /answer must be/.test(r.out), r.out);
  fx = base(); fx['GET ' + SITE + '/' + p] = { status: 404, body: 'not found' };
  r = await runW(fx);
  check('questions-live: a listed question file that 404s -> FAIL', r.code === 1 && /answered HTTP 404/.test(r.out), r.out);
  const s = st();
  fx = base(); fx['GET ' + SITE + '/' + p] = { status: 404, body: '' };
  await runW(fx, { state: s });
  fx['GET ' + SITE + '/' + q] = { status: 404, body: '' };
  r = await runW(fx, { state: s });
  check('questions-live: a SECOND broken file later is a new alert (each file is its own key)', r.code === 1 && r.state.failing.length === 2, r.out);
  // the repository itself
  const t = tree((x) => x.json(QF, (j) => { j.questions[0].answer = 9; }));
  r = await runW(base(), { root: t.dir });
  check('repo-files: a bad file in the checked-out repository fails the run (covers edits made on GitHub\'s website)', r.code === 1 && status(r, 'repo-files') === 'FAIL' && r.out.includes(QF), r.out);
}
{
  // decide + notify
  const mk = (id, status, keys) => ({ id, status, detail: '', keys: keys || [id] });
  const d1 = W.decide([], [mk('a', 'ok'), mk('b', 'warn')]);
  check('decide: warnings never alert', !d1.alert && d1.failing.length === 0);
  const d2 = W.decide(['a'], [mk('a', 'fail'), mk('b', 'fail')]);
  check('decide: only a key that was not failing before is fresh', d2.alert && d2.fresh.join() === 'b' && !d2.recovered);
  const d3 = W.decide(['a', 'b'], [mk('a', 'fail')]);
  check('decide: fewer failures than before is quiet', !d3.alert && d3.still);
  const d4 = W.decide(['a'], [mk('a', 'skip')]);
  check('decide: a skipped check is not a failure, so it counts as recovered', d4.recovered && !d4.alert);
  const sent = [];
  const fake = async (url, init) => { sent.push({ url, body: JSON.parse(init.body) }); return { status: 200 }; };
  check('telegram: no secrets -> nothing is sent', (await W.notifyTelegram(fake, {}, 'hi')) === false && sent.length === 0);
  check('telegram: with both secrets one message is sent to that chat', (await W.notifyTelegram(fake, { TELEGRAM_BOT_TOKEN: 'tok', TELEGRAM_CHAT_ID: '42' }, 'hi')) === true && sent.length === 1 && sent[0].url === 'https://api.telegram.org/bottok/sendMessage' && sent[0].body.chat_id === '42');
  const lines = [], log = console.log; console.log = (...a) => lines.push(a.join(' '));
  const boom = async () => { throw new Error('network down for bot-secret-tok'); };
  const res = await W.notifyTelegram(boom, { TELEGRAM_BOT_TOKEN: 'bot-secret-tok', TELEGRAM_CHAT_ID: '1' }, 'x'); console.log = log;
  check('telegram: a failed send never breaks the run and never prints the bot token', res === false && !lines.join('\n').includes('bot-secret-tok'), lines.join('|'));
  const F = W.fixtureFetch({ 'GET https://x/y': [{ body: 'one' }, { body: 'two' }] });
  const a = await (await F('https://x/y?cache=1')).text(), b = await (await F('https://x/y')).text(), c = await (await F('https://x/y')).text();
  check('fixtures: answers come in turn and the last repeats; an unknown address behaves like a site that is down', a === 'one' && b === 'two' && c === 'two' && await F('https://x/none').then(() => false, () => true));
}

fs.rmSync(tmpRoot, { recursive: true, force: true });
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
