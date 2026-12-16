// Front-end test part: ops (the ops round: High-load mode, the dashboard notice and heading, the maintenance gate).
// Run alone with: node fe/part-ops.mjs   (or with the others: node run-frontend.mjs ops)
import * as H from './harness.mjs';
const { J, boot, check, fs, path, sleep, until, att, tmp, sql, BASE, JSDOM, token } = H;

await H.ready();
const modPath = path.join(tmp, 'config', 'modules.json');
const modOrig = fs.readFileSync(modPath, 'utf8');
try {
  const settle = async (d) => { await until(() => d.lex('App._pageReady') === true, 8000); await sleep(150); };
  const start = async (o = {}) => { const d = await boot(o); await sleep(300); await settle(d); return d; };
  const doc = (d) => d.w.document;
  const head = (d) => doc(d).querySelector('.dashboard__greeting');
  const subl = (d) => doc(d).querySelector('.dashboard__subgreeting');
  const gate = (d) => doc(d).getElementById('maintenance-gate');
  const noErr = (d) => d.errors.filter((e) => !/Not implemented: navigation/.test(e));
  const iso = (ms) => new Date(Date.now() + ms).toISOString();
  const apiCalls = (d) => d.calls.filter((c) => /\/api\/(state|sync)/.test(c.url));
  const MAINT = (o = {}) => ({ on: true, mode: 'now', title: { en: 'Down for work' }, message: { en: 'We are fixing things.' }, ...o });

  // ===== 1. normal: the heading comes from modules.json, one shared fetch of the settings file =====
  {
    const P = await start();
    check('normal: the heading and the line under it are the ones that were hardcoded before', /^Welcome, Batch #4\.$/.test(head(P).textContent.trim()) && /^By Your Professors\.$/.test(subl(P).textContent.trim()), head(P).textContent);
    check('normal: no gate, no notice, nothing in High-load mode', !gate(P) && head(P).dataset.heading === 'normal' && P.w.Ops.highLoad() === null && P.w.Ops._state() === 'off');
    check('normal: the settings file is fetched ONCE at start (sync.js shares the fetch of ops.js)', P.cfgFetches === 1, String(P.cfgFetches));
    check('normal: no script errors', noErr(P).length === 0, J(noErr(P)));
    P.close();
  }

  // ===== 2. the heading text lives in config/modules.json and is never inserted as HTML =====
  {
    const m = JSON.parse(modOrig); m.dashboardTitle = 'Hi <img src=x onerror="window.__pwn=1">'; m.dashboardSubtitle = 'Tom & "Jerry"';
    fs.writeFileSync(modPath, JSON.stringify(m));
    const P = await start();
    check('modules.json heading: shown as plain text, no element is created from it, nothing runs', head(P).textContent === 'Hi <img src=x onerror="window.__pwn=1">' && !head(P).querySelector('img') && !P.w.__pwn);
    check('modules.json subtitle: quotes and ampersands show as typed', subl(P).textContent === 'Tom & "Jerry"');
    delete m.dashboardSubtitle; fs.writeFileSync(modPath, JSON.stringify(m)); P.close();
    const Q = await start();
    check('modules.json without a subtitle key (an older file): the line under the heading keeps its old words', subl(Q).textContent.trim() === 'By Your Professors.');
    Q.close();
    const e = JSON.parse(modOrig); e.dashboardSubtitle = ''; fs.writeFileSync(modPath, JSON.stringify(e));
    const R = await start();
    check('modules.json with an empty subtitle: the line is simply not drawn', !subl(R) && !!head(R));
    R.close(); fs.writeFileSync(modPath, modOrig);
  }

  // ===== 3. the notice replaces the heading, escaped, in the same two elements; server clock decides the end =====
  {
    const P = await start({ syncConfig: { notice: { on: true, title: { en: 'Busy <b>tonight</b>', ar: 'AR-TITLE' }, subtitle: { en: 'Sync is slow & careful', ar: 'AR-SUB' } } } });
    const h = head(P), s = subl(P);
    check('notice: the title and the line show as typed text (markup stays text)', /Busy <b>tonight<\/b>/.test(h.textContent) && !h.querySelector('b') && /Sync is slow & careful/.test(s.textContent), h.textContent);
    check('notice: it uses the same two elements and says it is a notice', h.tagName === 'H1' && s.tagName === 'P' && h.dataset.heading === 'notice' && !!h.querySelector('svg.notice-icon'));
    check('notice: Arabic text, when the owner typed some, is marked dir=auto lang=ar', !!h.querySelector('[dir=auto][lang=ar]') && !!s.querySelector('[dir=auto][lang=ar]'));
    check('notice: nothing changes in History or the address bar', P.w.history.length === 1 && P.w.location.hash === '#/');
    check('notice: no script errors', noErr(P).length === 0, J(noErr(P)));
    P.close();
    // the end time is judged by the SERVER clock (the Date header), not the device clock
    const A = await start({ configDate: -2 * 3600e3, syncConfig: { notice: { on: true, title: { en: 'Still on' }, until: iso(-3600e3) } } });
    check('notice end time: device clock says it ended an hour ago, the server clock (2 h behind) says it has not: shown', head(A).dataset.heading === 'notice');
    A.close();
    const B = await start({ configDate: 2 * 3600e3, syncConfig: { notice: { on: true, title: { en: 'Already over' }, until: iso(3600e3) } } });
    check('notice end time: device clock says it ends in an hour, the server clock (2 h ahead) says it ended: not shown', head(B).dataset.heading === 'normal');
    B.close();
  }

  // ===== 4. anything wrong in the file means NORMAL (fail open) =====
  {
    const cases = [['notice.on is a string', { notice: { on: 'yes', title: { en: 'x' } } }], ['notice without a title', { notice: { on: true } }], ['notice end date is nonsense', { notice: { on: true, title: { en: 'x' }, until: 'tomorrow' } }],
      ['notice is an array', { notice: [1] }], ['highLoad with an unknown level', { highLoad: { on: true, sync: 'fast' } }], ['highLoad with a bad end date', { highLoad: { on: true, until: 'soon' } }],
      ['maintenance with an unknown mode', { maintenance: MAINT({ mode: 'later' }) }], ['maintenance without a message', { maintenance: { on: true, mode: 'now', title: { en: 'x' } } }], ['scheduled maintenance without a start', { maintenance: MAINT({ mode: 'scheduled' }) }], ['maintenance with a bad date', { maintenance: MAINT({ back: 'whenever' }) }]];
    for (const [label, cfg] of cases) {
      const P = await start({ syncConfig: cfg });
      check(`fail open: ${label}: normal heading, no gate, no high-load`, head(P).dataset.heading === 'normal' && !gate(P) && P.w.Ops.highLoad() === null, head(P).dataset.heading);
      P.close();
    }
    const F = await start({ net: { cfgFail: true } });
    check('fail open: the settings file cannot be fetched: the app starts normally', head(F) && head(F).dataset.heading === 'normal' && !gate(F) && noErr(F).length === 0, J(noErr(F)));
    F.close();
  }

  // ===== 5. the heading follows the file while the dashboard is open, without redrawing =====
  {
    const P = await start();
    const dashEl = doc(P).querySelector('.dashboard');
    P.cfg.notice = { on: true, title: { en: 'Heads up' }, subtitle: { en: 'Short notice.' } };
    await P.w.Ops.refresh(); await sleep(100);
    check('live: a notice switched on while the dashboard is open replaces the heading in place (the page is not redrawn)', head(P).dataset.heading === 'notice' && /Heads up/.test(head(P).textContent) && doc(P).querySelector('.dashboard') === dashEl);
    P.cfg.notice = { on: false }; await P.w.Ops.refresh(); await sleep(100);
    check('live: switched off, the normal heading is back', head(P).dataset.heading === 'normal' && /Welcome, Batch #4\./.test(head(P).textContent));
    P.close();
  }

  // ===== 6. High-load mode =====
  {
    const P = await start({ syncConfig: { highLoad: { on: true, sync: 'slow' } } });
    check('high-load slow: the dashboard shows a short message in the heading', head(P).dataset.heading === 'notice' && /Busy right now/.test(head(P).textContent) && /running slowly/.test(subl(P).textContent));
    // phone layout: the heading block can shrink and wrap, so a long notice never pushes the two round buttons onto their own row
    const cssAll = ['styles.css', 'ops.css'].map((f) => fs.readFileSync(path.join(tmp, 'assets', 'css', f), 'utf8')).join('\n');
    check('dashboard layout: the heading block has its own class and may shrink (flex 1 1 0, min-width 0), the buttons stay at the top right', !!doc(P).querySelector('.dashboard__intro > .dashboard__heading') && /\.dashboard__heading\s*\{[^}]*flex:\s*1 1 0[^}]*min-width:\s*0/.test(cssAll) && /\.dashboard__intro > \.dashboard__quickactions\s*\{[^}]*align-self:\s*flex-start/.test(cssAll) && /\.dashboard__greeting--notice > span\s*\{[^}]*min-width:\s*0/.test(cssAll));
    await P.signIn('uopsA'); await sleep(1200);
    await P.exam('larynx', [1, 1, 0], [4]);
    await sleep(4500);
    check('high-load slow: a finished exam is NOT uploaded within the usual 1.5 s (uploads are batched at least 30 s)', att('uopsA').n === 0 && P.w.Sync.pending() > 0, J([att('uopsA'), P.w.Sync.pending()]));
    P.w.document.getElementById('account-btn').click(); await sleep(60);
    check('high-load slow: the account window says so in one quiet line', /High-load mode: cloud sync is running slowly/.test(doc(P).getElementById('account-view').textContent));
    doc(P).getElementById('account-close').click();
    await P.flush(); await sleep(300);
    check('high-load slow: a forced flush (leaving the page) still uploads, nothing is lost', att('uopsA').n === 1);
    await H.signOut(P); await sleep(200); P.close();
  }
  {
    const P = await start({ syncConfig: { highLoad: { on: true, sync: 'off' } } });
    await P.signIn('uopsB'); await sleep(2500);
    check('high-load off: signing in makes only the ONE call that attaches the account (a state read), no upload and no repeat', apiCalls(P).length <= 1 && apiCalls(P).every((c) => /^\/api\/state/.test(c.url)), J(apiCalls(P).map((c) => c.url)));
    const callsBefore = apiCalls(P).length;
    await P.exam('larynx', [1, 1, 0], [4]); await sleep(2500);
    check('high-load off: a finished exam stays on the device (pending) and no call is made', P.w.Sync.pending() > 0 && apiCalls(P).length === callsBefore && att('uopsB').n === 0, J([P.w.Sync.pending(), apiCalls(P).length, callsBefore]));
    check('high-load off: the exam is in the device history as usual', P.S().getExamHistory().length === 1);
    P.w.document.getElementById('account-btn').click(); await sleep(60);
    check('high-load off: the account window says sync is paused for a while and progress is saved here', /High-load mode: cloud sync is paused/.test(doc(P).getElementById('account-view').textContent) && /saved on this device/.test(doc(P).getElementById('account-view').textContent));
    doc(P).getElementById('account-close').click();
    P.cfg.highLoad = { on: false, sync: 'slow' }; await P.w.Ops.refresh();
    check('high-load ended: the queued exam uploads by itself within seconds (nothing was lost)', await until(() => att('uopsB').n === 1, 20000), J(att('uopsB')));
    await H.signOut(P); await sleep(200); P.close();
  }

  // ===== 7. maintenance, "now": the gate =====
  {
    const back = iso(3600e3);
    const P = await start({ syncConfig: { maintenance: MAINT({ message: { en: 'We are <fixing> things.' }, back }) } });
    const g = gate(P);
    check('gate: shown over the dashboard with the title, the message as plain text and the safe-progress line', !!g && /Down for work/.test(g.textContent) && /We are <fixing> things\./.test(g.textContent) && !g.querySelector('fixing') && /saved progress on this device is safe/.test(g.textContent));
    check('gate: shows when the app is expected back, a "Check again" button and the Admin link', /Expected back around/.test(g.textContent) && /Check again/.test(g.textContent) && g.querySelector('a[href="admin.html"]'));
    check('gate: the app and the header behind it cannot be reached (inert, hidden from screen readers); the title can take focus', !!doc(P).getElementById('app').closest('[inert]') && doc(P).getElementById('app').closest('[aria-hidden=true]') && doc(P).querySelector('header').closest('[inert]') && doc(P).getElementById('maint-title').tabIndex === -1);
    const len = P.w.history.length, hash = P.w.location.hash;
    check('gate: it is not a route: no history entry was added and the address did not change', len === 1 && hash === '#/');
    P.w.history.back(); await sleep(250);
    P.w.dispatchEvent(new P.w.HashChangeEvent('hashchange')); await sleep(250);
    check('gate: Back is not trapped and the gate stays on every page (history and address untouched by it)', !!gate(P) && P.w.history.length === len && P.w.location.hash === hash);
    await P.signIn('uopsC'); await sleep(2500);
    const gCalls = apiCalls(P).length;
    check('gate: a stopped student makes at most the one sign-in read and nothing after it', gCalls <= 1 && apiCalls(P).every((c) => /^\/api\/state/.test(c.url)), J(apiCalls(P).map((c) => c.url)));
    await sleep(1500); await P.w.Sync.syncNow();
    check('gate: asking Sync to run again makes no call', apiCalls(P).length === gCalls, J(apiCalls(P).map((c) => c.url)));
    P.cfg.maintenance = { on: false }; await P.w.Ops.refresh(); await sleep(200);
    check('gate: when maintenance ends the gate goes and the app is released', !gate(P) && !doc(P).getElementById('app').hasAttribute('inert'));
    check('gate: no script errors (apart from jsdom not being able to reload)', noErr(P).length === 0, J(noErr(P)));
    await H.signOut(P); await sleep(200); P.close();
  }
  {
    const P = await start({ storage: { dqb_is_admin: '1' }, syncConfig: { maintenance: MAINT() } });
    check('gate: an admin device is not stopped and the dashboard says maintenance is ON (for admins only)', !gate(P) && head(P).dataset.heading === 'notice' && /Maintenance mode is ON/.test(head(P).textContent));
    P.close();
  }
  {
    const P = await start({ syncConfig: { maintenance: MAINT() } });
    const b = [...doc(P).querySelectorAll('.maint-gate__btn')][0];
    await sleep(4300); b.click(); await sleep(400);
    check('gate: "Check again" fetches the file again and, when still on, says so', /Still under maintenance/.test(gate(P).textContent) && P.cfgFetches >= 2, String(P.cfgFetches));
    P.close();
  }

  // ===== 8. scheduled maintenance: heads-up first, then the gate; the exam is not interrupted =====
  {
    const P = await start({ configDate: 0, syncConfig: { maintenance: MAINT({ mode: 'scheduled', from: iso(3 * 3600e3), back: iso(4 * 3600e3) }) } });
    check('scheduled, not yet: no gate, and the dashboard heading is a plain heads-up with the time', !gate(P) && /^Maintenance /.test(head(P).textContent.trim()) && /Recall will be unavailable from/.test(subl(P).textContent));
    check('scheduled, not yet: nothing was pushed to History', P.w.history.length === 1);
    P.close();
    const Q = await start({ syncConfig: { maintenance: MAINT({ mode: 'scheduled', from: iso(-60e3) }) } });
    check('scheduled, due: the gate is shown', !!gate(Q));
    Q.close();
    // a student in the middle of an exam is not interrupted (up to 10 minutes past the start)
    const E = await start({ hash: '#/m/CPM/final_exam/anatomy/larynx' });
    E.w.document.querySelector('#start-exam-btn').click(); await until(() => doc(E).querySelector('.exam-layout .option'), 6000); await settle(E);
    const examHtml = doc(E).getElementById('app').innerHTML;
    E.cfg.maintenance = MAINT({ mode: 'scheduled', from: iso(-60e3), back: iso(3600e3) }); E.cfg.notice = { on: true, title: { en: 'Heads up' } };
    await E.w.Ops.refresh(); await sleep(400);
    check('exam night: on the exam screen the due maintenance WAITS, no gate, no heading change, the exam screen is untouched', !gate(E) && E.w.Ops._state() === 'deferred' && doc(E).getElementById('app').innerHTML === examHtml && !doc(E).querySelector('[data-heading="notice"]'));
    check('exam night: no toast and nothing pushed to History from the settings change', !doc(E).querySelector('.toast') && E.w.history.length === 2, String(E.w.history.length));
    E.w.document.querySelector('.exam-layout .option').click(); await sleep(150);
    // leaving the exam screen: the deferred maintenance now applies
    await E.w.eval(`App.navigate('dashboard')`); await sleep(6500);
    check('exam night: after leaving the exam screen the waiting gate appears', !!gate(E), E.w.Ops._state());
    E.close();
    // "now" does not wait, but pauses and saves the exam first
    const N = await start({ hash: '#/m/CPM/final_exam/anatomy/larynx' });
    N.w.document.querySelector('#start-exam-btn').click(); await until(() => doc(N).querySelector('.exam-layout .option'), 6000); await settle(N);
    N.w.document.querySelector('.exam-layout .option').click(); await sleep(150);
    N.cfg.maintenance = MAINT(); await N.w.Ops.refresh(); await sleep(400);
    check('maintenance now on the exam screen: the gate appears at once and the exam is paused and saved', !!gate(N) && N.w.eval('ExamEngine.state.paused') === true && /dqb_exam|exam/i.test(Object.keys(N.storage()).join(',')));
    N.close();
  }

  // ===== 9. the admin System tab: usage, High-load mode, notice, maintenance, dashboard heading =====
  {
    const html = fs.readFileSync(path.join(tmp, 'admin.html'), 'utf8');
    const mod = /<script type="module">([\s\S]*?)<\/script>/.exec(html)[1].replace(/^import\('\.\/assets\/js\/auth\.js'\).*$/m, '');
    const page = async (uid, hash = '#system', pre = {}) => {
      const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: BASE + '/admin.html' + hash, runScripts: 'outside-only', pretendToBeVisual: true });
      const w = dom.window; w.fetch = (u, i) => fetch(new URL(u, BASE).href, i); w.scrollTo = () => {};
      for (const [k, v] of Object.entries(pre)) w.localStorage.setItem(k, v);
      w.eval("window.Sync = { attachAuth: function (p) { window.__prov = p; p.onChange(function (u) { window.__onUser && window.__onUser(u); }); } };");
      w.eval(mod);
      w.Sync.attachAuth({ onChange: (cb) => cb({ uid }), getToken: async () => token(uid), signOut: async () => {}, signInGoogle: async () => {}, signInEmail: async () => {} });
      await until(() => w.document.querySelector('.rc-nav') || /not an administrator/.test(w.document.body.textContent), 8000);
      return w;
    };
    const syncFile = () => JSON.parse(fs.readFileSync(path.join(tmp, 'config/sync-config.json'), 'utf8'));
    const modFile = () => JSON.parse(fs.readFileSync(path.join(tmp, 'config/modules.json'), 'utf8'));
    const set = (w, id, v) => { const e = w.document.getElementById(id); e.value = v; };
    const tick = (w, id, on) => { const e = w.document.getElementById(id); e.checked = on; };
    const press = async (w, act, ms = 1200) => { const b = w.document.querySelector('[data-act="' + act + '"]'); if (!b) throw new Error('missing button ' + act); b.click(); await sleep(ms); };
    const confirmOk = async (w) => { const b = w.document.querySelector('[data-ok]'); if (!b) throw new Error('no confirm dialog'); b.click(); await sleep(1400); };
    const toasts = (w) => [...w.document.querySelectorAll('.rc-toast')].map((t) => t.textContent).join('|');

    const S = await page('stuX', '#system');
    check('admin: a non-admin is refused and the admin hint is cleared on that device', /not an administrator/.test(S.document.body.textContent) && S.localStorage.getItem('dqb_is_admin') === null);
    S.close();
    const A = await page('admin1', '#system', { dqb_is_admin: '0' });
    check('admin: opening the dashboard records the device hint that lets an admin past the maintenance gate', A.localStorage.getItem('dqb_is_admin') === '1');
    await until(() => A.document.getElementById('ops-usage'), 8000);
    const pane = A.document.getElementById('pane');
    check('usage card: database reads, writes, FUNCTION REQUESTS and builds are all on the card', /Database reads today/.test(pane.textContent) && /Database writes today/.test(pane.textContent) && /Function requests today/.test(pane.textContent) && /51,000/.test(pane.textContent) && /Builds this month/.test(pane.textContent) && /\b12\b/.test(pane.textContent) && /3,800,000/.test(pane.textContent));
    check('usage card: green under 50%, amber from 50%, red over 70%', pane.querySelectorAll('.rc-meter--ok').length >= 2 && pane.querySelectorAll('.rc-meter--warn').length === 1 && pane.querySelectorAll('.rc-meter--bad').length === 1);
    check('usage card: every meter has a text alternative and the figures are never colour-only', [...pane.querySelectorAll('.rc-meter')].every((m) => /percent/.test(m.getAttribute('aria-label') || '')) && /\(76%\)/.test(pane.textContent) && /\(51%\)/.test(pane.textContent));
    check('usage card: at 50% or more it offers the High-load shortcut', !!pane.querySelector('[data-act="ops-hl-quick"]'));
    check('System tab: the four cards are there (High-load, Dashboard notice, Maintenance, Dashboard heading)', ['ops-hl', 'ops-notice', 'ops-maint', 'ops-dash'].every((id) => !!A.document.getElementById(id)));

    // High-load mode
    tick(A, 'hl-on', true); set(A, 'hl-sync', 'slow'); await press(A, 'ops-hl-save');
    check('High-load: Save commits {on:true, sync:slow} to config/sync-config.json and the card now says ON', syncFile().highLoad.on === true && syncFile().highLoad.sync === 'slow' && /High-load mode is\s*ON/.test(A.document.getElementById('ops-hl').textContent), J(syncFile().highLoad));
    tick(A, 'hl-on', true); set(A, 'hl-sync', 'off'); await press(A, 'ops-hl-save', 600);
    check('High-load: choosing "Off" (no sync at all) asks first and says what happens', /Switch cloud sync off\?/.test(A.document.body.textContent) && /Progress stays on each device/.test(A.document.body.textContent));
    A.document.querySelector('[data-no]').click(); await sleep(600);
    check('High-load: Cancel leaves the file as it was', syncFile().highLoad.sync === 'slow');
    tick(A, 'hl-on', false); await press(A, 'ops-hl-save');
    check('High-load: switched off again', syncFile().highLoad.on === false);

    // Notice
    tick(A, 'nt-on', true); set(A, 'nt-title', '<b>Busy</b>'); await press(A, 'ops-notice-save');
    check('notice: markup is refused with a plain message and the file is unchanged', /cannot contain/.test(toasts(A)) && syncFile().notice.on === false, toasts(A));
    set(A, 'nt-title', 'Busy tonight'); set(A, 'nt-sub', 'Sync may be slow.'); set(A, 'nt-title-ar', ''); await press(A, 'ops-notice-save');
    check('notice: a valid notice is committed (English only, no empty Arabic field)', J(syncFile().notice) === J({ on: true, title: { en: 'Busy tonight' }, subtitle: { en: 'Sync may be slow.' } }), J(syncFile().notice));
    await press(A, 'ops-notice-off');
    check('notice: Turn off switches it off and keeps the words for next time', syncFile().notice.on === false && syncFile().notice.title.en === 'Busy tonight');

    // Maintenance
    await press(A, 'ops-maint-on', 400);
    check('maintenance: turning it on without a title and message is stopped on the page', /Write the title and the message first/.test(toasts(A)) && !A.document.querySelector('[data-ok]'));
    set(A, 'mt-title', 'Down <i>for</i> work'); set(A, 'mt-msg', 'Back soon.');
    await press(A, 'ops-maint-preview', 500);
    const lay = A.document.querySelector('.maint-gate__card');
    check('maintenance: Preview shows what students will see, with the text as typed (never as markup)', !!lay && /Down <i>for<\/i> work/.test(lay.textContent) && !lay.querySelector('i'));
    const esc = [...A.document.querySelectorAll('button')].find((b) => /Close|\u00d7/.test(b.getAttribute('aria-label') || b.textContent));
    if (esc) esc.click(); await sleep(500);
    set(A, 'mt-title', 'Down for work');   // the preview took the odd text as typed; the server refuses angle brackets on save (checked below)
    await press(A, 'ops-maint-on', 400);
    check('maintenance: it asks for confirmation and says admins are not blocked', /Stop students now\?/.test(A.document.body.textContent) && /Admins are not blocked/.test(A.document.body.textContent));
    await confirmOk(A);
    check('maintenance: confirmed: the file carries it and the SERVER switch is ON at once', syncFile().maintenance.on === true && JSON.parse(sql("SELECT value FROM app_settings WHERE key='maintenance'")[0].value).on === true, J(syncFile().maintenance) + ' TOASTS: ' + toasts(A));
    check('maintenance: the card now shows the red "Maintenance is ON" banner and a Turn off button', /Maintenance is ON/.test(A.document.getElementById('ops-maint').textContent) && !!A.document.querySelector('[data-act="ops-maint-off"]'));
    const stu = await token('someStudent');
    const rs = await fetch(BASE + '/api/state', { headers: { Authorization: 'Bearer ' + stu } });
    check('maintenance: a student request is refused by the server while it is on', rs.status === 503);
    await press(A, 'ops-maint-off', 500); await confirmOk(A);
    check('maintenance: Turn off writes the file and releases the server switch', syncFile().maintenance.on === false && JSON.parse(sql("SELECT value FROM app_settings WHERE key='maintenance'")[0].value).on === false);
    const rs2 = await fetch(BASE + '/api/state', { headers: { Authorization: 'Bearer ' + stu } });
    check('maintenance: students are served again', rs2.status === 200);

    // Dashboard heading
    set(A, 'dh-title', 'Welcome back'); set(A, 'dh-sub', 'Good luck.'); await press(A, 'ops-dash-save');
    check('dashboard heading: saved to config/modules.json', modFile().dashboardTitle === 'Welcome back' && modFile().dashboardSubtitle === 'Good luck.', toasts(A));
    set(A, 'dh-title', '<script>1</script>'); await press(A, 'ops-dash-save');
    check('dashboard heading: markup is refused and the file keeps the old words', modFile().dashboardTitle === 'Welcome back');
    set(A, 'dh-title', 'Welcome, Batch #4.'); set(A, 'dh-sub', 'By Your Professors.'); await press(A, 'ops-dash-save');

    // the config problem card is escaped and says the safe defaults are running
    const src = A.problemCard.toString();
    check('config problem card: red, says the safe defaults are running, and the server text goes through esc()', /rc-notice--bad/.test(src) && /Config problem/.test(src) && /esc\(data\.configProblem\)/.test(src) && /safe defaults/.test(src));
    check('the admin page has no inline event handlers or unescaped hostile data after all of this', !/onerror=|<script>1/.test(A.document.getElementById('pane').innerHTML));
    A.close();
  }
} catch (e) { H.crash(e); } finally { fs.writeFileSync(modPath, modOrig); await H.finish(); }
