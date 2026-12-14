// Front-end test part: nav (round N2, plan section 18: Back agreement, scroll restore, exam pause, focus).
// Run alone with: node fe/part-nav.mjs   (or with the others: node run-frontend.mjs nav)
// jsdom cannot prove gesture Back, edge swipes, in-app browsers or how scrolling feels: those stay [Likely] until the phone checklist is done.
import * as H from './harness.mjs';
const { BASE, J, JSDOM, boot, check, fs, path, SITE_DIR, sleep, token, tmp, until } = H;

await H.ready();
try {
  const LAR = '#/m/CPM/final_exam/anatomy/larynx', SUB = '#/m/CPM/final_exam/anatomy', MOD = '#/m/CPM';
  const page = (d) => d.w.eval('App.currentPage');
  const hist = (d) => d.w.history.length;
  const idx = (d) => (d.w.history.state ? d.w.history.state.i : undefined);
  const nav = (d) => { try { return JSON.parse(d.w.sessionStorage.getItem('dqb_nav')); } catch (e) { return null; } };
  const settle = async (d, ms = 8000) => { await until(() => d.lex('App._pageReady') === true, ms); await sleep(120); };
  const click = (d, sel) => { const el = d.w.document.querySelector(sel); if (!el) throw new Error('missing ' + sel); el.click(); };
  const start = async (opts = {}) => { const d = await boot(opts); await sleep(300); await settle(d); return d; };
  // follow a link the way a person does and wait for the page to be drawn
  const tap = async (d, sel) => { const before = d.w.location.hash; click(d, sel); await until(() => d.w.location.hash !== before, 3000); await settle(d); };
  // browser Back / Forward (a swipe or the browser button): wait for the address to change
  const brow = async (d, dir) => { const before = d.w.location.hash; d.w.history[dir](); await until(() => d.w.location.hash !== before, 3000); await sleep(200); await settle(d); };
  const wait = async (d, fn, ms = 3000) => { await until(fn, ms); await sleep(200); await settle(d); };

  // ===== 1. The owner's report: dashboard, page 1, in-app Back, browser Back and Forward =====
  {
    const D = await start(); const w = D.w;
    check('Back: the first page is entry 0 and its history state holds only the format, the numbering id and the number', hist(D) === 1 && idx(D) === 0 && J(Object.keys(w.history.state).sort()) === J(['i', 's', 'v']), J(w.history.state));
    await tap(D, `.module-card[data-href="${MOD}"]`);
    check('Back: opening page 1 adds one entry (number 1) and the app records both addresses', hist(D) === 2 && idx(D) === 1 && J((nav(D) || {}).u) === J({ 0: '#/', 1: MOD }), J(nav(D)));
    const calls = []; for (const m of ['pushState', 'replaceState']) { const real = w.history[m].bind(w.history); w.history[m] = (...a) => { calls.push(m); return real(...a); }; }
    click(D, '.back-btn'); await wait(D, () => w.location.hash === '#/');
    check('Back: the in-app Back arrow goes to the dashboard WITHOUT adding an entry (history length stays 2)', hist(D) === 2 && page(D) === 'dashboard' && w.location.hash === '#/', `${hist(D)} ${page(D)} ${w.location.hash}`);
    check('Back: going up writes nothing to the history itself (it steps back; no push, no replace)', calls.length === 0, calls.join(','));
    w.history.back(); await sleep(500);
    check('Back: the browser Back button does NOT return to page 1 (there is nothing before the dashboard)', page(D) === 'dashboard' && w.location.hash === '#/' && idx(D) === 0, `${page(D)} ${w.location.hash}`);
    await brow(D, 'forward');
    check('Back: browser Forward returns to page 1, the page that was left', w.location.hash === MOD && page(D) === 'module' && !!w.document.querySelector('.module-page') && hist(D) === 2, `${w.location.hash} ${page(D)}`);
    w.close();
  }

  // ===== 2. Breadcrumbs and Back along a longer path =====
  {
    const D = await start(); const w = D.w, doc = w.document;
    await tap(D, `.module-card[data-href="${MOD}"]`);
    await tap(D, `.subject-card[data-href="${SUB}"]`);
    await tap(D, `.topic-row[data-href="${LAR}"]`);
    check('path: dashboard, module, subject, topic are entries 0 to 3', hist(D) === 4 && idx(D) === 3 && w.location.hash === LAR, `${hist(D)} ${idx(D)}`);
    const home = [...doc.querySelectorAll('.breadcrumb__link')].find((a) => a.getAttribute('href') === '#/');
    check('path: breadcrumbs and the Back arrow are real links marked as "up" links', !!home && home.hasAttribute('data-up') && doc.querySelector('.back-btn').hasAttribute('data-up'));
    click(D, '.back-btn'); await wait(D, () => w.location.hash === SUB);
    check('path: Back from the topic goes to the subject (the entry just before) without adding one', hist(D) === 4 && idx(D) === 2 && page(D) === 'subject', `${hist(D)} ${idx(D)} ${page(D)}`);
    await brow(D, 'forward');
    check('path: browser Forward after that Back returns to the topic that was left', w.location.hash === LAR && page(D) === 'subsubject', `${w.location.hash} ${page(D)}`);
    const crumb = [...doc.querySelectorAll('.breadcrumb__link')].find((a) => a.getAttribute('href') === '#/');
    crumb.click(); await wait(D, () => w.location.hash === '#/');
    check('path: the Dashboard breadcrumb goes back three entries at once (an earlier entry of the app equals the target) and adds none', hist(D) === 4 && idx(D) === 0 && page(D) === 'dashboard', `${hist(D)} ${idx(D)} ${page(D)}`);
    await brow(D, 'forward');
    check('path: browser Forward after the breadcrumb returns to the first page after the dashboard', w.location.hash === MOD && page(D) === 'module', `${w.location.hash} ${page(D)}`);
    w.close();
  }

  // ===== 3. A deep link: nothing earlier in the app, so Back replaces =====
  {
    const D = await start({ hash: LAR }); const w = D.w;
    check('deep link: opening a topic address is entry 0 and the page is the topic', page(D) === 'subsubject' && idx(D) === 0 && hist(D) === 1, `${page(D)} ${idx(D)} ${hist(D)}`);
    click(D, '.back-btn'); await wait(D, () => w.location.hash === SUB);
    check('deep link: the Back arrow still goes to the parent page, in place of the deep entry (history length stays 1)', page(D) === 'subject' && hist(D) === 1 && idx(D) === 0, `${page(D)} ${hist(D)} ${idx(D)}`);
    w.history.back(); await sleep(400);
    check('deep link: browser Back has nothing of the app before it (the person leaves the app, not a repeat)', page(D) === 'subject' && hist(D) === 1);
    w.close();
  }

  // ===== 4. A reload in the middle, and a duplicated tab =====
  {
    const D = await start(); const w = D.w;
    await tap(D, `.module-card[data-href="${MOD}"]`);
    await tap(D, `.subject-card[data-href="${SUB}"]`);
    // a reload keeps history.state and sessionStorage but loses everything in memory
    w.eval('App._nav = null; App._curIdx = null; App._curUrl = null; App._pageReady = false;');
    await w.eval(`App._openFromUrl('load')`); await settle(D);
    check('reload: the page is drawn again from the address and the entry keeps its number (2)', page(D) === 'subject' && idx(D) === 2 && hist(D) === 3, `${page(D)} ${idx(D)} ${hist(D)}`);
    click(D, '.back-btn'); await wait(D, () => w.location.hash === MOD);
    check('reload: Back after the reload still steps back (history length stays 3), the list survived in sessionStorage', page(D) === 'module' && hist(D) === 3 && idx(D) === 1, `${page(D)} ${hist(D)} ${idx(D)}`);
    // a duplicated tab starts with a copy of sessionStorage and of the history entries
    const copy = w.sessionStorage.getItem('dqb_nav'), state = J(w.history.state);
    const E = await boot({ hash: SUB, session: { dqb_nav: copy } }); await sleep(300);
    const e = E.w;
    // the copied tab keeps the old sessionStorage copy and the old history.state: put them back as they were before the page stamped its own
    e.sessionStorage.setItem('dqb_nav', copy);
    e.history.replaceState({ ...JSON.parse(state), i: 2 }, '', SUB);
    e.eval('App._nav = null');
    check('duplicated tab: the copied list tells how far back each address is (1 = module, 2 = dashboard, 0 = unknown)', e.eval(`App._upSteps(${J(MOD)})`) === 1 && e.eval(`App._upSteps('#/')`) === 2 && e.eval(`App._upSteps('#/nowhere')`) === 0, [e.eval(`App._upSteps(${J(MOD)})`), e.eval(`App._upSteps('#/')`)].join(','));
    E.close();
    // an entry this tab never numbered (a fresh tab, a link from elsewhere) is not matched against another tab's list
    const F = await boot({ hash: SUB, session: { dqb_nav: copy } }); await sleep(300); await settle(F);
    check('fresh tab: a copied list is ignored when the entry carries no number of its own, and Back replaces', idx(F) === 0 && F.w.eval(`App._upSteps(${J(MOD)})`) === 0 && (F.w.eval('App._nav.s') !== JSON.parse(copy).s), `${idx(F)}`);
    F.close();
    w.close();
  }

  // ===== 5. Blocked sessionStorage, throwing history calls =====
  {
    const D = await start({ blockSession: true }); const w = D.w;
    let threw = false;
    try { await tap(D, `.module-card[data-href="${MOD}"]`); click(D, '.back-btn'); await wait(D, () => w.location.hash === '#/'); } catch (e) { threw = String(e); }
    check('blocked sessionStorage: opening a page and pressing Back works and nothing throws', !threw && page(D) === 'dashboard' && w.location.hash === '#/', `${threw} ${page(D)}`);
    check('blocked sessionStorage: Back still does not add an entry (the list lives in memory for this page)', hist(D) === 2, String(hist(D)));
    check('blocked sessionStorage: the page reported no errors', D.errors.length === 0, D.errors.join(' | '));
    w.close();

    const G = await start(); const g = G.w;
    await tap(G, `.module-card[data-href="${MOD}"]`);
    g.history.back = () => { throw new Error('SecurityError'); };
    let t2 = false;
    try { click(G, '.back-btn'); await wait(G, () => g.location.hash === '#/'); } catch (e) { t2 = String(e); }
    check('throwing history: when history.back throws, Back replaces this entry with the parent page (no entry added)', !t2 && page(G) === 'dashboard' && g.location.hash === '#/' && hist(G) === 2, `${t2} ${page(G)} ${hist(G)}`);
    g.close();

    const Hh = await start(); const h = Hh.w;
    await tap(Hh, `.module-card[data-href="${MOD}"]`);
    const real = h.history.back.bind(h.history); h.history.back = () => {};   // the browser ignores the call: the person must not be left on the same page
    click(Hh, '.back-btn'); await sleep(1100); await settle(Hh);
    check('ignored history call: if the browser does nothing, Back replaces with the parent after a moment', page(Hh) === 'dashboard' && h.location.hash === '#/' && hist(Hh) === 2, `${page(Hh)} ${h.location.hash}`);
    h.history.back = real; h.close();
  }

  // ===== 6. A pop-up window open: its entry shares the page's number and URL and is never counted =====
  {
    const D = await start(); const w = D.w, doc = w.document;
    await tap(D, `.module-card[data-href="${MOD}"]`);
    doc.getElementById('account-btn').click(); await sleep(400);
    check('pop-up: the window\'s entry carries the same number as the page under it and shares its address', hist(D) === 3 && idx(D) === 1 && w.history.state.layer && w.location.hash === MOD, J(w.history.state));
    check('pop-up: with a window open, Back never counts past its entry (it would replace, not step back)', w.eval(`App._upSteps('#/')`) === 0);
    w.history.back(); await sleep(700);
    check('pop-up: browser Back closes only the window (same page, same number, no pop-up field)', doc.getElementById('account-modal').style.display === 'none' && page(D) === 'module' && idx(D) === 1 && !w.history.state.layer && w.location.hash === MOD, J(w.history.state));
    click(D, '.back-btn'); await wait(D, () => w.location.hash === '#/');
    check('pop-up: after the window closed, the Back arrow steps back one page as usual', page(D) === 'dashboard' && idx(D) === 0, `${page(D)} ${idx(D)}`);
    w.close();
  }

  // ===== 6b. The header brand and the Reset progress confirm go up too =====
  {
    const D = await start(); const w = D.w, doc = w.document;
    await tap(D, `.module-card[data-href="${MOD}"]`);
    click(D, '.site-header__brand'); await wait(D, () => w.location.hash === '#/');
    check('brand: the header brand goes to the dashboard WITHOUT adding an entry (history length stays 2)', page(D) === 'dashboard' && hist(D) === 2 && idx(D) === 0, `${page(D)} ${hist(D)} ${idx(D)}`);
    w.history.back(); await sleep(500);
    check('brand: browser Back after the brand does not return to the page that was left', page(D) === 'dashboard' && w.location.hash === '#/');
    await brow(D, 'forward');
    check('brand: browser Forward after the brand returns to the page that was left', w.location.hash === MOD && page(D) === 'module', w.location.hash);
    await tap(D, `.subject-card[data-href="${SUB}"]`);
    click(D, '.site-header__brand'); await wait(D, () => w.location.hash === '#/');
    check('brand: from two pages deep it steps back two entries at once and adds none', hist(D) === 3 && idx(D) === 0 && page(D) === 'dashboard', `${hist(D)} ${idx(D)}`);
    click(D, '.site-header__brand'); await sleep(500);
    check('brand: pressing it on the dashboard does nothing to the history', hist(D) === 3 && idx(D) === 0 && page(D) === 'dashboard');
    w.close();

    const E = await start({ hash: LAR }); const e = E.w;
    click(E, '.site-header__brand'); await wait(E, () => e.location.hash === '#/');
    check('brand: from a deep link it replaces the entry (nothing earlier in the app), history length stays 1', page(E) === 'dashboard' && hist(E) === 1, `${page(E)} ${hist(E)}`);
    e.close();

    const F = await start(); const f = F.w, fd = f.document;
    await tap(F, `.module-card[data-href="${MOD}"]`);
    fd.getElementById('wipe-history-btn').click(); await sleep(500);
    fd.getElementById('wipe-confirm-btn').click();
    await until(() => f.location.hash === '#/' && !f.eval('RecallLayers.top()') && !(f.history.state && f.history.state.layer), 5000); await sleep(300); await settle(F);
    check('reset progress: from a page, the confirm goes back to the dashboard without a new entry, and the pop-up entry is gone', page(F) === 'dashboard' && f.location.hash === '#/' && idx(F) === 0 && !f.history.state.layer, `${page(F)} ${idx(F)} ${J(f.history.state)}`);
    await brow(F, 'forward');
    check('reset progress: browser Forward then returns to the page the person was on', f.location.hash === MOD && page(F) === 'module', f.location.hash);
    f.close();
  }

  // ===== 6c. Every Back press must do something: no entries left behind by pop-ups, finished exams or failed redirects =====
  // Presses the browser Back button until it stops moving and lists the address (and a * when the entry is a pop-up entry) after each press.
  const walkBack = async (d) => {
    const w = d.w, seq = [w.location.hash]; const snap = () => w.location.hash + '|' + J(w.history.state);
    for (let n = 0; n < 14; n++) { const b = snap(); w.history.back(); await sleep(260); if (snap() === b) break; seq.push(w.location.hash + (w.history.state && w.history.state.layer ? '*' : '')); }
    return seq;
  };
  const noDeadPress = (seq) => seq.every((h, i) => i === 0 || (h !== seq[i - 1] && !/\*$/.test(h)));
  const confirmOk = async (d) => { const b = d.w.document.querySelector('.modal-overlay[id^="confirm-"] [data-c=ok]'); if (!b) throw new Error('no confirm dialog'); b.click(); };
  const startTopicExam = async (d) => { click(d, '#start-exam-btn'); await until(() => d.w.document.querySelector('.exam-layout .option'), 5000); await settle(d); };
  {
    // starting another attempt of a topic that has an unfinished one asks first (a pop-up); that pop-up must leave nothing behind
    const D = await start({ hash: LAR }); const w = D.w, doc = w.document;
    await startTopicExam(D);
    w.eval('(() => { const E = ExamEngine; E.answer(E.questions[0].answer); })()'); await sleep(150);
    click(D, '.exam-topbar .back-btn'); await wait(D, () => w.location.hash === LAR);
    click(D, '#start-exam-btn'); await until(() => doc.querySelector('.modal-overlay[id^="confirm-"] [data-c=ok]'), 3000); await sleep(200);
    check('another attempt: the confirmation is open and added its own entry for Back to close it', !!w.history.state.layer, J(w.history.state));
    await confirmOk(D); await until(() => doc.querySelector('.exam-layout .option'), 6000); await settle(D); await sleep(400);
    check('another attempt: the new exam is one entry after the topic page and the pop-up entry is gone (history length 2)', hist(D) === 2 && idx(D) === 1 && !w.history.state.layer && J((nav(D) || {}).u) === J({ 0: LAR, 1: LAR + '/exam' }), `${hist(D)} ${idx(D)} ${J(nav(D))}`);
    const seq = await walkBack(D);
    check('another attempt: ONE Back press from the exam reaches the topic page, and no press is wasted', seq.length === 2 && noDeadPress(seq) && seq[1] === LAR, J(seq));
    w.close();
  }
  {
    // submitting with unanswered questions asks first (a pop-up); the exam entry then becomes the results
    const D = await start({ hash: LAR }); const w = D.w, doc = w.document;
    await startTopicExam(D);
    w.eval('(() => { const E = ExamEngine; E.answer(E.questions[0].answer); })()'); await sleep(150);
    click(D, '.submit-exam-trigger'); await until(() => doc.querySelector('.modal-overlay[id^="confirm-"] [data-c=ok]'), 3000); await sleep(200);
    await confirmOk(D); await until(() => page(D) === 'results', 6000); await settle(D); await sleep(400);
    check('submit: the results take the place of the finished exam (two entries of the app, no pop-up entry, no exam entry)', idx(D) === 1 && !w.history.state.layer && /\/results$/.test(w.location.hash) && J(Object.keys(nav(D).u)) === J(['0', '1']) && !/\/exam/.test(J(nav(D).u)), `${idx(D)} ${w.location.hash} ${J(nav(D))}`);
    w.history.forward(); await sleep(600);
    check('submit: browser Forward after that does not show the old exam address over the results page', page(D) === 'results' && /\/results$/.test(w.location.hash), `${page(D)} ${w.location.hash}`);
    const seq = await walkBack(D);
    check('submit: ONE Back press from the results reaches the topic page, and no press is wasted', seq.length === 2 && noDeadPress(seq) && seq[1] === LAR, J(seq));
    w.close();

    // the same by the results page's own Back arrow
    const E = await start({ hash: LAR }); const e = E.w, ed = e.document;
    await startTopicExam(E);
    e.eval('(() => { const X = ExamEngine; X.answer(X.questions[0].answer); })()'); await sleep(150);
    click(E, '.submit-exam-trigger'); await until(() => ed.querySelector('.modal-overlay[id^="confirm-"] [data-c=ok]'), 3000); await sleep(200);
    await confirmOk(E); await until(() => page(E) === 'results', 6000); await settle(E); await sleep(400);
    click(E, '.back-btn'); await wait(E, () => e.location.hash === LAR);
    check('submit: the results Back arrow steps back one entry to the topic page and adds none', page(E) === 'subsubject' && idx(E) === 0 && e.location.hash === LAR, `${page(E)} ${idx(E)}`);
    e.close();
  }
  {
    // a page that cannot be shown is left the way Back leaves it: the bad entry goes, no duplicate stays
    const D = await start(); const w = D.w;
    await w.eval(`App.navigate('module', { moduleId: 'NO_SUCH_MODULE' })`); await sleep(900); await settle(D);
    check('redirect: a page that is gone takes the person back to the dashboard and the bad entry is not left behind', page(D) === 'dashboard' && idx(D) === 0 && w.location.hash === '#/', `${page(D)} ${idx(D)} ${w.location.hash}`);
    const seq = await walkBack(D);
    check('redirect: no Back press is wasted afterwards', seq.length === 1, J(seq));
    w.close();
  }
  {
    // an entry that an older build left behind (a pop-up entry with no pop-up) is stepped over, in both directions
    const D = await start(); const w = D.w;
    await tap(D, `.module-card[data-href="${MOD}"]`);
    w.history.pushState({ ...w.history.state, layer: 'ghost' }, '', w.location.href);   // what the old build left behind
    await tap(D, `.subject-card[data-href="${SUB}"]`);
    w.history.back(); await sleep(700); await settle(D);
    check('old pop-up entry: one Back press from the subject lands on the module page, not on the leftover entry', w.location.hash === MOD && page(D) === 'module' && !w.history.state.layer && idx(D) === 1, `${w.location.hash} ${page(D)} ${J(w.history.state)}`);
    w.history.forward(); await sleep(700); await settle(D);
    check('old pop-up entry: Forward steps over it too', w.location.hash === SUB && page(D) === 'subject' && !w.history.state.layer, `${w.location.hash} ${J(w.history.state)}`);
    w.close();
  }

  // ===== 6d. No visible pause: the page changes while the pop-up is still fading out (the fade lasts 160 ms) =====
  {
    const D = await start({ hash: LAR }); const w = D.w, doc = w.document;
    await startTopicExam(D);
    w.eval('(() => { const E = ExamEngine; E.answer(E.questions[0].answer); })()'); await sleep(150);
    click(D, '.submit-exam-trigger'); await until(() => doc.querySelector('.modal-overlay[id^="confirm-"] [data-c=ok]'), 3000); await sleep(250);
    const t0 = Date.now(); await confirmOk(D);
    await until(() => /\/results$/.test(w.location.hash), 3000, 4);
    const ms = Date.now() - t0;
    check('speed: submitting changes the address within 140 ms of the tap, before the pop-up has finished fading (was about 200 ms with the wait)', ms < 140, `${ms} ms`);
    w.close();
  }

  // ===== 7. Scroll: manual, saved only when leaving, restored on Back and Forward, forward starts at the top =====
  {
    const D = await start(); const w = D.w, doc = w.document;
    let y = 0, h = 6000;
    w.scrollTo = (a, b) => { y = typeof a === 'object' && a ? a.top : b; };
    for (const n of ['scrollY', 'pageYOffset']) Object.defineProperty(w, n, { configurable: true, get: () => y });
    Object.defineProperty(doc.documentElement, 'scrollHeight', { configurable: true, get: () => h });
    check('scroll: the browser is told not to restore scroll itself (history.scrollRestoration is manual)', w.history.scrollRestoration === 'manual', w.history.scrollRestoration);
    y = 400;
    await tap(D, `.module-card[data-href="${MOD}"]`);
    check('scroll: a forward move starts at the top', y === 0, String(y));
    check('scroll: the place left on the dashboard (400) was saved for entry 0', (nav(D) || {}).y && nav(D).y[0] === 400, J(nav(D)));
    y = 900;
    await tap(D, `.subject-card[data-href="${SUB}"]`);
    y = 250;
    // scroll events and a lot of scrolling must never write history or storage
    const snap = w.sessionStorage.getItem('dqb_nav'); let hc = 0;
    for (const m of ['pushState', 'replaceState', 'back', 'go']) { const real = w.history[m].bind(w.history); w.history[m] = (...a) => { hc++; return real(...a); }; }
    for (let i = 0; i < 60; i++) { y = 250 + i * 7; w.dispatchEvent(new w.Event('scroll')); }
    check('scroll: 60 scroll events change nothing in sessionStorage and make no history call (Safari\'s limit)', w.sessionStorage.getItem('dqb_nav') === snap && hc === 0, `${hc}`);
    y = 250;
    h = 700;   // the content is not tall enough yet when the page is drawn again
    w.history.back(); await until(() => w.location.hash === MOD, 3000); await sleep(400);
    check('scroll: browser Back waits until the content has its height before moving (not yet at 900)', y !== 900, String(y));
    h = 6000; await until(() => y === 900, 3000);
    check('scroll: browser Back restores the module page to where it was left (900)', y === 900 && page(D) === 'module', String(y));
    await settle(D);
    await brow(D, 'forward');
    await until(() => y === 250, 3000);
    check('scroll: browser Forward restores the subject page to where it was left (250)', y === 250 && page(D) === 'subject', `${y} ${page(D)}`);
    click(D, '.back-btn'); await wait(D, () => w.location.hash === MOD); await until(() => y === 900, 3000);
    check('scroll: the in-app Back arrow restores the page it steps back to (900)', y === 900, String(y));
    y = 0;
    await tap(D, `.subject-card[data-href="${SUB}"]`);
    check('scroll: opening the same subject again later is a forward move and starts at the top', y === 0, String(y));
    // a reload keeps the place
    y = 321;
    w.dispatchEvent(new w.Event('pagehide'));
    w.eval('App._nav = null; App._curIdx = null; App._pageReady = false;'); y = 0;
    await w.eval(`App._openFromUrl('load')`); await until(() => y === 321, 3000);
    check('scroll: a reload returns to the saved place (the place is saved when the page is hidden or closed)', y === 321, String(y));
    w.close();
  }

  // ===== 8. Leaving an exam with Back or a swipe pauses it, one quiet toast, no dialog =====
  {
    const D = await start({ hash: LAR }); const w = D.w, doc = w.document;
    const startExam = async () => { click(D, '#start-exam-btn'); await until(() => doc.querySelector('.exam-layout .option'), 5000); await settle(D); };
    await startExam();
    w.eval('(() => { const E = ExamEngine; E.answer(E.questions[0].answer); })()'); await sleep(150);
    const toastText = () => [...doc.querySelectorAll('.toast')].map((t) => t.textContent.trim()).join('|');
    click(D, '.exam-topbar .back-btn'); await wait(D, () => w.location.hash === LAR);
    check('exam: leaving with the Back arrow shows "Exam paused. Your answers are saved."', /Exam paused\. Your answers are saved\./.test(toastText()), toastText());
    const dialogs = [...doc.querySelectorAll('.modal-overlay')].filter((m) => m.style.display === 'flex');
    check('exam: no confirmation dialog appeared', dialogs.length === 0);
    const saved = D.S().loadCurrentExam();
    check('exam: the exam is paused and the answer is kept', !!saved && saved.state.paused === true && Object.keys(saved.state.answers).length === 1, J(saved && saved.state));
    check('exam: the toast sits on the page that opened, not on the exam screen', !doc.querySelector('.exam-layout') && page(D) === 'subsubject');
    await brow(D, 'forward');
    check('exam: browser Forward continues the same exam with the answer in place', !!doc.querySelector('.exam-layout .option') && w.eval('Object.keys(ExamEngine.state.answers).length') === 1 && w.eval('ExamEngine.state.paused') === false, `${w.location.hash}`);
    await sleep(3400);   // let the first toast go
    w.history.back(); await wait(D, () => w.location.hash === LAR);
    check('exam: a swipe or the browser Back button pauses it the same way, with the same toast', /Exam paused\. Your answers are saved\./.test(toastText()) && w.eval('ExamEngine.state.paused') === true, toastText());
    await sleep(3400);
    await brow(D, 'forward');
    w.eval('(() => { const E = ExamEngine; E.questions.forEach((q, i) => { E.goTo(i); if (E.state.answers[i] === undefined) E.answer(0); }); })()');
    w.eval('App._submitExam()'); await until(() => page(D) === 'results', 5000); await settle(D);
    check('exam: submitting does not say the exam was paused', !/Exam paused/.test(toastText()) && page(D) === 'results', toastText());
    w.close();
  }

  // ===== 9. Focus moves to the page heading after each navigation =====
  {
    const D = await start(); const w = D.w, doc = w.document;
    check('focus: after the first page the heading (or the content area) has focus', !!doc.activeElement && (doc.activeElement.tagName === 'H1' || doc.activeElement.id === 'app'), doc.activeElement && doc.activeElement.outerHTML.slice(0, 80));
    await tap(D, `.module-card[data-href="${MOD}"]`);
    check('focus: after a link the page heading has focus (tabindex -1, so it can be focused but is not a tab stop)', doc.activeElement.tagName === 'H1' && doc.activeElement.getAttribute('tabindex') === '-1' && doc.querySelector('#app').contains(doc.activeElement), doc.activeElement.outerHTML.slice(0, 80));
    click(D, '.back-btn'); await wait(D, () => w.location.hash === '#/');
    check('focus: after Back the heading of the page that opened has focus', doc.activeElement.tagName === 'H1' && doc.querySelector('#app').contains(doc.activeElement));
    // a window open: focus stays where it is
    doc.getElementById('account-btn').click(); await sleep(400);
    const inWindow = doc.activeElement;
    w.eval('App._focusPage()');
    check('focus: with a pop-up window open, a page change does not pull focus out of it', doc.activeElement === inWindow);
    w.history.back(); await sleep(600);
    // the exam screen has no heading: the content area takes focus
    await w.eval(`App.navigate('subsubject', ${J({ moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx' })})`); await settle(D);
    click(D, '#start-exam-btn'); await until(() => doc.querySelector('.exam-layout .option'), 5000); await settle(D);
    check('focus: on the exam screen (no heading) the content area has focus', doc.activeElement.id === 'app' && doc.activeElement.getAttribute('tabindex') === '-1', doc.activeElement.tagName);
    const css = fs.readFileSync(path.join(SITE_DIR, 'assets/css/styles.css'), 'utf8');
    check('focus: the heading and the content area show NO ring when code focuses them (phone browsers treat that as keyboard focus), and the global ring for links and buttons is intact', /#app h1:focus-visible[^{]*\{\s*outline:\s*none/.test(css) && /#app:focus-visible[^{]*\{\s*outline:\s*none/.test(css) && /^:focus-visible \{ outline: 2px solid var\(--primary\)/m.test(css) && !/\.site-header__brand:focus-visible\s*\{\s*outline:\s*2px/.test(css));
    w.close();
  }

  // ===== 10. Friendly failures =====
  {
    const D = await start(); const w = D.w, doc = w.document;
    await w.eval(`App.navigate('module', { moduleId: 'NO_SUCH_MODULE' })`); await sleep(700);
    check('failure: a page that is gone shows "That page is not available." and lands on the dashboard', /That page is not available\./.test([...doc.querySelectorAll('.toast')].map((t) => t.textContent).join(' ')) && page(D) === 'dashboard' && w.location.hash === '#/', `${page(D)} ${w.location.hash}`);
    const D2 = await start({ hash: '#/m/NO_SUCH_MODULE/final_exam/anatomy' }); const w2 = D2.w;
    check('failure: an address with a made-up module shows the same line and lands on the dashboard, with no Back bounce', /That page is not available\./.test([...w2.document.querySelectorAll('.toast')].map((t) => t.textContent).join(' ')) && page(D2) === 'dashboard' && hist(D2) === 1, `${page(D2)} ${hist(D2)}`);
    w.close(); w2.close();
  }

  // ===== 11. Nothing personal in the history state or the saved list =====
  {
    const D = await start(); const w = D.w;
    await D.signIn('nav-secret-uid', 'nav.secret@example.com'); await sleep(300);
    await tap(D, `.module-card[data-href="${MOD}"]`); await tap(D, `.subject-card[data-href="${SUB}"]`);
    const blob = J(w.history.state) + ' ' + (w.sessionStorage.getItem('dqb_nav') || '') + ' ' + w.location.href;
    check('privacy: the history state and the saved list hold no uid, e-mail, name, token or score', !/nav-secret-uid|nav\.secret|@|token|Bearer|score/i.test(blob), blob);
    check('privacy: the saved list holds only addresses and scroll numbers', J(Object.keys(nav(D)).sort()) === J(['s', 'u', 'y']) && Object.values(nav(D).u).every((u) => /^#\//.test(u)) && Object.values(nav(D).y).every((n) => Number.isInteger(n)), J(nav(D)));
    w.close();
  }

  // ===== 12. The admin page (admin.html): the crumbs go up without adding an entry; no pop-up entry is left behind =====
  {
    const html = fs.readFileSync(path.join(tmp, 'admin.html'), 'utf8');
    const mod = /<script type="module">([\s\S]*?)<\/script>/.exec(html)[1].replace(/^import\('\.\/assets\/js\/auth\.js'\).*$/m, '');
    const adminPage = async (hash) => {
      const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: BASE + '/admin.html' + hash, runScripts: 'outside-only', pretendToBeVisual: true });
      const w = dom.window; w.fetch = (u, i) => fetch(new URL(u, BASE).href, i); w.scrollTo = () => {};
      w.eval("window.Sync = { attachAuth: function (p) { window.__prov = p; p.onChange(function (u) { window.__onUser && window.__onUser(u); }); } };");
      w.eval(mod);
      w.Sync.attachAuth({ onChange: (cb) => cb({ uid: 'admin1' }), getToken: async () => token('admin1'), signOut: async () => {}, signInGoogle: async () => {}, signInEmail: async () => {} });
      await until(() => w.document.querySelector('.rc-nav'), 8000); await sleep(500);
      return w;
    };
    const aclick = async (w, sel, ms = 700) => { const el = w.document.querySelector(sel); if (!el) throw new Error('missing ' + sel); el.click(); await sleep(ms); };
    const crumb = (w, h) => [...w.document.querySelectorAll('#crumbs a')].find((a) => a.getAttribute('href') === h);
    const SUBA = '#content/CPM/final_exam/anatomy';

    const A = await adminPage('#content');
    check('admin: the first page is entry 0 with its number in the history state', A.history.length === 1 && A.history.state && A.history.state.rci === 0, J(A.history.state));
    await aclick(A, 'a.module-card[href="#content/CPM"]');
    check('admin: opening a module is a new entry (number 1)', A.location.hash === '#content/CPM' && A.history.length === 2 && A.history.state.rci === 1, `${A.location.hash} ${A.history.length} ${J(A.history.state)}`);
    crumb(A, '#content').click(); await sleep(800);
    check('admin: the Content breadcrumb goes up WITHOUT adding an entry (history length stays 2)', A.location.hash === '#content' && A.history.length === 2 && A.history.state.rci === 0 && /Modules|CPM/.test(A.document.getElementById('pane').textContent), `${A.location.hash} ${A.history.length} ${J(A.history.state)}`);
    A.history.back(); await sleep(400);
    check('admin: browser Back after the breadcrumb does not return to the module page', A.location.hash === '#content');
    A.history.forward(); await sleep(800);
    check('admin: browser Forward after the breadcrumb returns to the module page that was left', A.location.hash === '#content/CPM' && A.history.state.rci === 1, A.location.hash);
    A.location.hash = SUBA; await sleep(800);
    crumb(A, '#content').click(); await sleep(900);
    check('admin: from two pages deep the Content breadcrumb steps back two entries at once and adds none', A.location.hash === '#content' && A.history.length === 3 && A.history.state.rci === 0, `${A.location.hash} ${A.history.length} ${J(A.history.state)}`);
    A.close();

    const B = await adminPage(SUBA);
    crumb(B, '#content').click(); await sleep(900);
    check('admin: from a deep link the breadcrumb replaces the entry (nothing earlier in the app), history length stays 1', B.location.hash === '#content' && B.history.length === 1 && /CPM/.test(B.document.getElementById('pane').textContent), `${B.location.hash} ${B.history.length}`);
    B.close();

    // creating a topic closes a drawer and then opens the new topic: the drawer's entry must not stay behind
    const C = await adminPage(SUBA);
    await aclick(C, '[data-act=newtopic]', 500);
    check('admin: the New topic drawer added its own entry for Back to close it', !!C.history.state.layer, J(C.history.state));
    C.document.querySelector('[name=label]').value = 'Navtest topic'; await aclick(C, '[data-save]', 2500);
    await until(() => /\/anatomy\/[^/]+$/.test(C.location.hash) && !C.history.state.layer, 5000);
    const topicHash = C.location.hash;
    const seq = [topicHash];
    for (let n = 0; n < 6; n++) { const b = C.location.hash + '|' + J(C.history.state); C.history.back(); await sleep(300); if (C.location.hash + '|' + J(C.history.state) === b) break; seq.push(C.location.hash + (C.history.state && C.history.state.layer ? '*' : '')); }
    check('admin: after creating a topic, ONE Back press returns to the subject page and no press is wasted', seq.length === 2 && seq[1] === SUBA && noDeadPress(seq), J(seq));
    C.close();
  }
} catch (e) { H.crash(e); } finally { await H.finish(); }
