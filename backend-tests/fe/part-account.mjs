// Front-end test part: account. Run alone with: node fe/part-account.mjs   (or all parts: node run-frontend.mjs)
import * as H from './harness.mjs';
const { BASE, PROJECT, GH_PORT, J, JSDOM, PORT, ResourceLoader, SITE_DIR, SignJWT, VirtualConsole, att, attNow, boot, check, crypto, deviceCount, ex, exportJWK, fileURLToPath, fs, generateKeyPair, ghLog, ghServer, good, hdr, here, http, jwk, openAcct, os, path, qfile, repo, sc, server, shaOf, signOut, sleep, slog, spawn, spawnSync, sql, tmp, token, until, visible, wr } = H;

await H.ready();
try {
  // This part runs alone, so it creates the bystander account that two checks below rely on (uidP1: 3 uploaded exams)
  { const seed = await boot(); await seed.signIn('uidP1', 'p1@example.com');
    for (let i = 0; i < 3; i++) { await seed.exam('larynx', [1]); await seed.flush(); }
    check('seed: a second account with three uploaded exams exists on the server', att('uidP1').n === 3, J(att('uidP1')));
    seed.close(); }

  // ===== Account window: reset progress, delete account =====
  const wipeBtn = (d) => d.w.document.getElementById('wipe-history-btn');
  const gd = await boot();
  check('D1: guest still sees the header Reset Progress button', wipeBtn(gd).hidden === false);
  await gd.signIn('uidD1', 'd1@example.com');
  check('D1: signed in: header Reset Progress button is hidden', wipeBtn(gd).hidden === true);
  await gd.exam('larynx', [1, 0, 2], [3]); await gd.flush();
  let dv = await openAcct(gd);
  check('D2: account window has Reset progress and Delete account', !!dv.querySelector('[data-acct=reset-progress]') && !!dv.querySelector('[data-acct=to-delete]'));
  check('D2: account window keeps Reset password and Sign out', !!dv.querySelector('[data-acct=send-reset]') && !!dv.querySelector('[data-acct=signout]'));
  dv.querySelector('[data-acct=reset-progress]').click(); await sleep(300);
  check('D3: Reset progress closes the account window and opens the confirmation', gd.w.document.getElementById('account-modal').style.display === 'none' && gd.w.document.getElementById('wipe-modal').style.display === 'flex');
  gd.w.document.getElementById('wipe-cancel-btn').click(); await sleep(30);
  check('D3: cancelling resets nothing', gd.S().getExamHistory().length === 1 && sql(`SELECT reset_epoch e FROM users WHERE uid='uidD1'`)[0].e === 0);
  dv = await openAcct(gd); dv.querySelector('[data-acct=reset-progress]').click(); await sleep(30);
  gd.w.document.getElementById('wipe-confirm-btn').click();
  await until(() => sql(`SELECT reset_epoch e FROM users WHERE uid='uidD1'`)[0].e === 1, 8000);
  check('D3: confirming resets here and on the server, and keeps flags', gd.S().getExamHistory().length === 0 && gd.S().getFlagged().length === 1 && sql(`SELECT reset_epoch e FROM users WHERE uid='uidD1'`)[0].e === 1);

  // delete account (password user)
  await gd.exam('larynx', [1, 1]); await gd.flush();
  dv = await openAcct(gd); dv.querySelector('[data-acct=to-delete]').click(); await sleep(30);
  dv = gd.w.document.getElementById('account-view');
  check('D4: delete explains it is permanent and asks for the password', !!dv.querySelector('input[name=password]') && /cannot be undone/.test(dv.textContent));
  gd.w.document.querySelector('[data-acct=delete-go]').click(); await sleep(60);
  check('D4: empty password is refused', /Enter your password/.test(gd.w.document.getElementById('acct-error').textContent) && sql(`SELECT COUNT(*) n FROM users WHERE uid='uidD1'`)[0].n === 1);
  const pwIn = () => gd.w.document.getElementById('account-view').querySelector('input[name=password]');
  pwIn().value = 'wrong'; gd.w.document.querySelector('[data-acct=delete-go]').click(); await sleep(300);
  check('D4: wrong password: error shown, nothing deleted, still signed in', /Incorrect email or password/.test(gd.w.document.getElementById('acct-error').textContent) && sql(`SELECT COUNT(*) n FROM users WHERE uid='uidD1'`)[0].n === 1 && gd.w.Sync.owner() === 'uidD1');
  pwIn().value = 'right'; gd.net.offline = true; gd.w.document.querySelector('[data-acct=delete-go]').click(); await sleep(900);
  check('D5: offline: nothing deleted anywhere, local data intact, still signed in', /Nothing was deleted/.test(gd.w.document.getElementById('acct-error').textContent) && sql(`SELECT COUNT(*) n FROM users WHERE uid='uidD1'`)[0].n === 1 && gd.S().getFlagged().length === 1 && gd.w.Sync.owner() === 'uidD1');
  gd.net.offline = false;
  pwIn().value = 'right'; gd.w.document.querySelector('[data-acct=delete-go]').click();
  await until(() => gd.w.Sync.owner() === 'guest', 8000); await sleep(200);
  const gone = ['users', 'scopes', 'attempts'].map((t) => sql(`SELECT COUNT(*) n FROM ${t} WHERE uid='uidD1'`)[0].n);
  check('D6: account deleted: server has no rows for it and the sign-in itself was deleted', J(gone) === J([0, 0, 0]) && gd.deletedFirebase === true, J(gone));
  check('D6: this device is cleared: no history, flags, sync store or account backups', gd.S().getExamHistory().length === 0 && gd.S().getFlagged().length === 0 && !gd.w.localStorage.getItem('dqb_sync') && !Object.keys(gd.storage()).some((k) => k.startsWith('dqb_backup_account_')));
  check('D6: header is back to guest (Sign in visible, Reset Progress visible)', visible(hdr(gd).signin) && !visible(hdr(gd).acct) && wipeBtn(gd).hidden === false);
  check('D6: other accounts were not touched', att('uidP1').n === 3);

  // Google user: confirms through Google, no password field
  const gg = await boot();
  await gg.signIn('uidD3', 'd3@gmail.com', 'google.com'); await gg.exam('larynx', [1, 1]); await gg.flush();
  dv = await openAcct(gg); dv.querySelector('[data-acct=to-delete]').click(); await sleep(30);
  check('D7: Google account: no password field, explains the Google confirmation', !gg.w.document.getElementById('account-view').querySelector('input[name=password]') && /Google again/.test(gg.w.document.getElementById('account-view').textContent));
  gg.w.document.querySelector('[data-acct=delete-go]').click();
  await until(() => gg.w.Sync.owner() === 'guest', 8000); await sleep(200);
  check('D7: Google account deleted after re-confirming with Google', gg.googleReauth === true && sql(`SELECT COUNT(*) n FROM users WHERE uid='uidD3'`)[0].n === 0 && sql(`SELECT COUNT(*) n FROM attempts WHERE uid='uidD3'`)[0].n === 0);

  // the sign-in removal fails after the data is gone: data stays deleted and the device is cleared
  const gf = await boot();
  await gf.signIn('uidD4', 'd4@example.com'); await gf.exam('larynx', [1, 1]); await gf.flush();
  gf.net.failDelete = true;
  dv = await openAcct(gf); dv.querySelector('[data-acct=to-delete]').click(); await sleep(30);
  gf.w.document.getElementById('account-view').querySelector('input[name=password]').value = 'right';
  gf.w.document.querySelector('[data-acct=delete-go]').click();
  await until(() => gf.w.Sync.owner() === 'guest', 8000); await sleep(200);
  check('D8: if removing the sign-in fails, the data is still deleted and this device is signed out and cleared', sql(`SELECT COUNT(*) n FROM users WHERE uid='uidD4'`)[0].n === 0 && gf.S().getExamHistory().length === 0 && !gf.w.localStorage.getItem('dqb_sync'));
  check('D8: nothing re-uploads afterwards', (await sleep(1500), sql(`SELECT COUNT(*) n FROM users WHERE uid='uidD4'`)[0].n === 0));
  [gd, gg, gf].forEach((d) => d.close());

  // ===== Signing in to an account that was reset before: no false 'reset on another device' notice =====
  const R1 = await boot();
  await R1.signIn('uidR1', 'r1@example.com');
  await R1.exam('larynx', [1, 1]); await R1.flush();
  R1.S().wipeHistory(); await R1.flush();                    // account is now at reset count 1
  await R1.exam('pharynx', [1, 1, 1]); await R1.flush();     // fresh data after the reset
  await signOut(R1);
  const R2 = await boot();
  const toasts = []; { const U = R2.lex('UI'); const o = U.toast; U.toast = function (m) { toasts.push(String(m)); return o.apply(U, arguments); }; }
  await R2.signIn('uidR1', 'r1@example.com'); await until(() => R2.S().getExamHistory().length === 1, 8000); await sleep(300);
  check('R: first sign-in to a reset account shows its data and NO "reset on another device" notice', R2.S().getExamHistory().length === 1 && R2.S().getStats().completedExams === 1 && !toasts.some((m) => /another device/.test(m)), J(toasts));
  // a real reset from another device is still announced on a device that already had the account loaded
  R1.close();
  const R3 = await boot();
  await R3.signIn('uidR1', 'r1@example.com'); await until(() => R3.S().getExamHistory().length === 1, 8000);
  R2.S().wipeHistory(); await R2.flush();
  const toasts3 = []; { const U = R3.lex('UI'); const o = U.toast; U.toast = function (m) { toasts3.push(String(m)); return o.apply(U, arguments); }; }
  await R3.exam('larynx', [1]); await R3.flush(); await sleep(300);
  check('R: a real reset on another device is still announced, and this device follows it', toasts3.some((m) => /another device/.test(m)) && R3.S().getExamHistory().length === 0, J(toasts3) + ' hist=' + R3.S().getExamHistory().length);
  [R2, R3].forEach((d) => d.close());

  // ===== Loading cover while a freshly signed-in device fetches its account =====
  const L1 = await boot();
  L1.net.delayMs = 900;
  const lp = L1.signIn('uidP1', 'p1@example.com');
  await sleep(350);
  check('L: a cover is shown while the account loads (no empty-dashboard flash)', !!L1.w.document.getElementById('sync-loading') && /Loading your progress/.test(L1.w.document.getElementById('sync-loading').textContent));
  await lp; await until(() => !L1.w.document.getElementById('sync-loading'), 4000);
  await until(() => L1.S().getExamHistory().length >= 1, 8000);   // the attempts list comes through the history download, just after the pull
  check('L: the cover is gone once the data has loaded, and the data is there', !L1.w.document.getElementById('sync-loading') && L1.S().getExamHistory().length >= 1);
  const L2 = await boot();
  L2.net.offline = true;
  await L2.signIn('uidP1', 'p1@example.com'); await sleep(300);
  check('L: signing in while offline never leaves the cover stuck', !L2.w.document.getElementById('sync-loading'));
  L1.net.delayMs = 0; await L1.signIn('uidP1', 'p1@example.com'); await sleep(200);
  check('L: no cover on later syncs of an already-loaded device', !L1.w.document.getElementById('sync-loading'));
  [L1, L2].forEach((d) => d.close());

  // ===== Deleting needs a recent sign-in (checked by the server) =====
  const SD = await boot();
  await SD.signIn('uidSD', 'sd@example.com'); await SD.exam('larynx', [1, 1]); await SD.flush();
  SD.authAge = 3600;                                          // the sign-in is an hour old
  dv = await openAcct(SD); dv.querySelector('[data-acct=to-delete]').click(); await sleep(30);
  SD.w.document.getElementById('account-view').querySelector('input[name=password]').value = 'right';
  SD.w.document.querySelector('[data-acct=delete-go]').click(); await sleep(900);
  check('S: an old sign-in cannot delete: clear message, nothing deleted, still signed in', /sign out, sign in again/.test(SD.w.document.getElementById('acct-error').textContent) && sql(`SELECT COUNT(*) n FROM users WHERE uid='uidSD'`)[0].n === 1 && SD.w.Sync.owner() === 'uidSD');
  SD.authAge = 5;                                             // after signing in again
  SD.w.document.querySelector('[data-acct=delete-go]').click();
  await until(() => SD.w.Sync.owner() === 'guest', 8000); await sleep(200);
  check('S: with a fresh sign-in the same deletion goes through', sql(`SELECT COUNT(*) n FROM users WHERE uid='uidSD'`)[0].n === 0);
  SD.close();


  // ===== Account name, navy avatar, animation hooks, Sync now cooldown =====
  {
    const submit = (d, form) => form.dispatchEvent(new d.w.Event('submit', { bubbles: true, cancelable: true }));
    const setVals = (form, v) => Object.entries(v).forEach(([k, x]) => { form.elements[k].value = x; });
    const nameRow = (uid) => (sql(`SELECT first_name f, last_name l FROM users WHERE uid='${uid}'`) || [])[0];

    // -- sign-up form and validation
    const NM = await boot();
    NM.signUps = 0;
    NM.provider.signUpEmail = async (email) => { NM.signUps++; await NM.signIn('uidNM', email); };
    hdr(NM).signin.click(); await sleep(50);
    NM.w.document.querySelector('[data-acct=to-signup]').click(); await sleep(30);
    let form = NM.w.document.getElementById('acct-form');
    const order = Array.from(form.elements).map((e) => e.name).filter(Boolean);
    check('N: sign-up asks for first name (required) and last name (optional), before the email',
      order.indexOf('first') === 0 && order.indexOf('last') === 1 && order.indexOf('email') === 2 && form.elements.first.required && !form.elements.last.required &&
      form.elements.first.getAttribute('autocomplete') === 'given-name' && form.elements.last.getAttribute('autocomplete') === 'family-name');
    setVals(form, { first: '  ', last: '', email: 'nm@example.com', password: 'secret1', confirm: 'secret1' }); submit(NM, form); await sleep(60);
    check('N: blank first name is refused before any account is created', /first name/i.test(NM.w.document.getElementById('acct-error').textContent) && NM.signUps === 0);
    setVals(form, { first: 'Fuck', last: '' }); submit(NM, form); await sleep(60);
    check('N: a blocked name is refused before any account is created', /different name/i.test(NM.w.document.getElementById('acct-error').textContent) && NM.signUps === 0);
    setVals(form, { first: 'Kareem', last: 'Mohamed' }); submit(NM, form);
    await until(() => nameRow('uidNM') && nameRow('uidNM').f === 'Kareem', 6000); await sleep(300);
    check('N: sign-up creates the account and the server stores the name', NM.signUps === 1 && J(nameRow('uidNM')) === J({ f: 'Kareem', l: 'Mohamed' }), J(nameRow('uidNM')));
    check('N: the queued name is cleared once saved', NM.w.localStorage.getItem('dqb_pending_name') === null);

    // -- account window: navy generic avatar, Dr. name, email
    let av2 = await openAcct(NM);
    const avatar = av2.querySelector('.acct-avatar');
    check('N: avatar is a generic user icon, not a letter', !!avatar && !!avatar.querySelector('svg') && avatar.textContent.trim() === '');
    check('N: account shows "Dr. Kareem Mohamed" with the email under it', (av2.querySelector('.acct-name') || {}).textContent === 'Dr. Kareem Mohamed' && /nm@example\.com/.test(av2.querySelector('.acct-email').textContent));
    check('N: opening the window does not replay the view-change animation, but the window itself animates in CSS',
      !av2.classList.contains('acct-swap') && /@keyframes acct-pop/.test(fs.readFileSync(path.join(SITE_DIR, 'assets/css/account.css'), 'utf8')) && /prefers-reduced-motion/.test(fs.readFileSync(path.join(SITE_DIR, 'assets/css/account.css'), 'utf8')));

    // -- a second device shows the same name
    const NB = await boot(); await NB.signIn('uidNM', 'nm@example.com'); await sleep(200);
    av2 = await openAcct(NB);
    check('N: another device shows the same name after signing in', (av2.querySelector('.acct-name') || {}).textContent === 'Dr. Kareem Mohamed');
    NB.close();

    // -- editing: prefilled, last name optional, blocked names refused, server updated
    NM.w.document.querySelector('[data-acct=to-edit-name]').click(); await sleep(30);
    form = NM.w.document.getElementById('acct-form');
    check('N: edit form is prefilled and the window plays its settle-in animation class', form.elements.first.value === 'Kareem' && form.elements.last.value === 'Mohamed' && NM.w.document.getElementById('account-view').classList.contains('acct-swap'));
    setVals(form, { first: 'Kareem', last: 'Shit' }); submit(NM, form); await sleep(80);
    check('N: edit: blocked name refused, server unchanged', /different name/i.test(NM.w.document.getElementById('acct-error').textContent) && nameRow('uidNM').l === 'Mohamed');
    setVals(form, { first: 'Karim', last: '' }); submit(NM, form);
    await until(() => nameRow('uidNM').f === 'Karim', 5000); await sleep(100);
    check('N: edit: saved (last name removed); the account view shows "Dr. Karim"', J(nameRow('uidNM')) === J({ f: 'Karim', l: null }) && (NM.w.document.querySelector('.acct-name') || {}).textContent === 'Dr. Karim', J(nameRow('uidNM')));

    // -- Google sign-in has no stored name: offer to add one, prefilled from the Google name
    const GN = await boot();
    GN.uid = 'uidGN'; await GN.cb({ uid: 'uidGN', email: 'gn@example.com', providerId: 'google.com', displayName: 'Sara Ali Hassan' }); await sleep(200);
    av2 = await openAcct(GN);
    check('N: Google account without a name: "Add your name" is offered, no empty name line', !av2.querySelector('.acct-name') && /Add your name/.test(av2.textContent));
    av2.querySelector('[data-acct=to-edit-name]').click(); await sleep(30);
    form = GN.w.document.getElementById('acct-form');
    check('N: the Google name is only a prefill (first / rest), nothing is saved until Save', form.elements.first.value === 'Sara' && form.elements.last.value === 'Ali Hassan' && !(nameRow('uidGN') && nameRow('uidGN').f));
    GN.close();

    // -- sign-up while offline: the name waits and is saved on the next sign-in
    const NO = await boot(); NO.signUps = 0;
    NO.provider.signUpEmail = async (email) => { NO.signUps++; await NO.signIn('uidNO', email); };
    NO.net.offline = true;
    hdr(NO).signin.click(); await sleep(40); NO.w.document.querySelector('[data-acct=to-signup]').click(); await sleep(30);
    form = NO.w.document.getElementById('acct-form');
    setVals(form, { first: 'Omar', last: '', email: 'no@example.com', password: 'secret1', confirm: 'secret1' }); submit(NO, form); await sleep(400);
    check('N: offline sign-up keeps the name queued (nothing lost)', !!JSON.parse(NO.w.localStorage.getItem('dqb_pending_name') || 'null') && !nameRow('uidNO'));
    NO.net.offline = false; await NO.signIn('uidNO', 'no@example.com');
    await until(() => nameRow('uidNO') && nameRow('uidNO').f === 'Omar', 6000); await sleep(300);
    check('N: queued name is saved after reconnecting, then cleared', !!nameRow('uidNO') && nameRow('uidNO').f === 'Omar' && NO.w.localStorage.getItem('dqb_pending_name') === null);
    NO.close();

    // -- a queued name is never given to a different account
    const NX = await boot({ storage: { dqb_pending_name: J({ email: 'someone@example.com', first: 'Zed', last: '' }) } });
    await NX.signIn('uidNX', 'other@example.com'); await sleep(500);
    check('N: a queued name for one email is not applied to another account', !(nameRow('uidNX') && nameRow('uidNX').f));
    NX.close();

    // -- Sync now cooldown (button only)
    const SN = await boot({ storage: { dqb_manual_sync_at: '0' } });
    await SN.signIn('uidSN', 'sn@example.com'); await sleep(200);
    let avs = await openAcct(SN);
    let btn = SN.w.document.getElementById('acct-sync-btn');
    check('C: Sync now is available when it has not been used', !!btn && !btn.disabled && btn.textContent === 'Sync now');
    const stateCalls = () => SN.calls.filter((c) => c.url.includes('/api/state')).length;
    const c0 = stateCalls();
    btn.click(); await sleep(400);
    btn = SN.w.document.getElementById('acct-sync-btn');
    check('C: pressing it syncs once and starts a countdown (disabled, shows seconds left)', stateCalls() === c0 + 1 && btn.disabled && /^Sync now \((29|30)s\)$/.test(btn.textContent), `${stateCalls() - c0} ${btn.textContent}`);
    btn.dispatchEvent(new SN.w.MouseEvent('click', { bubbles: true })); await sleep(300);
    check('C: a stray click during the cooldown does nothing (no extra request)', stateCalls() === c0 + 1);
    SN.w.document.getElementById('account-close').click(); await sleep(30);
    avs = await openAcct(SN); btn = SN.w.document.getElementById('acct-sync-btn');
    check('C: closing and reopening the window does not reset the cooldown', btn.disabled && /^Sync now \(\d+s\)$/.test(btn.textContent));
    await SN.exam('larynx', [1, 0]);
    const during = await SN.flush();
    check('C: normal syncing is untouched during the cooldown (exam uploads, nothing pending)', during === true && SN.w.Sync.pending() === 0 && sql(`SELECT COUNT(*) n FROM attempts WHERE uid='uidSN'`)[0].n === 1);
    check('C: the cooldown time is remembered across a reload (stored, not trusted beyond 30 s)', Number(SN.w.localStorage.getItem('dqb_manual_sync_at')) > Date.now() - 5000);
    SN.close();
    const SR = await boot({ storage: { dqb_manual_sync_at: String(Date.now() - 12000) } });
    await SR.signIn('uidSR', 'sr@example.com'); await sleep(200);
    await openAcct(SR);
    const secs = () => Number((/\((\d+)s\)/.exec(SR.w.document.getElementById('acct-sync-btn').textContent) || [])[1]);
    const s1 = secs();
    check('C: a recent press stored before a reload keeps the button locked with the right time left', SR.w.document.getElementById('acct-sync-btn').disabled && s1 >= 8 && s1 <= 18, String(s1));
    await sleep(2300);
    check('C: the countdown ticks down by itself without redrawing the window', secs() <= s1 - 2, `${s1} -> ${secs()}`);
    SR.close();
    const SE = await boot({ storage: { dqb_manual_sync_at: String(Date.now() - 27000) } });
    await SE.signIn('uidSE', 'se@example.com'); await sleep(200);
    await openAcct(SE);
    check('C: when the 30 s are over the button comes back on its own', await until(() => { const x = SE.w.document.getElementById('acct-sync-btn'); return x && !x.disabled && x.textContent === 'Sync now'; }, 9000, 100));
    SE.close();
    NM.close();
  }

  // ===== Email verification (unverified email accounts study as guests; nothing syncs until the address is verified) =====
  {
    const doc = (d) => d.w.document;
    const popupOpen = (d) => { const m = doc(d).getElementById('account-modal'); return m.style.display !== 'none' && !m.classList.contains('is-closing'); };
    const title = (d) => (doc(d).getElementById('account-title') || {}).textContent || '';
    const view = (d) => doc(d).getElementById('account-view');
    const apiCalls = (d) => d.calls.filter((c) => /\/api\//.test(c.url));
    const usersNamed = (uid) => sql(`SELECT COUNT(*) n FROM users WHERE uid='${uid}'`)[0].n;
    const toastsOf = (d) => { const arr = []; const U = d.lex('UI'); const o = U.toast; U.toast = function (m) { arr.push(String(m)); return o.apply(U, arguments); }; return arr; };
    const closeAcct = async (d) => { doc(d).getElementById('account-close').click(); await sleep(350); };
    const submitF = (d, form) => form.dispatchEvent(new d.w.Event('submit', { bubbles: true, cancelable: true }));
    const setF = (form, v) => Object.entries(v).forEach(([k, x]) => { form.elements[k].value = x; });

    // -- V1: an unverified sign-in leaves the device in guest mode and shows the popup
    const V1 = await boot();
    await V1.exam('larynx', [1, 0]);                                   // guest progress made before signing in
    const V1toasts = toastsOf(V1);
    await V1.signIn('uidV1', 'v1@example.com', 'password', false); await sleep(400);
    check('V1: unverified sign-in: the device stays a guest (no account bound, guest exam kept, no guest backup made)', V1.w.Sync.owner() === 'guest' && V1.S().getExamHistory().length === 1 && !V1.w.localStorage.getItem('dqb_backup_guest'));
    check('V1: unverified sign-in makes no /api call at all', apiCalls(V1).length === 0, J(apiCalls(V1)));
    check('V1: the verify popup opens by itself, names the address and mentions spam', popupOpen(V1) && /Verify your email/.test(title(V1)) && /v1@example\.com/.test(view(V1).textContent) && /spam/i.test(view(V1).textContent));
    check('V1: the popup has I have verified, Resend and Sign out, and no sync or delete controls', !!view(V1).querySelector('[data-acct=verify-check]') && !!view(V1).querySelector('[data-acct=verify-resend]') && !!view(V1).querySelector('[data-acct=signout]') && !view(V1).querySelector('#acct-sync-btn, [data-acct=to-delete], [data-acct=reset-progress]'));
    check('V1: header shows the account button and keeps the local Reset Progress button (still local-only)', visible(hdr(V1).acct) && !visible(hdr(V1).signin) && doc(V1).getElementById('wipe-history-btn').hidden === false && /not verified/.test(hdr(V1).acct.title));
    check('V1: the account button carries a dot and an accessible "not verified" label while unverified', hdr(V1).acct.classList.contains('has-dot') && /not verified/.test(hdr(V1).acct.getAttribute('aria-label')));
    await closeAcct(V1);
    await V1.signIn('uidV1', 'v1@example.com', 'password', false); await sleep(300);
    check('V1: the popup is not shown again in the same sign-in session', !popupOpen(V1));
    await V1.exam('larynx', [1]); await V1.flush(); await sleep(200);
    check('V1: exams taken while unverified stay local: nothing queued, no /api call, no database row', V1.w.Sync.pending() === 0 && apiCalls(V1).length === 0 && usersNamed('uidV1') === 0, J(apiCalls(V1)));
    check('V1: sync reports nothing to do (guest mode)', V1.w.Sync.status() !== 'syncing' && V1.w.Sync.status() !== 'error');

    // -- V2: the reduced Account view
    let av = await openAcct(V1);
    check('V2: unverified Account view: banner, I have verified, Resend, Sign out, Delete account', /Verify your account to enable cloud sync/.test(av.textContent) && !!av.querySelector('.acct-banner') && !!av.querySelector('[data-acct=verify-check]') && !!av.querySelector('[data-acct=verify-resend]') && !!av.querySelector('[data-acct=signout]') && !!av.querySelector('[data-acct=to-delete]'));
    check('V2: no Cloud sync card, Sync now, Reset progress, Edit name, Reset password or admin link', !av.querySelector('#acct-sync-btn, [data-acct=reset-progress], [data-acct=to-edit-name], [data-acct=send-reset], .acct-adminlink') && !/Cloud sync/.test(av.textContent));
    check('V2: the banner explains that progress stays on this device; the buttons are 44 px tall (class) and there is no emoji', /stays on this device/.test(av.textContent) && !!av.querySelector('.acct-actions--tall') && !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(av.textContent));

    // -- V3: Resend with a 60 s cooldown that survives a reload; "I have verified" before the link was opened
    av.querySelector('[data-acct=verify-resend]').click(); await sleep(150);
    let rb = doc(V1).getElementById('acct-resend-btn');
    check('V3: Resend sends one email, then locks for about 60 s with a countdown', V1.verifySent === 1 && rb.disabled && /\((5\d|60)s\)/.test(rb.textContent), `${V1.verifySent} ${rb.textContent}`);
    check('V3: a pressed-again Resend during the cooldown sends nothing', (() => { rb.disabled = false; rb.click(); return V1.verifySent === 1; })());
    check('V3: the cooldown is a stored timestamp (kept for a reload)', /v1@example\.com/.test(V1.w.localStorage.getItem('dqb_verify_sent') || ''));
    doc(V1).querySelector('[data-acct=verify-check]').click(); await sleep(200);
    check('V3: I have verified before opening the link: a calm "Not verified yet" line, still a guest', /Not verified yet/.test(doc(V1).getElementById('acct-verify-hint').textContent) && V1.w.Sync.owner() === 'guest' && apiCalls(V1).length === 0);
    const V3b = await boot({ storage: { dqb_verify_sent: J({ e: 'v3b@example.com', t: Date.now() - 10000 }) } });
    await V3b.signIn('uidV3b', 'v3b@example.com', 'password', false); await sleep(300);
    check('V3: after a reload the Resend button is still locked', doc(V3b).getElementById('acct-resend-btn').disabled && /\(\d+s\)/.test(doc(V3b).getElementById('acct-resend-btn').textContent));
    V3b.close();
    const V3c = await boot({ storage: { dqb_verify_sent: J({ e: 'v3c@example.com', t: Date.now() - 61000 }) } });
    V3c.net.throttleVerify = true;
    await V3c.signIn('uidV3c', 'v3c@example.com', 'password', false); await sleep(300);
    doc(V3c).getElementById('acct-resend-btn').click(); await sleep(200);
    check('V3: Firebase "too many requests" on Resend is shown plainly and nothing breaks', /Too many attempts/.test(doc(V3c).getElementById('acct-error').textContent) && V3c.w.Sync.owner() === 'guest');
    V3c.close();

    // -- V4: verification arrives: the normal sign-in path runs once (guest merge)
    V1.linkOpened = true;
    doc(V1).querySelector('[data-acct=verify-check]').click();
    await until(() => V1.w.Sync.owner() === 'uidV1', 8000);
    await sleep(600);
    const pulls1 = apiCalls(V1).filter((c) => c.url.startsWith('/api/state')).length;   // counted before any forced sync of ours
    await V1.flush();
    check('V4: after verification the account is bound and cloud sync starts', V1.w.Sync.owner() === 'uidV1' && usersNamed('uidV1') === 1);
    await until(() => att('uidV1').n === 2, 6000);
    check('V4: the guest exams made while unverified were added to the account once (2 exams, no duplicates locally)', att('uidV1').n === 2 && V1.S().getExamHistory().length === 2, `${J(att('uidV1'))} local=${V1.S().getExamHistory().length}`);
    check('V4: exactly one pull ran for the transition (the guest merge ran once)', pulls1 === 1, J(apiCalls(V1).map((c) => c.url)));
    check('V4: the person is told (toast); pressed in the Account window, it stays open and now shows the full account', V1toasts.some((m) => /verified|added to this account/i.test(m)) && popupOpen(V1) && !view(V1).querySelector('.acct-banner') && !!view(V1).querySelector('#acct-sync-btn'), J(V1toasts));
    av = await openAcct(V1);
    check('V4: the full Account view is back (Cloud sync card, Sync now, Reset progress)', !!av.querySelector('#acct-sync-btn') && !!av.querySelector('[data-acct=reset-progress]') && !av.querySelector('.acct-banner'));
    check('V4: the dot is gone once verified', !hdr(V1).acct.classList.contains('has-dot') && hdr(V1).acct.getAttribute('aria-label') === 'Account');
    check('V4: header Reset Progress button is hidden again (account reset takes over)', doc(V1).getElementById('wipe-history-btn').hidden === true);
    V1.close();

    // -- V5: sign-up and sign-in forms
    const V5 = await boot(); V5.signUps = 0;
    V5.provider.signUpEmail = async (email) => { V5.signUps++; await V5.signIn('uidV5', email, 'password', false); };
    const V5toasts = toastsOf(V5);
    hdr(V5).signin.click(); await sleep(50); doc(V5).querySelector('[data-acct=to-signup]').click(); await sleep(30);
    let f5 = doc(V5).getElementById('acct-form');
    setF(f5, { first: 'Nour', last: 'Ali', email: 'v5@example.com', password: 'secret1', confirm: 'secret1' }); submitF(V5, f5);
    await until(() => /Verify your email/.test(title(V5)), 5000); await sleep(300);
    check('V5: email sign-up sends the verification email and shows the verify view (no "Account created" toast)', V5.verifySent === 1 && /Verify your email/.test(title(V5)) && !V5toasts.some((m) => /Account created/.test(m)), `${V5.verifySent} ${J(V5toasts)}`);
    check('V5: sign-up makes no /api call and the typed name waits in storage', apiCalls(V5).length === 0 && !!JSON.parse(V5.w.localStorage.getItem('dqb_pending_name') || 'null'));
    V5.linkOpened = true;
    doc(V5).querySelector('[data-acct=verify-check]').click();
    await until(() => sql(`SELECT first_name f FROM users WHERE uid='uidV5'`)[0] && sql(`SELECT first_name f FROM users WHERE uid='uidV5'`)[0].f === 'Nour', 9000);
    check('V5: pressed in the verify pop-up, the window closes by itself after verification', !popupOpen(V5));
    await until(() => V5.w.localStorage.getItem('dqb_pending_name') === null, 4000, 100);   // the browser clears it just after the server answers
    check('V5: after verification the waiting name is saved on the account and cleared', sql(`SELECT first_name f FROM users WHERE uid='uidV5'`)[0].f === 'Nour' && V5.w.localStorage.getItem('dqb_pending_name') === null, String(V5.w.localStorage.getItem('dqb_pending_name')));
    V5.close();

    const V5b = await boot();
    V5b.provider.signInEmail = async (email) => { await V5b.signIn('uidV5b', email, 'password', false); };
    const V5btoasts = toastsOf(V5b);
    hdr(V5b).signin.click(); await sleep(50);
    let f5b = doc(V5b).getElementById('acct-form'); setF(f5b, { email: 'v5b@example.com', password: 'secret1' }); submitF(V5b, f5b);
    await until(() => /Verify your email/.test(title(V5b)), 5000); await sleep(300);
    check('V5: an email sign-in by an unverified person goes to the verify view, sends nothing by itself, no "Signed in" toast', /Verify your email/.test(title(V5b)) && !V5b.verifySent && !V5btoasts.some((m) => /Signed in/.test(m)));
    V5b.close();

    const V5c = await boot(); V5c.net.throttleVerify = true;
    V5c.provider.signUpEmail = async (email) => { await V5c.signIn('uidV5c', email, 'password', false); };
    hdr(V5c).signin.click(); await sleep(50); doc(V5c).querySelector('[data-acct=to-signup]').click(); await sleep(30);
    let f5c = doc(V5c).getElementById('acct-form'); setF(f5c, { first: 'Sara', last: '', email: 'v5c@example.com', password: 'secret1', confirm: 'secret1' }); submitF(V5c, f5c);
    await until(() => /Verify your email/.test(title(V5c)), 5000); await sleep(300);
    check('V5: a throttled verification email at sign-up still lands on the verify view and shows the reason', /Verify your email/.test(title(V5c)) && /Too many attempts/.test(doc(V5c).getElementById('acct-error').textContent));
    V5c.close();

    // -- V6: sign-out and delete as an unverified person keep local progress
    const V6 = await boot({ storage: { dqb_pending_name: J({ email: 'v6@example.com', first: 'Mona', last: '' }) } });
    await V6.exam('larynx', [1, 1, 0]); const hist6 = V6.S().getExamHistory().length;
    await V6.signIn('uidV6', 'v6@example.com', 'password', false); await sleep(300); await closeAcct(V6);
    const V6toasts = toastsOf(V6);
    await openAcct(V6); doc(V6).querySelector('[data-acct=signout]').click();
    await until(() => !V6.uid, 5000); await sleep(300);
    check('V6: signing out as unverified keeps the guest progress on this device (nothing wiped)', V6.S().getExamHistory().length === hist6 && hist6 === 1 && visible(hdr(V6).signin));
    check('V6: sign-out keeps the waiting name and makes no /api call', !!JSON.parse(V6.w.localStorage.getItem('dqb_pending_name') || 'null') && apiCalls(V6).length === 0 && V6toasts.some((m) => /Signed out/.test(m)));
    await V6.signIn('uidV6', 'v6@example.com', 'password', false); await sleep(300); await closeAcct(V6);
    await openAcct(V6); doc(V6).querySelector('[data-acct=to-delete]').click(); await sleep(40);
    check('V6: delete confirm for an unverified account says local progress is kept and asks for the password', !!view(V6).querySelector('input[name=password]') && /kept/.test(view(V6).textContent) && !/removed too/.test(view(V6).textContent));
    view(V6).querySelector('input[name=password]').value = 'wrong'; doc(V6).querySelector('[data-acct=delete-go]').click(); await sleep(250);
    check('V6: wrong password: error, nothing deleted', /Incorrect email or password/.test(doc(V6).getElementById('acct-error').textContent) && !V6.deletedFirebase);
    view(V6).querySelector('input[name=password]').value = 'secret1'; doc(V6).querySelector('[data-acct=delete-go]').click();
    await until(() => V6.deletedFirebase === true, 5000); await sleep(300);
    check('V6: deleting an unverified account removes the sign-in, keeps local progress, makes NO /api/account call', V6.deletedFirebase === true && V6.S().getExamHistory().length === hist6 && !apiCalls(V6).some((c) => c.url.startsWith('/api/account')), J(apiCalls(V6)));
    check('V6: the waiting name for that email is cleared and the person is told progress was kept', V6.w.localStorage.getItem('dqb_pending_name') === null && V6toasts.some((m) => /deleted/.test(m) && /kept/.test(m)) && visible(hdr(V6).signin), J(V6toasts));
    V6.close();
    const V6b = await boot({ storage: { dqb_pending_name: J({ email: 'someone.else@example.com', first: 'Zed', last: '' }) } });
    await V6b.signIn('uidV6b', 'v6b@example.com', 'password', false); await sleep(300); await closeAcct(V6b);
    await openAcct(V6b); doc(V6b).querySelector('[data-acct=to-delete]').click(); await sleep(40);
    view(V6b).querySelector('input[name=password]').value = 'secret1'; doc(V6b).querySelector('[data-acct=delete-go]').click();
    await until(() => V6b.deletedFirebase === true, 5000); await sleep(300);
    check('V6: a waiting name that belongs to another email is left alone', !!JSON.parse(V6b.w.localStorage.getItem('dqb_pending_name') || 'null'));
    V6b.close();

    // -- V7: the popup never opens over an exam; the banner stays available
    const V7 = await boot();
    V7.w.eval("App.currentPage = 'exam'");
    await V7.signIn('uidV7', 'v7@example.com', 'password', false); await sleep(400);
    check('V7: no popup while an exam is on screen', !popupOpen(V7));
    V7.w.eval("App.currentPage = 'dashboard'");
    await openAcct(V7);
    check('V7: the Account window still shows the banner', !!view(V7).querySelector('.acct-banner'));
    V7.close();

    // -- V8: the link is opened elsewhere: found by polling while the verify window is open, and on tab focus
    const V8 = await boot(), V9 = await boot();
    await V8.signIn('uidV8', 'v8@example.com', 'password', false);          // popup open: polls every 4 s
    await V9.signIn('uidV9', 'v9@example.com', 'password', false); await sleep(300); await closeAcct(V9);   // window closed: only a tab focus looks
    const before8 = V8.refreshCalls || 0;
    V8.linkOpened = true; V9.linkOpened = true;
    await until(() => V8.w.Sync.owner() === 'uidV8', 12000, 200);
    check('V8: polling while the verify window is open notices the verification by itself and syncs', V8.w.Sync.owner() === 'uidV8' && (V8.refreshCalls || 0) > before8);
    check('V8: polling does not run with the window closed', (V9.refreshCalls || 0) <= 1 && V9.w.Sync.owner() === 'guest');
    await sleep(5200);   // the 5 s guard between focus checks
    V9.w.document.dispatchEvent(new V9.w.Event('visibilitychange'));
    await until(() => V9.w.Sync.owner() === 'uidV9', 8000, 200);
    check('V8: coming back to the tab checks again and verification completes', V9.w.Sync.owner() === 'uidV9');
    V8.close(); V9.close();

    // -- V9: backstop for a stale client: server says 403 email_not_verified
    const ST = await boot();
    ST.uid = 'uidST'; ST.email = 'st@example.com'; ST.providerId = 'password'; ST.emailVerified = true; ST.claimVerified = false; ST.linkOpened = true;
    await ST.cb({ uid: 'uidST', email: 'st@example.com', providerId: 'password', emailVerified: true });
    await until(() => usersNamed('uidST') === 1, 8000, 200); await sleep(300);
    check('V9: a stale token claim (403) triggers one token refresh and one retry that succeeds', ST.refreshCalls === 1 && usersNamed('uidST') === 1 && ST.w.Sync.status() !== 'unverified', `${ST.refreshCalls} ${ST.w.Sync.status()}`);
    ST.close();
    const SU = await boot();
    SU.uid = 'uidSU'; SU.email = 'su@example.com'; SU.providerId = 'password'; SU.emailVerified = true; SU.claimVerified = false; SU.linkOpened = false;
    await SU.cb({ uid: 'uidSU', email: 'su@example.com', providerId: 'password', emailVerified: true });
    await sleep(600);
    const callsAtStart = apiCalls(SU).length;
    check('V9: a real 403 sets the status to unverified and creates no database row', SU.w.Sync.status() === 'unverified' && usersNamed('uidSU') === 0);
    await sleep(8500);
    check('V9: after the one retry there is no backoff retrying (no polling of the API)', apiCalls(SU).length === callsAtStart && callsAtStart <= 2, `${callsAtStart} -> ${apiCalls(SU).length}`);
    SU.close();

    // -- V10: other accounts are unaffected; leftovers of another account never mix with an unverified person
    const VG = await boot();
    await VG.signIn('uidVG', 'vg@gmail.com', 'google.com', true); await sleep(500);
    check('V10: a Google (verified) account signs in as before: no popup, bound, state pulled once', !popupOpen(VG) && VG.w.Sync.owner() === 'uidVG' && apiCalls(VG).filter((c) => c.url.startsWith('/api/state')).length === 1);
    VG.close();
    const VU = await boot();
    VU.uid = 'uidVU'; VU.email = 'vu@example.com'; VU.providerId = 'password'; VU.emailVerified = true; VU.claimVerified = true;
    await VU.cb({ uid: 'uidVU', email: 'vu@example.com', providerId: 'password' });   // no emailVerified field at all
    await sleep(500);
    check('V10: a sign-in object without emailVerified counts as verified (only an explicit false is unverified)', VU.w.Sync.owner() === 'uidVU' && !popupOpen(VU));
    VU.close();
    const VL = await boot();
    await VL.signIn('uidOld', 'old@example.com', 'password', true); await VL.exam('larynx', [1, 1]); await VL.flush();
    await VL.cb(null);                                                      // the sign-in ended without the app wiping the device
    await VL.signIn('uidNew', 'new@example.com', 'password', false); await sleep(400);
    check('V10: leftovers of a different account are set aside (backup kept) and never mixed with the unverified person', VL.w.Sync.owner() === 'guest' && VL.S().getExamHistory().length === 0 && Object.keys(VL.storage()).some((k) => k === 'dqb_backup_account_uidOld'), J(Object.keys(VL.storage()).filter((k) => /backup/.test(k))));
    VL.close();
  }

  // ===== Branded verification email: the app asks our server first (when switched on) and falls back to Firebase's email =====
  {
    const doc = (d) => d.w.document;
    const title = (d) => (doc(d).getElementById('account-title') || {}).textContent || '';
    const apiCalls = (d) => d.calls.filter((c) => /\/api\/send-verification/.test(c.url));
    const submitF = (d, form) => form.dispatchEvent(new d.w.Event('submit', { bubbles: true, cancelable: true }));
    const signUp = async (d, uid, email) => {
      d.provider.signUpEmail = async (e) => { await d.signIn(uid, e, 'password', false); };
      hdr(d).signin.click(); await sleep(50); doc(d).querySelector('[data-acct=to-signup]').click(); await sleep(30);
      const f = doc(d).getElementById('acct-form');
      Object.entries({ first: 'Mona', last: '', email, password: 'secret1', confirm: 'secret1' }).forEach(([k, v]) => { f.elements[k].value = v; });
      submitF(d, f);
      await until(() => /Verify your email/.test(title(d)), 5000); await sleep(300);
    };

    let E = await boot();
    await signUp(E, 'uidE1', 'e1@example.com');
    check('branded email: switched off (default): the app never calls the route and Firebase sends the email', apiCalls(E).length === 0 && E.verifySent === 1);
    E.close();

    E = await boot({ syncConfig: { customVerifyEmail: true } }); E.net.verifyRoute = 'ok';
    await signUp(E, 'uidE2', 'e2@example.com');
    check('branded email: switched on and the route works: one request with the person\'s own token, and NO Firebase email', apiCalls(E).length === 1 && apiCalls(E)[0].method === 'POST' && /^Bearer /.test(apiCalls(E)[0].auth) && !E.verifySent && /Verify your email/.test(title(E)));
    { const en = title(E); doc(E).querySelector('[data-acct=verify-lang]').click(); await sleep(900);
      check('verify window: the language button changes the words (through the blur, or at once where unsupported)', title(E) !== en && /[\u0600-\u06FF]/.test(title(E))); }
    check('branded email: the 60 s resend lock is set the same way', /e2@example\.com/.test(E.w.localStorage.getItem('dqb_verify_sent') || '') && doc(E).getElementById('acct-resend-btn').disabled);
    E.w.localStorage.setItem('dqb_verify_sent', J({ e: 'e2@example.com', t: Date.now() - 61000 })); doc(E).getElementById('account-close').click(); await sleep(350);
    await (async () => { const b = hdr(E).acct; b.click(); await sleep(150); })();
    doc(E).getElementById('acct-resend-btn').click(); await sleep(300);
    check('branded email: a Resend asks our server again (it counts the sends), no Firebase email', apiCalls(E).length === 2 && !E.verifySent && /Email sent/.test(doc(E).getElementById('acct-verify-hint').textContent));
    E.net.verifyRoute = 'fallback';
    E.w.localStorage.setItem('dqb_verify_sent', J({ e: 'e2@example.com', t: Date.now() - 61000 })); doc(E).getElementById('account-close').click(); await sleep(350);
    hdr(E).acct.click(); await sleep(150); doc(E).getElementById('acct-resend-btn').click(); await sleep(300);
    check('branded email: when the server says our sends are used up, Firebase\'s email goes out', E.verifySent === 1);
    E.close();

    for (const [answer, firebase] of [['ok', 0], ['fallback', 1]]) {
      E = await boot({ syncConfig: { customVerifyEmail: true } }); E.net.resetRoute = answer;
      let used = 0; E.provider.resetPassword = async () => { used++; };
      hdr(E).signin.click(); await sleep(80); doc(E).querySelector('[data-acct=to-reset]').click(); await sleep(50);
      const f = doc(E).getElementById('acct-form'); f.elements.email.value = 'r@example.com'; submitF(E, f); await sleep(400);
      check(`password reset: server says ${answer}, so Firebase sends ${firebase} email(s) and the "sent" view shows`, used === firebase && !doc(E).getElementById('acct-form'), String(used));
      E.close();
    }

    E = await boot({ syncConfig: { customVerifyEmail: true } });   // the real local backend: its mail secrets are not set, so it answers 503
    await signUp(E, 'uidE3', 'e3@example.com');
    check('branded email: the server reached with an UNVERIFIED token says 503 (not 403), so the exception works end to end', apiCalls(E).length === 1 && apiCalls(E)[0].status === 503, J(apiCalls(E)));
    check('branded email: not set up on the server, so Firebase\'s email is sent instead, exactly one, and no error is shown', E.verifySent === 1 && !doc(E).getElementById('acct-error').textContent);
    E.close();

    E = await boot({ syncConfig: { customVerifyEmail: true } }); E.net.verifyRoute = 'fail';
    await signUp(E, 'uidE4', 'e4@example.com');
    check('branded email: our server failing (502) falls back to Firebase\'s email, one only', apiCalls(E).length === 1 && E.verifySent === 1 && !doc(E).getElementById('acct-error').textContent);
    E.close();

    E = await boot({ syncConfig: { customVerifyEmail: true } }); E.net.verifyRoute = 'toosoon';
    await signUp(E, 'uidE5', 'e5@example.com');
    check('branded email: "too soon" means one was just sent, so NO second email from Firebase and no error', apiCalls(E).length === 1 && !E.verifySent && !doc(E).getElementById('acct-error').textContent);
    E.close();

    E = await boot({ syncConfig: { customVerifyEmail: true } }); E.net.verifyRoute = 'fail'; E.net.throttleVerify = true;
    await signUp(E, 'uidE6', 'e6@example.com');
    check('branded email: when both ways fail, the person sees the plain reason and stays on the verify view', /Too many attempts/.test(doc(E).getElementById('acct-error').textContent) && /Verify your email/.test(title(E)));
    E.close();

    E = await boot({ syncConfig: { customVerifyEmail: true } }); E.net.verifyRoute = 'ok';
    await E.signIn('uidE7', 'e7@example.com', 'password', false); await sleep(400);
    check('branded email: nothing is sent just by signing in unverified (only Send and Resend call the route)', apiCalls(E).length === 0 && !E.verifySent);
    E.close();
  }

  // ===== Verify window: a small English / Arabic button (that window only) =====
  {
    const doc = (d) => d.w.document;
    const view = (d) => doc(d).getElementById('account-view');
    const title = (d) => doc(d).getElementById('account-title');
    const AR_TITLE = '\u062a\u0623\u0643\u064a\u062f \u0628\u0631\u064a\u062f\u0643 \u0627\u0644\u0625\u0644\u0643\u062a\u0631\u0648\u0646\u064a';
    const AR_CHECK = '\u0644\u0642\u062f \u0623\u0643\u062f\u062a \u0628\u0631\u064a\u062f\u064a';
    const AR_WORD = '\u0627\u0644\u0639\u0631\u0628\u064a\u0629';
    const btn = (d) => view(d).querySelector('[data-acct=verify-lang]');

    let L = await boot();
    await L.signIn('uidL1', 'l1@example.com', 'password', false); await sleep(400);
    check('language: the verify window shows English by default and a small button offering Arabic', title(L).textContent === 'Verify your email' && !!btn(L) && btn(L).textContent.trim() === AR_WORD && !title(L).getAttribute('dir'));
    check('language: the button is a quiet pill with an icon (no emoji), at least 44 px tall by CSS, and sits inside the window', !!btn(L).querySelector('svg') && /acct-lang/.test(btn(L).className) && !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(view(L).textContent));
    check('language: the verify window carries a visible "check your Spam folder, press Not spam" note with an icon (English)', !!view(L).querySelector('.acct-spam svg') && /Check your Spam or Junk folder/.test(view(L).querySelector('.acct-spam').textContent) && /Not spam/.test(view(L).querySelector('.acct-spam').textContent));
    btn(L).click(); await sleep(100);
    check('language: Arabic mode translates the title, text and buttons and the text blocks turn right-to-left', title(L).textContent === AR_TITLE && title(L).getAttribute('dir') === 'rtl' && view(L).querySelector('.acct-sub').getAttribute('dir') === 'rtl' && view(L).querySelector('[data-acct=verify-check]').textContent === AR_CHECK && !/Resend email|Sign out|I have verified/.test(view(L).textContent));
    check('language: the spam note is translated too and turns right-to-left', view(L).querySelector('.acct-spam').getAttribute('dir') === 'rtl' && /[\u0600-\u06FF]/.test(view(L).querySelector('.acct-spam').textContent) && !/Spam or Junk/.test(view(L).querySelector('.acct-spam').textContent));
    check('language: the e-mail address stays left-to-right inside the Arabic sentence and is not altered', view(L).querySelector('.acct-sub bdi').getAttribute('dir') === 'ltr' && view(L).querySelector('.acct-sub bdi').textContent === 'l1@example.com');
    check('language: the button now offers English, and the choice is remembered on this device', btn(L).textContent.trim() === 'English' && L.w.localStorage.getItem('dqb_verify_lang') === 'ar');
    doc(L).querySelector('[data-acct=verify-check]').click(); await sleep(250);
    check('language: messages appear in Arabic too ("not verified yet")', /\u0644\u0645 \u064a\u062a\u0645 \u0627\u0644\u062a\u0623\u0643\u064a\u062f/.test(doc(L).getElementById('acct-verify-hint').textContent) && doc(L).getElementById('acct-verify-hint').getAttribute('dir') === 'rtl');
    doc(L).getElementById('acct-resend-btn').click(); await sleep(300);
    check('language: the Resend countdown is in Arabic', /\u0625\u0639\u0627\u062f\u0629 \u0627\u0644\u0625\u0631\u0633\u0627\u0644 \(\d+ \u062b\)/.test(doc(L).getElementById('acct-resend-btn').textContent), doc(L).getElementById('acct-resend-btn').textContent);
    doc(L).getElementById('account-close').click(); await sleep(350);
    hdr(L).acct.click(); await sleep(150);
    check('language: the Account window (banner view) is NOT translated, even with Arabic chosen', /Verify your account to enable cloud sync/.test(view(L).textContent) && !btn(L) && !/[\u0600-\u06FF]/.test(view(L).textContent));
    doc(L).getElementById('account-close').click(); await sleep(350);
    L.close();

    L = await boot({ storage: { dqb_verify_lang: 'ar' } });
    await L.signIn('uidL2', 'l2@example.com', 'password', false); await sleep(400);
    check('language: a remembered Arabic choice is used the next time the window opens', title(L).textContent === AR_TITLE);
    btn(L).click(); await sleep(100);
    check('language: the English button switches back and everything returns to English', title(L).textContent === 'Verify your email' && !title(L).getAttribute('dir') && view(L).querySelector('[data-acct=verify-check]').textContent === 'I have verified' && L.w.localStorage.getItem('dqb_verify_lang') === 'en');
    L.close();

    L = await boot();
    hdr(L).signin.click(); await sleep(80);
    check('language: the sign-in window has no language button (it belongs to the verify window only)', !btn(L));
    L.close();
  }



} catch (e) { H.crash(e); } finally { await H.finish(); }
