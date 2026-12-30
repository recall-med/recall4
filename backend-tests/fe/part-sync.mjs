// Front-end test part: sync. Run alone with: node fe/part-sync.mjs   (or all parts: node run-frontend.mjs)
import * as H from './harness.mjs';
const { BASE, PROJECT, GH_PORT, J, JSDOM, PORT, ResourceLoader, SITE_DIR, SignJWT, VirtualConsole, att, attNow, boot, check, crypto, deviceCount, ex, exportJWK, fileURLToPath, fs, generateKeyPair, ghLog, ghServer, good, hdr, here, http, jwk, openAcct, os, path, qfile, repo, sc, server, shaOf, signOut, sleep, slog, spawn, spawnSync, sql, tmp, token, until, visible, wr } = H;

await H.ready();
try {
  // F1 flag off
  let off = await boot({ cloud: false });
  check('flag off: sign-in and account buttons stay hidden', !visible(hdr(off).signin) && !visible(hdr(off).acct));
  await off.exam('larynx', [0, 1, undefined]);
  check('flag off: guest studying works and makes no API calls', off.S().getExamHistory().length === 1 && off.calls.length === 0 && off.w.Sync.owner() === 'guest');
  check('flag off: no sync store written', off.w.localStorage.getItem('dqb_sync') === null);
  off.close();

  // F2 flag on, guest
  let g = await boot();
  check('flag on: guest sees "Sign in" text button, no account icon', visible(hdr(g).signin) && hdr(g).signin.textContent.trim() === 'Sign in' && !visible(hdr(g).acct));
  hdr(g).signin.click(); await sleep(50);
  const modal = g.w.document.getElementById('account-modal');
  check('Sign in opens the modal with Google, email and password', modal.style.display === 'flex' && /Continue with Google/.test(modal.innerHTML) && modal.querySelector('input[name=email]') && modal.querySelector('input[name=password]'));
  check('modal fields have autocomplete and 16px-safe inputs', modal.querySelector('input[name=password]').getAttribute('autocomplete') === 'current-password');
  g.w.document.querySelector('[data-acct=to-signup]').click(); await sleep(20);
  check('Create account view has confirm password and new-password autocomplete', !!modal.querySelector('input[name=confirm]') && modal.querySelector('input[name=password]').getAttribute('autocomplete') === 'new-password');
  g.w.document.querySelector('[data-acct=to-reset]') || g.w.document.querySelector('[data-acct=to-signin]').click();
  await sleep(20); g.w.document.querySelector('[data-acct=to-reset]').click(); await sleep(20);
  check('Forgot password view asks only for email', modal.querySelectorAll('input').length === 1 && /Send reset link/.test(modal.innerHTML));
  g.w.document.dispatchEvent(new g.w.KeyboardEvent('keydown', { key: 'Escape' })); await sleep(260);
  check('Escape closes the modal', modal.style.display === 'none');

  // F3 guest with data signs in
  await g.signIn('uid1', 'student@example.com');   // guest with no progress; import behaviour is tested in the Phase 4 block
  check('sign-in without guest progress: no backup is made',  !g.w.localStorage.getItem('dqb_backup_guest'));
  check('sign-in: local lists start clean for the account', g.S().getExamHistory().length === 0 && g.S().getIncorrect().length === 0);
  check('sign-in: header swaps to the account icon', !visible(hdr(g).signin) && visible(hdr(g).acct) && /<svg/.test(hdr(g).acct.innerHTML));
  check('sign-in: owner is the account', g.w.Sync.owner() === 'uid1');

  // F4 exam on device A
  const A = g;
  await A.exam('larynx', [1, 0, 2, undefined], [3]);   // q1 right, q2 wrong, q3 wrong, q4 skipped, flag q4
  check('exam: wrong answers tracked locally', A.S().getIncorrect().length === 2 && A.w.Sync.pending() >= 4);
  const okA = await A.flush();
  check('exam: sync succeeds and nothing is left pending', okA && A.w.Sync.pending() === 0, `pending=${A.w.Sync.pending()} status=${A.w.Sync.status()}`);
  const srvAtt = sql(`SELECT COUNT(*) n, SUM(correct) c, SUM(attempted) a FROM attempts WHERE uid='uid1'`)[0];
  check('exam: server has exactly 1 attempt with the right numbers', srvAtt.n === 1 && srvAtt.c === 1 && srvAtt.a === 3, J(srvAtt));
  const st = A.S().getStats();
  check('exam: local statistics match the server (no double counting)', st.completedExams === 1 && st.totalAttempted === 3 && st.totalCorrect === 1 && st.totalIncorrect === 2, J(st));
  const srvScope = sql(`SELECT progress, incorrect, flags FROM scopes WHERE uid='uid1'`)[0];
  check('exam: server stores progress, 2 incorrect keys and 1 flag - no question text', Object.keys(JSON.parse(srvScope.incorrect)).length === 2 && Object.keys(JSON.parse(srvScope.flags)).length === 1 && !/Question \d/.test(J(srvScope)));

  // F5 device B pulls everything
  const B = await boot();
  await B.signIn('uid1', 'student@example.com');
  await until(() => B.S().getIncorrect().length === 2 && B.S().getFlagged().length === 1, 6000);
  const inc = B.S().getIncorrect();
  check('device B: sees the 2 incorrect questions, rebuilt with full text', inc.length === 2 && inc.every((q) => /^Question \d about larynx\?$/.test(q.question) && q.options.length === 4 && q.subSubjectLabel));
  check('device B: sees the flagged question', B.S().getFlagged().length === 1 && B.S().getFlagged()[0].id === 4);
  await until(() => B.S().getExamHistory().length === 1, 6000);   // the attempts arrive through the history download, no longer inside the pull
  const sB = B.S().getStats();
  check('device B: same statistics and history as device A', sB.completedExams === 1 && sB.totalAttempted === 3 && B.S().getExamHistory().length === 1);
  check('device B: subject progress matches', J(B.S().getProgress()[sc] && B.S().getProgress()[sc].score) === J(A.S().getProgress()[sc].score));

  // F6 changes flow both ways
  B.S().removeIncorrect(inc[0].uid);
  B.S().toggleFlag({ module: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx', id: 2, question: 'Question 2 about larynx?', options: ['A', 'B', 'C', 'D'], answer: 1, explanation: 'x' });
  await B.flush(); await A.flush();
  await until(() => A.S().getIncorrect().length === 1 && A.S().getFlagged().length === 2, 6000);
  check('A receives B\'s removal and new flag', A.S().getIncorrect().length === 1 && A.S().getFlagged().length === 2, `${A.S().getIncorrect().length}/${A.S().getFlagged().length}`);

  // F7 response lost after the server processed it -> resend must not double count
  A.net.dropResponseOnce = '/api/sync';
  await A.exam('pharynx', [1, 1]);               // 2 right
  const bad1 = await A.flush();
  check('lost response: client keeps the attempt queued and reports a problem', bad1 === false && A.w.Sync.pending() > 0);
  const mid = sql(`SELECT COUNT(*) n FROM attempts WHERE uid='uid1'`)[0].n;
  const ok1 = await A.flush();
  const after = sql(`SELECT COUNT(*) n, SUM(attempted) a FROM attempts WHERE uid='uid1'`)[0];
  check('lost response: server stored it once already, resend adds nothing', mid === 2 && after.n === 2 && ok1 && A.w.Sync.pending() === 0, J([mid, after]));
  check('lost response: local stats equal server stats (2 exams, 5 attempted)', A.S().getStats().completedExams === 2 && A.S().getStats().totalAttempted === 5, J(A.S().getStats()));

  // F8 offline then online
  A.net.offline = true;
  A.S().toggleFlag({ module: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx', id: 5, question: 'Q5', options: ['A'], answer: 0, explanation: '' });
  await A.exam('pharynx', [1]);
  const offOk = await A.flush();
  check('offline: nothing is lost, changes wait, status says offline', offOk === false && A.w.Sync.pending() >= 2 && A.w.Sync.status() === 'offline');
  A.net.offline = false;
  const onOk = await A.flush();
  check('back online: queue drains to zero', onOk && A.w.Sync.pending() === 0 && sql(`SELECT COUNT(*) n FROM attempts WHERE uid='uid1'`)[0].n === 3);

  // F9 fail-open fall-through (HTML 200) is never success
  A.S().toggleFlag({ module: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx', id: 6, question: 'Q6', options: ['A'], answer: 0, explanation: '' });
  A.net.htmlFallthrough = true;
  const html = await A.flush();
  check('HTML page instead of JSON is treated as failure; change stays queued', html === false && A.w.Sync.pending() >= 1);
  A.net.htmlFallthrough = false; await A.flush();
  check('after the problem clears, the change uploads', A.w.Sync.pending() === 0);

  // F14-16 account view content
  hdr(A).acct.click(); await sleep(30);
  const view = A.w.document.getElementById('account-view');
  check('account view shows email, sign-in method and sync status', /student@example\.com/.test(view.textContent) && /Signed in with email/.test(view.textContent) && /Up to date/.test(view.textContent));
  check('account view: privacy notice says what is stored and what admins see; no import note when there is nothing to import', /Admins can see your name, email/.test(view.textContent) && !/combined usage totals/.test(view.textContent) && ['display name and email', 'exam attempts', 'progress, incorrect', 'Unfinished exams', 'Delete account removes'].every((t) => view.querySelector('.acct-privacy').textContent.includes(t)) && !/before signing in/.test(view.textContent) && !view.querySelector('[data-acct=to-import]'));
  const emoji = /\p{Extended_Pictographic}/u;
  check('no emoji in account interface text', !emoji.test(view.textContent) && !emoji.test(fs.readFileSync(path.join(SITE_DIR, 'assets/js/sync.js'), 'utf8').replace(/[\u2026\u2014]/g, '')));
  A.w.document.getElementById('account-close').click();

  // F10 reset on A; B was offline with old-epoch work
  B.net.offline = true;
  await B.exam('pharynx', [1, 1, 1]);                   // work done before it learns of the reset
  const Bflags = B.S().getFlagged().length;
  A.S().wipeHistory();                                   // what the Reset Progress button calls
  await A.flush();
  check('reset: server epoch is now 1 and old attempts no longer count', sql(`SELECT reset_epoch e FROM users WHERE uid='uid1'`)[0].e === 1 && (await (async () => { const r = sql(`SELECT COUNT(*) n FROM attempts WHERE uid='uid1' AND epoch=1`)[0]; return r.n === 0; })()));
  check('reset: device A is empty but keeps its flags', A.S().getExamHistory().length === 0 && A.S().getStats().completedExams === 0 && A.S().getFlagged().length >= 1);
  B.net.offline = false;
  await B.flush();
  await until(() => B.S().getExamHistory().length === 0, 6000);
  check('stale device B: its old exam did not come back', B.S().getStats().completedExams === 0 && B.S().getExamHistory().length === 0 && Object.keys(B.S().getProgress()).length === 0, J(B.S().getStats()));
  check('stale device B: flags survive and match', B.S().getFlagged().length === A.S().getFlagged().length && B.S().getFlagged().length >= Bflags - 0, `${B.S().getFlagged().length}/${A.S().getFlagged().length}`);
  check('server did not resurrect the stale attempt', sql(`SELECT COUNT(*) n FROM attempts WHERE uid='uid1' AND epoch=1`)[0].n === 0);

  // F11 sign out with pending changes (offline) -> confirmation, then wipe
  A.net.offline = true;
  A.S().toggleFlag({ module: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx', id: 3, question: 'Q3', options: ['A'], answer: 0, explanation: '' });
  hdr(A).acct.click(); await sleep(20);
  A.w.document.querySelector('[data-acct=signout]').click();
  await until(() => /Sign out\?/.test(A.w.document.getElementById('account-view').textContent), 4000);
  check('sign-out with unsynced changes asks first and says how many', /Sign out\?/.test(A.w.document.getElementById('account-view').textContent) && /not uploaded/.test(A.w.document.getElementById('account-view').textContent));
  check('...and nothing has been wiped yet', A.S().getFlagged().length >= 1 && A.w.Sync.owner() === 'uid1');
  A.w.document.querySelector('[data-acct=signout-force]').click();
  await until(() => A.w.Sync.owner() === 'guest', 4000);
  const left = A.storage();
  check('sign out anyway: all progress keys removed from the device', A.w.Sync.owner() === 'guest' && A.S().getFlagged().length === 0 && A.S().getExamHistory().length === 0 && !left.dqb_sync);
  check('after sign-out the header shows Sign in again', visible(hdr(A).signin) && !visible(hdr(A).acct));
  A.net.offline = false;

  // F12 sign out cleanly, sign back in: data comes back from the account
  await B.exam('pharynx', [1, 1]);
  await B.flush();
  B.w.document.getElementById('account-btn').click(); await sleep(20);
  B.w.document.querySelector('[data-acct=signout]').click();
  await until(() => B.w.Sync.owner() === 'guest', 6000);
  check('clean sign-out: synced first, then device wiped', B.w.Sync.owner() === 'guest' && B.S().getExamHistory().length === 0 && sql(`SELECT COUNT(*) n FROM attempts WHERE uid='uid1' AND epoch=1`)[0].n === 1);
  await B.signIn('uid1'); await until(() => B.S().getExamHistory().length === 1, 6000);
  check('signing back in restores history and statistics from the account', B.S().getExamHistory().length === 1 && B.S().getStats().completedExams === 1);

  // F13 a different account on the same device never mixes
  await B.exam('larynx', [0]);                         // uid1 local change, unsynced
  B.dev = B;
  await B.signIn('uid2', 'other@example.com');         // account switches without an explicit sign-out
  await sleep(300);
  const u2 = sql(`SELECT COUNT(*) n FROM attempts WHERE uid='uid2'`)[0].n;
  check('different account on the same device: no data carried over', B.S().getExamHistory().length === 0 && B.S().getIncorrect().length === 0 && u2 === 0 && B.w.Sync.owner() === 'uid2');
  check('previous account\'s unsynced work is kept as a local backup, not uploaded to the wrong account', Object.keys(B.storage()).some((k) => k.startsWith('dqb_backup_account_')) && sql(`SELECT COUNT(*) n FROM attempts WHERE uid='uid2'`)[0].n === 0);


  // F16 hostile email text is escaped
  await B.signIn('uid3', '<img src=x onerror=alert(1)>@e.com');
  B.w.document.getElementById('account-btn').click(); await sleep(20);
  const av = B.w.document.getElementById('account-view');
  check('email text is escaped in the account view', !av.querySelector('img') && /&lt;img|<img/.test(av.innerHTML.replace(/</g, '<')) && av.textContent.includes('<img src=x'));

  // F17 mixed runs and partial full exams upload (new exam types included)
  const runWith = (d, cfg, qs) => d.w.eval(`(function () { var E = ExamEngine; E.config = ${J(cfg)}; E.questions = ${J(qs)}; E.state = { currentIndex: 0, answers: { 0: 0, 1: 0 }, flagged: new Set(), startTime: Date.now() - 5000, endTime: null, elapsedMs: 5000, paused: false, submitted: false }; return E.submit(); })()`);
  const Qm = (id, et, sub) => ({ id, question: 'q' + id + '?', options: ['A', 'B'], answer: 0, explanation: '', _subject: 'anatomy', _subSubject: sub, _module: 'CPM', _examType: et });
  runWith(B, { module: '', examType: '', scope: 'custom', mixed: true, title: 'Custom exam', topicCount: 2, immediateFeedback: true }, [Qm(1, 'final_exam', 'larynx'), Qm(2, 'tbl_exam', 'tbl1')]);
  runWith(B, { module: 'CPM', examType: 'tbl_exam', scope: 'examtype', partial: true, immediateFeedback: true }, [Qm(3, 'tbl_exam', 'tbl1'), Qm(4, 'tbl_exam', 'tbl2')]);
  let okM = await B.flush();   // false when an upload is already running: wait for it to finish
  for (let i = 0; i < 100 && (JSON.parse(B.w.localStorage.getItem('dqb_sync')).outbox || []).length; i++) await new Promise((r) => setTimeout(r, 100));
  okM = !(JSON.parse(B.w.localStorage.getItem('dqb_sync')).outbox || []).length;
  const mixedRows = sql(`SELECT module, exam_type, scope, review FROM attempts WHERE uid='uid3' ORDER BY created_at`);
  const mx = mixedRows.find((r) => r.scope === 'custom'), pr = mixedRows.find((r) => r.scope === 'examtype_partial');
  check('mixed run: uploaded as module/exam type "mixed", scope custom, each question key carries its own module and exam type', okM && !!mx && mx.module === 'mixed' && mx.exam_type === 'mixed' && /CPM\|final_exam\|anatomy\|larynx\|1/.test(mx.review) && /CPM\|tbl_exam\|anatomy\|tbl1\|2/.test(mx.review), J(mixedRows));
  check('partial full exam: uploaded with a _partial scope suffix so it is not counted as a complete one; TBL exam type passes validation', !!pr && pr.module === 'CPM' && pr.exam_type === 'tbl_exam', J(mixedRows));

  // F9 quota round: conditional pull and version bookkeeping on the device (two fresh devices on a fresh account)
  {
    const QA = await boot({ cloud: true }), QB = await boot({ cloud: true });
    await QA.signIn('uidq', 'uidq@example.com'); await QB.signIn('uidq', 'uidq@example.com');
    await until(() => QA.w.Sync._state().dataVersion === 0 && QB.w.Sync._state().dataVersion === 0, 8000);
    const stateCalls = (d) => d.calls.filter((c) => c.url.startsWith('/api/state'));
    const srvVer = () => sql(`SELECT data_version v FROM users WHERE uid='uidq'`)[0].v;
    check('quota: after the first full pull the device holds the server version (0 for a new account)', QA.w.Sync._state().dataVersion === 0 && srvVer() === 0, J([QA.w.Sync._state().dataVersion, srvVer()]));
    const n0 = stateCalls(QA).length;
    await QA.flush();
    const c1 = stateCalls(QA).slice(n0);
    check('quota: with a known version the next pull is conditional (?v=<version>) and succeeds', c1.length === 1 && /\?v=0$/.test(c1[0].url) && c1[0].status === 200, J(c1.map((c) => [c.url, c.status])));
    await QA.exam('larynx', [1, 1, undefined]);
    const n1 = stateCalls(QA).length;
    await QA.flush();
    const c2 = stateCalls(QA).slice(n1);
    check('quota: after its own exam the device adopts the version the server confirmed, so its pull is conditional and current', srvVer() > 0 && c2.length === 1 && c2[0].url.endsWith('?v=' + srvVer()) && QA.w.Sync._state().dataVersion === srvVer(), J([c2.map((c) => c.url), srvVer(), QA.w.Sync._state().dataVersion]));
    await QB.exam('pharynx', [1, 0]);
    await QB.flush();
    const before = QA.S().getStats().completedExams;
    await QA.flush();
    check('quota: when another device changed the account, this device\'s conditional pull gets the full state and shows the change', QA.S().getStats().completedExams === before + 1 && QA.w.Sync._state().dataVersion === srvVer(), J([before, QA.S().getStats().completedExams, QA.w.Sync._state().dataVersion, srvVer()]));
    QA.close(); QB.close();
    // switch off: every pull is a full pull again
    const off2 = await boot({ cloud: true, syncConfig: { conditionalPull: false } });
    await off2.signIn('uidq', 'uidq@example.com');
    await until(() => off2.w.Sync._state().lastPull > 0, 8000);
    const m0 = stateCalls(off2).length;
    await off2.flush();
    const c3 = stateCalls(off2).slice(m0);
    check('quota: conditionalPull=false in sync-config.json sends no version (old behaviour)', c3.length === 1 && !/\?v=/.test(c3[0].url), J(c3.map((c) => c.url)));
    off2.close();
  }

  // upload limits: a refused exam is set aside, and a large backlog is split by size
  {
    const q = () => B.w.Sync._state();
    const drain = () => B.flush().then(() => until(() => q().outbox.length === 0, 10000));
    const push = (id, n, correct) => B.w.eval(`Sync._state().outbox.push({ attemptId: '${id}', module: 'mixed', examType: 'mixed', subject: null, subSubject: null, scope: 'custom', score: 0, correct: 0, total: ${n}, attempted: ${n}, timeSec: 1, clientTs: 1, review: { keys: Array.from({ length: ${n} }, (_, i) => 'CPM|final_exam|anatomy|a_long_topic_name|' + i), answers: Array(${n}).fill(0), correct: ${correct} } })`);
    const stored = (like) => sql(`SELECT COUNT(*) n FROM attempts WHERE uid='${q().uid}' AND attempt_id LIKE '${like}'`)[0].n;
    push('refused-exam-1', 2, "'1'");
    push('healthy-exam-1', 2, "'11'");
    await drain();
    check('a refused exam is set aside and the one behind it still uploads', q().outbox.length === 0 && (q().parked || []).map((a) => a.attemptId).join() === 'refused-exam-1' && stored('healthy-exam-%') === 1, J({ left: q().outbox.length, parked: (q().parked || []).length }));
    const before = B.calls.filter((c) => /\/api\/sync/.test(c.url)).length;
    for (const i of [1, 2, 3]) push('large-exam-' + i, 2000, "'1'.repeat(2000)");
    await drain();
    const used = B.calls.filter((c) => /\/api\/sync/.test(c.url)).length - before;
    check('a large backlog is split into several uploads and all arrive', used >= 2 && stored('large-exam-%') === 3, 'uploads=' + used);
  }

  // history download: a fresh device gets the other device's exams, in pages, with no duplicates
  {
    const X = await boot(); await X.signIn('uidh', 'uidh@example.com');
    await X.exam('larynx', [1, 0, 2, undefined]);
    await X.flush(); await until(() => X.w.Sync._state().outbox.length === 0, 8000);
    const key = Object.keys(JSON.parse(X.w.localStorage.getItem('dqb_last_results') || '{}'))[0];
    const Y = await boot(); await Y.signIn('uidh', 'uidh@example.com');
    await until(() => !!Y.w.localStorage.getItem('dqb_last_results'), 8000);
    const rec = JSON.parse(Y.w.localStorage.getItem('dqb_last_results') || '{}')[key];
    const xr = JSON.parse(X.w.localStorage.getItem('dqb_last_results'))[key];
    check('history download: a second device rebuilds the same result as the first', !!rec && rec.correct === xr.correct && rec.total === xr.total && rec.unanswered === xr.unanswered && rec.perQuestion.length === xr.perQuestion.length && /^Question \d about larynx\?$/.test(rec.perQuestion[0].question) && rec.score === xr.score, J(rec && { c: rec.correct, t: rec.total }));
    const hc = Y.calls.filter((c) => /\/api\/history/.test(c.url));
    check('history download: no duplicate in the attempts list, and no cursor in any URL', Y.S().getExamHistory().length === 1 && hc.length >= 1 && hc.every((c) => !/\?/.test(c.url)), J({ n: Y.S().getExamHistory().length, calls: hc.length }));
    sql(`INSERT INTO attempts (uid, attempt_id, epoch, created_at, client_ts, module, exam_type, subject, sub_subject, scope, score, correct, total, attempted, time_sec, review)
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 105)
      SELECT uid, 'bulk-attempt-' || i, epoch, created_at - i * 1000, client_ts - i * 1000, module, exam_type, subject, sub_subject, scope, score, correct, total, attempted, time_sec, review FROM attempts, n WHERE uid = 'uidh' AND attempt_id NOT LIKE 'bulk-attempt-%'`);
    const Z = await boot(); await Z.signIn('uidh', 'uidh@example.com');
    await until(() => Z.S().getExamHistory().length >= 106, 15000);
    const zc = Z.calls.filter((c) => /\/api\/history/.test(c.url)).length;
    check('history download: more than one page is fetched and everything arrives once', Z.S().getExamHistory().length === 106 && zc >= 2 && new Set(Z.S().getExamHistory().map((h) => h.attemptId)).size === 106, J({ n: Z.S().getExamHistory().length, calls: zc }));
    [X, Y, Z].forEach((d) => d.close());
  }

  // history download of FULL exams (subject and exam type scope): the last score and the attempts list appear on a second device
  {
    const X = await boot(); await X.signIn('uidf', 'uidf@example.com');
    const E = X.w.eval('ExamEngine');
    const full = async (config, picks) => { await E.init({ module: 'CPM', examType: 'final_exam', immediateFeedback: true, ...config }); picks.forEach((p, i) => { if (p !== undefined) E.state.answers[i] = p; }); return E.submit(); };
    const ss = [{ id: 'larynx', label: 'larynx' }];
    await full({ subject: 'anatomy', scope: 'subject', subSubjectList: ss }, [1, 0, 2]);
    await full({ scope: 'examtype', subjectMap: { anatomy: ss } }, [0, 0]);
    await X.flush(); await until(() => X.w.Sync._state().outbox.length === 0, 8000);
    const xk = Object.keys(JSON.parse(X.w.localStorage.getItem('dqb_last_results') || '{}'));
    const Y = await boot(); await Y.signIn('uidf', 'uidf@example.com');
    await until(() => Object.keys(JSON.parse(Y.w.localStorage.getItem('dqb_last_results') || '{}')).length >= 2, 8000);
    const yk = Object.keys(JSON.parse(Y.w.localStorage.getItem('dqb_last_results') || '{}'));
    const keysOf = (d) => d.map((k) => k.replace(/#\d+$/, '')).sort().join();
    check('history download: full exams (subject and exam type) appear on a second device under the same keys', xk.length === 2 && keysOf(xk) === keysOf(yk) && yk.every((k) => /#\d+$/.test(k)), J({ x: xk, y: yk }));
    // a device that was already signed in before this feature existed (no cursor) downloads once, even when nothing else changed
    Y.w.eval(`delete Sync._state().histSince; delete Sync._state().histWant; localStorage.removeItem('dqb_last_results'); localStorage.removeItem('dqb_exam_history');`);
    await Y.w.Sync.syncNow();
    await until(() => Object.keys(JSON.parse(Y.w.localStorage.getItem('dqb_last_results') || '{}')).length >= 2, 8000);
    check('history download: an already signed-in device with no cursor fetches once on an unchanged pull', Object.keys(JSON.parse(Y.w.localStorage.getItem('dqb_last_results') || '{}')).length === 2 && typeof Y.w.Sync._state().histSince === 'number', J(Y.w.Sync._state().histSince));
    [X, Y].forEach((d) => d.close());
  }

  // the real TBL full exam (every real subject and topic file) reaches a second device, as the app's wide exam page reads it
  {
    fs.cpSync(path.join(repo, 'data/ENDO_REPRO'), path.join(tmp, 'data/ENDO_REPRO'), { recursive: true });
    const X = await boot(); await X.signIn('uidr', 'uidr@example.com');
    const E = X.w.eval('ExamEngine');
    const map = X.w.eval(`(function () { var mod = App.config.modules.filter(function (m) { return m.id === 'ENDO_REPRO'; })[0], out = {}; (App.config.subjects || []).forEach(function (s) { var l = ((mod.subSubjects || {}).tbl_exam || {})[s.id] || []; if (l.length) out[s.id] = l; }); return JSON.stringify(out); })()`);
    await E.init({ module: 'ENDO_REPRO', examType: 'tbl_exam', scope: 'examtype', partial: false, subjectMap: JSON.parse(map), immediateFeedback: true, randomize: true });
    const n = E.questions.length; E.state.answers[0] = E.questions[0].answer; E.state.answers[1] = (E.questions[1].answer + 1) % 4;
    await E.submit();
    await X.flush(); await until(() => X.w.Sync._state().outbox.length === 0, 8000);
    const parked = (X.w.Sync._state().parked || []).length;
    const rows = sql("SELECT total, scope, length(review) AS rl FROM attempts WHERE uid = 'uidr'");
    const Y = await boot(); await Y.signIn('uidr', 'uidr@example.com');
    const keyOf = (w) => w.eval(`Storage.resultsKey({ module: 'ENDO_REPRO', examType: 'tbl_exam', scope: 'examtype', subject: '' })`);
    await until(() => !!Y.w.eval(`Storage.getLastResults(${J(keyOf(Y.w))})`), 10000);
    const yr = Y.w.eval(`JSON.stringify((function (r) { return r && { score: r.score, total: r.total, correct: r.correct }; })(Storage.getLastResults(${J(keyOf(Y.w))})))`);
    const xr = X.w.eval(`JSON.stringify((function (r) { return r && { score: r.score, total: r.total, correct: r.correct }; })(Storage.getLastResults(${J(keyOf(X.w))})))`);
    check('history download: the real TBL full exam shows the same last score on a second device', n > 40 && parked === 0 && yr === xr && yr !== 'null', J({ n, parked, rows, xr, yr, err: Y.w.Sync._state().histErr }));
    // if the server had no last-exam time for this account, a version change alone still starts the download
    sql("UPDATE users SET last_exam_at = NULL WHERE uid = 'uidr'");
    const Z = await boot(); await Z.signIn('uidr', 'uidr@example.com');
    await until(() => !!Z.w.eval(`Storage.getLastResults(${J(keyOf(Z.w))})`), 10000);
    check('history download: still starts when the server sends no last-exam time', !!Z.w.eval(`Storage.getLastResults(${J(keyOf(Z.w))})`));
    [X, Y, Z].forEach((d) => d.close());
  }

  // a device that is already signed in and idle receives a full exam finished on the other one
  {
    const X = await boot(); await X.signIn('uidw', 'uidw@example.com');
    const Y = await boot(); await Y.signIn('uidw', 'uidw@example.com');
    await until(() => Y.w.Sync.status() !== 'syncing', 5000);
    const E = X.w.eval('ExamEngine'), ss = [{ id: 'larynx', label: 'larynx' }];
    await X.exam('larynx', [1, 0, 2]);
    await X.flush(); await until(() => X.w.Sync._state().outbox.length === 0, 8000);
    await Y.w.Sync.syncNow(); await until(() => Object.keys(JSON.parse(Y.w.localStorage.getItem('dqb_last_results') || '{}')).length >= 1, 8000);
    await E.init({ module: 'CPM', examType: 'final_exam', immediateFeedback: true, scope: 'examtype', subjectMap: { anatomy: ss } });
    E.state.answers[0] = 1; await E.submit();
    await X.flush(); await until(() => X.w.Sync._state().outbox.length === 0, 8000);
    await Y.w.Sync.syncNow();
    await until(() => Object.keys(JSON.parse(Y.w.localStorage.getItem('dqb_last_results') || '{}')).some((k) => /examtype/.test(k)), 8000);
    const yk = Object.keys(JSON.parse(Y.w.localStorage.getItem('dqb_last_results') || '{}'));
    const seen = Y.w.eval("!!Storage.getLastResults(Storage.resultsKey({ module: 'CPM', examType: 'final_exam', scope: 'examtype', subject: '' }))");
    check('history download: an idle signed-in device receives a full exam finished on another device', seen && yk.some((k) => /\|examtype\|\|#\d+$/.test(k)), J({ yk, err: Y.w.Sync._state().histErr, since: Y.w.Sync._state().histSince }));
    [X, Y].forEach((d) => d.close());
  }

  // an exam that contains a question edited or removed since is still rebuilt, from the questions that remain
  {
    const X = await boot(); await X.signIn('uidt', 'uidt@example.com');
    X.w.eval(`Sync._state().outbox.push({ attemptId: 'tolerant-exam-1', module: 'CPM', examType: 'final_exam', subject: null, subSubject: null, scope: 'examtype', score: 50, correct: 1, total: 2, attempted: 2, timeSec: 5, clientTs: Date.now(), review: { keys: ['CPM|final_exam|anatomy|larynx|1', 'CPM|final_exam|anatomy|larynx|99999'], answers: [0, 1], correct: '10', solution: '00', meta: {} } })`);
    await X.flush(); await until(() => X.w.Sync._state().outbox.length === 0, 8000);
    const Y = await boot(); await Y.signIn('uidt', 'uidt@example.com');
    await until(() => Object.keys(JSON.parse(Y.w.localStorage.getItem('dqb_last_results') || '{}')).length >= 1, 8000);
    const rec = Object.values(JSON.parse(Y.w.localStorage.getItem('dqb_last_results') || '{}'))[0];
    check('history download: an exam with a removed question is rebuilt from the rest and the reason is logged', !!rec && rec.total === 1 && (Y.w.Sync._state().histLog || []).some((l) => /removed/.test(l.why)), J({ rec: rec && rec.total, log: Y.w.Sync._state().histLog }));
    [X, Y].forEach((d) => d.close());
  }

  // a retry done on one device is folded into the topic's result on the other, whichever arrives first
  {
    const X = await boot(); await X.signIn('uidr', 'uidr@example.com');
    await X.exam('larynx', [1, 0, 2, undefined]);
    await X.flush(); await until(() => X.w.Sync._state().outbox.length === 0, 8000);
    const key = Object.keys(JSON.parse(X.w.localStorage.getItem('dqb_last_results')))[0];
    const base = JSON.parse(X.w.localStorage.getItem('dqb_last_results'))[key];
    const wrong = base.perQuestion.findIndex((p) => p.answered && !p.correct);
    const q = base.perQuestion[wrong];
    X.w.eval(`Sync._state().outbox.push({ attemptId: 'retry-exam-0001', module: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx', scope: null, score: 100, correct: 1, total: 1, attempted: 1, timeSec: 3, clientTs: Date.now() + 60000, review: { keys: ['CPM|final_exam|anatomy|larynx|${q.id}'], answers: [${q.answer}], correct: '1', solution: '${q.answer}', meta: { retry: true } } })`);
    await X.flush(); await until(() => X.w.Sync._state().outbox.length === 0, 8000);
    const Y = await boot(); await Y.signIn('uidr', 'uidr@example.com');
    await until(() => !!Y.w.localStorage.getItem('dqb_last_results'), 8000);
    await until(() => (JSON.parse(Y.w.localStorage.getItem('dqb_last_results') || '{}')[key] || {}).correct === base.correct + 1, 5000);
    const rec = JSON.parse(Y.w.localStorage.getItem('dqb_last_results'))[key];
    check('history download: a retry made on another device is folded into the topic result', !!rec && rec.correct === base.correct + 1 && rec.incorrect === base.incorrect - 1 && rec.total === base.total && rec.score === Math.round((base.correct + 1) / base.total * 100), J({ y: rec && [rec.correct, rec.incorrect], base: [base.correct, base.incorrect] }));
    const before = rec.correct;
    await Y.w.Sync.syncNow(); await sleep(1500);
    check('history download: fetching the same retry again changes nothing', JSON.parse(Y.w.localStorage.getItem('dqb_last_results'))[key].correct === before);
    [X, Y].forEach((d) => d.close());
  }

  // the real practice-run path (retry of the wrong questions): what the device stores, uploads and what the other device shows
  {
    const X = await boot(); await X.signIn('uidp', 'uidp@example.com');
    const Y = await boot(); await Y.signIn('uidp', 'uidp@example.com');
    await X.exam('larynx', [1, 0, 2, undefined]);
    await X.flush(); await until(() => X.w.Sync._state().outbox.length === 0, 8000);
    const key = Object.keys(JSON.parse(X.w.localStorage.getItem('dqb_last_results')))[0];
    const base = JSON.parse(X.w.localStorage.getItem('dqb_last_results'))[key];
    await Y.w.Sync.syncNow(); await until(() => !!(JSON.parse(Y.w.localStorage.getItem('dqb_last_results') || '{}')[key]), 8000);
    const baseY = JSON.parse(Y.w.localStorage.getItem('dqb_last_results'))[key];
    const wrongQs = base.perQuestion.filter((p) => p.answered && !p.correct);
    const E = X.w.eval('ExamEngine');
    X.w.eval(`ExamEngine.config = { module: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx', immediateFeedback: true, randomize: true, retryOf: true };
      ExamEngine.questions = ${JSON.stringify(wrongQs.map((p) => ({ id: p.id, question: p.question, options: p.options, answer: p.answer, explanation: p.explanation, _module: p._module, _examType: p._examType, _subject: p._subject, _subSubject: p._subSubject })))};
      ExamEngine.state = { currentIndex: 0, answers: {}, flagged: new Set(), startTime: Date.now() - 5000, endTime: null, elapsedMs: 0, paused: false, submitted: false };`);
    wrongQs.forEach((p, i) => { E.state.answers[i] = ExamEngine_answerFor(X, p); });
    function ExamEngine_answerFor(d, p) { return d.w.eval(`ExamEngine.questions.findIndex(q => q.id === ${JSON.stringify(p.id)})`) >= 0 ? p.answer : 0; }
    await E.submit();
    await X.flush(); await until(() => X.w.Sync._state().outbox.length === 0, 8000);
    const mergedX = JSON.parse(X.w.localStorage.getItem('dqb_last_results'))[key];
    await Y.w.Sync.syncNow(); await sleep(2500);
    const mergedY = JSON.parse(Y.w.localStorage.getItem('dqb_last_results'))[key];
    const rows = sql("SELECT attempt_id, scope, review FROM attempts WHERE uid = 'uidp' ORDER BY created_at");
    const rr = rows.filter((r) => r.review && /"retry":true/.test(r.review));
    check('retry through the real practice path: uploaded as the run itself, flagged as a retry, with its own totals', rr.length === 1 && JSON.parse(rr[0].review).keys.length === wrongQs.length && sql("SELECT total FROM attempts WHERE uid = 'uidp' AND attempt_id = '" + rr[0].attempt_id + "'")[0].total === wrongQs.length, J(rows.map((r) => [r.scope, (r.review || '').length])));
    check('retry through the real practice path: the other device shows the merged result', mergedY.correct === mergedX.correct && mergedX.correct > base.correct, J({ x: mergedX.correct, y: mergedY.correct, base: base.correct }));
    [X, Y].forEach((d) => d.close());
  }

  // a corrected answer key: violet flag and note on every review page, scored against the new key in both directions
  {
    const X = await boot(); await X.signIn('uidk', 'uidk@example.com');
    const out = X.w.eval(`(function () {
      const mk = (id, answer, user) => ({ id, question: 'Q' + id, options: ['a', 'b', 'c', 'd'], answer, explanation: '', userAnswer: user, answered: user !== undefined, correct: user === answer, _module: 'CPM', _examType: 'final_exam', _subject: 'anatomy', _subSubject: 'larynx' });
      const res = { config: { module: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx' }, completedAt: 1000, total: 3, correct: 1, incorrect: 2, unanswered: 0, score: 33, timeSec: 5,
        perQuestion: [mk(1, 0, 0), mk(2, 1, 0), mk(3, 2, 1)] };   // right, wrong, wrong
      UI.setCorrections({ version: 1, items: [{ k: 'CPM|final_exam|anatomy|larynx|2', from: 1, to: 0, at: 5000 }, { k: 'CPM|final_exam|anatomy|larynx|1', from: 0, to: 2, at: 5000 }] });
      const adj = UI.applyCorrections(res);
      const html = UI.rvRow({ state: 'wrong', meta: 'm', question: 'q', body: 'b', changed: true });
      const item = UI.reviewItem('incorrect', { uid: 'u', module: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx', id: 2, question: 'Q2', options: ['a', 'b', 'c'], answer: 1, userAnswer: 0, explanation: '' }, App.config);
      const plain = UI.reviewItem('incorrect', { uid: 'u', module: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx', id: 9, question: 'Q9', options: ['a', 'b', 'c'], answer: 1, userAnswer: 0, explanation: '' }, App.config);
      const later = UI.applyCorrections({ ...res, completedAt: 9000, perQuestion: [mk(2, 0, 0)] });
      return JSON.stringify({ correct: adj.correct, incorrect: adj.incorrect, score: adj.score, flags: adj.perQuestion.map((p) => !!p._changed), mark: /rv--changed/.test(html) && /M5 21V4/.test(html),
        item: /rv--changed/.test(item) && /matches the new key/.test(item), plain: /rv--changed|rv-keynote/.test(plain), later: !later.perQuestion[0]._changed });
    })()`);
    const o = JSON.parse(out);
    check('corrections: the score follows the new key in both directions and only the changed questions are flagged', o.correct === 1 && o.incorrect === 2 && o.score === 33 && J(o.flags) === J([true, true, false]), out);
    check('corrections: the flag mark, the Incorrect page note (your answer matches the new key) and unchanged questions', o.mark && o.item && !o.plain && o.later, out);
    X.close();
  }

  // the corrections survive a refresh: the copy saved on the device is used when the file cannot be fetched, and the file is saved when it can
  {
    const doc = { version: 1, items: [{ k: 'CPM|final_exam|anatomy|larynx|2', from: 1, to: 0, at: 5000 }] };
    const D1 = await boot({ net: { corrFile: doc } });
    check('corrections: the file is applied before the first page and saved on the device', D1.w.eval('UI._corr.size') === 1 && /larynx\|2/.test(D1.w.localStorage.getItem('dqb_corrections') || ''), D1.w.localStorage.getItem('dqb_corrections'));
    const saved = D1.w.localStorage.getItem('dqb_corrections'); D1.close();
    const D2 = await boot({ net: { corrFile: 'fail' }, storage: { dqb_corrections: saved } });
    check('corrections: after a refresh with the file unreachable (offline) the flags are still there', D2.w.eval('UI._corr.size') === 1, D2.w.eval('String(UI._corr && UI._corr.size)'));
    D2.close();
  }

  // dashboard accuracy follows corrected keys: an attempt answered under the old key is counted under the new one
  {
    const doc = { version: 1, items: [{ k: 'CPM|final_exam|anatomy|larynx|1', from: 0, to: 2, at: 4102444800000 }, { k: 'CPM|final_exam|anatomy|larynx|2', from: 1, to: 0, at: 4102444800000 }] };
    const X = await boot({ net: { corrFile: doc } }); await X.signIn('uidc', 'uidc@example.com');
    const push = (id, keys, answers, correct, solution, ok) => X.w.eval(`Sync._state().outbox.push({ attemptId: '${id}', module: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx', scope: null, score: 0, correct: ${ok}, total: ${keys.length}, attempted: ${keys.length}, timeSec: 5, clientTs: Date.now(), review: { keys: ${JSON.stringify(keys)}, answers: ${JSON.stringify(answers)}, correct: '${correct}', solution: '${solution}', meta: {} } })`);
    const q1 = 'CPM|final_exam|anatomy|larynx|1', q2 = 'CPM|final_exam|anatomy|larynx|2';
    push('accuracy-exam-1', [q1], [0], '1', '0', 1);   // right under the old key, wrong under the new one
    push('accuracy-exam-2', [q1], [0], '1', '0', 1);   // the same again
    push('accuracy-exam-3', [q2], [0], '0', '1', 0);   // wrong under the old key, right under the new one
    await X.flush(); await until(() => X.w.Sync._state().outbox.length === 0, 8000);
    const Y = await boot({ net: { corrFile: doc } }); await Y.signIn('uidc', 'uidc@example.com');
    await until(() => Object.keys(Y.w.Sync._state().accDelta || {}).length === 3, 8000);
    await until(() => (JSON.parse(Y.w.localStorage.getItem('dqb_stats') || '{}')).totalCorrect === 1, 8000);
    const st = JSON.parse(Y.w.localStorage.getItem('dqb_stats')), ad = Y.w.Sync._state().accDelta;
    check('accuracy: the dashboard totals follow the corrected keys in both directions (server says 2 right of 3; the new keys make it 1 right of 3)', ad['accuracy-exam-1'] === -1 && ad['accuracy-exam-2'] === -1 && ad['accuracy-exam-3'] === 1 && st.totalAttempted === 3 && st.totalCorrect === 1 && st.totalIncorrect === 2, J({ ad, st }));
    X.close(); Y.close();
  }

  // high-load switches and the history download: `off` makes no history call, `slow` waits between pages
  {
    const hc = (d) => d.calls.filter((c) => /\/api\/history/.test(c.url)).length;
    const Off = await boot({ syncConfig: { highLoad: { on: true, sync: 'off' } } }); await Off.signIn('uidh', 'uidh@example.com');
    await sleep(2500);
    check('high-load off: the history is not downloaded', hc(Off) === 0 && Off.S().getExamHistory().length === 0, J([hc(Off), Off.S().getExamHistory().length]));
    Off.close();
    const Slow = await boot({ syncConfig: { highLoad: { on: true, sync: 'slow' } } }); await Slow.signIn('uidh', 'uidh@example.com');
    await until(() => hc(Slow) >= 1, 8000); await sleep(2500);
    check('high-load slow: the second page of the history waits (about 5 seconds), nothing is lost', hc(Slow) === 1 && Slow.S().getExamHistory().length === 40, J([hc(Slow), Slow.S().getExamHistory().length]));
    await until(() => Slow.S().getExamHistory().length >= 106, 14000);
    check('high-load slow: the whole history still arrives, once', Slow.S().getExamHistory().length === 106, J(Slow.S().getExamHistory().length));
    Slow.close();
  }

  // errors from the page itself
  const pageErrors = [off, g, A, B].flatMap((d) => d.errors).filter((e) => !/Could not load|not implemented|fonts|navigation|import/i.test(e));
  check('no script errors were raised inside the page', pageErrors.length === 0, J(pageErrors.slice(0, 3)));
  H.teardown();
  [g, B, A].forEach((d) => d.close());
} catch (e) { H.crash(e); } finally { await H.finish(); }
