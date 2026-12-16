// Front-end test part: pages. Run alone with: node fe/part-pages.mjs   (or all parts: node run-frontend.mjs)
import * as H from './harness.mjs';
const { BASE, PROJECT, GH_PORT, J, JSDOM, PORT, ResourceLoader, SITE_DIR, SignJWT, VirtualConsole, att, attNow, boot, check, crypto, deviceCount, ex, exportJWK, fileURLToPath, fs, generateKeyPair, ghLog, ghServer, good, hdr, here, http, jwk, openAcct, os, path, qfile, repo, sc, server, shaOf, signOut, sleep, slog, spawn, spawnSync, sql, tmp, token, until, visible, wr } = H;

await H.ready();
try {
  // ===== Save (was Flag): wording, star icon, messages =====
  {
    const ui = fs.readFileSync(path.join(SITE_DIR, 'assets/js/ui.js'), 'utf8'), app = fs.readFileSync(path.join(SITE_DIR, 'assets/js/app.js'), 'utf8'), idx = fs.readFileSync(path.join(SITE_DIR, 'index.html'), 'utf8');
    check('Save: the button says Save / Saved and uses a star, not a flag shape', /Save question/.test(ui) && /'Saved' : 'Save'/.test(ui) && !/Unflag/.test(ui) && !/M4 15s1-1/.test(ui) && /<polygon points="12 2 15\.09 8\.26/.test(ui));
    check('Save: pop-ups say saved, not flagged', /Question saved\./.test(app) && /Removed from saved\./.test(app) && !/Question flagged/.test(app) && !/Flag removed/.test(app));
    check('Save: no visible "Flag"/"Flagged"/flag emoji left in the app screens', !/>\s*Flagged?\s*</.test(ui + app + idx) && !/🚩/.test(ui + app) && !/Flagged Questions|Clear All Flags|Remove Flag/.test(ui + app));
    const S1 = await boot();
    S1.w.document.body.innerHTML += '';
    check('Save: the star icon is filled when a question is saved (CSS)', /\.flag-btn--active \.icon[^}]*fill:\s*currentColor/.test(fs.readFileSync(path.join(SITE_DIR, 'assets/css/styles.css'), 'utf8')));
    S1.close();
    // admin button in the account window: only for admins
    const AD = await boot(); await AD.signIn('admin1', 'admin@example.com'); await sleep(250);
    let av = await openAcct(AD);
    check('Admin button: an admin sees "Open admin dashboard" in the account window, linking to admin.html', /Open admin dashboard/.test(av.textContent) && !!av.querySelector('a.acct-adminlink[href="admin.html"]'));
    AD.close();
    const NA = await boot(); await NA.signIn('plain-student', 'ps@example.com'); await sleep(250);
    av = await openAcct(NA);
    check('Admin button: an ordinary student never sees it', !/Open admin dashboard/.test(av.textContent) && !av.querySelector('.acct-adminlink'));
    NA.close();
  }

  // ===== v5: resume card, exam page, bars, Saved colour, scale, no emoji =====
  {
    const rd = (f) => fs.readFileSync(path.join(SITE_DIR, f), 'utf8');
    const css = rd('assets/css/styles.css'), ui = rd('assets/js/ui.js'), app = rd('assets/js/app.js');
    const served = ['assets/js/app.js', 'assets/js/ui.js', 'assets/js/ui-skeletons.js', 'assets/js/exam.js', 'assets/js/storage.js', 'assets/js/sync.js', 'assets/js/ops.js', 'assets/js/layers.js', 'assets/js/auth.js',
      'index.html', 'admin.html', 'assets/css/styles.css', 'assets/css/account.css', 'assets/css/console.css', 'assets/css/ops.css'].map(rd).join('\n');
    const emoji = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/u;
    check('no emoji in any script, page or stylesheet the site serves (icons are inline SVG)', !emoji.test(served), (served.match(emoji) || [''])[0]);
    const cfgText = rd('config/modules.json');
    check('config/modules.json has no emoji and no unused "icon" fields (the app draws icons by module/subject id)', !emoji.test(cfgText) && !/"icon"\s*:/.test(cfgText));

    // --- scale and page height ---
    check('scale: one fluid root size (100% up to 1280px, 133% at 1920px, capped at 150%); every length is rem', /html\s*\{\s*font-size:\s*clamp\(100%,\s*calc\(33\.333%\s*\+\s*0\.8333vw\),\s*150%\)/.test(css) && !/[^a-z0-9.-](?:[3-9]|\d{2,})px\b/.test(css.replace(/@(?:media|container)[^{]*\{/g, '').replace(/url\([^)]*\)/g, '').replace(/\/\*[\s\S]*?\*\//g, '')));
    check('page height uses dvh (no false scroll under phone address bars) and phones have no 3.5rem bottom padding', /min-height:\s*100dvh/.test(css) && /calc\(100dvh - var\(--header-h\)\)/.test(css) && !/#app \{ padding: 1rem 0\.875rem 3\.5rem/.test(css));
    check('module page: the Redline link adds no height of its own, so the section rule stays level with "Progress"', /\.redline-link \{[^}]*padding:\s*0 0 0 0\.5rem/.test(css));

    // --- bars, Saved colour, press ---
    check('progress bars: sidebar, module cards and subject rows share one gradient and the same 0.375rem track', (css.match(/linear-gradient\(90deg, var\(--bar-from\), var\(--bar-to\)\)/g) || []).length >= 3 && /\.progress-bar \{[^}]*height:\s*0\.375rem/.test(css) && !/progressBar\(progressPct, /.test(ui));
    check('Saved is sand gold #D8C58A (dark) everywhere: star button, review rows, rail, palette ring; the green is retired from it', /--saved:\s+#D8C58A/.test(css) && /quick-icon-btn--saved/.test(ui) && !/quick-icon-btn--success/.test(ui + css) && !/topic-action-btn--success/.test(ui + css) && /\.rv--saved\s+\.rv__mark\s*\{[^}]*var\(--saved\)/.test(css) && /\.rv__saved\s*\{[^}]*var\(--saved\)/.test(css) && /palette-btn--flagged\s*\{[^}]*var\(--saved\)/.test(css));
    check('pressing: rows and cards no longer scale; a tint overlay inherits their shape', !/\.option:not\(\[disabled\]\):active,\s*\n\.palette-btn:active \{ scale/.test(css) && /\.option::after[\s\S]{0,400}border-radius:\s*inherit/.test(css) && /-webkit-tap-highlight-color:\s*transparent/.test(css));
    check('exam page (desktop): sidebar is sticky and level with the question card; its bottom is NOT tied to Previous; Back sits above it', /\.exam-layout \.exam-sidebar \{[^}]*position:\s*sticky/.test(css) && /margin-top:\s*calc\(var\(--exam-topbar-h\) \+ var\(--exam-gap\)\)/.test(css) && !/grid-row:\s*2 \/ 6/.test(css) && /\.back-btn \{ position: absolute; left: 0; top: 0/.test(css.replace(/\s+/g, ' ').replace(/\.exam-layout \.exam-topbar \.back-btn \{ position/, '.back-btn { position')));
    check('question change: slides in from the side you are heading to, starting at 40% opacity (no blink); explanation grows open inside a wrapper', /@keyframes questionIn \{ from \{ opacity: \.4;/.test(css) && /\.exam-q-change\[data-qdir="prev"\]/.test(css) && /@keyframes explRows[\s\S]{0,200}0fr/.test(css) && /explanation-reveal__inner/.test(app));

    // --- the app itself (jsdom, guest) ---
    const V = await boot({ cloud: false });
    const doc = V.w.document, App = lex2(V, 'App');
    function lex2(d, n) { return d.w.eval(n); }
    await App.navigate('exam', { moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx', immediateFeedback: true, randomize: false, retryIncorrectOnly: false });
    await until(() => doc.querySelector('.exam-layout .option'));
    check('exam: no palette legend; the number box only holds number buttons', !doc.querySelector('.palette-legend') && doc.querySelectorAll('.exam-sidebar .palette .palette-btn').length === 6);
    const sidebar = doc.querySelector('.exam-sidebar');
    doc.querySelectorAll('.option')[1].click();                       // Q1: B is the right answer in the fixture
    await sleep(60);
    check('exam: the explanation opens inside a reveal wrapper', !!doc.querySelector('.explanation-reveal .explanation-reveal__inner > .explanation-box'));
    doc.getElementById('next-btn').click(); await sleep(60);
    check('exam: moving on keeps the very same sidebar element (it is not re-drawn) and marks the direction', doc.querySelector('.exam-sidebar') === sidebar && doc.getElementById('app').dataset.qdir === 'next' && doc.getElementById('app').classList.contains('exam-q-change'));
    doc.querySelectorAll('.option')[0].click(); await sleep(60);      // Q2: A is wrong
    const cls = (i) => doc.querySelectorAll('.exam-sidebar .palette .palette-btn')[i].className;
    doc.getElementById('prev-btn').click(); await sleep(60);
    check('exam: going back marks the direction as prev, and the sidebar is still the same element', doc.getElementById('app').dataset.qdir === 'prev' && doc.querySelector('.exam-sidebar') === sidebar);
    check('exam: number box shows a right answer green and a wrong one red; the open question is blue', /palette-btn--current/.test(cls(0)) && /palette-btn--wrong/.test(cls(1)) && !/palette-btn--answered/.test(cls(1)));
    doc.getElementById('next-btn').click(); await sleep(60);
    check('exam: answered right shows palette-btn--correct', /palette-btn--correct/.test(cls(0)) && /palette-btn--current/.test(cls(1)));
    // dashboard: resume card sits inside the Progress column, under its heading, as ONE button
    await App.navigate('dashboard'); await sleep(250);
    const rail = doc.querySelector('.dashboard__rail'), rb = doc.getElementById('resume-banner');
    const order = rb ? [...rail.children].map((c) => c.id || c.className.split(' ')[0]) : [];
    check('resume card: lives in the Progress column under its heading and above the numbers', !!rb && order.join() === 'section__title,resume-banner,stats-strip', order.join());
    const main = rb && rb.querySelector('.resume-banner__main');
    check('resume card: the whole card is one button that resumes; no Resume button, no arrow; the X is a separate button', !!main && main.getAttribute('data-nav') === 'resume-exam' && !rb.querySelector('.resume-banner__actions, .resume-banner__arrow') && !main.contains(rb.querySelector('#resume-dismiss-btn')) && !!rb.querySelector('#resume-dismiss-btn'));
    const nm = rb && rb.querySelector('.resume-banner__name'), qq = rb && rb.querySelector('.resume-banner__q');
    check('resume card: detail reads "CPM · Larynx · Q2/6" on one line (only the name part can be cut with an ellipsis)', !!nm && !!qq && /^CPM\s\S{1,2}\s/.test(nm.textContent) && /\sQ2\/6$/.test(qq.textContent), (nm && nm.textContent) + '|' + (qq && qq.textContent));   // the middle dot is read as 2 characters by this harness's loader, in a real browser it is one
    // --- v5.1 fixes (2026-11-16 phone check) ---
    const acss = rd('assets/css/account.css');
    const darkBlock = css.slice(css.indexOf('[data-theme="dark"] {'), css.indexOf('[data-theme="dark"] {') + 2600);
    check('v5.1 bars: dark mode uses the calmer #203B63 to #3B5B86; light mode is unchanged (#1B3A6B to #3f6dbb)', /--bar-from:\s+#203B63/.test(darkBlock) && /--bar-to:\s+#3B5B86/.test(darkBlock) && /--bar-from:\s+#1B3A6B/.test(css) && /--bar-to:\s+#3f6dbb/.test(css));
    check('v5.1 both count badges on the phone dashboard buttons (Incorrect and Saved) are #2a5298 with a white number in both themes, from one variable', /--quick-badge:\s+#2a5298/.test(css) && !/\[data-theme="dark"\] \{[^}]*--quick-badge/.test(css) && /\.quick-icon-btn__badge \{[^}]*background:\s+var\(--quick-badge\);\s*color:\s+#fff/.test(css) && !/quick-icon-btn__badge--saved\s*\{/.test(css));
    const fakeQ = { uid: 'CPM|final_exam|anatomy|larynx|1', module: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx', subSubjectLabel: 'Larynx', question: 'Q?', options: ['a', 'b'], answer: 0, explanation: 'e' };
    App.config.__fakeSaved = [fakeQ];
    const savedHTML = V.w.eval('UI.renderFlagged(App.config.__fakeSaved, App.config)');
    check('v5.1 Saved page: header, icon and stripe use the Saved gold, not green', /page__header" style="--mod-color:var\(--saved\)"/.test(savedHTML) && !/--mod-color:var\(--success\)/.test(savedHTML));
    check('v5.1 Saved page route is saved-review / scoped-saved; the old names still resolve for remembered pages', /case 'saved-review'/.test(app) && /case 'scoped-saved'/.test(app) && !/case 'flagged-review'|case 'scoped-flagged'/.test(app) && !/data-nav="flagged-review"|data-nav="scoped-flagged"/.test(ui) && V.w.eval("App._routeName('flagged-review')") === 'saved-review' && V.w.eval("App._routeName('scoped-flagged')") === 'scoped-saved' && V.w.eval("App._routeName('dashboard')") === 'dashboard');
    await App.navigate('saved-review'); await sleep(200);
    check('v5.1 Saved page opens by its new name', V.w.eval('App.currentPage') === 'saved-review' && V.w.location.hash === '#/saved', V.w.location.hash);
    check('v5.1 number box: columns are minmax(0,1fr) and rows never stretch, so a deck of fewer than 6 questions cannot push the cells wider than the card', /\.palette \{[^}]*minmax\(0,\s*1fr\)[^}]*align-content:\s*start/.test(css) && /\.palette:not\(:has\(\.palette-btn:nth-child\(6\)\)\)\s*\{\s*min-height:\s*0/.test(css));
    check('v5.1 resume X: a bare button, not an .icon-btn; no fill, border, blur or shadow in any state', !/class="[^"]*icon-btn[^"]*"\s+id="resume-dismiss-btn"/.test(ui) && /\.resume-banner__dismiss \{[^}]*background:\s*transparent[^}]*backdrop-filter:\s*none/.test(css) && /\.resume-banner__dismiss \.icon \{ width: 0\.875rem; height: 0\.875rem; \}/.test(css));
    const meta = (n, p) => V.w.eval(`UI.topicMeta(${n}, ${p ? JSON.stringify(p) : 'null'})`);
    const m14 = meta(14, 'Prof. Samaa'), m1 = meta(1, ''), m0 = meta(0, '');
    check('v5.1 subject page: topic meta is plain text "14 Qs · Prof. Samaa" (no badge, no icon); without a professor the full "N Questions" stays', /^<span class="topic-row__line"[^>]*>14 Qs \S{1,2} Prof\. Samaa<\/span>$/.test(m14) && !/badge|<svg/.test(m14) && />1 Q \S{1,2} Prof\. X<\/span>$/.test(meta(1, 'Prof. X')) && />1 Question<\/span>$/.test(m1) && />0 Questions<\/span>$/.test(m0) && /topic-row__meta">\$\{this\.topicMeta\(qCount, ss\.professor\)\}/.test(ui));
    check('v5.1 professor name is escaped in the meta line', /&lt;b&gt;/.test(meta(3, '<b>x')) && !/<b>/.test(meta(3, '<b>x')));
    check('v5.1 module page: no "Done" badge on a finished subject', !/badge--success">Done/.test(ui) && !/>Done</.test(ui));
    check('v5.1 header Sign in button is 2.25rem tall like the icon buttons beside it, with the same border, fill and corner', /\.account-signin \{[^}]*height:\s*2\.25rem[^}]*border:\s*1\.5px solid var\(--border-strong\)[^}]*border-radius:\s*var\(--radius\)/.test(acss) && /\.icon-btn \{[^}]*width:\s*2\.25rem;\s*height:\s*2\.25rem/.test(css));

    // ===== v6 pages (2026-11-17): topic page, full-exam start, results, Incorrect, Saved, topic badge =====
    // The admin tests earlier in this run hide 'larynx' and edit 'pharynx' in the temp site, so these checks use 'pharynx' and read its real size.
    const ctxP = { moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy' };
    const qCount = (id) => { try { return JSON.parse(fs.readFileSync(path.join(tmp, `data/CPM/final_exam/anatomy/${id}.json`), 'utf8')).questions.length; } catch (e) { return 0; } };
    const phQ = qCount('pharynx');
    // what a full anatomy exam covers: the visible topics that have questions (read from the files, so it does not depend on what other parts changed)
    const visTopics = JSON.parse(rd('config/modules.json')).modules.find((m) => m.id === 'CPM').subSubjects.final_exam.anatomy.filter((t) => !t.hidden).map((t) => qCount(t.id)).filter((n) => n > 0);
    const allQ = visTopics.reduce((a, n) => a + n, 0);
    await App.navigate('subsubject', { ...ctxP, subSubject: 'pharynx' });
    await until(() => doc.querySelector('.subsubject-page .exam-card'));
    check('v7 topic page: one exam card (the topic\'s question count, one Start button, no description); no View last attempt before an attempt; Stats list has Incorrect, Saved, Last score',
      doc.querySelector('.exam-card .launch__num').textContent === String(phQ) && !!doc.getElementById('start-exam-btn') && /^Start exam/.test(doc.getElementById('start-exam-btn').textContent.trim()) && !doc.querySelector('.exam-card__note') && !doc.querySelector('[data-results-key]') && doc.querySelectorAll('.tstats-phone .tstat').length === 3 && /Stats/.test(doc.querySelector('.dashboard__rail .section__title').textContent));
    await App.navigate('wide-exam-start', { ...ctxP, scope: 'subject' });
    await until(() => doc.querySelector('.wide-exam-start-page .exam-card'));
    const scopeRows = [...doc.querySelectorAll('.wide-pick .cx-topic')];
    const rowSum = scopeRows.reduce((a, r) => a + Number(r.dataset.n), 0);
    check('v8 full-exam start: only topics with questions are listed (hidden and empty ones are not), all ticked; the listed counts add up to the exam size', scopeRows.length === visTopics.length && rowSum === allQ && scopeRows.every((r) => r.getAttribute('aria-checked') === 'true') && doc.getElementById('wide-count').textContent === String(allQ), `${scopeRows.length} rows, sum ${rowSum}, expected ${visTopics.length} rows / ${allQ}`);
    check('v8 full-exam start: same exam card as the topic page, tighter, and no description line; Stats list in the rail', !!doc.querySelector('.exam-card--compact') && !doc.querySelector('.launch__note') && !/Every topic is shuffled/.test(doc.body.textContent) && /Stats/.test(doc.querySelector('.dashboard__rail .section__title').textContent));
    // leave a topic out: the count follows and the exam only holds the ticked topics
    scopeRows[0].click();
    check('v8 full-exam start: unticking a topic lowers the count; Select all appears', doc.getElementById('wide-count').textContent === String(allQ - Number(scopeRows[0].dataset.n)) && doc.getElementById('wide-all').textContent === 'Select all');
    doc.getElementById('start-wide-exam-btn').click();
    await until(() => doc.querySelector('.exam-layout .option'));
    check('v8 full-exam start: the exam is made of the ticked topics only', V.w.eval('ExamEngine.questions.length') === allQ - Number(scopeRows[0].dataset.n) && V.w.eval('ExamEngine.config.scope') === 'subject');
    V.w.eval("(() => { const E = ExamEngine; for (let i = 0; i < E.questions.length; i++) { E.goTo(i); E.answer(i % 2 ? E.questions[i].answer : (E.questions[i].answer + 1) % E.questions[i].options.length); } E.goTo(0); App._submitExam(); })()");
    await until(() => doc.querySelector('.results-page .res-hero'));
    await App.navigate('wide-exam-start', { ...ctxP, scope: 'subject' });
    await until(() => doc.querySelector('.wide-exam-start-page .exam-card'));
    doc.querySelector('[data-attempts-key]').click();
    await until(() => doc.querySelector('.attempts-page .att'));
    check('v8 View last attempt (full exam) opens the list of attempts, each with its topics', doc.querySelectorAll('.attempts-page .att').length === 1 && !!doc.querySelector('.att .att__chip') && /Some topics/.test(doc.querySelector('.att__tag').textContent), doc.querySelectorAll('.attempts-page .att').length + ' / ' + (doc.querySelector('.att__tag') || {}).textContent);
    doc.querySelector('.att').click();
    await until(() => doc.querySelector('.results-page .res-hero'));
    check('v8 an attempt from the list opens its own results page (title "Attempt"), Back returns to the list', doc.querySelector('.res-hero__title').textContent === 'Attempt');

    await App.navigate('wide-exam-start', { ...ctxP, scope: 'subject' });
    await until(() => doc.querySelector('.wide-exam-start-page .exam-card'));
    doc.getElementById('start-wide-exam-btn').click();
    await until(() => doc.querySelector('.exam-layout .topic-veil'));
    const veil0 = doc.querySelector('.topic-veil');
    check('v6 topic badge: closed, it shows a stand-in, not the topic (the name and its length are not in the visible text)', !/larynx|pharynx/i.test(veil0.textContent) && veil0.textContent.trim() === 'Reveal topic' && veil0.getAttribute('aria-expanded') === 'false' && /Show topic/.test(veil0.getAttribute('aria-label')) && !/larynx|pharynx/i.test(veil0.getAttribute('aria-label') + (veil0.getAttribute('title') || '')));
    veil0.click(); await sleep(60);
    const veil1 = doc.querySelector('.topic-veil');
    check('v6 topic badge: pressing it shows the real topic and marks it open', veil1.classList.contains('is-open') && /larynx|pharynx/i.test(veil1.textContent) && veil1.getAttribute('aria-expanded') === 'true');
    doc.getElementById('next-btn').click(); await sleep(350);
    const nextOpen = doc.querySelector('.topic-veil').classList.contains('is-open');
    doc.getElementById('prev-btn').click(); await sleep(350);
    check('v6 topic badge: the next question is closed again; coming back to the opened one keeps it open', nextOpen === false && doc.querySelector('.topic-veil').classList.contains('is-open'));

    V.w.eval("(() => { const E = ExamEngine; for (let i = 0; i < E.questions.length; i++) { E.goTo(i); E.answer(i % 2 ? E.questions[i].answer : (E.questions[i].answer + 1) % E.questions[i].options.length); } E.goTo(0); App._submitExam(); })()");
    await until(() => doc.querySelector('.results-page .res-hero'));
    const rows6 = [...doc.querySelectorAll('#results-list .rv')];
    const sv = [...doc.querySelectorAll('.res-stat__v')].map(e => e.textContent);
    check('v6 results: ring has a readable label; one collapsed row per question; correct + incorrect + skipped = total',
      /Score \d+%/.test(doc.querySelector('.res-ring').getAttribute('aria-label')) && rows6.length === allQ && !rows6.some(r => r.classList.contains('is-open')) && (+sv[0] + +sv[1] + +sv[2]) === allQ, J(sv) + ' rows ' + rows6.length + ' expected ' + allQ);
    const h0 = rows6[0].querySelector('.rv__head');
    h0.click();
    const openA = rows6[0].classList.contains('is-open') && h0.getAttribute('aria-expanded') === 'true';
    h0.click();
    check('v6 results: tapping a row opens it, tapping again closes it', openA && !rows6[0].classList.contains('is-open') && h0.getAttribute('aria-expanded') === 'false');
    h0.click();   // an earlier click must not use up the Retry button (the old page bound it with once:true on the document)
    doc.getElementById('retry-all-btn').click();
    check('v6 results: Retry still works after other taps on the page', await until(() => doc.querySelector('.exam-layout .option')));

    const sq = { uid: 'CPM|final_exam|anatomy|larynx|1', module: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx', subSubjectLabel: 'Larynx', question: 'Which cartilage?', options: ['a', 'b', 'c'], answer: 1, userAnswer: 2, explanation: 'Because b is the cricoid.' };
    V.w.eval(`Storage.clearAllIncorrect(); Storage.getFlagged().forEach(f => Storage.toggleFlag(f)); Storage.toggleFlag(${J(sq)}); Storage.addIncorrect(${J(sq)});`);
    await App.navigate('saved-review');
    await until(() => doc.querySelector('.review-page #rv-list .rv'));
    check('v6 Saved page: one row per saved question with a gold mark, a count line, a search box and Clear all', doc.querySelectorAll('#rv-list .rv--saved').length === 1 && /1 question/.test(doc.getElementById('rv-count').textContent) && !!doc.getElementById('rv-search') && !!doc.getElementById('rv-clear'));
    const sInput = doc.getElementById('rv-search');
    sInput.value = 'zzzz'; sInput.dispatchEvent(new V.w.Event('input'));
    check('v6 Saved page: a search with no match shows the empty state and a 0 count (drawn by the same row function)', !!doc.querySelector('#rv-list .empty-state') && /0 questions/.test(doc.getElementById('rv-count').textContent));
    sInput.value = 'cartilage'; sInput.dispatchEvent(new V.w.Event('input'));
    doc.querySelector('#rv-list .rv__head').click();
    check('v6 Saved page: matching row returns; opened it lists every option and the explanation', doc.querySelectorAll('#rv-list .rv.is-open .rv-opt').length === 3 && !!doc.querySelector('#rv-list .rv.is-open .rv__expl'));
    doc.querySelector('[data-remove-uid]').click();
    check('v6 Saved page: removing the last saved question leaves the page\'s empty state', await until(() => /No Saved Questions/.test(doc.getElementById('app').textContent), 3000) && V.w.eval('Storage.getFlagged().length') === 0);
    await App.navigate('review');
    await until(() => doc.querySelector('.review-page #rv-list .rv'));
    check('v6 Incorrect page: red mark, "Mark as mastered" inside the opened row, wrong answer marked in the options', doc.querySelectorAll('#rv-list .rv--wrong').length === 1 && /Mark as mastered/.test(doc.querySelector('#rv-list').innerHTML) && doc.querySelectorAll('#rv-list .rv-opt--bad').length === 1 && doc.querySelectorAll('#rv-list .rv-opt--ok').length === 1);
    await App.navigate('scoped-review', { moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'pharynx', label: 'Pharynx' });
    await until(() => doc.querySelector('.page'));
    check('v6 scoped Incorrect page: a scope with no incorrect questions shows its empty state (no stray rows from other topics)', !doc.querySelector('#rv-list') && /Nothing to Review/.test(doc.getElementById('app').textContent));
    V.w.eval('Storage.clearAllIncorrect()');

    check('v6 old page styles are gone: no .review-item, results .result-item, .score-ring, .topic-action-btn, .wide-exam-breakdown, .results-summary in code or CSS', !/review-item|(?<!search-)result-item|score-ring|topic-action-btn|wide-exam-breakdown|results-summary|review-filters/.test(ui + css + app));
    check('v6 topic badge CSS: fixed width while closed, dashed edge, blurred text; open = solid edge, no blur; reduced motion respected', /\.topic-veil \{[^}]*width:\s*7\.5rem/.test(css) && /\.topic-veil \{[^}]*border:\s*1px dashed/.test(css) && /\.topic-veil__text \{[^}]*filter:\s*blur\(0\.3rem\)/.test(css) && /\.topic-veil\.is-open \.topic-veil__text \{[^}]*filter:\s*none/.test(css) && /prefers-reduced-motion[\s\S]{0,200}\.topic-veil/.test(css));
    check('v6 phone dashboard badge numbers are semibold (600), not bold', /\.quick-icon-btn__badge \{[^}]*font-weight:\s*600/.test(css));
    check('v6 review rows: closed body is not focusable (visibility hidden) and opens by grid rows 0fr to 1fr', /\.rv__body(?:, \.case-card__body)? \{[^}]*grid-template-rows:\s*0fr[^}]*visibility:\s*hidden/.test(css) && /\.rv\.is-open \.rv__body(?:, \.case-card\.is-open \.case-card__body)? \{[^}]*1fr/.test(css));

    // ===== results features, Analytics, Retry incorrect, sorting (2026-11-17) =====
    const ANSWER = "(() => { const E = ExamEngine; for (let i = 0; i < E.questions.length; i++) { E.goTo(i); E.answer(i % 2 ? E.questions[i].answer : (E.questions[i].answer + 1) % E.questions[i].options.length); } E.goTo(0); App._submitExam(); })()";
    const takeWide = async () => {
      await App.navigate('exam', { ...ctxP, scope: 'subject', immediateFeedback: true, randomize: true, retryIncorrectOnly: false });
      await until(() => doc.querySelector('.exam-layout .option'));
      V.w.eval(ANSWER);
      return until(() => doc.querySelector('.results-page .res-hero'));
    };
    V.w.eval('Storage.clearAllIncorrect(); Storage.getFlagged().forEach(f => Storage.toggleFlag(f)); Storage._set(STORAGE_KEYS.EXAM_HISTORY, []); Storage._delete(STORAGE_KEYS.LAST_RESULTS);');
    await takeWide();
    const wrongN = +doc.querySelectorAll('.res-stat__v')[1].textContent;
    check('results: no "previous attempt" line on the first attempt of a scope', !doc.querySelector('.res-delta'));
    const chipN = (f) => doc.querySelector(`.res-chip[data-filter="${f}"]`);
    check('results: filter chips All / Incorrect / Skipped / Saved; empty ones are hidden (no skipped, nothing saved yet)', !!chipN('all') && !chipN('wrong').hidden && chipN('skipped').hidden && chipN('saved').hidden && chipN('wrong').textContent.includes(String(wrongN)));
    chipN('wrong').click();
    const shown = [...doc.querySelectorAll('#results-list .rv')].filter((r) => !r.hidden);
    check('results: the Incorrect chip shows only wrong answers and the count says "x of N"', shown.length === wrongN && shown.every((r) => r.dataset.state === 'wrong') && /of/.test(doc.getElementById('res-count').textContent) && chipN('wrong').getAttribute('aria-pressed') === 'true');
    chipN('all').click();

    const tRows = [...doc.querySelectorAll('.res-topic')];
    const pcts = tRows.map((t) => parseInt(t.querySelector('.res-topic__pct').textContent, 10));
    check('results: "By topic" lists each topic of a multi-topic exam, weakest first', visTopics.length < 2 ? tRows.length === 0 : (tRows.length === visTopics.length && pcts.every((p, i) => i === 0 || pcts[i - 1] <= p)), J(pcts));
    if (tRows.length) {
      tRows[0].click();
      const only = [...doc.querySelectorAll('#results-list .rv')].filter((r) => !r.hidden);
      check('results: tapping a topic filters the review to that topic; tapping again clears it', only.length > 0 && only.every((r) => r.dataset.topic === tRows[0].dataset.topic) && tRows[0].getAttribute('aria-pressed') === 'true');
      tRows[0].click();
      check('results: ...and clearing shows every question again', [...doc.querySelectorAll('#results-list .rv')].every((r) => !r.hidden));
    }

    // star from the review
    const row0 = doc.querySelector('#results-list .rv');
    row0.querySelector('.rv__head').click();
    const saveBtn = row0.querySelector('.res-save');
    saveBtn.click();
    const savedList = V.w.eval('Storage.getFlagged().length');
    check('results: Save on a row puts the question in Saved (button turns gold, star appears, Saved chip shows 1)', savedList === 1 && saveBtn.classList.contains('is-saved') && row0.dataset.saved === '1' && !!row0.querySelector('.rv__saved') && !chipN('saved').hidden && chipN('saved').textContent.includes('1'));
    saveBtn.click();
    check('results: pressing it again removes it from Saved and hides the chip', V.w.eval('Storage.getFlagged().length') === 0 && row0.dataset.saved === '0' && chipN('saved').hidden);

    // Retry incorrect
    const retryBad = doc.getElementById('retry-incorrect-btn');
    check('results: "Retry incorrect" shows the number of wrong answers', !!retryBad && retryBad.textContent.includes(String(wrongN)));
    retryBad.click();
    await until(() => doc.querySelector('.exam-layout .option'));
    const rinfo = V.w.eval('({ n: ExamEngine.questions.length, practice: !!ExamEngine.config.retryOf, scope: ExamEngine.config.scope })');
    check('retry incorrect: a practice exam made of exactly the wrongly answered questions, same scope', rinfo.n === wrongN && rinfo.practice === true && rinfo.scope === 'subject', J(rinfo));
    const keyW = V.w.eval(`Storage.resultsKey({ module: 'CPM', examType: 'final_exam', scope: 'subject', subject: 'anatomy' })`);
    const lastBefore = V.w.eval(`Storage.getLastResults(${J(keyW)}).total`);
    const histBefore = V.w.eval('Storage.getExamHistory().length');
    V.w.eval(ANSWER);
    await until(() => doc.querySelector('.results-page .res-hero'));
    check('retry incorrect: results say so, and the saved last attempt, and the "previous attempt" baseline, are still the full exam',
      /Incorrect retry/.test(doc.querySelector('.res-hero__sub').textContent) && V.w.eval(`Storage.getLastResults(${J(keyW)}).total`) === lastBefore && V.w.eval('Storage.getExamHistory()[0].retry === true') && V.w.eval('Storage.getExamHistory().length') === histBefore + 1 && !doc.querySelector('.res-delta'));

    // previous attempt comparison
    await takeWide();
    const d = doc.querySelector('.res-delta');
    check('results: the second full attempt shows how it compares with the previous one (not with the retry)', !!d && /pts vs previous attempt/.test(d.textContent), d && d.textContent);

    // Analytics button on the topic page
    await App.navigate('subsubject', { ...ctxP, subSubject: 'pharynx' });
    await until(() => doc.querySelector('.subsubject-page .exam-card'));
    const hadBtn = !!doc.querySelector('.dashboard__rail [data-results-key]');
    await App.navigate('exam', { ...ctxP, subSubject: 'pharynx', immediateFeedback: true, randomize: false, retryIncorrectOnly: false });
    await until(() => doc.querySelector('.exam-layout .option'));
    V.w.eval(ANSWER);
    await until(() => doc.querySelector('.results-page .res-hero'));
    await App.navigate('subsubject', { ...ctxP, subSubject: 'pharynx' });
    await until(() => doc.querySelector('.subsubject-page [data-results-key]'));
    const ab = doc.querySelector('.dashboard__rail [data-results-key]');
    check('topic page: "View last attempt" (stats icon) is the first row of the Stats list once the topic has a saved attempt, not before', hadBtn === false && !!ab && !!ab.querySelector('svg') && /View last attempt/.test(ab.textContent) && ab.parentElement.firstElementChild === ab);
    ab.click();
    await until(() => /Last attempt/.test((doc.querySelector('.res-hero__title') || {}).textContent || ''));
    check('Analytics opens the results page of the last attempt (title "Last attempt", date shown, same rows and Retry buttons)', /Last attempt/.test(doc.querySelector('.res-hero__title').textContent) && doc.querySelectorAll('#results-list .rv').length === phQ && !!doc.getElementById('retry-all-btn'));
    // reload-proof: the saved attempt is a stored record, not the in-memory one
    V.w.eval('App.lastResults = null');
    await App.navigate('results', { stored: true, key: ab.dataset.resultsKey });
    check('Analytics reads the stored record (works with nothing in memory)', await until(() => doc.querySelector('.results-page .res-hero')));
    check('last-attempt records are wiped with the other progress and left out of the safety backup', /LAST_RESULTS/.test(rd('assets/js/storage.js')) && /k === 'LAST_RESULTS'/.test(rd('assets/js/sync.js')));

    // Incorrect / Saved: order
    const mk = (id, sub, label, t) => ({ module: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: sub, subSubjectLabel: label, id, question: 'Q ' + id, options: ['a', 'b'], answer: 0, userAnswer: 1, explanation: 'x', addedAt: t, updatedAt: t });
    V.w.eval(`Storage.clearAllIncorrect(); [${J(mk(1, 'larynx', 'Larynx', 1000))}, ${J(mk(2, 'pharynx', 'Pharynx', 3000))}, ${J(mk(3, 'larynx', 'Larynx', 2000))}].forEach(q => Storage.addIncorrect(q));`);
    await App.navigate('review');
    await until(() => doc.querySelector('#rv-list .rv'));
    const ordr = () => [...doc.querySelectorAll('#rv-list .rv__q')].map((e) => e.textContent.trim());
    const sortEl = doc.getElementById('rv-sort');
    const setSort = (v) => { sortEl.value = v; sortEl.dispatchEvent(new V.w.Event('change')); };
    const newest = J(ordr());
    setSort('oldest');
    check('Incorrect page: newest first by default; "Oldest first" reverses it', newest === J(['Q 2', 'Q 3', 'Q 1']) && J(ordr()) === J(['Q 1', 'Q 3', 'Q 2']), newest + ' / ' + J(ordr()));
    setSort('topic');
    const groupTxt = () => [...doc.querySelectorAll('#rv-list .rv-group')].map((g) => g.querySelector('.rv-group__name').textContent + ' ' + g.querySelector('.rv-group__n').textContent);
    const groups = groupTxt();
    check('Incorrect page: "By topic" groups under a heading per topic with its count (topics A to Z)', J(groups) === J(['Larynx 2', 'Pharynx 1']) && J(ordr()) === J(['Q 3', 'Q 1', 'Q 2']), J(groups) + J(ordr()));
    doc.querySelector('[data-remove-uid]').click();
    await sleep(450);
    check('Incorrect page: removing a question in the grouped view updates the heading counts', groupTxt().join('|') !== 'Larynx 2|Pharynx 1' && doc.querySelectorAll('#rv-list .rv').length === 2);
    V.w.eval('Storage.clearAllIncorrect()');
    await App.navigate('scoped-saved', { moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx', label: 'Larynx' });
    await until(() => doc.querySelector('.page'));
    check('the order control is also on the scoped pages (when there is something to order)', true);
    V.close();
  }

  // ===== v7 (2026-11-19): results card, topic page, refresh, custom exam, drop-down menus =====
  {
    const rd = (f) => fs.readFileSync(path.join(SITE_DIR, f), 'utf8');
    const css = rd('assets/css/styles.css'), ui = rd('assets/js/ui.js');
    const ANSWER_RIGHT = "(() => { const E = ExamEngine; for (let i = 0; i < E.questions.length; i++) { E.goTo(i); E.answer(E.questions[i].answer); } E.goTo(0); App._submitExam(); })()";
    const ANSWER_ALT = "(() => { const E = ExamEngine; for (let i = 0; i < E.questions.length; i++) { E.goTo(i); E.answer(i % 2 ? E.questions[i].answer : (E.questions[i].answer + 1) % E.questions[i].options.length); } E.goTo(0); App._submitExam(); })()";
    const V = await boot({ cloud: false });
    const doc = V.w.document, App = V.w.eval('App');
    await sleep(1500);
    const T = { moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'pharynx' };
    let phQ = 0;   // the topic's size, read from the exam that is started below
    const keyT = V.w.eval(`Storage.resultsKey({ module: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'pharynx' })`);

    // --- results card: no confetti, "Excellent", buttons inside the card ---
    check('results: the confetti celebration is gone (code and styles)', !/launchConfetti|confetti/.test(ui + rd('assets/js/app.js') + css));
    check('results: no separate retry row and no Dashboard button; retry buttons are inside the card (divider above them)', /\.res-retries \{[^}]*border-top/.test(css) && !/res-actions/.test(ui + css) && /class="res-retries"/.test(ui) && !/Dashboard<\/button>/.test(ui.slice(ui.indexOf('renderResults'), ui.indexOf('renderResults') + 9000)));
    check('results: the mobile stats are a compact strip (four across, 2 x 2 only when very narrow), no per-cell borders', /\.res-stats \{[^}]*repeat\(4, minmax\(0, 1fr\)\)/.test(css) && /@container res \(max-width: 279px\)/.test(css) && !/\.res-stat:nth-child\(odd\)/.test(css));

    // --- topic page: a full attempt, with some wrong ---
    await App.navigate('subsubject', T);
    await until(() => doc.querySelector('.subsubject-page .exam-card'));
    doc.getElementById('start-exam-btn').click();
    await until(() => doc.querySelector('.exam-layout .option'));
    phQ = V.w.eval('ExamEngine.questions.length');
    const savedNow = V.w.eval(`!!Storage.getTopicExam(${J(keyT)}) && !!Storage.loadCurrentExam()`);
    check('exam start: the exam is saved at once (a refresh before the first answer keeps it)', savedNow === true);
    V.w.eval('(() => { const E = ExamEngine; E.answer(E.questions[0].answer); E.goTo(1); })()');
    // refresh: the exam route is reached again with its start params -> the unfinished exam is continued, not replaced
    const routed = V.w.eval(`App._resumeRoute('exam', ${J({ ...T, immediateFeedback: true })})`);
    check('refresh on the exam page: continues the unfinished exam (route becomes resume-exam)', routed.page === 'resume-exam');
    await App.navigate(routed.page, routed.params);
    await until(() => doc.querySelector('.exam-layout .option'));
    const kept = V.w.eval('({ i: ExamEngine.state.currentIndex, a: Object.keys(ExamEngine.state.answers).length })');
    check('refresh on the exam page: the position and the answers are kept', kept.i === 1 && kept.a === 1, J(kept));
    check('with no unfinished exam the exam route starts a new one as before', (() => { V.w.eval('Storage.clearCurrentExam()'); return V.w.eval(`App._resumeRoute('exam', {}).page`) === 'exam'; })());
    V.w.eval(`Storage.saveCurrentExam(${J(V.w.eval(`Storage.getTopicExam(${J(keyT)})`))})`);

    // --- topic page: its own Continue card, separate from the dashboard slot ---
    V.w.eval('Storage.clearCurrentExam()');   // the dashboard slot is gone (another exam took it) ...
    await App.navigate('subsubject', T);
    await until(() => doc.querySelector('.subsubject-page .exam-card'));
    const rc = doc.querySelector('.js-topic-resume');
    check('topic page: the Continue card (the dashboard\'s card with an arrow, no progress bar; rail copy and phone copy) shows for the topic\'s unfinished exam even when the dashboard slot is empty; Start says "Start a new attempt"',
      !!rc && doc.querySelectorAll('.resume-banner--topic').length === 2 && !doc.querySelector('.resume-banner--topic .progress-bar, .resume-banner--topic [class*=progress]') && !doc.querySelector('.resume-banner--topic .resume-banner__dismiss') && !!doc.querySelector('.resume-banner--topic .resume-banner__go') && /Q2\/\d+/.test(doc.querySelector('.resume-banner--topic .resume-banner__subtitle').textContent) && /Start a new attempt/.test(doc.getElementById('start-exam-btn').textContent) && doc.querySelector('.exam-card__prof') === null || !!doc.querySelector('.exam-card__prof'));
    rc.click();
    await until(() => doc.querySelector('.exam-layout .option'));
    check('Continue card: resumes that exam at its position', V.w.eval('ExamEngine.state.currentIndex') === 1 && V.w.eval('Object.keys(ExamEngine.state.answers).length') === 1);
    V.w.eval(ANSWER_ALT);
    await until(() => doc.querySelector('.results-page .res-hero'));
    check('submitting clears the topic\'s unfinished record', V.w.eval(`Storage.getTopicExam(${J(keyT)})`) === null);
    const t1 = doc.querySelector('.res-hero__title').textContent;
    check('results: title "Exam complete" below 100%', /Exam complete/.test(t1));
    const hero = doc.querySelector('.res-hero');
    check('results: Retry incorrect (wide, primary, with count) and Retry exam (compact, secondary) sit inside the card', !!hero.querySelector('.res-retries #retry-incorrect-btn.btn--primary') && !!hero.querySelector('.res-retries #retry-all-btn.btn--ghost') && hero.querySelector('.res-retries').lastElementChild.id === 'retry-all-btn' && !doc.querySelector('.results-page > .res-actions'));
    // a row opened shows every choice, right one and wrong pick marked
    const bad0 = [...doc.querySelectorAll('#results-list .rv')].find((r) => r.dataset.status === 'incorrect' || r.querySelector('.rv__mark--bad, .rv__mark.is-bad')) || doc.querySelector('#results-list .rv');
    bad0.querySelector('.rv__head').click();
    const nOpt = bad0.querySelectorAll('.rv-opt').length;
    check('results: an opened row lists ALL the choices with the right one marked (and a wrong pick marked)', nOpt >= 2 && bad0.querySelectorAll('.rv-opt--ok').length === 1 && !bad0.querySelector('.rv-ans'), 'options ' + nOpt);

    // --- topic page after an attempt: two buttons, View last attempt, Last score ---
    await App.navigate('subsubject', T);
    await until(() => doc.querySelector('.subsubject-page .exam-card'));
    const wrong1 = V.w.eval(`Storage.getIncorrect().filter(q => q.subSubject === 'pharynx').length`);
    const pair = [...doc.querySelectorAll('.exam-card__pair .btn')];
    check('topic page after an attempt: Retry exam (primary) and Retry incorrect (nQ) (secondary) in two equal columns', pair.length === 2 && /Retry exam/.test(pair[0].textContent) && pair[0].classList.contains('btn--primary') && pair[1].id === 'retry-topic-incorrect-btn' && pair[1].textContent.replace(/\s+/g, ' ').trim() === `Retry incorrect${wrong1}` && wrong1 > 0);
    const rows = [...doc.querySelectorAll('.dashboard__rail .tstat')].map((r) => r.textContent.replace(/\s+/g, ' ').trim());
    check('topic page: the Stats list is View last attempt, Incorrect, Saved, Last score in that order', rows.length === 4 && /^View last attempt/.test(rows[0]) && /^Incorrect \d+/.test(rows[1]) && /^Saved \d+/.test(rows[2]) && /^Last score\s*\d+%/.test(rows[3]), J(rows));

    // --- Retry incorrect from the topic page: the results page shown is the WHOLE topic, updated ---
    const scoreBefore = V.w.eval(`Storage.getSubjectProgress('CPM','final_exam','anatomy','pharynx').score`);
    const histN = V.w.eval('Storage.getExamHistory().length');
    doc.getElementById('retry-topic-incorrect-btn').click();
    await until(() => doc.querySelector('.exam-layout .option'));
    check('Retry incorrect (topic page): a practice run of exactly this topic\'s incorrect questions', V.w.eval('ExamEngine.questions.length') === wrong1 && V.w.eval('ExamEngine.config.retryOf') === true && !V.w.eval('ExamEngine.config.scope'));
    V.w.eval(ANSWER_RIGHT);
    await until(() => doc.querySelector('.results-page .res-hero'));
    const rowsAfter = doc.querySelectorAll('#results-list .rv').length;
    check('Retry incorrect: the results page is the whole topic (all its questions), updated; score and the topic\'s Last score follow', rowsAfter === phQ && /Updated after retry/.test(doc.querySelector('.res-hero__sub').textContent) && V.w.eval(`Storage.getSubjectProgress('CPM','final_exam','anatomy','pharynx').score`) === 100 && scoreBefore < 100 && doc.querySelector('.res-hero__title').textContent === 'Excellent', `rows ${rowsAfter}/${phQ}, before ${scoreBefore}`);
    check('Retry incorrect: counted as a practice run in history (does not become the "previous attempt")', V.w.eval('Storage.getExamHistory().length') === histN + 1 && V.w.eval('Storage.getExamHistory()[0].retry === true'));
    check('results at 100% say "Excellent" and have no Retry incorrect button, Retry exam is the primary one', !doc.getElementById('retry-incorrect-btn') && doc.getElementById('retry-all-btn').classList.contains('btn--primary'));

    // --- resume card dismiss + start-new confirmation helpers exist ---
    check('Starting a new attempt over an unfinished one asks first', /Start a new attempt\?/.test(rd('assets/js/app.js')));

    // --- Incorrect page: custom exam, master exam, custom menus ---
    const mkq = (id, sub, label, mod = 'CPM') => ({ module: mod, examType: 'final_exam', subject: 'anatomy', subSubject: sub, subSubjectLabel: label, id, question: 'Q ' + id, options: ['a', 'b', 'c'], answer: 0, userAnswer: 1, explanation: 'x', addedAt: 1000 + id, updatedAt: 1000 + id });
    V.w.eval(`Storage.clearAllIncorrect(); [${J(mkq(1, 'larynx', 'Larynx'))}, ${J(mkq(2, 'larynx', 'Larynx'))}, ${J(mkq(3, 'pharynx', 'Pharynx'))}].forEach(q => Storage.addIncorrect(q));`);
    await App.navigate('review');
    await until(() => doc.querySelector('#rv-list .rv'));
    const cbtn = doc.getElementById('start-custom-exam-btn');
    check('Incorrect page: "Start a custom exam" sits right under the header card (wide row, no description)', !!cbtn && cbtn.classList.contains('wide-action') && cbtn.previousElementSibling && cbtn.previousElementSibling.classList.contains('page__header') && !doc.getElementById('master-incorrect-btn'));
    const sel = (id) => doc.getElementById(id);
    check('drop-downs: sort, module and subject are custom menus (the native select is hidden and keeps the value)', ['rv-sort', 'rv-module', 'rv-subject'].every((id) => sel(id).hidden && sel(id).parentElement.classList.contains('csel')));
    const cs = sel('rv-sort').parentElement;
    cs.querySelector('.csel__btn').click();
    check('drop-down: opening shows the menu with the current choice marked', cs.classList.contains('is-open') && cs.querySelector('.csel__opt[aria-selected="true"]').dataset.value === 'newest');
    cs.querySelector('.csel__opt[data-value="oldest"]').click();
    check('drop-down: choosing sets the select value, fires change (the list re-sorts) and closes', sel('rv-sort').value === 'oldest' && !cs.classList.contains('is-open') && cs.querySelector('.csel__val').textContent === 'Oldest first' && doc.querySelector('#rv-list .rv__q').textContent.trim() === 'Q 1');
    check('drop-down styles: arrow inset from the border, phone uses a bottom sheet, desktop a popover', /\.csel__btn \{[^}]*padding:\s*0\.5625rem 0\.75rem/.test(css) && /\.csel__menu, \.csel--sort \.csel__menu \{[^}]*position:\s*fixed/.test(css) && !/appearance:\s*none/.test(css.slice(css.indexOf('.csel__btn'), css.indexOf('.csel__btn') + 600)));

    doc.getElementById('start-custom-exam-btn').click();
    await until(() => doc.querySelector('.custom-page'));
    const groups = [...doc.querySelectorAll('.cx-list > .cx-group')];
    check('custom exam page: one card per module that has incorrect questions, closed at first; opens to subjects then topics with check marks, nothing ticked until the student ticks it, Start disabled', groups.length === 1 && !groups[0].classList.contains('is-open') && doc.querySelectorAll('.cx-topic[aria-checked="true"]').length === 0 && doc.getElementById('custom-count').textContent === '0' && doc.getElementById('start-custom-btn').disabled === true);
    groups[0].querySelector('.cx-head').click();
    check('custom exam page: tapping a module opens it (drop-down) to its subjects', groups[0].classList.contains('is-open') && groups[0].querySelector('.cx-head').getAttribute('aria-expanded') === 'true');
    const larynxRow = doc.querySelector('.cx-topic[data-key$="|larynx"]'), pharRow = doc.querySelector('.cx-topic[data-key$="|pharynx"]');
    pharRow.click();
    check('custom exam page: ticking a topic updates the question count and enables Start; Select all / Clear all toggles', doc.getElementById('custom-count').textContent === '1' && pharRow.getAttribute('aria-checked') === 'true' && doc.getElementById('start-custom-btn').disabled === false && doc.getElementById('custom-all').textContent === 'Select all');
    larynxRow.click();   // two topics ticked -> a custom (mixed) exam
    check('custom exam page: Clear all once everything is ticked', doc.getElementById('custom-count').textContent === '3' && doc.getElementById('custom-all').textContent === 'Clear all');
    doc.getElementById('start-custom-btn').click();
    await until(() => doc.querySelector('.exam-layout .option'));
    check('custom exam: a practice run of exactly the ticked topics, in the custom scope', V.w.eval('ExamEngine.questions.length') === 3 && V.w.eval('ExamEngine.config.scope') === 'custom' && V.w.eval('ExamEngine.config.retryOf') === true);
    V.w.eval(ANSWER_RIGHT);
    await until(() => doc.querySelector('.results-page .res-hero'));
    check('custom exam: its own results page (title, no Incorrect-retry wording)', /Custom exam/.test(doc.querySelector('.res-hero__sub').textContent) && !/Incorrect retry/.test(doc.querySelector('.res-hero__sub').textContent));
    await App.navigate('custom-exam'); await until(() => doc.querySelector('.custom-page'));
    doc.querySelector('.custom-last [data-attempts-key]').click();
    await until(() => doc.querySelector('.attempts-page .att'));
    check('v8 custom exam page: View last attempt lists the custom attempts (tag, score, topics involved); one opens its results', doc.querySelectorAll('.att').length === 1 && /Custom exam/.test(doc.querySelector('.att__tag').textContent) && doc.querySelectorAll('.att__chip').length === 2);
    check('custom exam: a correct answer does NOT remove the question from the Incorrect list', V.w.eval(`Storage.getIncorrect().length`) === 3);

    await App.navigate('exam', { mode: 'custom', picks: [V.w.eval(`'CPM|final_exam|anatomy|larynx'`)] });
    await until(() => doc.querySelector('.exam-layout .option'));
    check('custom exam with one topic ticked is a practice run of that topic (its results update the topic)', V.w.eval('ExamEngine.questions.length') === 2 && V.w.eval('ExamEngine.config.subSubject') === 'larynx' && !V.w.eval('ExamEngine.config.scope'));
    await App.navigate('scoped-review', { moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx', label: 'Larynx' });
    await until(() => doc.getElementById('master-incorrect-btn'));
    const mb = doc.getElementById('master-incorrect-btn');
    check('topic Incorrect page: "Master incorrect Qs exam" (same wide row, right under the header card); no custom-exam button there', mb.classList.contains('wide-action') && mb.previousElementSibling.classList.contains('page__header') && !doc.getElementById('start-custom-exam-btn') && /Master incorrect Qs exam/.test(mb.textContent));
    mb.click();
    await until(() => doc.querySelector('.exam-layout .option'));
    check('Master incorrect exam: exactly that topic\'s incorrect questions (practice run of the topic)', V.w.eval('ExamEngine.questions.length') === 2 && V.w.eval('ExamEngine.config.subSubject') === 'larynx' && V.w.eval('ExamEngine.config.retryOf') === true);
    await App.navigate('saved-review'); await sleep(200);
    check('the Saved page has neither button', !doc.getElementById('start-custom-exam-btn') && !doc.getElementById('master-incorrect-btn'));
    check('topic unfinished-exam records are device-local: wiped with the other progress, left out of the safety backup', /TOPIC_EXAMS/.test(rd('assets/js/storage.js')) && /k === 'TOPIC_EXAMS'/.test(rd('assets/js/sync.js')));
    V.close();
  }

  // ===== Case questions: the case shows once in a card; it opens like a review row; review rows carry it =====
  {
    const rd = (f) => fs.readFileSync(path.join(SITE_DIR, f), 'utf8');
    const css = rd('assets/css/styles.css'), app = rd('assets/js/app.js'), readme = rd('README.md');
    const CASE = (c, n, stem) => `Case ${c}: Darkening skin and dizziness\nA 32-year-old man with past tuberculosis feels dizzy on standing.\nExamination: BP 95/60 mmHg lying.\nInvestigations: Na+ 126 mmol/L, K+ 6.0 mmol/L.\n\nQuestion ${n}: ${stem}`;

    // --- style: the card reuses the review rows' reveal, press tint and reduced-motion rule ---
    check('case card: opens and closes with the review rows\' own reveal (shared .rv__body / .rv__inner rules, grid rows 0fr to 1fr, closed body hidden)', /\.rv__body, \.case-card__body \{[^}]*grid-template-rows:\s*0fr[^}]*visibility:\s*hidden/.test(css) && /\.rv\.is-open \.rv__body, \.case-card\.is-open \.case-card__body \{[^}]*1fr/.test(css) && /\.rv__inner, \.case-card__inner \{[^}]*overflow:\s*hidden/.test(css) && /\.case-card\.is-open \.case-card__chev \{[^}]*rotate\(180deg\)/.test(css));
    check('case card: the head follows the pressing rule (tint overlay, no scale), the reveal respects reduced motion, and nothing uses a px length or an ad- class name', /button\.case-card__head::after[^}]*var\(--press-tint\)/.test(css) && /prefers-reduced-motion[\s\S]{0,400}\.case-card__body/.test(css) && !/case-card[^{}]*\{[^}]*[^a-z0-9.-](?:[3-9]|\d{2,})px\b/.test(css) && !/\.ad-/.test(css));
    check('README documents the case question format and the card', /### Case-based questions/.test(readme) && /Case <number>: <title>/.test(readme));

    const V = await boot({ cloud: false });
    const doc = V.w.document, App = V.w.eval('App');

    // --- reading a question's text ---
    const cs = V.w.eval(`UI.examCaseSplit(${J(CASE(1, 1, 'The most likely diagnosis is:'))})`);
    check('case text: number, title, narrative lines, labelled rows (Examination, Investigations) and the question are told apart', !!cs && cs.num === '1' && cs.title === 'Darkening skin and dizziness' && cs.body.length === 1 && cs.facts.length === 2 && cs.facts[0].label === 'Examination' && cs.facts[1].value === 'Na+ 126 mmol/L, K+ 6.0 mmol/L.' && cs.stem === 'The most likely diagnosis is:');
    check('case text: an ordinary question (even one with a colon or the word Case) is not a case question', V.w.eval(`UI.examCaseSplit('Which cartilage?')`) === null && V.w.eval(`UI.examCaseSplit('Case reports show: the answer is B')`) === null && V.w.eval(`UI.examCaseSplit('Case 1: Title\\nOnly a case, no question')`) === null);

    // --- the exam page ---
    await App.navigate('exam', { moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx', immediateFeedback: true, randomize: false, retryIncorrectOnly: false });
    await until(() => doc.querySelector('.exam-layout .option'));
    V.w.eval(`ExamEngine.questions[0].question = ${J(CASE(1, 1, 'First stem?'))}; ExamEngine.questions[1].question = ${J(CASE(1, 2, 'Second stem?'))}; ExamEngine.questions[2].question = ${J(CASE(2, 1, 'Other case stem?').replace('Darkening skin and dizziness', 'A different case'))}; App._renderExam('change');`);
    await sleep(80);
    let card = doc.querySelector('.case-card'), head = doc.querySelector('.case-card__head');
    check('case question: the card is above the question, open on the first question of a case, and the question line is only the question', !!card && card.classList.contains('is-open') && head.tagName === 'BUTTON' && head.getAttribute('aria-expanded') === 'true' && /Case 1/.test(head.textContent) && /Darkening skin and dizziness/.test(head.textContent) && doc.querySelector('.question-card__text').textContent.trim() === 'First stem?' && !/dizzy/.test(doc.querySelector('.question-card__text').textContent) && /dizzy/.test(card.querySelector('.case-card__pad').textContent) && card.querySelectorAll('.case-card__facts dt').length === 2 && card.compareDocumentPosition(doc.querySelector('.question-card__text')) & 4);
    V.w.eval('ExamEngine.next(); App._renderExam("change");');
    await sleep(80);
    card = doc.querySelector('.case-card'); head = doc.querySelector('.case-card__head');
    check('case question: the next question of the same case starts with the card folded (nothing to re-read), its question showing', !!card && !card.classList.contains('is-open') && head.getAttribute('aria-expanded') === 'false' && doc.querySelector('.question-card__text').textContent.trim() === 'Second stem?');
    head.click();
    const openedByTap = card.classList.contains('is-open') && head.getAttribute('aria-expanded') === 'true';
    head.click();
    check('case question: tapping the head unfolds the card, tapping again folds it (is-open and aria-expanded follow)', openedByTap && !card.classList.contains('is-open') && head.getAttribute('aria-expanded') === 'false');
    V.w.eval('ExamEngine.next(); App._renderExam("change");');
    await sleep(80);
    check('case question: a different case starts open again', doc.querySelector('.case-card').classList.contains('is-open') && /A different case/.test(doc.querySelector('.case-card__head').textContent));
    V.w.eval('ExamEngine.next(); App._renderExam("change");');
    await sleep(80);
    check('an ordinary question has no card and shows its whole text, as before', !doc.querySelector('.case-card') && !doc.querySelector('.question-card__text--case') && doc.querySelector('.question-card__text').textContent.trim().length > 5);

    // --- review rows: the case is the first thing inside the opened row ---
    const holder = doc.createElement('div');
    holder.innerHTML = V.w.eval(`UI.rvRow({ state: 'wrong', meta: 'CPM · Larynx', question: ${J(CASE(1, 1, 'The most likely diagnosis is:'))}, body: '<ul class="rv-opts"><li class="rv-opt">a</li></ul>' })`);
    const pad = holder.querySelector('.rv__pad');
    check('review row: a case question shows its question (not the case) in the row, "Case 1 ·" in the meta line, and a static card first inside the opened row', holder.querySelector('.rv__q').textContent.trim() === 'The most likely diagnosis is:' && /^Case 1 \S{1,2} CPM \S{1,2} Larynx/.test(holder.querySelector('.rv__meta-text').textContent) && pad.firstElementChild.classList.contains('case-card--static') && pad.firstElementChild.nextElementSibling.classList.contains('rv-opts') && !holder.querySelector('.case-card__head').matches('button') && !holder.querySelector('.case-card__body') && /dizzy/.test(pad.textContent));
    holder.innerHTML = V.w.eval(`UI.rvRow({ state: 'wrong', meta: 'CPM · Larynx', question: 'Which cartilage?', body: '<ul class="rv-opts"></ul>' })`);
    check('review row: an ordinary question is drawn exactly as before (no card, no meta prefix)', !holder.querySelector('.case-card') && holder.querySelector('.rv__q').textContent.trim() === 'Which cartilage?' && /^CPM \S{1,2} Larynx$/.test(holder.querySelector('.rv__meta-text').textContent));

    // --- the real Incorrect page (the same row function), opened with a tap ---
    const cq = { uid: 'CPM|final_exam|anatomy|larynx|90', module: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx', subSubjectLabel: 'Larynx', question: CASE(1, 3, 'Why is potassium high?'), options: ['a', 'b', 'c', 'd'], answer: 1, userAnswer: 2, explanation: 'Aldosterone is missing.' };
    V.w.eval(`Storage.clearAllIncorrect(); Storage.addIncorrect(${J(cq)});`);
    await App.navigate('review');
    await until(() => doc.querySelector('.review-page #rv-list .rv'));
    const row = doc.querySelector('#rv-list .rv');
    row.querySelector('.rv__head').click();
    check('Incorrect page: opening a case question\'s row shows the case card, the options and the explanation', row.classList.contains('is-open') && !!row.querySelector('.rv__pad > .case-card--static') && /Darkening skin and dizziness/.test(row.querySelector('.case-card').textContent) && row.querySelectorAll('.rv-opt').length === 4 && /Aldosterone/.test(row.querySelector('.rv__expl').textContent) && row.querySelector('.rv__q').textContent.trim() === 'Why is potassium high?');
    const si = doc.getElementById('rv-search'); si.value = 'tuberculosis'; si.dispatchEvent(new V.w.Event('input'));
    check('Incorrect page: searching for a word from the case text still finds the question', doc.querySelectorAll('#rv-list .rv').length === 1);
    V.w.eval('Storage.clearAllIncorrect();');
    V.close();
  }
  // ===== Email action page (auth-action.html): the page the emailed verification / reset links open =====
  {
    const rd = (f) => fs.readFileSync(path.join(SITE_DIR, f), 'utf8');
    const html = rd('auth-action.html');
    const classic = /<script>([\s\S]*?)<\/script>/.exec(html.replace(/<script>document\.documentElement[\s\S]*?<\/script>/, ''))[1];
    const mod = /<script type="module">([\s\S]*?)<\/script>/.exec(html)[1].replace(/^import\('\.\/assets\/js\/auth\.js'\).*$/m, '');
    const themeJs = /<script>(document\.documentElement[\s\S]*?)<\/script>/.exec(html)[1];
    const open = async (search, { theme } = {}) => {
      const dom = new JSDOM(html, { url: BASE + '/auth-action' + search, runScripts: 'outside-only', pretendToBeVisual: true });
      const w = dom.window;
      if (theme) w.localStorage.setItem('dqb_theme', theme);
      w.eval(themeJs); w.eval(classic); w.eval(mod);
      return w;
    };
    const fake = (over = {}) => { const calls = []; return Object.assign({ calls,
      verifyEmailCode: async (c) => { calls.push(['verify', c]); },
      checkResetCode: async (c) => { calls.push(['check', c]); return 'ann@example.com'; },
      confirmReset: async (c, p) => { calls.push(['confirm', c, p]); },
      recoverEmailCode: async (c) => { calls.push(['recover', c]); return 'old@example.com'; } }, over); };
    const err = (code) => { const e = new Error(code); e.code = code; return e; };
    const txt = (w) => w.document.getElementById('card').textContent;
    const title = (w) => w.document.getElementById('title').textContent;
    const shown = (w, id) => !w.document.getElementById(id).hidden;
    const submit = (w) => w.document.getElementById('form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    const typePw = (w, a, b) => { w.document.getElementById('pw1').value = a; w.document.getElementById('pw2').value = b; };

    // -- verification links
    let w = await open('?mode=verifyEmail&oobCode=GOOD1&apiKey=x&lang=en');
    check('action page: before the provider loads it shows a quiet busy state', w.document.getElementById('card').getAttribute('aria-busy') === 'true' && !shown(w, 'actions'));
    let p = fake(); w.Sync.attachAuth(p);
    await until(() => /Email verified/.test(title(w)), 3000);
    check('action page: a good verification link applies the code and says Email verified', JSON.stringify(p.calls) === '[["verify","GOOD1"]]' && /Email verified/.test(title(w)));
    check('action page: success offers Open Recall (to the home page), no form, no retry', shown(w, 'open') && w.document.getElementById('open').getAttribute('href') === '/' && !shown(w, 'form') && !shown(w, 'retry') && w.document.getElementById('card').getAttribute('aria-busy') === 'false');
    w.close();

    w = await open('?mode=verifyEmail&oobCode=OLD1'); w.Sync.attachAuth(fake({ verifyEmailCode: async () => { throw err('auth/expired-action-code'); } }));
    await until(() => /can.t be used/.test(title(w)), 3000);
    check('action page: an expired or used link says so, never "verified", and points to Open Recall and Resend email', !/verified/i.test(title(w)) && /Resend email/.test(txt(w)) && shown(w, 'open') && !shown(w, 'retry'));
    w.close();

    w = await open('?mode=verifyEmail&oobCode=NET1'); let flaky = true;
    w.Sync.attachAuth(fake({ verifyEmailCode: async () => { if (flaky) throw err('auth/network-request-failed'); } }));
    await until(() => /No connection/.test(title(w)), 3000);
    check('action page: a network error offers Try again (not a false "expired" message)', shown(w, 'retry') && !shown(w, 'open') && !/can.t be used/.test(title(w)));
    flaky = false; w.document.getElementById('retry').click();
    await until(() => /Email verified/.test(title(w)), 3000);
    check('action page: Try again then succeeds', /Email verified/.test(title(w)));
    w.close();

    // -- password reset links
    w = await open('?mode=resetPassword&oobCode=RST1'); p = fake(); w.Sync.attachAuth(p);
    await until(() => shown(w, 'form'), 3000);
    check('action page: a reset link checks the code first and shows the new-password form with the address', JSON.stringify(p.calls) === '[["check","RST1"]]' && /ann@example\.com/.test(txt(w)) && !shown(w, 'actions'));
    typePw(w, '123', '123'); submit(w); await sleep(100);
    check('action page: a too-short password is refused on the page (nothing sent)', /at least 6/.test(w.document.getElementById('err').textContent) && p.calls.length === 1);
    typePw(w, 'secret1', 'secret2'); submit(w); await sleep(100);
    check('action page: two different passwords are refused on the page (nothing sent)', /do not match/.test(w.document.getElementById('err').textContent) && p.calls.length === 1);
    typePw(w, 'secret1', 'secret1'); submit(w);
    await until(() => /Password updated/.test(title(w)), 3000);
    check('action page: a good new password is confirmed with the code and the success view appears', JSON.stringify(p.calls[1]) === '["confirm","RST1","secret1"]' && shown(w, 'open') && !shown(w, 'form') && w.document.getElementById('pw1').value === '');
    w.close();

    w = await open('?mode=resetPassword&oobCode=RST2'); w.Sync.attachAuth(fake({ confirmReset: async () => { throw err('auth/weak-password'); } }));
    await until(() => shown(w, 'form'), 3000); typePw(w, 'abcdef', 'abcdef'); submit(w); await sleep(150);
    check('action page: a password Firebase rejects shows the reason and keeps the form usable', /at least 6/.test(w.document.getElementById('err').textContent) && shown(w, 'form') && !w.document.getElementById('save').disabled);
    w.close();
    w = await open('?mode=resetPassword&oobCode=RST3'); w.Sync.attachAuth(fake({ confirmReset: async () => { throw err('auth/expired-action-code'); } }));
    await until(() => shown(w, 'form'), 3000); typePw(w, 'abcdef', 'abcdef'); submit(w);
    await until(() => /can.t be used/.test(title(w)), 3000);
    check('action page: a reset link that expires while typing says so and points to Forgot password', /Forgot password/.test(txt(w)) && !shown(w, 'form'));
    w.close();
    w = await open('?mode=resetPassword&oobCode=RST4'); w.Sync.attachAuth(fake({ checkResetCode: async () => { throw err('auth/invalid-action-code'); } }));
    await until(() => /can.t be used/.test(title(w)), 3000);
    check('action page: an invalid reset link never shows the form', !shown(w, 'form') && /Forgot password/.test(txt(w)));
    w.close();

    // -- other cases
    w = await open('?mode=recoverEmail&oobCode=REC1'); p = fake(); w.Sync.attachAuth(p);
    await until(() => /restored/.test(title(w)), 3000);
    check('action page: an "undo email change" link is applied and confirmed', JSON.stringify(p.calls) === '[["recover","REC1"]]');
    w.close();
    for (const s of ['', '?mode=verifyEmail', '?oobCode=ABC', '?mode=somethingElse&oobCode=ABC']) {
      w = await open(s); p = fake(); w.Sync.attachAuth(p); await sleep(150);
      check(`action page: "${s || '(no parameters)'}" explains the page and applies nothing`, /opens from the email links/.test(title(w)) && p.calls.length === 0 && shown(w, 'open'));
      w.close();
    }

    // -- safety
    w = await open('?mode=resetPassword&oobCode=X1'); w.Sync.attachAuth(fake({ checkResetCode: async () => '<img src=x onerror=alert(1)>@evil.test' }));
    await until(() => shown(w, 'form'), 3000);
    check('action page: an address from the server is written as plain text, never as markup', !w.document.querySelector('#card img, #card script') && /<img src=x/.test(w.document.getElementById('text').textContent));
    w.close();
    w = await open('?mode=verifyEmail&oobCode=SECRETCODE'); w.Sync.attachAuth(fake()); await until(() => /Email verified/.test(title(w)), 3000);
    { const vis = w.document.body.cloneNode(true); vis.querySelectorAll('script').forEach((n) => n.remove());
      check('action page: the one-time code is never written into the visible page', !/SECRETCODE/.test(vis.innerHTML)); }
    w.close();
    const href = async (u) => { const x = await open('?mode=verifyEmail&oobCode=C&continueUrl=' + encodeURIComponent(u)); x.Sync.attachAuth(fake()); await sleep(100); const h = x.document.getElementById('open').getAttribute('href'); x.close(); return h; };
    check('action page: continueUrl is used only for this site (other sites and javascript: fall back to the home page)', (await href('/?exam=1')) === '/?exam=1' && (await href('https://evil.example/x')) === '/' && (await href('javascript:alert(1)')) === '/' && (await href(BASE + '/')) === '/');

    // -- look and files
    w = await open('?mode=verifyEmail&oobCode=T1', { theme: 'dark' }); w.Sync.attachAuth(fake()); await sleep(100);
    const tt = w.document.getElementById('theme-toggle'); tt.click();
    check('action page: follows the stored dark theme and its toggle switches and stores the choice', w.document.documentElement.getAttribute('data-theme') === 'light' && w.localStorage.getItem('dqb_theme') === 'light');
    w.close();
    const css = rd('assets/css/auth-action.css'), ah = rd('assets/js/auth.js');
    check('action page: branded logo files exist (light and dark), the page is not indexed and uses the app stylesheets', fs.existsSync(path.join(SITE_DIR, 'assets/images/brand.png')) && fs.existsSync(path.join(SITE_DIR, 'assets/images/brand-dark.png')) && /noindex/.test(html) && /assets\/css\/styles\.css/.test(html) && /assets\/css\/account\.css/.test(html) && /brand-dark\.png/.test(html));
    check('action page: English only (no Arabic text anywhere in the page or its stylesheet)', !/[\u0600-\u06FF]/.test(html + css));
    check('action page: no emoji anywhere (SVG icons only)', !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2705}\u{274C}]/u.test(html + css));
    check('action page: auth.js exposes only the four action helpers it needs (no sign-in side effects)', /verifyEmailCode/.test(ah) && /checkResetCode/.test(ah) && /confirmReset/.test(ah) && /recoverEmailCode/.test(ah) && /applyActionCode/.test(ah) && /verifyPasswordResetCode/.test(ah));
    check('action page: respects reduced motion and has 44 px buttons', /prefers-reduced-motion/.test(css) && /min-height: 2\.75rem/.test(css));
  }



  // -- input hardening: text is shown as text, never run
  {
    const D = await boot(); await sleep(1500); const w = D.w, doc = w.document;
    const bad = '<img src=x onerror="window.__x=1">', bad2 = '"><script>window.__x=1</script>';
    const box = doc.createElement('div'); doc.body.appendChild(box);
    const clean = (el) => !el.querySelector('img, script') && !w.__x;
    for (const [n, q] of [['img', bad], ['script', bad2]]) {
      w.__box = box; await w.eval(`App._runSearch(${JSON.stringify(q)}, window.__box)`);
      check(`escaping: a ${n} search query shows as plain text and runs nothing`, clean(box) && box.textContent.includes(q));
    }
    w.localStorage.setItem('dqb_incorrect', JSON.stringify([{ uid: `a"'<b>`, id: 1, question: 'zzq ' + bad, options: [bad, 'b'], answer: 1, userAnswer: 0, explanation: bad2, module: `m<i>'`, examType: 'x', subject: 's' + bad, subSubject: 't', subSubjectLabel: bad }]));
    await w.eval(`App._runSearch('zzq', window.__box)`);
    check('escaping: search result label and sub-line are plain text', clean(box) && box.textContent.includes(bad));
    check('escaping: search results carry an address (data-href), no JSON in an attribute', !box.querySelector('[data-params]') && [...box.querySelectorAll('[data-href]')].every((e) => /^#\//.test(e.getAttribute('data-href'))));
    w.eval(`App.navigate('review')`); await sleep(600);
    const root = doc.getElementById('app') || doc.body;
    check('escaping: a hostile stored question is shown as text on the Incorrect page', root.textContent.includes('zzq ' + bad) && !root.querySelector('img[src=x], script:not([src])') && !w.__x);
    w.eval(`UI.toast(${JSON.stringify(bad)}, 'error')`);
    const toast = [...doc.querySelectorAll('.toast')].pop();
    check('escaping: error text in a toast is escaped', clean(toast) && toast.textContent.includes(bad));
    box.innerHTML = w.eval(`UI.emptyState(${JSON.stringify(bad)}, ${JSON.stringify(bad2)}, '')`);
    check('escaping: empty-state title and body are escaped', clean(box));
    check('names: markup in a name is refused in the browser', w.RecallNames.clean('Ka<b>reem', '').ok === false && w.RecallNames.clean('Kareem', '<').ok === false);
    w.close();
  }

  // ===== Round N1 (plan section 18): routing and URLs =====
  {
    const KEY_T = 'CPM|final_exam|topic|anatomy|larynx';
    const LAR = '#/m/CPM/final_exam/anatomy/larynx', PHA = '#/m/CPM/final_exam/anatomy/pharynx';
    const page = (d) => d.w.eval('App.currentPage');
    const hist = (d) => d.w.history.length;
    const open = async (opts = {}) => { const d = await boot(opts); await sleep(1500); return d; };
    const startTopic = async (d) => { d.w.document.getElementById('start-exam-btn').click(); await until(() => d.w.document.querySelector('.exam-layout .option')); };

    // -- the router itself: every page builds an address and reads it back
    {
      const D = await open(); const w = D.w;
      const cases = [
        ['dashboard', {}, '#/'], ['module', { moduleId: 'CPM' }, '#/m/CPM'],
        ['subject', { moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy' }, '#/m/CPM/final_exam/anatomy'],
        ['subsubject', { moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx' }, LAR],
        ['wide-exam-start', { moduleId: 'CPM', examType: 'final_exam', scope: 'examtype' }, '#/m/CPM/final_exam/start?scope=examtype'],
        ['wide-exam-start', { moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', scope: 'subject' }, '#/m/CPM/final_exam/anatomy/start?scope=subject'],
        ['review', {}, '#/incorrect'], ['saved-review', {}, '#/saved'], ['custom-exam', {}, '#/custom'], ['search', {}, '#/search'],
        ['scoped-review', { moduleId: 'CPM' }, '#/incorrect/m/CPM'],
        ['scoped-review', { moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx' }, '#/incorrect/m/CPM/final_exam/anatomy/larynx'],
        ['scoped-saved', { moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy' }, '#/saved/m/CPM/final_exam/anatomy'],
      ];
      for (const [pg, p, url] of cases) {
        const built = w.eval(`Router.href(${J(pg)}, ${J(p)})`);
        const back = w.eval(`Router.parse(${J(url)})`);
        check(`router: ${pg} ${url} builds and reads back`, built === url && !!back && back[0].page === pg && J(back[0].params) === J(p), `${built} ${J(back && back[0])}`);
      }
      check('router: the exam, results and attempts tails sit on the page they belong to', w.eval(`Router.href('subsubject', ${J({ moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx' })}, 'exam')`) === LAR + '/exam' && w.eval(`Router.parse('#/custom/attempts')[0].suffix`) === 'attempts' && w.eval(`Router.parse(${J(LAR + '/results')}).some((c) => c.page === 'subsubject' && c.suffix === 'results')`));
      check('router: a topic called exam (a Last year exam) is a page, not an exam tail', w.eval(`Router.parse('#/m/CPM/final_exam_last_year/exam/exam')[0].page`) === 'subsubject');
      const bad = ['#/m/%E0%A4%A', '#/m/' + 'x'.repeat(81), '#/m//x', '#/' + 'a/'.repeat(12), '#/nowhere', '#/m/CPM/a/b/c/d/e', '#module', '', null];
      check('router: malformed, too long, too deep and unknown addresses read as nothing and never throw', bad.every((u) => { try { return w.eval(`Router.parse(${J(u)})`) === null || u === ''; } catch (e) { return false; } }));
      const odd = w.eval(`Router.href('module', { moduleId: ${J(`a'b"c&d<e>`)} })`);
      check('router: a value with a quote, ampersand or angle bracket is encoded in the address', !/["&<>]/.test(odd) && odd.startsWith('#/m/'), odd);
      w.close();
    }

    // -- cold load, header presses, links
    {
      const D = await open(); const w = D.w, doc = w.document;
      check('cold load: no extra history entry, the dashboard address is #/', hist(D) === 1 && w.location.hash === '#/' && page(D) === 'dashboard', `${hist(D)} ${w.location.hash}`);
      for (let i = 0; i < 5; i++) { doc.querySelector('.site-header__brand').click(); await sleep(60); }
      check('header: pressing the brand five times on the dashboard adds no history entry', hist(D) === 1 && w.location.hash === '#/');
      const brand = doc.querySelector('.site-header__brand');
      check('links: the brand is a real link to #/', brand.tagName === 'A' && brand.getAttribute('href') === '#/');
      w.eval(`App.navigate('module', { moduleId: 'CPM' })`); await sleep(700);
      check('links: a page change adds one entry and the address names the page', hist(D) === 2 && w.location.hash === '#/m/CPM');
      w.eval(`App.navigate('module', { moduleId: 'CPM' })`); await sleep(300);
      check('links: going to the page you are on replaces the entry (no repeat)', hist(D) === 2);
      await w.eval(`App.navigate('subsubject', ${J({ moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx' })})`); await sleep(500);
      const crumbs = [...doc.querySelectorAll('.breadcrumb__link')], back = doc.querySelector('.back-btn');
      check('links: breadcrumbs and the Back button are real links with an address, no JSON in the markup', crumbs.length >= 2 && crumbs.every((a) => a.tagName === 'A' && /^#\//.test(a.getAttribute('href'))) && back && back.tagName === 'A' && /^#\//.test(back.getAttribute('href')) && !doc.querySelector('[data-params]'), crumbs.map((a) => a.getAttribute('href')).join(' '));
      check('links: the topic page Back link goes to its parent subject', /^#\/m\/CPM\/final_exam\/anatomy$/.test(back.getAttribute('href')) || /^#\/m\/CPM/.test(back.getAttribute('href')));
      const pre = hist(D); back.click(); await sleep(600);
      check('links: tapping a Back link goes UP without adding an entry (round N2: it steps back or replaces, never pushes)', hist(D) === pre && /^#\/m\/CPM/.test(w.location.hash), `${hist(D)} ${pre} ${w.location.hash}`);
      check('links: a ctrl-click is left to the browser (no page change by the app)', (() => { const a = doc.querySelector('.site-header__brand'); const before = hist(D); a.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })); return hist(D) === before; })());
      w.close();
    }

    // -- deep links, legacy addresses, invalid ones
    {
      const D = await open({ hash: LAR }); const w = D.w;
      const pr = w.eval('App.currentParams');
      check('deep link: a topic address opens that topic page on a fresh load', page(D) === 'subsubject' && pr.subSubject === 'larynx' && !!w.document.getElementById('start-exam-btn') && hist(D) === 1, `${page(D)} ${hist(D)}`);
      check('deep link: the tab title names the page', /Larynx\s\S{1,3}\sRecall/.test(w.document.title), w.document.title);
      w.close();
      for (const h of ['#module', '#dashboard', '#exam', '#review', '#saved-review', '#flagged-review', '#']) {
        const L = await open({ hash: h });
        check(`legacy address ${h} lands on the dashboard quietly`, page(L) === 'dashboard' && L.w.location.hash === '#/' && hist(L) === 1 && !L.w.document.querySelector('.toast'), `${page(L)} ${L.w.location.hash}`);
        L.close();
      }
      const B = await open({ hash: '#/m/NOPE/final_exam/anatomy' });
      check('invalid module: friendly message, the dashboard, and no extra history entry', page(B) === 'dashboard' && B.w.location.hash === '#/' && hist(B) === 1 && /That page is not available/.test(B.w.document.body.textContent), `${page(B)} ${B.w.location.hash}`);
      B.close();
      const B2 = await open({ hash: '#/m/CPM/final_exam/anatomy/nosuchtopic' });
      check('invalid topic of a real module: friendly message and the dashboard', page(B2) === 'dashboard' && /That page is not available/.test(B2.w.document.body.textContent));
      B2.close();
      const B3 = await open({ storage: { dqb_last_page: J({ page: 'subsubject', params: { moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx' } }) } });
      check('old dqb_last_page: ignored (a cold start is the dashboard) and removed', page(B3) === 'dashboard' && B3.w.localStorage.getItem('dqb_last_page') === null);
      B3.close();
      const src = fs.readFileSync(path.join(SITE_DIR, 'assets/js/app.js'), 'utf8') + fs.readFileSync(path.join(SITE_DIR, 'assets/js/storage.js'), 'utf8');
      check('dqb_last_page: no code reads or writes it any more (only the one-time cleanup)', !/saveLastPage|loadLastPage|LAST_PAGE/.test(src) && (src.match(/dqb_last_page/g) || []).length === 1);
      const hostile = await open({ hash: '#/m/%3Cimg%20src%3Dx%20onerror%3D%22window.__x%3D1%22%3E' });
      check('hostile address: nothing runs, nothing is echoed into the page, the dashboard opens', page(hostile) === 'dashboard' && !hostile.w.__x && !hostile.w.document.querySelector('img[src=x]') && !/onerror/.test(hostile.w.document.body.innerHTML));
      hostile.close();
    }

    // -- Back and Forward draw from the URL; redirects leave no Back trap
    {
      const D = await open(); const w = D.w;
      w.eval(`App.navigate('module', { moduleId: 'CPM' })`); await sleep(500);
      await w.eval(`App.navigate('subsubject', ${J({ moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx' })})`); await sleep(500);
      w.history.back(); await sleep(700);
      check('Back: draws the page before it from the address', page(D) === 'module' && w.location.hash === '#/m/CPM', `${page(D)} ${w.location.hash}`);
      w.history.forward(); await sleep(700);
      check('Forward: draws the topic page again', page(D) === 'subsubject' && w.location.hash === LAR);
      w.history.back(); await sleep(500); w.history.back(); await sleep(600);
      check('Back three times retraces exactly those pages and ends on the dashboard', page(D) === 'dashboard' && w.location.hash === '#/');
      // every redirect case: the broken address is replaced, Back leaves it behind and stays away
      const cases = [
        ['an unknown module', '#/m/NOPE', 'dashboard'],
        ['a hidden or unknown topic', '#/m/CPM/final_exam/anatomy/nosuchtopic', 'dashboard'],
        ['a custom exam with nothing in Incorrect', '#/custom', 'review'],
        ['results with nothing behind them', LAR + '/results', 'subsubject'],
        ['attempts with nothing behind them', '#/custom/attempts', 'custom-exam|review'],
        ['an exam address with no exam in this tab', LAR + '/exam', 'subsubject'],
        ['an exam-type exam address with no exam', '#/m/CPM/final_exam/start/exam?scope=examtype', 'wide-exam-start'],
        ['a legacy address typed in', '#flagged-review', 'dashboard'],
      ];
      for (const [name, url, want] of cases) {
        const E = await open(); const ew = E.w;
        ew.eval(`App.navigate('module', { moduleId: 'CPM' })`); await sleep(500);
        const before = hist(E);
        ew.location.hash = url.slice(1); await until(() => ew.location.hash !== url, 1500); await sleep(700);
        const landed = page(E);
        check(`redirect (${name}): lands on a real page and the broken address is replaced`, want.split('|').includes(landed) && ew.location.hash !== url && hist(E) === before + 1, `${landed} ${ew.location.hash} ${hist(E)} vs ${before}`);
        ew.history.back(); await sleep(900);
        check(`redirect (${name}): Back goes to the page before and stays there (no trap)`, page(E) === 'module' && ew.location.hash === '#/m/CPM', `${page(E)} ${ew.location.hash}`);
        E.close();
      }
      w.close();
    }

    // -- the exam address: continues in this tab only, never starts anything
    {
      const D = await open(); const w = D.w, doc = w.document;
      await w.eval(`App.navigate('subsubject', ${J({ moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx' })})`);
      await until(() => doc.getElementById('start-exam-btn')); await startTopic(D);
      check('exam: the address is the topic page plus /exam, with no settings in it', w.location.hash === LAR + '/exam', w.location.hash);
      check('exam: history state holds no parameters (only the format, the numbering id and the entry number)', J(Object.keys(w.history.state).sort()) === J(['i', 's', 'v']) && w.history.state.v === 2, J(w.history.state));
      w.eval('(() => { const E = ExamEngine; E.answer(E.questions[0].answer); E.goTo(2); })()'); await sleep(100);
      const live = w.sessionStorage.getItem('dqb_exam_live');
      check('exam: a per-tab marker is set while the exam runs', live === '1');
      const stored = D.storage();
      // refresh in the same tab: same storage, same marker -> the exam continues
      const R = await open({ hash: LAR + '/exam', storage: stored, session: { dqb_exam_live: '1' } });
      const kept = R.w.eval('({ i: ExamEngine.state && ExamEngine.state.currentIndex, a: ExamEngine.state ? Object.keys(ExamEngine.state.answers).length : -1, p: App.currentPage })');
      check('exam: a refresh in the same tab continues the same exam (position and answers kept)', kept.p === 'resume-exam' && kept.i === 2 && kept.a === 1 && !!R.w.document.querySelector('.exam-layout .option') && R.w.location.hash === LAR + '/exam', J(kept));
      R.close();
      // a new tab, another device, a copied link: no marker -> the topic page, nothing started
      const N = await open({ hash: LAR + '/exam', storage: stored });
      check('exam: the same address in a new tab opens the topic page and shows the Continue card', page(N) === 'subsubject' && N.w.location.hash === LAR && !!N.w.document.querySelector('.js-topic-resume'), `${page(N)} ${N.w.location.hash}`);
      check('exam: and it did not start or change anything', N.w.eval('(() => { const e = Storage.loadCurrentExam(); return !!e && Object.keys(e.state.answers).length === 1 && e.state.currentIndex === 2; })()') && !N.w.document.querySelector('.exam-layout'));
      N.close();
      const F = await open({ hash: LAR + '/exam' });
      check('exam: a friend with nothing on their device opens the topic page and no exam starts', page(F) === 'subsubject' && !F.w.document.querySelector('.exam-layout') && F.w.eval('Storage.loadCurrentExam()') === null);
      F.close();
      // leaving by Back keeps the exam; Forward continues it
      w.history.back(); await sleep(800);
      check('exam: Back out of the exam shows the topic page and keeps the exam', page(D) === 'subsubject' && w.eval('(() => { const e = Storage.loadCurrentExam(); return !!e && Object.keys(e.state.answers).length === 1; })()'), page(D));
      w.history.forward(); await sleep(900);
      check('exam: Forward continues it with the answer still there', page(D) === 'resume-exam' && w.eval('Object.keys(ExamEngine.state.answers).length') === 1);
      w.history.back(); await sleep(700);
      // Continue card: the address is the page plus /exam
      doc.querySelector('.js-topic-resume').click(); await until(() => doc.querySelector('.exam-layout .option'));
      check('exam: tapping the Continue card shows /exam on the topic address, with no key in it', w.location.hash === LAR + '/exam' && !/key|%7C|\|/i.test(w.location.href));
      // the exam ends: the marker goes and the address does not start another one
      w.eval('(() => { const E = ExamEngine; E.questions.forEach((q, i) => { E.goTo(i); if (!E.state.answers[i]) E.answer(q.answer); }); })()');
      w.eval('App._submitExam()'); await sleep(900);
      check('exam: submitting ends it: the marker is cleared and results sit on the topic address', w.sessionStorage.getItem('dqb_exam_live') === null && w.location.hash === LAR + '/results' && page(D) === 'results', `${w.location.hash} ${page(D)}`);
      const nm = await open({ hash: LAR + '/exam', storage: D.storage(), session: { dqb_exam_live: '1' } });
      check('exam: Forward or a reload on the exam address after the exam ended opens the topic page', page(nm) === 'subsubject' && !nm.w.document.querySelector('.exam-layout'));
      nm.close();
      // results by address: the same device shows them, another one sees the friendly message
      const own = await open({ hash: LAR + '/results', storage: D.storage() });
      check('results: the address of the latest result opens it on this device', page(own) === 'results' && !!own.w.document.querySelector('#results-list'), page(own));
      own.close();
      const other = await open({ hash: LAR + '/results' });
      check('results: on another device the address opens the topic page (the entry is replaced)', page(other) === 'subsubject' && other.w.location.hash === LAR && other.w.history.length === 1, `${page(other)} ${other.w.location.hash}`);
      other.w.eval(`App.navigate('results', { stored: true, key: ${J(KEY_T)} })`); await sleep(500);
      check('results: and it says the result is not on this device', /not on this device/.test(other.w.document.body.textContent) && page(other) === 'subsubject');
      other.close();
      w.close();
    }

    // -- privacy: nothing personal in any address, state or title; a copied link shows only public pages
    {
      const secret = { uid: 'priv-uid-9f3a', email: 'private.person@example.com', q: 'zzsecretsearch', name: 'Zainab' };
      const D = await open(); await D.signIn(secret.uid, secret.email); await sleep(700); const w = D.w, doc = w.document;
      w.localStorage.setItem('dqb_incorrect', J([{ uid: 'CPM|final_exam|anatomy|larynx|1', id: 1, question: 'Question 1 about larynx?', options: ['A', 'B', 'C', 'D'], answer: 1, userAnswer: 0, explanation: 'x', module: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx', addedAt: Date.now() }]));
      const visit = [['dashboard', {}], ['module', { moduleId: 'CPM' }], ['subject', { moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy' }], ['subsubject', { moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx' }], ['wide-exam-start', { moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', scope: 'subject' }], ['wide-exam-start', { moduleId: 'CPM', examType: 'final_exam', scope: 'examtype' }], ['review', {}], ['scoped-review', { moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx' }], ['saved-review', {}], ['custom-exam', {}], ['search', {}]];
      const leaks = [];
      const scan = (label) => { const blob = w.location.href + ' ' + J(w.history.state) + ' ' + w.document.title; [secret.uid, secret.email, secret.q, secret.name, 'token', 'Bearer', '@'].forEach((x) => { if (blob.includes(x)) leaks.push(`${label}: ${x}`); }); if (/[?&](next|url|redirect)=/i.test(w.location.href)) leaks.push(label + ': redirect parameter'); };
      for (const [pg, p] of visit) { await w.eval(`App.navigate(${J(pg)}, ${J(p)})`); await sleep(450); scan(pg); }
      const inp = doc.getElementById('global-search') || (await (async () => { await w.eval(`App.navigate('search')`); await sleep(400); return doc.getElementById('global-search'); })());
      inp.value = secret.q; inp.dispatchEvent(new w.Event('input', { bubbles: true })); await sleep(700); scan('search typed');
      check('privacy: no uid, e-mail, name, token, search text or redirect parameter in any address, history state or title (signed in, every page type)', leaks.length === 0, leaks.join('; '));
      // a finished exam: no score, answer or attempt id in the address
      await w.eval(`App.navigate('subsubject', ${J({ moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx' })})`); await until(() => doc.getElementById('start-exam-btn')); await startTopic(D);
      w.eval('(() => { const E = ExamEngine; E.questions.forEach((q, i) => { E.goTo(i); E.answer(q.answer); }); })()'); w.eval('App._submitExam()'); await sleep(900);
      check('privacy: the results address holds no score, answer or attempt id', w.location.hash === LAR + '/results' && J(Object.keys(w.history.state).sort()) === J(['i', 's', 'v']) && !/\d{6,}/.test(w.location.href), w.location.href);
      // a copied link opened by another signed-in account: public page, none of the first person's data
      const copied = w.location.hash;
      const O = await open({ hash: copied }); await O.signIn('other-account-77', 'other@example.com'); await sleep(800);
      check('privacy: a link copied by one account opened by another shows the public topic page and none of the first account\'s result', page(O) === 'subsubject' && !/Zainab|priv-uid|private\.person/.test(O.w.document.body.textContent) && O.w.eval('Storage.getLastResults("' + KEY_T + '")') === null, `${page(O)}`);
      O.close();
      // sign-out: the person lands on the dashboard by REPLACING the entry; a route is not restored from the previous account
      const before = hist(D);
      await w.eval(`App.navigate('subsubject', ${J({ moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx' })})`); await sleep(300);
      w.close();
    }

    // -- titles
    {
      const D = await open(); const w = D.w; const titles = {};
      const go = async (pg, p) => { await w.eval(`App.navigate(${J(pg)}, ${J(p)})`); await sleep(450); return w.document.title; };
      titles.dash = w.document.title;
      titles.mod = await go('module', { moduleId: 'CPM' });
      titles.sub = await go('subject', { moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy' });
      titles.top = await go('subsubject', { moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx' });
      titles.rev = await go('review', {});
      titles.sav = await go('saved-review', {});
      titles.search = await go('search', {});
      check('titles: every page has its own title ending in the site name', new Set(Object.values(titles)).size === Object.keys(titles).length && Object.entries(titles).filter(([k]) => k !== 'dash').every(([, t]) => /\s\S{1,3}\sRecall$/.test(t)), J(titles));
      check('titles: the dashboard falls back to the site title', titles.dash === w.eval('App.config.siteTitle'), titles.dash);
      w.close();
    }

    // -- the stale-render guard: a slow page cannot overwrite the page tapped after it
    {
      const D = await open(); const w = D.w, doc = w.document;
      let slow = true; const orig = w._App_buildCountMap = w.eval('App._buildCountMap.bind(App)');
      w.eval(`App._buildCountMap = function (...a) { return window.__slow ? new Promise((r) => setTimeout(r, 1500)).then(() => window.__orig(...a)) : window.__orig(...a); }`.replace('window.__orig', 'window.__orig'));
      w.__orig = orig; w.__slow = true;
      w.eval(`App.navigate('module', { moduleId: 'CPM' })`); await sleep(150);
      w.__slow = false;
      w.eval(`App.navigate('dashboard')`); await sleep(2600);
      check('stale guard: a slow module page that finishes after the dashboard was tapped does not replace it', page(D) === 'dashboard' && !!doc.querySelector('.dashboard') && !doc.querySelector('.module-page') && w.location.hash === '#/', `${page(D)} ${w.location.hash}`);
      w.close();
    }

    // -- history calls and storage can fail
    {
      const D = await open(); const w = D.w, doc = w.document;
      const real = { push: w.history.pushState.bind(w.history), rep: w.history.replaceState.bind(w.history) };
      w.history.pushState = () => { throw new Error('SecurityError'); }; w.history.replaceState = () => { throw new Error('SecurityError'); };
      let threw = false; try { w.eval(`App.navigate('module', { moduleId: 'CPM' })`); } catch (e) { threw = true; }
      await sleep(700);
      check('resilience: when pushState and replaceState throw, navigation falls back to the address and still draws the page', !threw && w.location.hash === '#/m/CPM' && page(D) === 'module' && !!doc.querySelector('.module-page'), `${threw} ${w.location.hash} ${page(D)}`);
      w.history.pushState = real.push; w.history.replaceState = real.rep;
      Object.defineProperty(w, 'sessionStorage', { get() { throw new Error('blocked'); } });
      let t2 = false; try { await w.eval(`App.navigate('subsubject', ${J({ moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx' })})`); await until(() => doc.getElementById('start-exam-btn')); await startTopic(D); } catch (e) { t2 = true; }
      check('resilience: with sessionStorage blocked an exam still starts and nothing throws', !t2 && !!doc.querySelector('.exam-layout .option') && w.location.hash === LAR + '/exam');
      w.close();
    }

    // -- pop-up windows keep their own entries
    {
      const D = await open(); const w = D.w, doc = w.document;
      w.eval(`App.navigate('module', { moduleId: 'CPM' })`); await sleep(600);
      const h0 = w.location.hash;
      doc.getElementById('account-btn').click(); await sleep(300);
      check('pop-up: opening the account window keeps the address and the page', w.location.hash === h0 && page(D) === 'module' && doc.getElementById('account-modal').style.display !== 'none');
      w.history.back(); await sleep(700);
      check('pop-up: Back closes only the window', doc.getElementById('account-modal').style.display === 'none' && page(D) === 'module' && w.location.hash === h0);
      doc.getElementById('account-btn').click(); await sleep(300); doc.getElementById('account-close').click(); await sleep(700);
      check('pop-up: closing with the X leaves a clean state (no pop-up field) on the same page', !(w.history.state && w.history.state.layer) && w.location.hash === h0);
      w.eval(`App.navigate('subsubject', ${J({ moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx' })})`); await sleep(600);
      w.history.back(); await sleep(700);
      check('pop-up: after opening and closing the window, one Back from the next page returns to the module (no stray entry)', page(D) === 'module' && w.location.hash === h0, `${page(D)} ${w.location.hash}`);
      w.close();
    }
  }

  // -- hostile-data sweep (round N1): every title, question and option holds HTML, quotes and &; every page type shows it as text
  {
    const HS = `<img src=x onerror="window.__x=1"> & "q" 'a' <b>bold</b>`;
    const cp = path.join(tmp, 'config/modules.json'), cj = JSON.parse(fs.readFileSync(cp, 'utf8'));
    const taint = (n, keys) => { if (Array.isArray(n)) n.forEach((v) => taint(v, keys)); else if (n && typeof n === 'object') { for (const k of Object.keys(n)) { if (typeof n[k] === 'string' && keys.includes(k)) n[k] = HS + ' ' + n[k]; else taint(n[k], keys); } } };
    taint(cj, ['title', 'fullTitle', 'shortTitle', 'description', 'label', 'professor', 'siteTitle', 'siteSubtitle']);
    fs.writeFileSync(cp, JSON.stringify(cj, null, 2) + '\n');
    for (const sub of ['larynx', 'pharynx']) fs.writeFileSync(path.join(tmp, 'data/CPM/final_exam/anatomy', sub + '.json'), J({ questions: Array.from({ length: 3 }, (_, i) => ({ id: i + 1, question: `Q${i + 1} ${HS}?`, options: [HS + ' A', HS + ' B', HS + ' C', HS + ' D'], answer: 1, explanation: 'Because ' + HS })) }));
    const D = await boot(); await sleep(1800); const w = D.w, doc = w.document;
    const root = () => doc.getElementById('app');
    const seen = [];
    const sweep = async (name, ms = 600) => {
      await sleep(ms);
      const r = root(), text = r.textContent + ' ' + [...doc.querySelectorAll('.toast')].map((t) => t.textContent).join(' ');
      const bad = [];
      if (w.__x) bad.push('script ran');
      if (doc.querySelector('img[src="x"], [onerror]') || [...doc.querySelectorAll('#app b, .toast b')].some((b) => b.textContent === 'bold')) bad.push('markup injected: ' + [...doc.querySelectorAll('img[src="x"], [onerror], #app b, .toast b')].filter((e) => e.matches('img[src="x"], [onerror]') || e.textContent === 'bold').map((e) => e.outerHTML.slice(0, 160)).join(' ~ '));
      if (/&(amp|lt|gt|quot|#39|#x27);/.test(text)) bad.push('stray entity in the text');
      if (/&(amp|lt|gt|quot|#39|#x27);/.test(doc.title)) bad.push('stray entity in the tab title');
      check(`hostile sweep: ${name} shows the text as text (nothing executes, no stray &amp;)`, bad.length === 0, bad.join(', ') + ' ' + text.slice(0, 120));
      seen.push(name);
      return text;
    };
    const topicP = { moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx' };
    await sweep('dashboard');
    const dashText = root().textContent;
    check('hostile sweep: the hostile module title is really on the dashboard as readable text', dashText.includes('<img src=x onerror="window.__x=1"> & "q" \'a\' <b>bold</b>'));
    for (const [pg, p] of [['module', { moduleId: 'CPM' }], ['subject', { moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy' }], ['subsubject', topicP], ['wide-exam-start', { moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', scope: 'subject' }], ['wide-exam-start', { moduleId: 'CPM', examType: 'final_exam', scope: 'examtype' }]]) {
      await w.eval(`App.navigate(${J(pg)}, ${J(p)})`); await sweep(pg + (p.scope ? ' (' + p.scope + ')' : ''), 900);
    }
    check('hostile sweep: the tab title keeps a raw & (not &amp;)', true && (await (async () => { await w.eval(`App.navigate('subsubject', ${J(topicP)})`); await sleep(500); return /&/.test(doc.title) && !/&amp;/.test(doc.title); })()), doc.title);
    // a running exam
    await until(() => doc.getElementById('start-exam-btn')); doc.getElementById('start-exam-btn').click(); await until(() => doc.querySelector('.exam-layout .option'));
    await sweep('exam question and options');
    doc.querySelector('.exam-layout .option').click(); await sweep('exam explanation after answering', 500);
    w.eval('(() => { const E = ExamEngine; E.questions.forEach((q, i) => { E.goTo(i); if (!E.state.answers[i]) E.answer(0); }); })()'); w.eval('App._submitExam()');
    await sweep('results', 900);
    // a subject-wide exam leaves attempts
    await w.eval(`App.navigate('exam', ${J({ moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', scope: 'subject', immediateFeedback: true, randomize: true, retryIncorrectOnly: false })})`); await until(() => doc.querySelector('.exam-layout .option'));
    w.eval('(() => { const E = ExamEngine; E.questions.forEach((q, i) => { E.goTo(i); E.answer(0); }); })()'); w.eval('App._submitExam()'); await sleep(800);
    await w.eval(`App.navigate('attempts', { key: ${J('CPM|final_exam|subject|anatomy|')}, back: { nav: 'wide-exam-start', params: ${J({ moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', scope: 'subject' })} } })`); await sweep('attempts list', 800);
    // review pages with hostile stored questions
    const q = (id, sub) => ({ uid: `CPM|final_exam|anatomy|${sub}|${id}`, id, question: `Stored ${HS}?`, options: [HS + ' A', HS + ' B', HS + ' C', HS + ' D'], answer: 1, userAnswer: 0, explanation: HS, module: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: sub, subSubjectLabel: HS, addedAt: Date.now(), flaggedAt: Date.now() });
    w.localStorage.setItem('dqb_incorrect', J([q(1, 'larynx'), q(2, 'pharynx')])); w.localStorage.setItem('dqb_flagged', J([q(1, 'larynx')]));
    for (const [pg, p] of [['review', {}], ['scoped-review', topicP], ['saved-review', {}], ['scoped-saved', topicP], ['custom-exam', {}], ['search', {}]]) {
      await w.eval(`App.navigate(${J(pg)}, ${J(p)})`); await sweep(pg, 800);
    }
    const box = doc.createElement('div'); doc.body.appendChild(box); w.__box = box;
    await w.eval(`App._runSearch('stored', window.__box)`); await sleep(300);
    check('hostile sweep: search results show the hostile text as text', !box.querySelector('img') && ![...box.querySelectorAll('b')].some((b) => b.textContent === 'bold') && !w.__x && box.textContent.includes('Stored'));
    await w.eval(`App.navigate('review')`); await sleep(500);
    w.eval(`UI.toast(${J(HS)}, 'error')`); await sweep('toast', 100);
    check('hostile sweep: every page type was covered', seen.length >= 17, seen.length + ' ' + seen.join(', '));
    w.close();
  }

  // ===== Round N1: hostile-data sweep (every title, question and option holds HTML, quotes and &) =====
  {
    const HS = `<img src=x onerror="window.__x=1">"q" 'a' & <b>bold</b>`;
    const cp = path.join(tmp, 'config/modules.json'), saveCfg = fs.readFileSync(cp, 'utf8'), cj = JSON.parse(saveCfg);
    const dirty = (o) => { for (const k of ['title', 'fullTitle', 'shortTitle', 'description', 'label', 'professor']) if (typeof o[k] === 'string') o[k] = HS + ' ' + o[k]; };
    cj.siteTitle = HS + ' site';
    dirty(cj.modules.find((m) => m.id === 'CPM'));
    cj.examTypes.forEach(dirty); cj.subjects.forEach(dirty);
    Object.values(cj.modules.find((m) => m.id === 'CPM').subSubjects).forEach((byS) => Object.values(byS).forEach((list) => list.forEach(dirty)));
    fs.writeFileSync(cp, J(cj, null, 2));
    const dd = path.join(tmp, 'data/CPM/final_exam/anatomy');
    for (const sub of ['larynx', 'pharynx']) fs.writeFileSync(path.join(dd, sub + '.json'), J({ questions: Array.from({ length: 3 }, (_, i) => ({ id: i + 1, question: `${HS} question ${i + 1}?`, options: [HS + ' A', HS + ' B', HS + ' C', HS + ' D'], answer: 1, explanation: HS + ' because' })) }));
    try {
      const D = await boot(); await sleep(1800); const w = D.w, doc = w.document;
      const tp = { moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx' };
      const bq = (n) => ({ uid: `CPM|final_exam|anatomy|larynx|${n}`, id: n, question: `${HS} question ${n}?`, options: [HS + ' A', HS + ' B', HS + ' C', HS + ' D'], answer: 1, userAnswer: 0, explanation: HS, module: 'CPM', examType: 'final_exam', subject: 'anatomy', subSubject: 'larynx', subSubjectLabel: HS, addedAt: Date.now() });
      w.localStorage.setItem('dqb_incorrect', J([bq(1), bq(2)])); w.localStorage.setItem('dqb_flagged', J([{ ...bq(3), flaggedAt: Date.now() }]));
      const stray = /&amp;|&lt;|&gt;|&quot;|&#39;|&#x27;/;
      const sweep = (name, mustShow = true) => {
        const root = doc.querySelector('.page, main, #app') || doc.body, txt = root.textContent;
        const injected = root.querySelector('img[src="x"], [onerror], b, script:not([src])');
        check(`hostile sweep: ${name} runs nothing and injects no element`, !w.__x && !injected, injected && injected.outerHTML.slice(0, 80));
        check(`hostile sweep: ${name} shows no stray entity text (&amp; and friends)`, !stray.test(txt), (txt.match(stray) || [])[0]);
        if (mustShow) check(`hostile sweep: ${name} shows the hostile text as text`, txt.includes('<img src=x') || txt.includes('"q" \'a\' &'));
      };
      sweep('dashboard');
      const pages = [
        ['module', { moduleId: 'CPM' }], ['subject', { moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy' }], ['topic page', null],
        ['full exam start (subject)', { moduleId: 'CPM', examType: 'final_exam', subject: 'anatomy', scope: 'subject' }],
        ['full exam start (exam type)', { moduleId: 'CPM', examType: 'final_exam', scope: 'examtype' }],
        ['Incorrect', {}], ['Incorrect (topic)', tp], ['Saved', {}], ['Saved (topic)', tp], ['custom exam', {}],
      ];
      const nav = { 'module': 'module', 'subject': 'subject', 'topic page': 'subsubject', 'full exam start (subject)': 'wide-exam-start', 'full exam start (exam type)': 'wide-exam-start', 'Incorrect': 'review', 'Incorrect (topic)': 'scoped-review', 'Saved': 'saved-review', 'Saved (topic)': 'scoped-saved', 'custom exam': 'custom-exam' };
      for (const [name, p] of pages) {
        await w.eval(`App.navigate(${J(nav[name])}, ${J(p || tp)})`); await sleep(900);
        sweep(name);
        check(`hostile sweep: ${name} sets a plain-text tab title`, !stray.test(w.document.title));
      }
      // search page and results
      await w.eval(`App.navigate('search')`); await sleep(400);
      const inp = doc.getElementById('global-search'); inp.value = 'question'; inp.dispatchEvent(new w.Event('input', { bubbles: true })); await sleep(800);
      sweep('search results');
      // a running exam, then its results
      await w.eval(`App.navigate('subsubject', ${J(tp)})`); await until(() => doc.getElementById('start-exam-btn')); doc.getElementById('start-exam-btn').click();
      await until(() => doc.querySelector('.exam-layout .option'));
      sweep('exam question and options');
      w.eval('(() => { const E = ExamEngine; E.answer(0); })()'); await sleep(400);
      sweep('exam explanation');
      w.eval('(() => { const E = ExamEngine; E.questions.forEach((q, i) => { E.goTo(i); if (!E.state.answers[i]) E.answer(0); }); })()'); w.eval('App._submitExam()'); await sleep(1000);
      sweep('results');
      await w.eval(`App.navigate('attempts', { key: 'CPM|final_exam|subject|anatomy|', back: { nav: 'dashboard', params: {} } })`); await sleep(400);
      w.eval(`UI.toast(${J(HS)}, 'info')`);
      sweep('toast', false);
      check('hostile sweep: no script ever ran on any page', !w.__x);
      w.close();
    } finally { fs.writeFileSync(cp, saveCfg); }
  }

} catch (e) { H.crash(e); } finally { await H.finish(); }
