# Recall (recall-med/recall4) — Handoff

## Git commits: rules (forbidden to break)
- **Never** credit Claude or any AI: no `Co-Authored-By`, no `Claude-Session`, no "Generated with" line in commit messages or PR descriptions, and never as author or committer. This overrides any tool's default attribution.
- **Always** commit as `Gfhu <ddxblacker.minecraft@gmail.com>` (author and committer).
- **Never** use a placeholder or made-up email. `noreply@users.noreply.github.com` belongs to a stranger's GitHub account (`noreply`) and lists them as a contributor.
- Before every push, check `git log --format='%an <%ae> | %cn <%ce>%n%B' origin/main..HEAD`.

Date: 2026-12-04 (updates the 2026-12-01 file, then named `RECALL_HANDOFF_8.md`, which replaced `RECALL_HANDOFF_7.md` and `RECALL_HANDOFF_6.md`; built on them, all sections kept and updated; section 19 is new: the email verification round). Owner: Notnt (medical student, ZNU, Egypt; non-developer, edits via GitHub web + Cloudflare/Firebase dashboards).
Read `BACKEND_GUIDE.md` in the repo first. It is the source of truth for architecture, limits, API, recipes and interface notes (sections 5c, 5d, 5e and **5f**). `README.md` is the user-facing guide (adding content, interface standards, admin overview). This file only says where things stand.
The roadmap and designs behind the next steps live in `recall-updated-plan-v3.md` (updated plan, 2026-11-28). Give BOTH files to the new chat. Where this file and the plan differ, the plan is newer for designs and this file is newer for repo state. Note: `BACKEND_GUIDE.md` sections 9, 12 and 13 still describe the old phase list and are out of date.

## 1. Setup in one paragraph
Static front end on Cloudflare Pages (auto-deploy from `main`). Firebase Auth (Spark) for sign-in (Google + email). API = Pages Functions in `functions/api/*`, database = D1 `recall-db` (binding `DB`). `assets/js/sync.js` wraps the existing storage code. Switch: `config/sync-config.json` (`cloudEnabled`); `?cloud=1` forces it on per device. Cloud stores question IDs only; stats are derived from `attempts`. Everything must stay at $0.

## 2. Baseline (work from here)
```
cd backend-tests && npm install
node pwa.mjs                    # PWA manifest, icons, favicon snapshot: expect 22 passed (needs no install)
node watchdog.mjs               # expect 118 passed
node run.mjs                    # backend: expect 416 passed, 0 failed after the ops round (329 before it; 317 earlier, 315 before the 2026-12-14 email build; 309 before the 2026-12-12 email fixes, 305 before the 2026-12-11 email fixes, 294 before the quota follow-up, 253 before the quota round)
node quota.mjs                  # quota meter on a seeded 183,000-exam database (about 90 s): expect 49 passed, 0 failed after the ops round (44 before it, 37 before the quota follow-up)
node run-frontend.mjs           # front end, all parts: expect 843 passed, 0 failed after the ops round (761 before it; 757 after round N2, 672 after N1, 506 before it; 504 before the 2026-12-12 email fixes, 492 before the 2026-12-11 email fixes, 467 before the quota round)
node run-frontend.mjs pages     # only the pages/styles part: expect 332 passed (167 before N1); it took about 283 s in the N2 session, so run it in the background and poll (one call is limited to 300 s)
node run-frontend.mjs nav       # round N2 part: expect 85 passed, about 175 s
node run-frontend.mjs ops       # ops-round part: expect 82 passed, about 150 s
```
**Front-end tests are seven independent parts** (`part-ops` 82 added by the ops round; account is now 131, see section 30) (`backend-tests/fe/`): `harness.mjs` (shared setup) + `part-sync` 56, `part-import` 23, `part-account` 127, `part-admin` 134, `part-pages` 332 (after N1), `part-nav` 85 (round N2). `run-frontend.mjs` is a small runner: parts side by side on 4+ cores (`FE_PARALLEL=1/0` forces), one after another otherwise; one summary line per part; non-zero exit on any failure. Each part boots its own local site + D1 on its own ports (`FE_PORT`, `FE_GH_PORT`; runner uses 8789 + 10 per part) and creates what it needs, so any part runs alone and in any order (`node fe/part-pages.mjs`). After a page or style change run `pages`; run the rest only when sync, account or admin code changed (storage.js / sync.js / exam.js changes count: run all). `run.mjs` allows `TEST_JWKS` in `fe/harness.mjs` too.

Timing (this sandbox has ONE core, so parts cannot overlap here): sync 33 s, import 72 s, account 193 s (was 115 to 128 s: the verification blocks wait on 4 s polling and a 5 s focus guard), admin 85 to 195 s, pages 21-30 s; about 8 minutes in total, every part well under the 300 s single-command limit (run the whole thing in the background, see below).

Test traps learned:
- New 2026-11-29: the backend check "repo: TEST_JWKS appears only in auth.js and the test files" used to read every file, so a handoff that names the variable (this one, and `RECALL_HANDOFF_6.md` already) made it fail; it now skips `.md` files (`run.mjs`). On the repo as committed the backend baseline was 211 of 212 for that reason, not 212.
- New 2026-11-29: `fe/harness.mjs` clears every topic's `hidden` flag in the temp copy of `config/modules.json`. A topic waiting for approval in the real repo config made `part-admin` fail ("approval: Make visible is staged ...", the ongoing module showed "Waiting for approval"). Content added through the admin or by hand starts `hidden`, so this would have recurred.
- jsdom does not run `type="module"` scripts (the admin test extracts the inline module script and evals it); `/api/admin/summary` is cached 10 min (cache key `?v=2`, bump when the response shape changes); the suite uses the real `config/modules.json` with a tiny fixture `data/` (larynx = 6, pharynx = 4 questions): a test must never hard-code which module is ongoing, nor assume what other parts changed. The admin part hides `larynx` and edits `pharynx` in ITS OWN temp copy. Page tests read counts from the files in the temp site (`qCount`, `visTopics`) or from the exam they start (`ExamEngine.questions.length`), not from the repo's `data/`.
- Background processes: `(setsid nohup node ... > log 2>&1 &)` survives between tool calls; poll with `sleep N; grep -c "^PASS" log`. Plain foreground runs past 300 s are killed and leave `wrangler`/`workerd` running; kill by PID before the next run (`ps aux | grep -E "wrangler|workerd"`, `kill -9`), otherwise the next run fails sync checks with `pending=5 status=auth`.
- A test block that threw used to end the run with NO summary line. Parts now report it as `FAIL suite stopped early -> <stack>`.
- The shell is `sh`/mawk: no `time`, no `systime()` in awk. `pkill -f <name>` inside the same shell command kills the shell. jsdom reads the middle dot as two characters (match `·` with `\S{1,2}`). A page test that calls `App.navigate(...)` right after `.dashboard` first appears can lose a race with the app's own start-up render; wait about 1.5 s after load first. `npm install` creates `backend-tests/package-lock.json`; do not ship it.
- New 2026-12-04: after the email verification round `email_verified` is checked by the server, so EVERY token helper must send `email_verified: true` by default: `run.mjs` `token(uid, {emailVerified})` (false, null = claim absent, 'true' = wrong type) and `fe/harness.mjs` `token(uid, authAge, emailVerified)`. The fake provider has `dev.signIn(uid, email, providerId, emailVerified = true)`, `currentUser`, `sendVerification`, `refreshVerified`, plus `dev.linkOpened` (the person clicked the link), `dev.claimVerified` (what the current token says: can lag behind the account) and `dev.net.throttleVerify`. A signed-in object WITHOUT an `emailVerified` field counts as verified (`part-admin` relies on it). Baseline runs and edits must not share a folder: the parts copy the repo when they start, so edit in a second copy while a baseline runs.
- New 2026-12-04: a background run can die without a summary line (the first baseline of this round ended inside the account part, cause unknown [Guessing: sandbox]); always look for the `ok ... passed` summary, never assume, and re-run that part.
- New: jsdom has both copies of a twice-drawn block (rail + phone: Stats list, Continue card); tests must use `querySelector` on a class, not ids. Test sandbox answers: use `ExamEngine.answer/goTo` + `App._submitExam()` in one `eval` instead of clicking.
- Headless Chromium works (Playwright for Python, `/opt/pw-browsers`; serve the repo with `python3 -m http.server`; no internet, so fonts and Firebase requests fail harmlessly). Measure layout and take screenshots there; the repo tests cannot see layout. Switch dark mode with `localStorage.dqb_theme`. Drive the app with `App.navigate(...)`; seed the Incorrect list by fetching real `data/**.json` questions into `localStorage.dqb_incorrect`.

## 3. Done and confirmed by the owner on a real phone
Phases 0-4, 4+, 4++ (account window, delete account, reset, loading cover, `_headers`), key restriction, Google popup, email enumeration protection. Interface v5 and v5.1. v5.2: the owner changed the phone dashboard count badges himself to blue `--quick-badge` #2a5298 with a white number in both themes (commit `06cc954`).

## 4. State of the work (updated 2026-11-19)
Account name update, Admin dashboard (Overview / Content / Students / Retention / System, question editor via GitHub API, visibility and Ongoing switches) are live and in use (see BACKEND_GUIDE). The ongoing module was ENDO_REPRO.

### Interface v6 (committed by the owner; pages rebuilt)
Topic page, full-exam start, results, Incorrect, Saved rebuilt (`.launch`, `.scope-list`, `.rv` rows, `.res-*`). Results: three-arc ring, stats, "vs previous attempt", By topic (weakest first), filter chips, Save per row. Incorrect/Saved: one renderer (`UI._reviewPage`) and one binder (`App._bindReviewList`), sort newest/oldest/by topic. Blurred topic badge in multi-topic exams (`UI.topicVeil`, `App._revealTopic`). Last-attempt record `dqb_last_results`. Retry incorrect = practice run (`config.retryOf`, history entry `retry:true`). `ExamEngine.submit` adds `id` to `perQuestion` and `results.previous`.

### Interface v7 + v8 (2026-11-19, two rounds; zips `recall-v7-update.zip`, `recall-v8-update.zip`; details in BACKEND_GUIDE 5e)
- **Results card:** retry buttons inside the card (Retry incorrect wide primary with count badge, Retry exam compact secondary, divider), no Dashboard button, no confetti, "Excellent" at 100%, mobile stats strip (4 across, 2x2 / stacked buttons under ~280 px of card content), rows list every choice.
- **Retry incorrect of ONE topic merges** into that topic's last-attempt record and shows the whole topic's updated results (reversal of the v6 decision that practice runs do not touch progress). Still a practice run in history.
- **Topic page:** Stats list (View last attempt, Incorrect, Saved, Last score; all rows equal height), exam card (count, professor badge top right, no description, divider, Start exam / Start a new attempt / Retry exam + Retry incorrect with count badge), **Continue card** = the dashboard's resume card with an arrow instead of the X, progress bar, module-card hover lift; own per-topic record `dqb_topic_exams` (separate from the dashboard slot); above the Stats list from 768 px, under the exam card on phones; no abandon button ("Start a new attempt" asks, then discards).
- **Full-exam start pages (subject / module):** the same Stats list and exam card (tighter, no description), plus a topic picker with check marks, **all ticked** (a module exam lists subjects that open to their topics); unticked topics are left out (`picks`, `config.partial`). After an attempt: Retry exam + Retry incorrect(n).
- **Attempts list:** "View last attempt" on full-exam pages and the custom exam page opens a list of every stored attempt (score, date, tag All/Some topics or custom title, topics covered); a row opens that attempt's results ("Attempt"). Topic pages open the single record directly.
- **Refresh mid-exam keeps all progress** (`App._resumeRoute`, exams saved at start).
- **Incorrect page:** custom drop-down menus (popover desktop, bottom sheet phone, `UI.enhanceSelect`), "Start a custom exam" (main page) -> custom exam page (accordion modules > subjects > topics, **nothing ticked until the student ticks it**), "Master incorrect Qs exam" (topic/subject/module pages). A correct answer does NOT remove a question from Incorrect.
- Small fixes: dashboard resume hover = the rail row hover (`--primary-50`); breadcrumb icons vertically centred; blurred badge text "Reveal topic", centred; subject page note line removed on phones too.
- **Decisions made without asking (easy to revert, the owner has not answered them):** one ticked topic in a custom exam = normal topic retry (merges into that topic); with 0 incorrect, Retry exam becomes the primary button; dashboard X also drops that topic's Continue record; "Start a new attempt" confirms before discarding; the Continue card keeps a thin progress bar (the dashboard card has none); custom exam page shows a single "View last attempt" row under its card (no rail); a full exam with topics unticked is stored under the same scope as the full exam, so "vs previous attempt" can compare different topic sets; Retry incorrect on a full-exam page is a mixed practice run (own results page, not merged); the Exam label above the card is hidden on phones; the revealed-topic state of the badge is not kept across a refresh.
- Earlier v6 decisions still standing: badge does not toggle closed; explanation topic line kept; results/review pages keep a centred 56.25 rem column; Analytics-style record on the full-exam page kept (now the attempts list); Incorrect/Saved default order newest first; "Retry incorrect" excludes skipped; sort order not remembered.

### v10 (2026-11-20): exam types, staged admin edits, mixed-run sync (zip `recall-v10-update.zip`; details in BACKEND_GUIDE 5f)
- **Exam types:** module page order is Final, End Module, TBL Exam (`tbl_exam`), Lecture Questions (`lecture_questions`); they behave exactly like the first two. **Last Year** (`final_exam_last_year`, `end_module_last_year`, `variantOf` in `examTypes`) are not sections: one extra button under "Start Full ..." in the same design, only when the variant has a visible question. Hidden until approved = topic `hidden` flag (new topics start hidden). **Last Year is ONE exam per module (corrected 2026-11-21):** no subjects or topics; stored as topic `exam` under the pseudo-subject `exam` (`data/<MODULE>/<type>/exam/exam.json`); the admin adds it with one button, and the student button opens that exam's page. Old-style topics under a Last Year type (e.g. `xgdf`) are listed in the admin as \"Old topics (not used any more)\" for removal.
- **Admin edits are staged** (`admin.html`): all changes go to a draft in `localStorage` (`rc_admin_draft_v1`, per account, survives refresh, shared across tabs); a bottom bar on every tab (Unsaved changes: Review / Discard / Save, modelled on Shopify admin's contextual save bar); Save posts the bundle to the new `POST /api/admin/commit` = ONE commit (Git Data API), all-or-nothing, conflict-checked per question (`base`), retried once if `main` moved; `beforeunload` warning; sign-out asks. Question removal is no longer confirmed (struck through with Undo); hiding a module is no longer confirmed (reversible until saved). `/api/admin/config` and `/api/admin/question` still exist and are tested but the dashboard no longer calls them. Shared logic moved to `functions/_lib/adminops.js`.
- **Cloud sync:** nothing needed for the new types (ids pass `ID_RE`). Backlog 6.1d done: mixed runs upload as module/exam type `mixed`, scope `custom`, per-question keys from `_module/_examType`; partial full exams get scope `<scope>_partial`. No D1 change.
- **v10.1 (2026-11-21):** topics can be removed in the admin (config entry + data file in the same commit); a topic may be emptied; each exam type of a module has an editable Redline Data link (`set_redline`); the admin re-reads GitHub every 15 s, shows \"File missing\" for topics whose file was deleted there, and drops stale draft changes. Config shipped in v10 is NOT replaced in v10.1.
- **v10.2 (2026-11-21):** admin UI fixes after a phone screenshot in dark mode: the Redline Data link is now the first row inside each exam type's list (not a separate card), with the console's own `rc-link` buttons; `console.css` re-declares `--accent-text` brighter in dark mode so titles, subject names and links are readable. README now has an Exam Types section, the new folder layout, Redline/admin notes and the admin UI rules. Test note: in one full parallel run the account part failed at its seed step and passed alone straight after (timing under load); backend 212, front end 368 otherwise green.
- **Not verified:** the save bar and the Last Year button were only checked in jsdom (DOM, state, behaviour), not rendered in a real browser/phone, in light and dark. The real Git Data API was not called (the tests use a fake GitHub): the first real Save needs `GITHUB_TOKEN` with write access to contents (the same token the old endpoints used).

### Planning round 2026-11-28 (a planning chat; NO code or repo changes were made)
- **Repo state seen:** `main` at `2673767` (2026-11-23), 328 commits, in sync with origin. Commits since v10.2 are mostly admin question saves and new content (physiology formative assessments, a TBL histology topic) plus small edits in `functions/_lib/adminops.js`, `functions/_lib/github.js`, `functions/api/admin/commit.js`, `functions/api/admin/config.js`: run `git log -- functions/` against v10.2 before touching those. `data/` holds 44 files, 896 questions, about 81 KB gzipped, in four modules (CPM, GIT, CNS, ENDO_REPRO) and four exam types.
- **Decided with the owner:**
  1. **Email verification** with Firebase's DEFAULT sender. Unverified email/password users study locally as guests, see a banner in the Account tab and a popup after every sign-in with Resend, and cannot sync. Google sign-in stays the primary button (already is); Google accounts arrive verified. An unverified user may delete their account and that does NOT erase local progress. Full spec: section 10.
  2. **Domain `recall.qd.je`** (DigitalPlat FreeDomain) is an OPTIONAL later upgrade for email sending and the free Cloudflare rate-limit rule; switching sender later needs no code. The project Gmail is reply-to and support email only (cannot be the From address).
  3. **Cross-device resume, minimal:** save only when the student leaves (tab hidden, page leave, leaving the exam), one `sessions(uid, key, updated_at, payload)` row per topic key, summary in the pull, full payload fetched on tap. Not aggressive sync.
  4. **Last-attempt sync:** add a correctness character per question plus a meta block (title, topics, partial, retry flags) into the existing `attempts.review` JSON (no ALTER); the pull returns summaries, reviews load lazily. Merged topic retry: derive latest outcome per question from the topic's attempts (confirm against the real progress model first).
  5. **Pilot reinstated** as a staged rollout (one cohort via `?cloud=1`, about a week), then announce in waves. Service worker and CSP move after the pilot, outside exam weeks.
- **Facts confirmed this round:** Firebase Spark limits: 150 password-reset emails/day, 1,000 verification emails/day, 100 new accounts/hour per IP (shared campus Wi-Fi counts as one IP). Firebase's default sender has a history of spam or quarantine, worst for Microsoft 365 organization mailboxes; no Gmail-specific complaints were found (inference only). ZNU students use both university email and Gmail, probably mostly Gmail.
- **Not built, not tested:** everything above is design. The only code read was `sync.js`, `auth.js`, `_middleware.js`, `db/schema.sql`.

### Case questions round (2026-11-29; details in BACKEND_GUIDE 5g)
- **New topic:** ENDO_REPRO > Lecture Questions > Physiology > `adrenal_gland_disorders` (45 questions: 25 MCQs + 5 cases of 4), Dr. Eman Abdelraouf, added with `"hidden": true` (waits for approval in the admin; already on `main` since `ab6c697`, together with the first version of the case card). Content came from the owner's text file and answer-key photo.
- **Case logic (no schema change):** a case question keeps the case inside its `question` text (`Case N: Title` / case lines / blank line / `Question N: ...`); README "Case-based questions" has the format. Exam page: one case card above the question, open on the first question of a case, folded on the next ones, opened and closed with the review rows' own reveal (shared CSS rules). Review rows (results, Incorrect, Saved): only the question in the row (`Case N ·` before the meta), the case card first inside the opened row. Search matches case text. Code: `UI.examCaseSplit`, `UI.examCaseCard`, `UI.rvRow`, `App._bindExamEvents`.
- **Why not a `case` field:** attempts, Incorrect/Saved, sync, `validate.js` and the admin editor copy fixed question fields; a new field would be dropped there.
- **Decisions made without asking (easy to revert):** the card is not collapsible inside a review row; collapsed review rows show `Case N` plus the question only (the case title is in the opened card); the global search result reads `Case N: question`; an admin edit of a case question must keep the format or the question shows as plain text; the topic icon field is left out (the repo has none any more).
- **Tests:** 14 new checks at the end of `fe/part-pages.mjs`; one existing check (`v6 review rows: closed body is not focusable ...`) now accepts the shared selector. Not rendered by the repo tests: the animation itself and the dark theme (checked in headless Chromium by hand).

### Planning round 2026-12-01 (a planning chat; NO code or repo changes were made)
- **Repo seen:** `main` at `854a2e6` (an admin save on top of `ecf895e` and `b6e2fe2`).
- **Owner's question: is resume-card sync on the sub-subject pages accounted for?** Partly. The sessions table keyed per topic covers it in data terms, but the UI wiring was never written down. Findings and the required wiring are in section 13 and plan section 7: topic-level exams show their card only on the sub-subject page (`dqb_topic_exams`, `UI.topicResume`); every other exam type has only the single `dqb_current_exam` slot shown as the dashboard banner.
- **Owner's report:** browsing feels clunky; Back after pressing the header goes "back" without a page change; every URL is `#module`, `#subject` and so on; pasted links open the dashboard. Root cause: the URL carries only the page name, parameters live in `history.state` and `dqb_last_page`, and `navigate()` always pushes a history entry. Fifteen findings (R1 to R15) and a fix plan (rounds N1 and N2) are in section 13 and plan section 18.
- **Owner decisions:** do BOTH N1 and N2, as polished as possible (students are stressed on exam nights); empty-hash cold start opens the dashboard and the URL style `#/m/<module>/<examType>/<subject>/<topic>` stand as accepted defaults; leaving an exam with Back shows a toast and no confirmation dialog (confirmed); a precautions list and a phone test checklist were added and must stay (section 13).
- **Owner's question: rate limiting and sanitizing input (login, search)?** Rate limiting is covered in part (plan section 12 plus the existing per-account limits); server-side validation is strong; browser-side escaping had gaps (the search no-results message inserts the typed query raw). Review and a small input-hardening round are in section 15.
- **Owner rule: free quotas only; optimise everything so usage is not burned and the system cannot go down.** Standing rules and two real risks are in section 16 (every pull scans all of a student's attempts; the admin summary scans the whole attempts table).
- **Owner decisions on ops tools:** (all five defaults accepted; also wants to be notified of bad or corrupt settings or JSON, see the watchdog layers in section 17) high-load mode, a dashboard notice that replaces the heading and subtitle (no banner), a full maintenance mode with admin access, and a usage card; NO admin data export. Design in section 17.
- **URL sharing and privacy rules were added (owner requirement):** nothing personal in any URL, a copied link gives no access to the sender's account or data, and a link copied during an exam opens that exam's parent page (the sub-subject page for a topic exam) instead of the exam. See section 13, URL rules.
- **Nothing here was built or tested.** The router findings come from code reading (`app.js`, `layers.js`, `ui.js`, `storage.js`, `admin.html`), not from running the app on a phone.

### Email verification round (2026-12-04; BUILT, details in section 19 and BACKEND_GUIDE 5h)
- Unverified email/password accounts study as guests (no sync, no `/api` calls); the server refuses unverified tokens before any database use; verify view, pop-up (once per session, never over an exam), reduced Account view, resend cooldown, polling, unverified sign-out and delete keep local progress. Tests: backend 228, front end 467. Not run: real Firebase emails, real phones.

## 5. Pending owner actions
0. **New 2026-12-04, email verification (upload list in section 10, round log in section 19):** upload the files, then in the Firebase console (Authentication, Templates) set sender name Recall, reply-to the project Gmail, a short subject and an Arabic and English body for the verification and password-reset templates; run the baseline email test (section 10); then check on a real phone, light and dark: sign up with a plus-alias Gmail, see the verify view, open the link (also in WhatsApp's in-app browser), confirm the app notices by itself, sign out and delete an unverified account and confirm local progress stays. Existing accounts (yours and testers) verify once: signing in shows the verify view.
1. Upload the latest zip contents (same paths; v10 changes `admin.html`, `config/modules.json`, `assets/js/ui.js`, `assets/js/sync.js`, `assets/css/styles.css`, `assets/css/console.css`, `functions/api/admin/*`, `functions/_lib/*`, the docs and the tests). Check the zip's `config/modules.json` against GitHub first if topics were added meanwhile: the zip's file has the four exam types and the new empty lists, but it is YOUR current config with those additions, so merge by hand if it differs. `git fetch` and compare first if commits were made in between. Do not ship `backend-tests/package-lock.json`. Nothing to run in D1/Cloudflare.
2. v10 on the live site: open the admin dashboard, make two edits on different tabs, check the bar, refresh (edits stay), Save (ONE commit on GitHub), then add a TBL topic with a question, approve it, and look at the module page as a student; add a Last Year topic and check the button under Start Full Final Exam. Then on a real phone: save bar position above the bottom navigation, light and dark.
3. Look at it on a real phone (v7/v8 items): results card (strip, buttons, Excellent), topic page (Continue card, Stats, buttons), full-exam start pages (ticking, module accordion), attempts list, refresh in the middle of an exam, Retry incorrect -> whole-topic results, Incorrect page menus (sheet), custom exam page, Master exam, the blurred badge, dark theme.
4. Open from before: global fix for the dark-mode breadcrumb links (`.breadcrumb__link { color: var(--primary) }` is dark navy on dark; affects every page; not touched); confirm on the live site that Students, a question-editor save and an Ongoing switch all work.

5. New 2026-11-28 (owner, no code): run the baseline email test and edit the Firebase email templates (details in section 10); optionally put `recall.qd.je` on a free Cloudflare zone; read the DigitalPlat FAQ for renewal terms.

## 6. What comes next (in this order)
**Revised order (2026-11-28; supersedes the numbering below where they differ):** (1) housekeeping from section 5 (v10 files on `main`, first real admin Save, phone checks); (2) email verification, spec in section 10 (BUILT 2026-12-04, section 19; waits for the owner's upload and phone check); (3) NEW 2026-12-01: quota optimisation round (section 16; before the staged pilot and before any new sync feature), then the ops round (section 17: high-load mode, dashboard notice, maintenance mode, usage card), then the watchdog round (section 17: validation script, GitHub Actions checks, failure emails), then the small input-hardening round (section 15), then routing and URL fix, round N1 (section 13; independent of email verification; touches `app.js`, `ui.js`, `storage.js`, `index.html`, and in `sync.js` only two `App.navigate` calls), then round N2 (polish) after N1 is confirmed on phones; neither during an exam week; (4) last-attempt sync (6.1b, 6.1c re-scoped, rich `review` JSON; uses the `/results` and `/attempts` routes (parent URL plus a suffix)); (5) minimal resume (replaces 6.1a, `sessions` table, with the card wiring in section 13); (6) hardening: rate-limit rule, privacy notice, D1 recovery check (the admin export was dropped), quota alert emails, tested kill switch (now the maintenance mode); (7) staged pilot; (8) announce in waves; (9) service worker and CSP after the pilot. Re-scope notes for the items below: 6.1a is replaced by the minimal resume (plan section 7); 6.1b and 6.1c follow plan section 8; item 2 gains the `recall.qd.je` zone option; item 3 is deferred until after the pilot; item 4 now includes a staged pilot and announcing in waves.

1. **Phase 5 remainder (cloud-sync backlog from the v7/v8 rounds):**
   a. Cross-device Resume per topic: local record is a map `resultsKey -> {config, questions, state}` (`dqb_topic_exams`) plus the single dashboard slot; `/api/session` holds one session, so extend it to one per topic key (or a map) and keep the dashboard card = most recent. Questions can be rebuilt from data files by id to keep the payload small (admin edits mid-exam must not shift answers).
   b. Last-attempt records and the attempts list: local (`dqb_last_results`, newest 40 / 1.5 MB; topic = one record, full exams and custom exams = every attempt under `key#<completedAt>`). The server already keeps `attempts.review = {keys, answers}` for exams up to 300 questions; the list and View last attempt could rebuild rows from it. Needs `id`, `_subject`, `_subSubject` per question (present in `perQuestion`) and, for the overview chips, topic labels (from the data files / config).
   c. Merged retry results: a topic retry merges into the stored record and rewrites the topic progress; the practice run still uploads as its own attempt (`retry: true`). Decide server-side: apply the same merge to the topic's last attempt (update `attempts.review`) or rebuild "latest outcome per question" from all attempts of the topic. The topic's Last score now equals the merged score, so progress sync (`progress` rows, `rev`) must carry it.
   d. **DONE in v10 (see above).** Was: mixed runs are not uploaded: custom exams and multi-topic Master exams use `scope:'custom'`, `mixed:true`, `module`/`examType` empty when they differ; `sync.js` skips them (`ID_RE`). Server needs a mixed-attempt shape: per-question `module|examType|subject|subSubject|id` keys in `review` (the client already puts `_module/_examType` in `perQuestion`), `validate.js` and the admin stats (item stats, retention) to attribute questions per module, not per attempt. Partial full exams (`config.partial`) upload as normal subject/examtype attempts: add the flag or the topic list to the attempt so stats and "previous attempt" do not mix them with full ones.
   e. The Incorrect list already syncs; a mastered/removed question must disappear from the custom exam page on the other device (built from the list at open time).
   f. Not synced and not planned: custom exam tick state, picker ticks, sort order, open/closed accordions, revealed badge state.
2. Rate limiting decision before announcing. Free Cloudflare rate-limit rules need a zone (a domain the owner controls); `*.pages.dev` is not one. The Workers rate-limit binding is probably not available to Pages Functions (unconfirmed). In-code limiting cannot protect the daily request cap. Options: accept the risk now (worst case: sync pauses until 00:00 UTC), or get a free domain/subdomain later and add a WAF rule (about 100 requests per 10 s per IP on `/api/`). The owner wants it free.
3. Phase 3b: service worker (offline app shell, must have a kill switch) + full Content-Security-Policy (must allow Firebase and the Google popup exactly; test on a phone). The admin editor and GitHub links must keep working under the CSP.
4. Announce to the whole college. [Revised 2026-11-28: the pilot is NOT skipped; run a staged pilot first, then announce in waves because of the per-IP and email caps in section 7.]

## 7. Known risks and facts
- Unmeasured load; the tightest free limit is probably D1 writes (100k/day). The 60 exam uploads/hour/account limit exists. Practice runs (Retry incorrect, custom, Master) upload as attempts when they are single-module, which adds a little write load.
- `last_seen` is throttled to one write per 10 min and updates on any signed-in load, so it overstates "studying"; the dashboard uses attempts instead.
- Item stats come from `attempts.review` (stored only for exams up to 300 questions; imported guest exams excluded). Data is client-submitted, so treat it as approximate. Partial practice runs also land in `attempts`.
- The hour-of-day heat strip uses today's Cairo offset; it can be an hour off across daylight-saving changes.
- Hiding is display-level only: `data/**.json` and `config/modules.json` stay public URLs. `backend-tests/` and `db/schema.sql` are public on the live site (no secrets).
- A refresh ON the results page still goes to the dashboard (the in-memory result is not stored; only "View last attempt" / the attempts list survive).
- The results page for a long exam is still a long list (89 questions = about 7,500 px on a phone, collapsed rows); the chips and By topic are the navigation aids.
- CSS lessons: two rules of equal specificity are decided by file order (give variants two classes or move them below the base); a button that reuses `.icon-btn` inherits its backdrop blur and press-scale. Padding on a clipped grid item leaves a sliver when collapsed (put padding on an inner wrapper, see `.rv__pad`); a `display` rule beats the `hidden` attribute (add `[hidden]{display:none}`); rows hidden by a filter break `border-top` dividers (`UI.tidyList`). New: `@container` thresholds may be px (rem-only rule has this exception); inline `<span>`s in a flex row drop the space between them (use `gap` or `white-space: pre`); a `position: fixed` sheet must not sit inside an ancestor with transform/backdrop-filter (checked for `.csel`); the Incorrect-page `.select` rules are now dead for those three menus (the native select is hidden).

- New 2026-11-28: Firebase Spark caps verification emails at 1,000/day, password resets at 150/day and new accounts at 100/hour per IP; an announcement-day spike can hit all three. The default sender may land in spam (worst for Microsoft 365 mailboxes).
- New: the Cloudflare rate-limit rule would protect only the custom domain; `recall-med.pages.dev` serves the same API and requests rejected in code still count against the 100k/day cap.
- New: `GITHUB_TOKEN` is a repo-write secret and any admin account is effectively repo write; use a fine-grained token limited to this one repo. The Students tab shows emails and names to admins, so a privacy notice is needed.
- New: `DigitalPlat` free-domain renewal and suspension terms are unconfirmed; keep `pages.dev` working as the fallback.

- New 2026-12-01: navigation is a leftover from the front-end-only era (section 13): the URL does not identify the page, history entries are added on every click and on every cold load, redirects can create a Back trap, a slow page render can overwrite a newer page, and `dqb_last_page` conflicts with resume cards and cloud sync. Do not build deep links, share links or sync-aware routes on top of the current router.
- New: ids in URLs (module, exam type, subject and topic folder names) must stay stable once links are shared; renaming one breaks old links, and it already breaks sync keys.
- New: router work is risky on exam nights; follow the precautions list in section 13 (separate rounds, morning deploys, rollback, phone checklist).

- New 2026-12-01: browser-side escaping gaps (section 15, S1 to S8): the search no-results text is inserted raw into `innerHTML`, no per-IP request limit exists, the Firebase web API key is not known to be restricted, and there is no CSP yet. The router will add a new untrusted input (the URL); follow rule 4 of section 15.

- New 2026-12-01: quota risks (section 16): reads per pull grow with every attempt saved (possible database outage late in the semester), the admin summary scans the full attempts table (an uncached refresh costs about one thirteenth of a day's read cap at 60,000 attempts [Guessing]), and index rows were missing from the write estimates. Follow the standing quota rules in every round.

## 8. How to work with this owner

**Motion rule (owner, 2026-12-15; guidance for future work):** add animation where it explains a change (opening, closing, switching content, confirming an action), and nowhere as decoration. Keep it elegant and professional like the rest of the app: short (about 150 to 400 ms), soft easing, fades, blur and small movement; no bounce, overshoot or anything cartoonish. Match the existing animations first. Wanting an elegant animation is not overruled by 'minimal motion'. The existing `prefers-reduced-motion` CSS stays as it is; do not remove or change it unless the owner asks.
- Dense and structured answers; headings and bullets; direct corrections with reasoning; label facts vs inference ([Certain] / [Likely] / [Guessing]); the uncomfortable truth first. No "Great question"-style openers.
- Read the code before suggesting; clone first. Deliver only new/changed files (a small zip with folder paths preserved) and say exactly where each goes and what to run in D1/Cloudflare first. Never a full-project zip. Before packaging, `git fetch` and compare against `origin/main`: the owner commits between rounds, and the dashboard itself commits question edits.
- **Update `README.md`, `BACKEND_GUIDE.md` and the tests in every round that changes behaviour**, not only the code. Run the suites (front end in parts, see section 2) before delivering and report the counts honestly; never claim a pass that did not finish.
- Interface rules (README "Interface Standards"): no emoji, rem not px, dvh not vh, dark mode always working, no `ad-` class names (ad blockers), shape-following press tint, minimal motion, phone and desktop layouts may differ. Keep file changes minimally scoped; own any visual regression; do not change UI inconsistencies he did not mention (ask first).
- **When editing pages, if there is potential for a useful new feature, ASK before building it.** Ask before ambiguous UI decisions; otherwise state the default chosen in one line. The owner overrules defaults quickly and precisely (in the v8 round he reversed two of them: custom exam starts unticked; the Continue card moves and loses its X), so keep such choices easy to revert.
- **The handoff must be built on the previous one**: keep every section, update it, never replace it with a summary (he complained when sections were missing).
- He cares about test speed: keep suites divisible and fast; prefer a part that runs in seconds for the area being changed.
- Order matters when SQL is involved: owner runs the D1 `ALTER TABLE` first, then uploads code.
- New 2026-11-28: tag claims [Certain] / [Likely] / [Guessing]; free-tier limits change, so re-check them before relying on them. The owner has a Gmail account named after the project: use plus-aliases (name+t1@gmail.com) to make test accounts. In planning chats do not build until told to. Budget stays $0, no card, and Firebase Firestore and Storage stay off.

- New 2026-12-01: owner priorities for every visible change are ease of use, practicality and a polished, elegant look that is easy on the eye (full list in section 18); URL sharing and privacy rules are in section 13.

## 9. Decisions log (planning round 2026-11-28)
| Topic | Decision | Reversible? |
| --- | --- | --- |
| Verification sender | Firebase default; template: sender name Recall, reply-to project Gmail, short subject, Arabic and English body | Yes, console setting |
| Unverified users | Study locally as guests; banner in Account tab; popup after every sign-in with Resend; no sync | Yes, client copy |
| Unverified delete | Allowed from the reduced Account view; removes only the Firebase sign-in; keeps local progress | Yes |
| Google sign-in | Stays the primary button (already) | n/a |
| Server rule | `email_verified !== true` gets `403 email_not_verified` on every route except `/api/health`, before any D1 write | Yes |
| `users.email_verified` column | Not added in the first round (token is the source); revisit for the Students tab | Yes |
| Domain | `recall.qd.je` optional later; baseline email test by the owner decides | Yes |
| Resume | Minimal, save on leave only, `sessions` table | Yes |
| Last attempts | Richer `review` JSON, lazy review fetch | Yes |
| Pilot | Reinstated, staged; announce in waves | Yes |
| Service worker | After the pilot | Yes |
| Ops tools | Build high-load mode, a notice that replaces the dashboard heading and subtitle, a full maintenance mode (static gate plus a D1 server flag, admins exempt) and a usage card; NO admin data export. Details in section 17; five defaults confirmed 2026-12-01, plus notifications for bad config (watchdog round) | Yes |
| Routing | Do both rounds, N1 then N2, polished. URL is the single source of truth: table-driven router, `#/m/<module>/<examType>/<subject>/<topic>`, replace on same page and on redirects, real `<a href>` links, title per page, stale-render guard, `dqb_last_page` removed. Empty-hash cold start opens the dashboard. Leaving an exam by Back shows a toast, no confirmation (confirmed by the owner 2026-12-01) | Yes |
| Resume cards | Topic stubs merged into `dqb_topic_exams`, payload fetched on tap, `current` row for non-topic exams (proposed default) | Yes |

## 10. Build spec: email verification (BUILT 2026-12-04, see section 19; the spec is kept as it was written)
**Goal:** prove address ownership; fixes typos, reset reliability and email squatting. It does not stop abuse (throwaway inboxes pass).

**Server (small):**
- `functions/api/_middleware.js`: after `verifyClaims`, if `claims.email_verified !== true` throw `HttpError(403, 'email_not_verified', ...)`. Keep `/api/health` public. This covers admin routes too and runs before `touchUser`, so unverified sign-ups create no D1 rows and use no write quota.
- No D1 change in this round, so nothing to run in D1 first.
- Tests: in `backend-tests/run.mjs` the token helper (near line 35, `SignJWT({ auth_time, email })`) must default to `email_verified: true` or every existing test gets 403; add an `emailVerified` option. New checks: false gets 403 on state, sync, session, profile, reset, account and admin summary; health stays 200; no `users` row is created for an unverified token; Google-style verified tokens pass. Update the backend count in README, BACKEND_GUIDE and section 2.

**Client:**
- `assets/js/auth.js`: import `sendEmailVerification`; `describe()` adds `emailVerified: !!u.emailVerified`; provider gains `sendVerification()` and `refreshVerified()` (`await auth.currentUser.reload(); await auth.currentUser.getIdToken(true); return auth.currentUser.emailVerified`). `onAuthStateChanged` does NOT fire after `reload()`, so after `refreshVerified()` returns true, sync.js must call its auth handler again with `provider.currentUser()`.
- `assets/js/sync.js` (about 1,370 lines; `onAuth` near line 795, `doSignOut` near 855, `submitForm` near 1185, `doDeleteAccount` near 1220, `renderAccount` near 1055):
  - `onAuth(u)`: if `u.emailVerified === false` (strict) set `user`, mark unverified, render header, show the verify popup once per sign-in session, start polling, and RETURN without touching `S`, `S.uid`, local data or the guest snapshot. `tracking()` is `!!S.uid`, so the device stays in guest mode: no sync, no outbox. Only verified users go through the existing path.
  - On verification run the normal `onAuth` path: it snapshots the guest data, pulls, and the Phase 4 merge applies (empty new account gets the guest data automatically; an existing account is offered an import). Show a toast: email verified, cloud sync is on.
  - New view `verify-email` in the account window: explanation, spam-folder hint, Resend (60 s cooldown kept as a timestamp; handle `auth/too-many-requests`), an I have verified button, Sign out. It is also the popup (open the modal in that view); do not show it again in the same sign-in session.
  - Reduced Account view for unverified users: banner (verify your account to enable cloud sync), Resend, I have verified, Sign out, Delete account. No Cloud sync card, no Sync now, no Reset progress, no admin link.
  - `submitForm`: after email sign-up call `sendVerification()` (ignore a throttle error but show it) and switch to `verify-email` instead of closing with the Account created toast; an email sign-in by an unverified user goes to the same view. Google flow unchanged.
  - Polling: refresh the verified state on tab focus (`visibilitychange`), every 4 s while the verify view is open (stop after about 10 minutes), and from the button. The link often opens in another browser (for example WhatsApp's in-app browser).
  - `doSignOut`: for an unverified user skip the flush and, IMPORTANT, skip `wipeLocalData()` (today it wipes unconditionally and would delete the guest progress they have been studying with). Keep the pending name (it is tied to the email and only flushes for a matching verified account).
  - `doDeleteAccount` returns early when `!tracking()`: add an unverified path that re-authenticates with the password (`reauthEmail`), calls `provider.deleteAccount()`, does NOT call `/api/account` and does NOT wipe local data, clears the pending name for that email, closes the modal and shows: your account was deleted, your progress on this device was kept. The confirm view for unverified users says the same instead of the current "Progress saved on this device is removed too".
  - `handleSyncError`: add a branch for `403 email_not_verified` (status `unverified`, text: verify your email to enable cloud sync, no backoff retry); first try one `refreshVerified()` in case the claim was stale, then retry once.
- `assets/css/account.css`: banner style for light and dark (rem units, no emoji, no class names starting with `ad-`), keep dark mode working, minimal motion.
- Front-end tests: in `backend-tests/fe/harness.mjs` the fake provider (`dev.signIn(uid, email, providerId)`, near line 158) needs an `emailVerified` parameter (default true) plus `sendVerification` and `refreshVerified`; in `fe/part-account.mjs` add: banner and popup for an unverified user; `onAuth` leaves `S.uid` and local data untouched; sign-out as unverified keeps guest data; deleting an unverified account keeps local progress and makes no `/api/account` call; resend cooldown; verification transition runs the guest merge once; Google sign-in unaffected. Run `node run-frontend.mjs account` after account changes and the whole suite before delivering (account, sync and import parts all touch sync.js).
- Docs: README (email sign-up now needs verification, privacy line), BACKEND_GUIDE (new section for verification, and refresh outdated sections 9, 12, 13), this handoff for the next round.

**Owner actions (no code):** Firebase console, Authentication, Templates: for the verification and password-reset templates set sender name Recall, reply-to the project Gmail, a short subject, and an Arabic and English body (per-language editing [Likely]). Run the baseline email test: create accounts with two Gmail addresses (project Gmail plus-alias and a separate Gmail), an Outlook or Hotmail, a Yahoo and a ZNU address, press Forgot password on each, and note inbox or spam. Optional: put `recall.qd.je` on a free Cloudflare zone (same account as Pages), then try Firebase's custom email domain and re-run the test.

**Existing accounts:** [Likely] only the owner and testers exist; they verify once.

**Upload list when built:** `functions/api/_middleware.js`, `assets/js/auth.js`, `assets/js/sync.js`, `assets/css/account.css`, `backend-tests/run.mjs`, `backend-tests/fe/harness.mjs`, `backend-tests/fe/part-account.mjs` (and any other part that needs the new default), `README.md`, `BACKEND_GUIDE.md`. Do not ship `backend-tests/package-lock.json`. Do `git fetch` and compare against `origin/main` first.

**Traps:** all existing tests assume verified tokens; Google accounts must stay unaffected; Firebase throttles repeated verification emails; do not show the popup more than once per sign-in; the Phase 4 merge must run only after verification; check that no unverified code path calls any `/api` route except what 403 is expected for.

## 11. Starter prompt for the new chat
**Round prompts, in the recommended order:** 1 email verification (DONE 2026-12-04; its prompt stays below for reference), 2 quota optimisation (next), 3 ops, 4 watchdog, 5 input hardening, 6 routing N1 (then N2 after N1 is confirmed on phones), 7 last-attempt sync, 8 minimal resume. Each prompt is below; copy only one per chat and give that chat the two files. Do the owner's no-code actions in sections 5 and 10 in parallel.

"Continue Recall (recall-med/recall4). Read RECALL_HANDOFF_9.md and recall-updated-plan-v3.md first, then read BACKEND_GUIDE.md in the repo. Clone the repo, `git fetch`, run the baseline suites in the background (section 2) and report the real counts. Then implement ONLY the email verification spec in section 10: read the code first, ask before ambiguous UI decisions (state defaults in one line), update README, BACKEND_GUIDE and the tests, run the suites in parts, and deliver only new or changed files as a small zip with exact upload paths. Tag claims [Certain] / [Likely] / [Guessing]. Do not start resume, last-attempt sync or the service worker in this round. Follow the standing quota rules (section 16), the design and UX principles (section 18) and keep secrets out of the repo."

**Starter prompt for the routing round N1 (section 13), if it runs before or instead of the verification round:** "Continue Recall (recall-med/recall4). Read RECALL_HANDOFF_9.md and recall-updated-plan-v3.md first, then BACKEND_GUIDE.md. Clone the repo, `git fetch`, run the baseline suites in the background and report the real counts. Then implement ONLY round N1 of section 13 (routing and URLs, including the stale-render guard): read `app.js`, `layers.js`, `ui.js`, `storage.js` and `admin.html` first, keep every precaution in section 13, update README, BACKEND_GUIDE and the tests (including the `part-admin` checks that use `dqb_last_page` and `history.back()`), run the suites in parts, and deliver only new or changed files as a small zip with exact upload paths plus the phone checklist. Tag claims [Certain] / [Likely] / [Guessing]. Do not start round N2, resume, last-attempt sync or email verification in this round." Round N2 gets its own prompt after N1 is confirmed on phones: same files, implement only the N2 items.

**Starter prompt for the input-hardening round (section 15):** "Continue Recall (recall-med/recall4). Read RECALL_HANDOFF_9.md and recall-updated-plan-v3.md first, then BACKEND_GUIDE.md. Clone the repo, `git fetch`, run the baseline suites in the background and report the real counts. Then implement ONLY the input-hardening round of section 15: one shared `UI.esc`, escape the search query and inserted text, audit every `innerHTML` insertion of non-code text, add the tests listed, update README and BACKEND_GUIDE, run the suites in parts, and deliver only new or changed files as a small zip with exact upload paths. Do not start routing, email verification or any sync work in this round."

**Starter prompt for the quota optimisation round (section 16):** "Continue Recall (recall-med/recall4). Read RECALL_HANDOFF_9.md and recall-updated-plan-v3.md first, then BACKEND_GUIDE.md. Clone the repo, `git fetch`, run the baseline suites in the background and report the real counts. Then implement ONLY the quota optimisation round of section 16: conditional pull with `users.data_version`, stats without scanning, the admin summary cost fixes, the budget recount, the seeded-dataset quota-meter test and the new `sync-config.json` switches. Give me the SQL to run in D1 FIRST and then the upload list. Keep every standing quota rule, report the expected cost per student per day, update README and BACKEND_GUIDE, run the suites in parts, and deliver only new or changed files as a small zip with exact upload paths. Do not start routing, email verification, resume or last-attempt sync in this round."

**Starter prompt for the ops round (section 17):** "Continue Recall (recall-med/recall4). Read RECALL_HANDOFF_9.md and recall-updated-plan-v3.md first, then BACKEND_GUIDE.md. Clone the repo, `git fetch`, run the baseline suites in the background and report the real counts. Then implement ONLY the ops round of section 17: high-load mode, the dashboard notice that replaces the heading, the maintenance mode (static gate plus the `app_settings` server flag, admins exempt) and the usage card. Give me the SQL to run in D1 FIRST and the Cloudflare variables I must create, keep every standing quota rule, update README and BACKEND_GUIDE, add the tests listed, run the suites in parts, and deliver only new or changed files as a small zip with exact upload paths. Do not start routing, email verification, resume or last-attempt sync in this round."

**Starter prompt for the watchdog round (section 17, notifications):** "Continue Recall (recall-med/recall4). Read RECALL_HANDOFF_9.md and recall-updated-plan-v3.md first, then BACKEND_GUIDE.md. Clone the repo, `git fetch`, run the baseline suites in the background and report the real counts. Then implement ONLY the watchdog round of section 17: the dependency-free `scripts/validate-config.mjs` with a schema shared with the admin endpoint, the `.github/workflows/watchdog.yml` checks, tests, and a step-by-step list of the owner actions (Pages build command, GitHub secrets, email settings). Keep every standing quota rule and keep secrets out of the repo. Deliver only new or changed files as a small zip with exact upload paths."

**Starter prompt for round N2 (section 13), after N1 is confirmed on phones:** "Continue Recall (recall-med/recall4). Read RECALL_HANDOFF_9.md and recall-updated-plan-v3.md first, then BACKEND_GUIDE.md. Clone the repo, `git fetch`, run the baseline suites in the background and report the real counts. Then implement ONLY round N2 of section 13 (stack-aware Back, scroll restore, exam-paused toast, friendly failures, focus handling), keeping every precaution, the URL rules and the design principles (section 18). Update README, BACKEND_GUIDE and the tests, run the suites in parts, and deliver only new or changed files as a small zip with exact upload paths plus the phone checklist."

**Starter prompt for last-attempt sync (plan section 8):** "Continue Recall (recall-med/recall4). Read RECALL_HANDOFF_9.md and recall-updated-plan-v3.md first, then BACKEND_GUIDE.md. Clone the repo, `git fetch`, run the baseline suites in the background and report the real counts. Read `sync.js`, `storage.js` and the progress model first, then confirm with me the design for merged topic retry. Then implement ONLY last-attempt sync as in plan section 8 (richer `review` JSON with a correctness string and meta, summaries in the pull, lazy review fetch filtered by the token uid, `/results` and `/attempts` routes), obeying the standing quota rules, the URL rules and the design principles. Update README, BACKEND_GUIDE and the tests, run the suites in parts, and deliver only new or changed files as a small zip with exact upload paths."

**Starter prompt for minimal resume (plan section 7):** "Continue Recall (recall-med/recall4). Read RECALL_HANDOFF_9.md and recall-updated-plan-v3.md first, then BACKEND_GUIDE.md. Clone the repo, `git fetch`, run the baseline suites in the background and report the real counts. Then implement ONLY minimal cross-device resume as in plan section 7 including the card wiring (stubs merged into `dqb_topic_exams`, a `current` row for non-topic exams, lazy payload on tap, saves only when the student leaves). Give me the SQL for `sessions` as `WITHOUT ROWID` to run FIRST, obey the standing quota rules, the URL rules (no key in any URL) and the design principles, update README, BACKEND_GUIDE and the tests, run the suites in parts, and deliver only new or changed files as a small zip with exact upload paths."

## 12. Round log (2026-11-29, case questions)
- Built: the adrenal topic, the case card (exam page and review rows), tests, README and BACKEND_GUIDE 5g. Nothing else changed.
- Process lesson: this file is the rule book. It was given AFTER the first build, which is why the first version used a native details element (no reveal animation) and showed no case in review rows; both were corrected in the same round. Give this file at the start.
- Pending owner actions for this round: upload the changed files (same paths: `assets/js/ui.js`, `assets/js/app.js`, `assets/css/styles.css`, `README.md`, `BACKEND_GUIDE.md`, `backend-tests/run.mjs`, `backend-tests/fe/harness.mjs`, `backend-tests/fe/part-pages.mjs`, this handoff; delete `RECALL_HANDOFF_6.md` and any `RECALL_HANDOFF_7.md`); `git fetch` and compare first. `config/modules.json` and the adrenal data file were already pushed by the owner (commit `ab6c697`, identical to the tested ones, topic still hidden) and are not part of this upload; in the admin open the new topic and press Make visible; on a real phone look at a case question in the exam (open, folded, tap) and in the Incorrect page, light and dark.

## 13. Problem found 2026-12-01: navigation and URLs (legacy of the front-end-only era)
Planning only; nothing built. Owner decision 2026-12-01: do both rounds, as polished as possible. The same text is in plan section 18.

**Symptoms reported by the owner (2026-12-01):** pressing the header on the dashboard and then the browser Back button "goes back" although the page never changed; every page shows a URL like `https://recall-med.pages.dev/#module`, so there is no unique link for a module, subject or topic; pasting such a link opens the dashboard.

**Root cause [Certain, code reading at commit 854a2e6]:** the app was a front end with an in-memory page switch, and the browser history was bolted on afterwards. The URL does not describe the page; the page is described by data kept in three other places.

| # | Finding | Where |
| --- | --- | --- |
| R1 | `navigate()` always calls `history.pushState`, with no same-page check. Pressing the header (or any link to the page you are on) adds an identical history entry, so Back appears to do nothing or re-render the same page | `app.js` `navigate` (about line 133) |
| R2 | `init()` also uses `navigate()`, so every cold load pushes an extra entry on top of the browser's initial one. The first Back lands on a state-less entry and re-renders the dashboard, so exiting the app needs two presses | `app.js` `init` end, `popstate` handler |
| R3 | The URL is only `'#' + page`. Parameters (module, exam type, subject, topic) live in `history.state` and in `localStorage` (`dqb_last_page`). A copied URL has no parameters, and `init` ignores the hash anyway and restores the LAST page visited on that device (or the dashboard) | `app.js` `navigate`, `init` |
| R4 | Four sources of "where am I" with no authority: `App.currentPage/currentParams`, `history.state`, `location.hash`, `dqb_last_page` | `app.js`, `storage.js` |
| R5 | In-app Back buttons and breadcrumbs are forward navigations (`data-nav`), so they push entries. Going A, B, then the in-app "back" to A gives history A, B, A, and the browser Back button then returns to B | `ui.js` `breadcrumb`, `backBtn` |
| R6 | Redirects inside page renders (missing or hidden module, empty results, failed exam start) call `navigate()` and push. Back returns to the broken URL, which redirects again: a Back trap | `app.js` `_renderPage` |
| R7 | Brand link and breadcrumb links are `<a data-nav>` without `href`: not real links (no long-press copy, no open in new tab, not keyboard-focusable) | `index.html` line 74, `ui.js` line 43 |
| R8 | Exam routes carry their whole config in the route parameters (for a custom exam, a `picks` array of question keys). That is pushed into `history.state` and written to `localStorage` on every navigation. It cannot be put in a URL either | `app.js` `navigate('exam', ...)` |
| R9 | `document.title` is set once at start, so every history entry and tab has the same title | `app.js` `init` |
| R10 | The just-finished results page depends on `App.lastResults` in memory; reload or Back into it falls to the dashboard. Deep links to results need a key-based route (ties to last-attempt sync, plan section 8) | `app.js` `results` case |
| R11 | `RecallLayers` (account window, confirmations) pushes its own history entries with the same URL and merges `layer` into `history.state`. Any router change must keep those entries working | `layers.js` |
| R12 | `data-params='${JSON.stringify(...)}'` in HTML attributes breaks on a value with an apostrophe (low risk: ids are slug-like) [Likely] | `ui.js` |
| R13 | The admin page already has a healthier router (`#/section/...`, `hashchange`, `parseRoute`). Two conventions exist | `admin.html` line 364 |
| R14 | Scroll position is reset by `window.scrollTo(0,0)` on every render, including Back/Forward, so going Back never returns to where you were | `app.js` lines 640 to 649 |
| R15 | `_renderPage` awaits counts or question files (8 awaits) and then calls `UI.setContent`; there is no check that the person is still on that page. [Certain: no guard found] [Likely, on slow networks or first visits] a slow render of page A overwrites page B after quick taps, which feels like the app fighting you | `app.js` `_renderPage` |

**Other leftovers from the front-end-only era that do not fit the current logic:** `dqb_last_page` itself (a device-local "continue where you left off" that now conflicts with the resume cards and with cloud sync, and is written on every navigation); `App.lastResults` memory-only results; one global `dqb_current_exam` slot beside the per-topic store (see the resume notes in plan section 7).

### Fix plan (app.js, ui.js, storage.js, index.html, tests; no server or D1 change)

**Phase N1: make the URL the single source of truth (fixes R1 to R9).**
1. One table-driven router in `app.js`: for each page a pattern, a `build(params)` and a `parse(match)`. Proposed hash format, in the same `#/...` style the admin page uses:

| Page | URL |
| --- | --- |
| dashboard | `#/` |
| module | `#/m/CNS` |
| subject | `#/m/CNS/lecture_questions/anatomy` |
| sub-subject (topic) | `#/m/CNS/lecture_questions/anatomy/skull` |
| wide exam start | `#/m/CNS/lecture_questions/start?scope=examtype` or `.../anatomy/start?scope=subject` |
| exam (any kind) | the parent page's URL plus `/exam` (topic exam: `#/m/CNS/lecture_questions/anatomy/skull/exam`); no config in the URL, never starts anything; see the URL rules below |
| attempts list | parent URL plus `/attempts` |
| results | parent URL plus `/results` (latest result for that scope); no URL for a specific older attempt |
| parents of non-topic exams | subject-wide `.../<subject>/start?scope=subject`; exam-type-wide `.../<examType>/start?scope=examtype`; custom `#/custom`; retry-incorrect and mixed `#/incorrect` (scoped form `#/incorrect/m/...`); unknown: dashboard |
| incorrect, saved | `#/incorrect`, `#/incorrect/m/CNS/...` (scoped), `#/saved`, `#/saved/m/CNS/...` |
| custom exam, search | `#/custom`, `#/search` |

2. `navigate(page, params, { replace })`: build the URL; if it equals the current hash, `replaceState` (no new entry); otherwise `pushState`. History state holds only `{ v: 2 }` plus the `layer` field that `layers.js` adds; parameters are never stored in it. `layers.js` is not changed; the router must keep any `layer` field it finds.
3. `init`: parse `location.hash` first and render that page, using `replaceState` for the initial entry. An empty or legacy hash (`#module`, `#dashboard`, `#exam` without a route) renders the dashboard with `replaceState`. Keep `_routeName` for the renamed pages.
4. `popstate`: render from the URL, not from `e.state`.
5. Redirects use `replace: true`: missing or hidden module, empty results, failed exam start, `resume-exam` with nothing to resume, `default`. Also `sync.js` lines 865 and 1258 (`App.navigate('dashboard')` after sign-out and account delete) should replace.
6. Remove the `dqb_last_page` writes and reads (`saveLastPage`, `loadLastPage`); reading the old key is simply ignored. The "refresh on an exam continues that exam" behaviour comes from the exam URL (the parent page plus `/exam`), the per-tab marker and `_resumeRoute`.
7. Real links: brand, breadcrumbs and the Back buttons become `<a href="#/...">` produced by one helper (`UI.navHref(page, params)`); the global click handler still intercepts them and calls `navigate`.
8. `document.title` per page (for example `CNS · Recall`, falling back to the site title).
9. Remove the `data-params` JSON attributes in favour of the `href` (fixes R12) wherever a link is built.

### URL rules: sharing and privacy (owner requirement 2026-12-01)
A URL can be copied and sent to anyone, so the router must follow these rules:
1. **Nothing personal or secret is ever in a URL, hash, query string or history state:** no uid, email, name, token, session id, score, answer, attempt id from the server, admin flag, or free text (including the search query). The only things a URL contains are public ids that already appear in the public question files (module, exam type, subject, topic) and fixed words (`start`, `exam`, `attempts`, `results`).
2. **A URL never grants access to anything.** It only selects which public page to show; everything personal is read from the viewer's own device or from the viewer's own signed-in account (the token travels in a header, never in the URL). Someone who receives a copied link sees public pages plus their own data, never the sender's.
3. **Server routes are keyed by the token's uid, never by an id alone.** Every route that returns a student's data (pull, attempt review, session payload) filters by the verified uid. Test: account B asking for an attempt or session that belongs to account A gets nothing (404 or empty), not A's data. This covers the lazy-fetch endpoints planned in sections 7 and 8.
4. **Results and attempts are addressed by their parent page,** never by an opaque id: `parent + /results` (latest result for that scope) and `parent + /attempts` (the list). A specific older attempt has no URL of its own; a reload lands on the attempts list. If the viewer has nothing for that scope (a link from someone else, or after sign-out), show a short message ("That result is not on this device") and `replace` to the parent page.
5. **Exam URLs:** while an exam is running the address is its parent page's URL plus `/exam` (topic exam: `#/m/CNS/lecture_questions/anatomy/skull/exam`). It carries no config and never starts anything. A refresh in the same tab continues the exam (a per-tab `sessionStorage` marker, set while an exam is active and cleared when it ends). Any other open of that URL (a new tab, another device, a copied link sent to someone, Forward after the exam ended) has no marker and is redirected with `replace` to the parent page. The parent page is the sub-subject page for a topic exam, the subject's wide-exam start page for a subject-wide exam, the exam type's wide-exam start page for an exam-type-wide exam, `#/custom` for a custom exam, `#/incorrect` (or its scoped form) for retry-incorrect and mixed runs, and the dashboard if unknown. There the owner's own resume card, if any, lets them continue by choice. The resume card no longer exposes a key in the URL: tapping it loads the saved exam and navigates to the parent page plus `/exam`.
6. **Admin:** the admin page keeps its own router and its hash carries content ids only [Likely, from the hash writes in `admin.html`]; student details are never put in a URL. Admin access always depends on the server's token check, never on the URL.
7. **No redirects to arbitrary places:** no `next=` or `url=` style parameters; the router accepts only whitelisted routes, and an unknown one goes to the dashboard with `replace`.
8. **Referrers:** fragments are never sent to servers, and `_headers` already sets `Referrer-Policy: strict-origin-when-cross-origin` (a stricter policy would break the Firebase key restriction, as `_headers` explains). The `?cloud=1` pilot flag is the only query parameter in use; it is removed from the address bar after it is read, and it enables a feature, not access.
9. **Sign-out and account switching:** sign-out already wipes local data, so keys from a previous account resolve to nothing; the router must not cache or restore a route from a previous account.
10. **Tests:** no URL, query or history state ever contains a uid, email, name, token, score, answer or search text (assert on every page type, signed in); a URL copied by one signed-in account and opened by another shows only public pages and none of the first account's data; the exam URL behaves as in rule 5 in all three cases (refresh, new tab, no marker); account B cannot fetch account A's attempt or session; results and attempts URLs with nothing behind them redirect with a friendly message.

**Phase N2 (decided 2026-12-01: do it, as its own round after N1 is confirmed on real phones): feel and polish.**
- Stack-aware Back (R5): keep a small `sessionStorage` list of the app's own entries; when a breadcrumb or Back button points at the entry just before the current one, call `history.back()` instead of pushing. The in-app Back arrow always goes to the parent page, also when the app was opened on a deep link (there the browser Back button simply leaves the app).
- Scroll restore (R14): `history.scrollRestoration = 'manual'`; remember `scrollY` per entry in `sessionStorage` (never with `replaceState`, see the Safari precaution below); restore it after a Back or Forward render once the content has its height; forward navigation still starts at the top.
- Stale render guard (R15, put in N1 because it is a correctness fix): a navigation counter; after every `await` inside `_renderPage`, abandon the render if the counter changed.
- Exam screen: leaving the exam with Back or a swipe pauses it and shows a short toast, "Exam paused. Your answers are saved." The resume card is the way back. No confirmation dialog (confirmed by the owner 2026-12-01).
- Friendly failures: a link to a page that does not exist, is hidden or has no questions shows a short toast ("That page is not available") and lands on the dashboard with `replace`, never a blank or flashing page.
- Focus and accessibility: after each navigation move focus to the page heading (or the content root with `tabindex="-1"`) so screen readers and keyboard users start at the top; links keep a visible focus style.
- No white flash: keep the old content until the new one is ready only when the render is fast; otherwise show the existing skeleton (current behaviour); do not add new animation.

### Precautions to keep (risk control for both rounds)
1. **Two separate rounds, two separate zips.** N1 first, N2 only after N1 is confirmed on phones. Each zip is revertible by re-uploading the previous files or by a `git revert`; Cloudflare Pages also keeps earlier deployments, so an earlier one can be promoted again from the dashboard [Likely, check the Pages Deployments screen before the first deploy].
2. **Never deploy during an exam week or an exam night.** Deploy in the morning, ask the owner for the exam calendar first, and do not combine router work with sync, auth or email changes in the same upload.
3. **Exam state must never be lost by navigation.** Answers, flags and position already live in storage; the router must not clear or start anything. A URL can never start a new exam. Tests prove: Back out of an exam keeps it; a refresh on the exam URL in the same tab resumes it; the exam URL opened anywhere else redirects to the parent page.
4. **No Back traps.** Every redirect uses `replace`; a test walks through every redirect case and checks that Back leaves the broken URL behind.
5. **Old links and old tabs keep working.** Legacy hashes (`#module`, `#dashboard`, `#exam`, `#review` ...) land on the dashboard; the old `dqb_last_page` key is ignored (and may be deleted on first load); a tab left open across a deploy shows the existing reload prompt if a render fails.
6. **Safari limit:** Safari throws if the page changes history more than about 100 times in 30 seconds [Likely]. Never write history from scroll events; save scroll to `sessionStorage` only when leaving a page. Wrap every history call in `try/catch` and fall back to a plain `location.hash` change.
7. **Storage can be blocked** (private mode, full quota): if `sessionStorage` fails, N2 features switch off and N1 behaviour remains.
8. **In-app browsers differ** (WhatsApp, Facebook, Instagram, Samsung Internet): history is the least predictable there, and shared links will mostly be opened from WhatsApp. They are on the phone test list.
9. **Layers stay untouched.** `layers.js` keeps its own entries; tests prove that opening and closing the account window or a confirmation leaves the history length unchanged and that Back closes it.
10. **Stable ids:** ids in URLs are the data folder and config ids. Renaming one breaks old links; the admin editor should warn before an id changes (note for later).
11. **Admin page is not touched** (it has its own healthy router); only check that its links back into the app still work.
12. **Honesty:** every router claim stays [Likely] until it has been run on a real phone; jsdom cannot prove gesture Back, edge-swipe, WhatsApp behaviour or scroll feel.

### Phone test checklist (owner, after each round)
On Chrome (Android), Samsung Internet if available, and an iPhone if anyone has one; plus a link opened from WhatsApp:
1. Open the app fresh, press Back once: it leaves the app (not twice).
2. Dashboard: press the header five times, then Back: it leaves the app, with no repeated dashboard.
3. Open module, subject, topic; press Back three times: you retrace exactly those pages.
4. Copy the topic page link, open it in a new tab and from WhatsApp: it lands on that topic.
5. Start an exam, answer three questions, swipe Back, then Continue from the topic page: your answers are there.
6. Refresh in the middle of an exam: it continues the same exam.
7. Open the account window, press Back: only the window closes.
8. Scroll down a long list, open an item, press Back (round 2): you are where you were.
9. Tap quickly between pages (round 2 and the stale guard): the last page you tapped is the one you end on.
10. Open a link with a made-up module name: friendly message and dashboard, and Back does not bounce.
11. In the middle of an exam, copy the address and open it in a new tab: you land on the topic page and see the Continue card; the exam is not started for you.
12. Send that same link to a friend (or open it on another account): they land on the topic page and see nothing of yours.

**Tests (jsdom, `fe/part-pages.mjs`):** route build and parse round trip for every page; pressing the brand or a link to the current page leaves `history.length` unchanged; a cold load adds no extra entry; a deep link opens the right page on a fresh load; `#module` and other legacy hashes land on the dashboard; an invalid module id redirects without leaving a Back trap; Back and Forward re-render from the URL; the exam URL after a refresh in the same tab resumes the exam, and opened in a new tab or without the marker it redirects to the parent page and never starts anything; the URL privacy tests in the URL rules (no personal data in any URL, another account sees none of the first account's data); opening and closing the account window does not change `history.length` and Back closes it; brand and breadcrumbs are `<a href>`; titles change per page; a slow render of page A cannot overwrite page B after a second navigation (stale guard, with a delayed fake fetch); history calls survive `sessionStorage` and `history` throwing; leaving an exam by Back keeps its answers; N2: stack-aware Back leaves history length unchanged and scroll is restored. Existing checks that must be rewritten: `part-admin.mjs` around lines 365 to 403 use `dqb_last_page` and `history.back()`; `part-pages.mjs` checks anything about last-page or push behaviour (grep first). Run `pages` and `admin`; because `storage.js` changes, run all parts.

**Docs:** README (links now carry the page, how to share a link) and BACKEND_GUIDE (router section); this handoff.

**Traps:** keep hash routing (no server rewrite needed on Pages, and it works the same on `recall.qd.je`); ids in URLs are the data folder and config ids, so renaming one breaks old links (it already breaks sync keys); module ids must be URL-encoded; hidden topics and modules must still redirect for non-admins; the service worker, when it comes, must not intercept hash changes.

**Decisions (2026-12-01):** (1) a cold start with an empty hash opens the dashboard instead of the last page visited: accepted as the default (owner did not object; can still be changed). (2) The URL style above: accepted as the default. (3) Do both rounds, N1 and N2, polished: decided by the owner ("as polished as possible, students are stressed on exam nights"). (4) Confirmed by the owner: leaving an exam with Back shows a short toast ("Exam paused. Your answers are saved.") and no confirmation dialog.


### Where resume cards appear and what must be wired (code reading 2026-12-01)

- [Certain] Topic-level exams keep a per-topic saved session in `dqb_topic_exams`, keyed by `Storage.resultsKey` (module, exam type, topic, subject, sub-subject). Its card (`UI.topicResume`) appears only on the sub-subject page (the `subsubject` case in `app.js`, in the main column and in the side rail). Tapping it goes to `resume-exam` with that key.
- [Certain] Every other exam (subject-wide, exam-type-wide, custom, retry-incorrect, mixed) has only the single `dqb_current_exam` slot, which shows as the dashboard banner. Subject pages and wide-exam start pages show no resume card.
- The sessions table above (one row per key) covers the sub-subject cards in data terms, but the plan never said how the pages use it. Required wiring:
  1. Session summaries from the pull are merged into `dqb_topic_exams` as stub entries (summary only, marked remote). `getTopicExam(key)` then returns the stub, so the sub-subject page shows its card on the second device.
  2. Tapping a stub fetches the full payload first, writes it into the local store, then continues through the normal `resume-exam` path (`ExamEngine.resume(key)`).
  3. Non-topic exams use one extra session row with key `current`, mirroring `dqb_current_exam`, so the dashboard banner also works across devices (default: yes).
  4. The dashboard banner shows the newest of the local current exam and the remote summaries. If the same key exists locally and remotely, the newer `updatedAt` wins.
  5. Abandoning from the banner, or starting a new attempt, clears the remote row in the same request; finishing clears it with the attempt upload.
  6. Offline, or before the first pull completes, only local cards show.
  7. Tests: a second jsdom device shows the sub-subject card and the dashboard banner; tapping resumes with the other device's answers.


## 14. Round log (2026-12-01, planning only)
- Read: the 11-29 handoff, `app.js` (router, pages, click handler), `layers.js`, `ui.js` (breadcrumb, back button, resume cards), `storage.js` (last page, topic exams, current exam), `admin.html` (its own router), and the `fe` tests that touch history. Changed: nothing in the repo; this handoff and `recall-updated-plan-v3.md` were updated.
- Answered: resume-card sync on sub-subject pages was only implicit; the wiring is now specified.
- Found: navigation problems R1 to R15 with a two-round fix plan, precautions and a phone checklist; not yet confirmed on a phone.
- Added: input handling and rate limiting review (section 15). Read for it: `app.js` `_runSearch`, `ui.js` escaping, `validate.js`, `names.js`, `profile.js`, `admin.html` escaping, limits in `sync.js`.

## 15. Problem found 2026-12-01: input handling and rate limiting review
Planning only; nothing built. The same text is in plan section 19.

**Question (owner, 2026-12-01):** does the plan cover rate limiting and sanitizing user input (login, search)? Answer: rate limiting partly (section 12 and the limits below); server-side input checking yes; browser-side output escaping had a gap, found and written down here.

### What exists today [Certain unless tagged]
- Server: bound SQL parameters everywhere; strict validators in `functions/_lib/validate.js` (types, ranges, UUIDs, field allow-lists, size caps); display names pass an allow-list (letters, marks, space, apostrophe, dot, hyphen; 30 characters) plus a blocked-word list, with the same rules in `assets/js/names.js` and a backend test that fails if the two disagree; token verification on every route; blocked users are refused.
- Limits: 60 attempts per hour per account (`LIMITS.maxAttemptsPerHour`), payload size caps, outbox backoff with jitter, switches in `config/sync-config.json`.
- Login and sign-up: Firebase does the checking and throttling (`auth/too-many-requests`) [Likely]; our code only passes the fields to the SDK; email enumeration protection is on.
- Output escaping: an `esc()` helper exists in `ui.js` (a local copy), `sync.js` and `admin.html` (the admin page uses it 73 times).

### Gaps found (code reading, not exploited)
| # | Finding | Risk and fix |
| --- | --- | --- |
| S1 | `app.js` `_runSearch`: the no-results message inserts the typed query raw into `innerHTML` | Someone can type HTML or script into their own search box and it runs in their own browser (self-XSS). Low today because the query is not in the URL and not shared; it would become a reflected XSS if a query ever went into a URL. Escape it, and never put the query in a URL |
| S2 | Search result `label` and `sub`, and many config strings in `ui.js` (module and exam-type titles and descriptions, for example line 397), are inserted raw | The content comes from the repo and admins only, and an admin can already deploy any code through the editor, so the extra risk is small [Likely]. Escape anyway, so that characters like `<` and `&` in a question also display correctly |
| S3 | `data-params='...JSON...'` attributes break on a value containing an apostrophe | Low (ids are slugs). Removed by the router's `href` links (R12) |
| S4 | The new router will parse the URL, which is attacker-controlled input | A new input surface created by rounds N1 and N2: see rule 4 below |
| S5 | No per-IP request limit; only the per-account attempts limit | The 100k/day cap can be burned by anyone who knows the API address (section 12) |
| S6 | Login has no bot protection beyond Firebase's throttling | Acceptable for now; Turnstile on sign-up is an idea to test (section 12) |
| S7 | The Firebase web API key is public by design; restricting it limits misuse | Owner action: in the Google Cloud console (APIs and Services, Credentials) restrict the browser key to the allowed websites (`recall-med.pages.dev`, `recall.qd.je` if used, localhost for tests) [Likely, verify the screen] |
| S8 | No Content-Security-Policy yet (planned after the pilot) | Some inline handlers exist (for example `onclick="location.reload()"` in the render-error screen), so a strict policy needs them moved to listeners first. Defence in depth, not urgent |

### Fix plan: a small separate "input hardening" round before the routing rounds (touches `app.js`, `ui.js`, tests; no server or D1 change)
1. One shared `UI.esc` helper (replace the local copy near `ui.js` line 1546). Escape the typed query and every inserted field in `_runSearch`.
2. Audit every `innerHTML` or template insertion of text that did not come from the code itself (search, names in the account window, toasts built from error text, any `data-*` value): escape it or use `textContent`. Admin page: spot-check only.
3. Tests: typing `<img src=x onerror=alert(1)>` or `"><script>` into search renders as plain text and runs nothing; a name containing `<` is rejected on both sides (add the test if missing); error messages are escaped.
4. Router input rules (rounds N1 and N2), because URL parts are untrusted: `decodeURIComponent` inside `try/catch`; accept a module, exam type, subject or topic only if it exists in the loaded config (whitelist), otherwise a friendly message and the dashboard with `replace`; cap each segment's length; `resume`, `attempts` and `results` keys are only looked up in storage and never echoed into HTML; never put the search query or any free text in the URL; build every `href` with `encodeURIComponent`; no `innerHTML` with route values.
5. Rate limiting: keep section 12 (Cloudflare WAF rule on a custom domain, Turnstile idea). A per-account request counter in D1 would cost a write per request and is not worth it [Guessing], so rely on the WAF plus the existing attempts limit. Also confirm that `/api/health` returns nothing sensitive.
6. Owner actions: restrict the Firebase API key (S7); add the custom domain to the allowed list when it is used.
7. Later, with the CSP round: move inline handlers to listeners, then add a strict policy.
8. Same precautions as the routing rounds: own round, own zip, morning deploy, never during an exam week.

## 16. Problem found 2026-12-01: free-quota optimisation (standing rules and findings)
**STATUS 2026-12-09: the round of this section is BUILT (items 1 to 8 below; see section 22).** The rules stay in force.
Originally: planning only; nothing built. The same text is in plan section 20.

**Owner rule (2026-12-01):** the project lives on free quotas, so everything must be optimised so it does not burn usage and cannot take the system down. This section holds the standing rules for every round and the quota risks found by reading the code.

### Free caps that matter [Likely; re-check before launch]
Pages Functions 100,000 requests/day (static files are not counted; the only function routes are `functions/api/*`); D1 5,000,000 rows read/day, 100,000 rows written/day, 5 GB; Firebase Spark email limits in section 10. Writes are 50 times scarcer than reads, and a write to an indexed table also writes the index entry [Likely].

### What is already well optimised [Certain, code reading at 854a2e6]
- No root-level function: static pages, scripts and question files never invoke a function.
- `touchUser` writes `last_seen` at most once per 10 minutes and the email only when it changes.
- Client: pulls at least 60 s apart, manual Sync now cooldown 30 s, retry backoff with jitter (5 s up to 5 min), a calm paused state on quota errors (503), outbox batching.
- Server: attempts limited to 60 per hour per account, payload size caps, a pull returns at most 30 attempts, the admin summary is cached for 10 minutes.

### Quota risks found
| # | Finding | Why it matters |
| --- | --- | --- |
| Q1 | Every pull (`buildState`) reads all of the student's scope rows, 30 attempts, and runs a SUM/COUNT over ALL of that student's attempts in the current epoch (`getStats`) | Reads per pull grow with every attempt the student ever saves. [Guessing] About 300 rows per pull early in the semester, 1,000 or more later; at 10 pulls per student per day and 600 students that is 1.8M rising to 6M reads/day against the 5M cap. This could take the database down late in the semester. Most pulls find nothing changed, which is waste |
| Q2 | Admin summary queries filter on `created_at` alone, but the only index starts with `uid` (`attempts_by_time (uid, created_at)`). SQLite's own query plan shows a full `SCAN attempts` for the module, subject, time and hour-of-day queries, plus JSON expansion over every review | [Certain, query plans on the schema] One uncached refresh scans the whole table about 8 times; [Guessing] about 500,000 rows at 60,000 attempts, so around ten uncached refreshes could use a whole day's reads. `?refresh=1` bypasses the 10-minute cache, and the cache is per Cloudflare location [Likely] |
| Q3 | The write estimates in section 10 did not count index rows: an attempt insert writes the row and its `attempts_by_time` entry | [Likely] Attempt writes may be double the earlier 12 to 17k/day estimate, so 24 to 34% of the cap |
| Q4 | A new composite-key table (`sessions`) would get a hidden second index | Use `WITHOUT ROWID` so each save writes one structure |
| Q5 | Free Pages Functions have small limits per request (about 10 ms CPU, about 50 queries) [Likely] | Large payloads, validation or many statements per request can hit them; tests should measure the biggest realistic request |

### Standing rules for every round
1. Every new feature or endpoint states its expected cost per student per day (requests, rows read, rows written) in the round report, against the budget table.
2. No polling. Event-driven, piggybacked on a request that is already happening, conditional (nothing changed means an almost free answer), or lazy (fetch the detail only on tap).
3. Writes first: count index rows; no new index on a hot table without writing down its cost; `WITHOUT ROWID` for new composite-key tables; one write per sync request where possible.
4. No query may scan a growing table per request: bound it by `uid` or an indexed time window, keep running totals, or cache the result.
5. Static stays static: never route static files or question data through functions.
6. One-commit switches: every load-sensitive behaviour gets a value in `config/sync-config.json` (existing `cloudEnabled`; new ones such as the pull gap, `sessionSaveSeconds`, the admin summary cache time, and a `lowLoadMode` that raises gaps and turns optional saves off).
7. Degrade calmly: on 503 or 429 the app keeps working locally with the existing quiet banner; never retry harder.
8. Quota meter in the tests: D1 results include `rows_read` and `rows_written`; backend tests seed a realistic dataset (for example 600 users with 300 attempts each) and fail if a route exceeds its budget.
9. Production watch: the owner reads the Cloudflare usage and D1 metrics pages weekly and daily during the pilot; target at most 50% of any cap at the pilot's peak; above 70%, turn on `lowLoadMode`.

### Fix plan: "quota optimisation" round (before the staged pilot; separate round, separate zip, morning deploy, not in an exam week)
1. **Conditional pull (Q1):** add `users.data_version`, incremented in the same batch as any accepted change (no extra write requests). The client sends the version it knows; if it matches, the server answers `{unchanged:true}` after the `touchUser` read it already does. [Likely] This takes the typical pull from hundreds of rows to a handful. Needs an `ALTER TABLE`; run the SQL first.
2. **Stats without scanning (Q1):** keep per-epoch totals on the user row, updated inside the sync batch only for rows that were really inserted (idempotent: a duplicate attempt must not count twice; a trigger on `attempts` fires only for inserted rows [Likely]), so the cost no longer grows with history. Fallback if triggers are not liked: recompute only when the version changed.
3. **Admin summary (Q2):** add an index on `attempts (created_at)` only if its cost is accepted (it adds one write per attempt; [Guessing] +12 to 17k/day), or compute the windowed queries from a smaller rollup; cache time 30 minutes; refresh limited to once per 10 minutes; the question-difficulty JSON query moved to its own endpoint, loaded on demand and cached for an hour.
4. **Recount the budget (Q3, Q4):** redo the section 10 table including index rows; create `sessions` as `WITHOUT ROWID`.
5. **Measure (rule 8):** seeded-dataset backend test with budgets per route; one test for the biggest realistic sync request (Q5).
6. **Switches (rule 6):** add the new `sync-config.json` values and make the client read them.
7. Docs: BACKEND_GUIDE (limits and budget section, refresh the outdated sections 9, 12, 13), README.

- Added to the round log: read for the quota review `functions/_lib/db.js` (`touchUser`, `buildState`, `getStats`), `functions/api/admin/summary.js`, `db/schema.sql` (query plans run with SQLite), `config/sync-config.json`, `_headers`, and the sync timers in `sync.js`.

## 17. Decided 2026-12-01: operations tools (high-load mode, dashboard notice, maintenance mode, usage card)
Planning only; nothing built. The same text is in plan section 21.

**Owner decisions (2026-12-01):** build the high-load mode, the dashboard notice, a full maintenance mode and the usage card. Do NOT build an admin data export (no use, and it costs reads and requests). The notice is not a banner: when on, it replaces the dashboard heading and subtitle. Maintenance mode must make the whole site inaccessible to students, with a page that explains what is going on, while admins keep access.

### One control file, one server flag
- **`config/sync-config.json` (static, already fetched once per app open with caching off)** gains fields; all optional, and an invalid or missing file means everything runs normally. Sketch: `cloudEnabled`; `highLoad: { on, sync: "slow" | "off", until }`; `notice: { on, title: {en, ar}, subtitle: {en, ar}, until }`; `maintenance: { on, mode: "scheduled" | "now", from, back, title: {en, ar}, message: {en, ar} }`.
- **Static file benefits:** zero function requests, works when the API is down. **Costs:** every change is a commit and one Pages build (free plan: 500 builds a month, shared with every admin Save); open tabs pick changes up on the next load, so the client re-fetches the file every 15 minutes while visible (static, free).
- **Server flag for maintenance:** one row in a new `app_settings(key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID` table, read by the API middleware with a 30 second in-memory cache (about one extra read per cold request). It stops writes instantly, with no deploy, even from old tabs and old JavaScript.
- Middleware order: verify the token, then the maintenance flag (admins exempt), then the email-verification rule.

### 1. High-load mode (the owner's name for it; keep that wording in the UI)
- `sync: "slow"` (default): pull gap 5 minutes (from 60 s), cloud resume saves off, longer upload batching.
- `sync: "off"`: no sync calls at all; attempts stay queued on the device and upload when it ends.
- Never touched in either level: studying, sign-in, local progress. Attempts are never dropped.
- `until` makes it expire by itself, so it cannot be forgotten.
- When on, the dashboard heading shows default text (below) unless the owner has written custom notice text; the Account tab also shows one quiet line.
- Triggers: flip it before an exam eve or when the usage card goes above 70% of any cap.

### 2. Dashboard notice (replaces the heading, not a banner)
- Today the heading is hardcoded in `ui.js` lines 225 to 226: `Welcome, Batch #4.` and `By Your Professors.` [Certain]. This is a leftover that will go stale with the next batch: move both strings into `config/modules.json` (`dashboardTitle`, `dashboardSubtitle`, editable in the admin settings) and use them as the normal text.
- When the notice is on: the same two elements show the notice title and subtitle (English and Arabic, `dir="auto"`), with a red maintenance icon (inline SVG, no emoji) next to the title. Example: title "High-load mode", subtitle "Cloud Sync is temporarily off". Red comes from a design token, checked in light and dark mode for contrast.
- Limits: plain text only, title at most 80 characters, subtitle at most 140, always escaped, `h1` stays an `h1`. Invalid or expired notice means the normal text.
- Dashboard only (that is where the heading lives). Nothing on the exam screen.
- Default wording per case, editable: high-load slow: "High-load mode" and "Cloud Sync is running slowly. Your progress is saved on this device."; high-load off: "High-load mode" and "Cloud Sync is temporarily off. Your progress is saved on this device."; scheduled maintenance ahead: "Maintenance tonight" and the time.
- Admin: a Notice card (title, subtitle in both languages, until, preview) and a High-load switch, both committing the static file through the existing admin commit path.

### 3. Full maintenance mode
- **Front gate (static file):** at boot and every 15 minutes (every 60 seconds while the maintenance page is showing) the app reads the file. If `maintenance.on` and the person is not an admin, the maintenance page replaces the whole app on every route and deep link. It is not a router route, so Back cannot trap.
- **Maintenance page:** red maintenance icon, title and message (English and Arabic), the expected-back time in the device's local time, "Your saved progress on this device is safe", a Check again button, an automatic re-check every 60 seconds that reloads the app when maintenance ends, and a small Admin link at the bottom.
- **Server gate:** every API call from a non-admin gets `503 maintenance` while the flag is on; admins pass. The existing quiet paused state handles it on any client.
- **Admins:** `admin.html` stays reachable. In the main app a signed-in admin bypasses the gate and sees a small note, "Maintenance mode is ON: students cannot see the app". The browser-side admin flag (`dqb_is_admin`) is only a hint; the server verifies the token for every call, so someone who fakes the flag sees the app shell but every server call still fails.
- **Toggle:** the admin Maintenance switch sets the D1 flag (instant) and commits the static file (ready in 1 to 2 minutes). If the API is down, edit the file on GitHub's website by hand.
- **Scheduled vs now:** `scheduled` shows a heading heads-up before `from` and does not interrupt a running exam: the front gate waits until the student leaves the exam screen, for up to 10 minutes after `from` (answers are in local storage anyway; results queue in the outbox and upload afterwards). `now` interrupts at once after saving state. Time comparisons use the `Date` header of the file's response, so a wrong device clock does not matter.
- **Fail open on a bad file:** a typo in the file must never lock students out; the D1 flag is the authoritative stop for data safety.
- **Honest limits:** question files and scripts are public static files, so the gate hides the app but not the files (as today). A true network block would need a function in front of every request and would burn the 100k/day quota, so it is not done. Clients that loaded JavaScript before this feature shipped ignore the file; the server gate protects them. Ship the gate before launch. A future service worker must never cache the config file.

### 4. Usage card (admin)
- Free and exact: the cost of the last summary refresh, from D1's own row counts, plus table sizes from the same cached summary.
- Real daily D1 usage: Cloudflare's analytics API exposes rows read and rows written per day, kept for 31 days, and a token needs the Account Analytics Read permission (Cloudflare docs). Store a read-only token as the encrypted variable `CF_API_TOKEN` (plus `CF_ACCOUNT_ID` and the database id), never in code; cache the result for 30 minutes (about two subrequests an hour). [Guessing] Pages Functions request counts could not be confirmed as available from the API; read them in the Cloudflare dashboard.
- Builds this month: commits to `main` this month via the existing GitHub token, cached one hour, labelled this repo only (the limit covers the whole account [Likely]).
- Thresholds: green under 50%, amber 50 to 70%, red above 70%, with shortcut buttons to High-load mode and Maintenance.

### Dropped
- Admin data export: not needed. The backup path is D1 point-in-time recovery, which still has to be verified on the free plan [Guessing].

### Round plan: "ops" round, after the quota optimisation round and before the staged pilot
- Own round, own zip, morning deploy, never in an exam week. SQL first: create `app_settings` and insert the maintenance row. Owner action: create the read-only analytics token and add the three variables.
- Files (expected): `config/sync-config.json`, `config/modules.json`, `assets/js/sync.js`, `assets/js/ui.js`, `assets/js/app.js` (gate), a new `assets/js/ops.js`, `assets/css/*`, `index.html`, `functions/api/_middleware.js`, new `functions/api/admin/ops.js`, `admin.html`, `db/schema.sql`, tests, README, BACKEND_GUIDE.
- Tests: bad or missing file means normal; notice replaces the heading and escapes text; high-load slow changes the pull gap and turns resume saves off; high-load off makes no sync calls; maintenance page replaces every hash route and survives Back; admin bypass; scheduled deferral during an exam; response-`Date` comparison; page reloads itself when maintenance ends; server flag gives 503 for non-admins and passes admins; the toggle endpoint is admin-only with validation; middleware stays within its read budget (quota-meter test).
- Cost: no function requests for the static parts; one build per flip; about one D1 read per cold API request for the flag.

### Decisions (confirmed by the owner 2026-12-01: all five defaults accepted)
1. High-load default level `slow`, with `off` available.
2. The hardcoded dashboard heading moves into `modules.json` so it is editable.
3. Scheduled maintenance waits up to 10 minutes for a student to leave an exam; `now` interrupts.
4. Both layers (static gate plus server flag).
5. Bad or missing config fails open, with the notification layers below.

### Owner requirement (2026-12-01): be notified of a bad or corrupt setting, JSON file, and similar problems
The five ops defaults were accepted. In addition, the owner wants to be told when a setting or a JSON file is bad or corrupt. Four layers, cheapest first; none of them uses Cloudflare request or database quota except about 24 health calls a day.

1. **Prevent at save (ops round).** The admin endpoints that write `sync-config.json` and `modules.json` validate the whole file against a strict schema before committing (types, allowed values, text lengths, valid dates, `maintenance` message present when `on`, no unknown `mode`); a bad edit is refused with a clear message and nothing is committed.
2. **Prevent at deploy (watchdog round).** A dependency-free script `scripts/validate-config.mjs` (not a framework, so it does not break the no-build-step rule) checks that `config/*.json` and every `data/**/*.json` file parse and have the required fields. The owner sets it as the Pages build command; if it fails, the build fails and the last good deployment stays live. Manual edits made on GitHub's website are covered too. Risks: a buggy validator would block every deploy, so keep it small and tested, and the documented escape is to clear the build command; a failed build probably still counts toward the 500 builds a month [Likely]. Check whether Cloudflare can email on a failed Pages deployment (Notifications) [Guessing].
3. **Detect while live (watchdog round).** A scheduled GitHub Actions workflow (`.github/workflows/watchdog.yml`; the repository is public, so Actions are free [Likely]) runs on every push and every 1 to 3 hours and checks: the live `config/sync-config.json` parses and passes the same schema; the site and `/api/health?db=1` answer; the public maintenance flag matches the static maintenance setting (a mismatch for more than 10 minutes is an alert); D1 rows read and written today are below 70% of the caps (read-only Cloudflare analytics token stored as a GitHub secret, never in the code); the question files still parse. A failing check fails the workflow, and GitHub emails the owner about failed runs (and sends a push through the GitHub mobile app [Likely]). To avoid hourly repeat emails during a long outage, run every 3 hours and alert only on a state change [Guessing: details for the implementing chat].
4. **Never break the student.** At runtime the client treats an invalid or missing file as normal (fail open), logs a console warning, and the admin dashboard shows a red "Config problem: ..." card with the reason the next time an admin opens it (zero cost). No client reports to the server: with 600 devices that would cost requests and give strangers a way to spam the owner.
- **Optional instant push:** the workflow can also send a message to the owner through a private Telegram bot (bot token as a GitHub secret) or ntfy.sh with a secret topic name [Likely: both free]. Default: GitHub failure emails only; add Telegram only if the owner wants it.
- **Owner actions:** enable GitHub Actions emails for failed runs (profile settings), add the secrets (`CF_API_TOKEN`, optionally the Telegram token), set the Pages build command, and read the first runs.
- **Tests:** the validator rejects each kind of bad file (truncated JSON, wrong types, unknown mode, missing message, bad date) and accepts the real files; the schema is shared by the admin endpoint and the script so they cannot drift; the watchdog is dry-run against fixtures; the admin dashboard shows the config problem card.
- **Round placement:** a small "watchdog round" right after the ops round and before the staged pilot. Layers 1 and 4 belong to the ops round.

## 18. Design and UX principles (owner priorities, all rounds)
Added 2026-12-01. The same text is in plan section 22.

**Owner priorities (2026-12-01), for every round and every visible change, in this order:** ease of use; practicality; a polished look that is easy on the eye yet professional and elegant.

- **Calm and restrained:** one accent colour taken from the existing design tokens, soft contrast (no harsh pure white on pure black), generous spacing, consistent radii, borders and shadows, no decoration for its own sake.
- **Plain and short:** one primary action per view; say what happened and what to do next; no technical terms; no emoji (inline SVG icons only); English first and Arabic where the plan says so, with `dir="auto"`.
- **Predictable:** the same component for the same job (heading notice, toast, modal, confirmation), the same positions, no layout shift, skeletons instead of spinners where possible, elegant motion where it belongs (see the motion rule in section 8).
- **Accessible:** AA contrast in light and dark mode, touch targets of at least 44 px, visible focus, real links and buttons, labelled inputs, readable at 200% text size.
- **Exam rule:** nothing new appears on the exam screen; any message is quiet, never blocking, and never asks the student to do extra work.
- **Global switches need care:** maintenance mode and similar one-tap global actions get a clear confirm step with a preview of what students will see, so they cannot be triggered by accident.
- **Existing interface standards still apply** (rem not px, dvh not vh, dark mode always working, no `ad-` class names). Ask the owner before ambiguous UI decisions and state the default in one line; describe the change before and after, and check every visible change on a phone.
- **Applies in particular to:** the verify-email view and popup, the dashboard heading notice, the maintenance page, the Account tab lines, the toasts (exam paused, page not available), the usage card and the admin switches.

## 19. Round log (2026-12-04, email verification)
**Built, exactly the spec of section 10 (no D1 change, no SQL to run):** `functions/api/_middleware.js` (403 `email_not_verified` unless `email_verified === true`, before any route), `assets/js/auth.js` (`emailVerified`, `sendVerification`, `refreshVerified`), `assets/js/sync.js` (unverified path in `onAuth`, verify view and pop-up, reduced Account view, resend cooldown, polling, unverified sign-out and delete, 403 backstop), `assets/css/account.css` (banner, hint line, 44 px buttons), tests (`run.mjs`, `fe/harness.mjs`, `fe/part-account.mjs` blocks V1 to V10), README, BACKEND_GUIDE (new section 5h, sections 4, 9, 12, 13 refreshed). Details: BACKEND_GUIDE 5h.
**Counts [Certain, measured]:** baseline before the work: backend 212, front end 382 (51 + 23 + 55 + 121 + 132). After: backend 228, front end 467 (account 104).
**Quota cost [Certain by construction]:** zero extra function requests, zero D1 rows read or written per student per day; an unverified device makes no `/api` call; verification polling and focus checks go to Firebase only (4 s while the verify window is open, at most 10 minutes; on tab focus at most every 5 s).
**Decisions made without asking (easy to revert, the owner has not answered them):**
1. The pop-up opens once per browser tab session and sign-in (stored in `sessionStorage`, keyed by uid): a reload in the same tab does not reopen it; a new visit does. It never opens over an exam page (the banner is still in the Account window).
2. Pressing I have verified in the Account window keeps the window open and shows the full account; in the verify pop-up the window closes.
3. The "Email verified. Cloud sync is on." toast is skipped when the guest-import toast is already showing (one toast at a time).
4. The header Reset Progress button stays visible for an unverified account (it is still local-only); the reduced Account view omits Edit name, Reset password, Reset progress, Cloud sync, Sync now and the admin link (as the spec lists).
5. Leftovers of a DIFFERENT account on the device are backed up and cleared even when the new sign-in is unverified (otherwise the outbox would mix accounts); a guest's data is never touched.
6. `refreshVerified()` refreshes the ID token only when the account is verified (one network call per check instead of two).
7. Copy (English only; Arabic lives in the Firebase email template): "Verify your email", "Verify your account to enable cloud sync", "Resend email", "I have verified", "Not verified yet. Open the link in the email, then try again."
8. An unverified admin sees the generic "This account is not an administrator" message in `admin.html` (not changed in this round).
**Added after the owner said yes (2026-12-04):** a small dot and the label "Account, email not verified" on the header account button while unverified (`has-dot` in `account.css`, set in `renderHeader`); gone once verified. Two more tests (V1, V4).
**Not verified [Certain that it was not run]:** real Firebase emails and links, `reload()` in WhatsApp's in-app browser, the new views on a real phone in light and dark, Firebase's own rate limits under real use.
**Upload list:** `functions/api/_middleware.js`, `assets/js/auth.js`, `assets/js/sync.js`, `assets/css/account.css`, `backend-tests/run.mjs`, `backend-tests/fe/harness.mjs`, `backend-tests/fe/part-account.mjs`, `README.md`, `BACKEND_GUIDE.md`, `RECALL_HANDOFF_9.md`. Delete `RECALL_HANDOFF_6.md` and `RECALL_HANDOFF_8.md` (replaced). Do not upload `backend-tests/package-lock.json`.

## 20. Round log (2026-12-07, branded email links page)
**Asked by the owner after Firebase's standard email body turned out to be fixed (grayed out in the console).** Chosen: option B (a branded landing page for the emailed links); the custom HTML email (option C, Brevo/Resend + own domain) was dropped because the owner's test emails did not land in spam. Free-tier figures seen for C (third-party sites, 2026): Brevo 300 a day, Mailjet 6,000 a month with 200 a day, Resend 3,000 a month with 100 a day.
**Built:** `auth-action.html`, `assets/css/auth-action.css`, `assets/images/brand.png` and `brand-dark.png` (the owner's logo, transparent, light and dark inks), four helpers in `assets/js/auth.js`, 26 tests in `fe/part-pages.mjs` (pages 158, front end 467 in total, backend 228 unchanged), README, BACKEND_GUIDE 5i. No server, D1, secret or sync.js change. Details: BACKEND_GUIDE 5i.
**Outcome: BLOCKED, do not retry.** Saving the custom action URL in the Firebase console fails (generic "an error occurred when updating action URL"; the owner reports the underlying code EMAIL_TEMPLATE_UPDATE_NOT_ALLOWED, an intentional Firebase restriction). The owner will not contact Firebase support (Spark plan). Decision: leave Firebase's default action page; `auth-action.html` stays in the repo unused. Open options, none started: (a) ask Firebase to send a continue button back to the app via `actionCodeSettings.url` in `sendEmailVerification` / `sendPasswordResetEmail` (small, `auth.js`, not branded); (b) own emails + links built to our page from an Admin-generated `oobCode` (needs an email service, a domain, a Cloudflare secret; not before exams).
**Not verified [Certain, not run]:** the real Firebase action calls and the first real link; Arabic wording was written by Claude and should be read by a native speaker; the page on a real phone.
**Upload list:** `auth-action.html`, `assets/css/auth-action.css`, `assets/images/brand.png`, `assets/images/brand-dark.png`, `assets/js/auth.js`, `backend-tests/fe/part-pages.mjs`, `README.md`, `BACKEND_GUIDE.md`, `RECALL_HANDOFF_9.md` (this file, updated in place).
**Next:** quota optimisation round (section 6 order), unchanged.

## 21. Round log (2026-12-08, branded verification email from our own Gmail)
**Owner clarified the secrets rule:** secrets and variables are allowed when the project needs them; the rule is that ONLY THE OWNER creates, sees and holds them (Cloudflare dashboard, encrypted), never the repo, a chat, a test file or a zip. The earlier wording in BACKEND_GUIDE ("never add a service-account key ... to Cloudflare variables") was misread as "never any secret"; it is rewritten. The test-only key override variable stays forbidden on Cloudflare (separate reason).
**Built (ships OFF, `customVerifyEmail: false`):** `POST /api/send-verification` (the one route an unverified token may call; emails only the token's address; writes nothing to D1; one email a minute per person), `functions/_lib/mail.js` (own SMTP client over `cloudflare:sockets`, Gmail 465 TLS), `functions/_lib/googleauth.js` (service-account token, Identity Toolkit link), `functions/_lib/verifymail.js` (the email, modelled on the owner's friend's look: dark card, logo, big button, English and Arabic), middleware exemption, client `sendVerificationEmail()` in `sync.js` (route first when switched on, Firebase's email on any failure, no second email on `too_soon`), config switch. The link goes to our own `auth-action.html` (built earlier), so the blocked Firebase action-URL setting is not needed. Details: BACKEND_GUIDE 5j.
**Counts [Certain, measured]:** backend 253 (was 228, +25), front end 467 (account 114, was 104; sync 51, import 23, admin 121, pages 158).
**Owner steps (see BACKEND_GUIDE 5j):** service account `recall-mailer` (role Firebase Authentication Admin) and a JSON key; Cloudflare secrets `FIREBASE_SERVICE_ACCOUNT`, `MAIL_PASSWORD`, `MAIL_USER`; redeploy; set `customVerifyEmail` to true; test with a fresh alias on Gmail, ZNU, Outlook, Yahoo; delete the downloaded JSON file.
**Not verified [Certain, not run]:** real Google token and Identity Toolkit calls (the endpoint shape and the `Firebase Authentication Admin` role being enough are from memory, [Likely]), real Gmail SMTP login, real inboxes and spam placement, Gmail's daily limit. Password-reset emails stay Firebase's (a reset can be requested by anyone; needs abuse protection before moving).
**Upload list:** `functions/api/_middleware.js`, `functions/api/send-verification.js`, `functions/_lib/mail.js`, `functions/_lib/googleauth.js`, `functions/_lib/verifymail.js`, `assets/js/sync.js`, `config/sync-config.json`, `backend-tests/run.mjs`, `backend-tests/fe/harness.mjs`, `backend-tests/fe/part-account.mjs`, `README.md`, `BACKEND_GUIDE.md`, `RECALL_HANDOFF_9.md`.

## 22. Round log (2026-12-09, quota optimisation round)
**Baseline measured first [Certain]:** backend 253/253; front end sync 51, import 23, account 114, admin 121, pages 158 (467). (Two background runs died silently partway; the parts were re-run one by one, as the trap above says.)
**Built:** `users.data_version` bumped in the same batch as every accepted change; `GET /api/state?v=` answers `{unchanged:true}` (3 rows read); `/api/sync` accepts `knownVersion` and answers `dataVersion` and `inSync`; running totals on `users` kept by trigger `attempts_rollup` (also `last_exam_at`, `first_exam_at`, rollups `daily` and `user_weeks`, both WITHOUT ROWID); admin summary reads the rollup (about 11,400 rows instead of at least 1.49 million), cached 30 min, Refresh once per 10 min with `refreshedTooSoon`/`retryAfterSec` and a toast in `admin.html`; question statistics and saved counts moved to `GET /api/admin/difficulty` (loaded when the Content tab opens, cached 60 min, newest 3,000 exams as a row-number range); new `functions/_lib/config.js` reads `config/sync-config.json` for the admin routes only (bad values fall back with `configProblem`); client switches `lowLoadMode`, `conditionalPull`, `pullGapSeconds`, `fullPullHours`. Not touched: verification and email-sending code, the `/api/send-verification` middleware exemption and the middleware order.
**Counts [Certain, measured]:** backend 294 (+41), quota meter 37 (new file `backend-tests/quota.mjs`), front end 472 (sync 56, +5).
**Measured [Certain, local database]:** full pull 74 rows for 300 and for 3,000 exams (was about 380 and 3,100); unchanged pull 3; one exam + one topic sync 10 read / 8 written (was 4 written); admin summary about 11,400; statistics about 46,000 (cost is exams x questions per exam, because every question in a review counts as a row read).
**Findings left for later [Certain]:** `GET /api/admin/students` still costs about 553,000 reads per call (per-student subqueries, no cache): next quota fix (needs lifetime totals columns on `users`). Writes are now the tighter limit (76% of the daily cap on a night when all 600 students do 15 exams, usage assumption [Guessing]); merging the exam and topic batches into one version bump would save one write per sync. D1 dashboard console and `CREATE TRIGGER` [Guessing].
**Owner steps:** run `db/migrate-quota-round.sql` in the D1 console in 4 parts BEFORE uploading; then upload; then check `SELECT COUNT(*) FROM daily;`.
**Not verified [Certain, not run]:** the migration in the real D1 console, the new routes on the live site, the real Workers CPU time of a sync (the test reports local wall time only), `env.ASSETS` config reading on Cloudflare (it works in the local runner; [Likely] on Pages).

## 23. Round log (2026-12-11, quota follow-up)
**Starting point [Certain]:** origin/main `f0bc0f0` "Q Optimization" was byte-identical to the 22 delivered files, so the earlier baseline (backend 294, quota 37, front end 472) applied; the SQL of section 22 had been run (trigger present).
**Admin flash [Certain, reproduced]:** no timer in `admin.html`; a tab return after more than 15 s on Content called `show(true)`, which wiped the configuration and question caches, re-read GitHub (1 API request, 0 database rows), downloaded all 53 question files again (about 396 KB, cache-busted) and redrew inside the `page-enter` fade-and-rise animation. That the owner's "30 seconds" is tab or window switching is [Likely]. Fixed: a tab return only updates a label; on Content one quiet configuration check at most every 5 min, redraw only if GitHub differs; navigation re-reads the configuration after 60 s but keeps the question files; redraws of the current page have no entrance animation and are skipped when identical; manual Refresh keeps the shell. New: "Updated N min ago" next to Refresh (hidden under 36rem, text kept in the button title and label), countdown `m:ss` on the button during the 10-minute cooldown (the click then reloads site content only). `fe/probe-return.mjs` reproduces the old behaviour against any admin.html.
**Students list:** lifetime totals `all_exams`, `all_attempted`, `all_correct` on `users` (kept by the trigger, zeroed by admin remove), one pass over the accounts, cached 2 min (`adminStudentsCacheMinutes`), cache dropped by admin actions and account deletion: about 552,700 -> about 1,200 reads.
**Writes:** exam rows and topic rows in ONE batch; the trigger's single `users` update carries the version bump, epoch totals, lifetime totals and first/last exam; a topic-only sync carries one explicit bump; one corrective bump if exams were sent but none was inserted while a topic changed (race branch, no test). Writes per stored exam with its topic update: 8 -> 6 (exam only 6 -> 5 [Likely, derived]; topic only 2; biggest sync 195 -> 193). Per student per day [Guessing usage]: normal 150 reads / 33 writes, heavy night 410 / 96; 600 students on a heavy night 58% of the write cap (was 76%).
**Counts [Certain]:** backend 305, quota meter 44, front end 484 (sync 56, import 23, account 114, admin 133, pages 158).
**Owner steps:** run `db/migrate-quota-followup.sql` in the D1 console (4 parts, part 3 the trigger on its own), THEN upload. **Not verified:** the migration in the real console, Workers CPU, a real phone.
**Trap learned:** background test runs started in one tool call can be killed once that call returns; run each part inside one call that waits for it (the parts take 1 to 5 minutes).

## 24. Round log (2026-12-11, input hardening)
**Built (section 15 items 1 to 3):** shared `UI.esc`; search query and results, question, option, explanation, case, title, label and `data-*` values escaped in `ui.js` and `app.js`; 8 tests in `fe/part-pages.mjs` (158 -> 166). No server, D1, sync.js, verification, email or middleware change. Quota cost: none.
**Plan check:** the owner's older plan v3 was used by earlier chats by accident; sections 15, 16 and 18 here match full plan sections 19, 20 and 22 apart from header notes, and the verification points checked in code match full plan section 5.
**Not done:** `admin.html` full audit; moving `sync.js` to `UI.esc`; section 15 items 5 to 7. Ops and watchdog rounds are still unbuilt although the plan orders them before this one. Not verified on a real phone.

## 22. Round log (2026-12-11, verification email redesign and fixes)
**Owner feedback on the first real branded email (all fixed):** it landed in spam; the logo did not show in the Gmail app (broken external image) and could be dragged and downloaded on a PC; the design was disliked; the Arabic was disliked. **Also: the sending Gmail changed to `recall.vaults@gmail.com`** (the first account was stuck on a Google "we couldn't verify it's you" hold), so `MAIL_USER` and `MAIL_PASSWORD` in Cloudflare were replaced by the owner. The repo had moved on (quota optimisation round merged); this round was built on a fresh clone.
**Done:** email redesigned (light card, live-text wordmark that links to the app, no image, English only, no hidden text); quoted-printable text parts, real EHLO host, `Auto-Submitted`, shorter link; Resend sends Firebase's own email (a second sender is more likely to arrive); Google calls and SMTP steps time out, the app falls back after 20 s; Arabic removed from the email and from `auth-action.html`; a small English/Arabic pill button added to the verify window only (remembered in `dqb_verify_lang`, address stays left to right, other views stay English). Details: BACKEND_GUIDE 5j (update 2026-12-11).
**Owner preference to keep:** the owner dislikes the Arabic Claude wrote. Do not add Arabic anywhere new (including the planned maintenance notices in sections 13 and 17) without asking first.
**Counts [Certain, measured]:** baseline on the clean clone before this round: backend 304 passed and 1 failed (my own check asserted `customVerifyEmail` ships OFF, but the owner turned it ON; the check now accepts either), front end 489 passed and 3 failed (the same cause: my tests assumed the switch was OFF; the test harness now pins it). After: backend 309 (0 failed), front end 504 (sync 56, import 23, account 125, admin 133, pages 167; 0 failed), quota meter 44 (0 failed).
**Not verified [Certain, not run]:** real Gmail delivery and spam placement of the new design, the Gmail app rendering, Google's security-hold behaviour with the new account. Spam placement can only be judged by sending real emails to Gmail, Outlook, Yahoo and ZNU addresses.
**Upload list:** `functions/_lib/verifymail.js`, `functions/_lib/mail.js`, `functions/_lib/googleauth.js`, `functions/api/send-verification.js`, `assets/js/sync.js`, `assets/css/account.css`, `assets/css/auth-action.css`, `auth-action.html`, `backend-tests/run.mjs`, `backend-tests/fe/part-account.mjs`, `backend-tests/fe/part-pages.mjs`, `README.md`, `BACKEND_GUIDE.md`, `RECALL_HANDOFF_9.md`. (`config/sync-config.json` is NOT in the list: the owner's own `customVerifyEmail` value stays.)

## 23. Round log (2026-12-12, real logo, spam fixes, verify-window spam note)
**Owner feedback:** the redesigned email still landed in spam; the text wordmark replaced the logo ("butchered the branding": never asked for, only a clickable logo was wanted, not draggable); asked for a message in the verify window about spam and for an online search for more ways to avoid spam for this setup.
**Done:** the owner's logo exactly as supplied is back, embedded inside the message (inline attachment, no web fetch), clickable to the app, marked not draggable (best effort); a visible "check Spam or Junk, press Not spam" note in the verify window (English and Arabic); new settings `verifyLinkMode` (default `firebase`: Firebase's own link in the email; `branded`: our page) and `siteUrl` in `config/sync-config.json`; the server asks Firebase to continue back to the app. Details and the evidence: BACKEND_GUIDE 5j (update 2026-12-12).
**Search findings (sources: deliverability guides and security reports, all third-party):** a new sender has no history so authentication and behaviour decide; the strongest levers are recipients marking Not spam and replying, gradual volume, and a reputable link domain; pages.dev is the most abused cloud domain in phishing links; Postmaster Tools needs an own domain; recovery takes weeks.
**Counts [Certain, measured]:** backend 314 (was 309), front end 506 (sync 56, import 23, account 127, admin 133, pages 167; was 504), quota meter 44 (all 0 failed).
**Not verified [Certain, not run]:** real Gmail placement with the new link and logo, the Gmail app and Gmail web rendering of the inline logo and of the not-draggable marks (Gmail may ignore them).
**Owner steps:** upload the files; `config/sync-config.json` IS in this round's list (it carries the owner's `customVerifyEmail` value true plus the two new settings); test with a fresh alias; mark Not spam, reply, star and add the sender to contacts on a few test inboxes. **Question still open for the owner:** does the app have, or will it get, its own domain (links on it are the structural fix)?
**Upload list:** `functions/_lib/emaillogo.js` (new), `functions/_lib/verifymail.js`, `functions/_lib/mail.js`, `functions/_lib/googleauth.js`, `functions/_lib/config.js`, `functions/api/send-verification.js`, `assets/js/sync.js`, `assets/css/account.css`, `config/sync-config.json`, `backend-tests/run.mjs`, `backend-tests/fe/part-account.mjs`, `README.md`, `BACKEND_GUIDE.md`, `RECALL_HANDOFF_9.md`.


## 24. Round log (2026-12-12, branded link restored, logo fix)
- **Owner correction:** never swap the branded verification link for Firebase's; the goal is branded AND out of spam, $0.
- **Changed:** `verifyLinkMode` back to `branded` (file and code default); logo no longer a link; white plate removed; dark-ink logo added for mail apps that honour dark CSS; white outline tried and rejected by the owner.
- **Counts [Certain]:** backend 315, front end account 127 and pages 167 (0 failed). Sync, import, admin parts and the quota meter not run (their code did not change).
- **Open:** Gmail dark mode shows the navy logo on a dark card (option offered: navy badge with light ink). Inbox placement unproven. Resend still sends Firebase's unbranded email (ask owner).
- **Domain:** plan's `recall.qd.je` reportedly cannot be added to Cloudflare; `dpdns.org` / `qzz.io` are the candidates. A link-free 6-digit code is the other $0 option. Neither is built.
- **Upload:** `config/sync-config.json`, `functions/_lib/{config,emaillogo,verifymail}.js`, `functions/api/send-verification.js`, `backend-tests/run.mjs`, `README.md`, `BACKEND_GUIDE.md`, this file. No SQL, no new secrets.


## 25. Round log (2026-12-13, round N1: routing and URLs; BUILT, not yet on a phone)
**Done (plan section 18, N1 only):** table-driven `Router`, URL as single source of truth, replace on same page and on every redirect, stale-render guard, real `<a href>` for brand, breadcrumbs and Back buttons (cards and buttons use `data-href`; no JSON in attributes), a title per page, `dqb_last_page` removed (deleted on start, never read), URL privacy rules, exam address = parent + `/exam` with the per-tab marker `dqb_exam_live`, results and attempts addressed by their parent page, old links and `#module`-style hashes open the dashboard, unknown `#/...` shows "That page is not available." Details: BACKEND_GUIDE 5l, README "Links and Sharing". `layers.js`, `admin.html`, verification, e-mail and middleware code untouched; `sync.js` changed in two lines only (sign-out and account delete now `replace`). Input-hardening round confirmed on main (commit 9695010) before starting.
**Counts [Certain, measured]:** baseline on the clean clone (e3074c0): backend 315, front end sync 56, import 23, account 127, admin 133, pages 167 (506 total). After: backend 315, sync 56, import 23, account 127, admin 134, pages 332 (672 total), 0 failed everywhere. Quota meter not run (no server or D1 code changed).
**Checks that the new tests can fail:** with the stale guard disabled the stale-guard test fails (run on a scratch copy).
**Tests:** `fe/part-pages.mjs` +165 (router, history, redirects, exam address, privacy, titles, stale guard, resilience, pop-ups, hostile-data sweep); `part-admin.mjs` hidden-module check rewritten (no `dqb_last_page`; opens `#/m/URINARY`; Back check also asserts the address), the Last year check reads `data-href`; `harness.mjs` `boot({ hash, session })`.
**Decisions taken without asking (easy to change):** a topic called `start` or `exam` is read as a page when the address has no matching tail; the exam tail goes before the query (`.../start/exam?scope=examtype`); an older attempt shows `.../results` and a reload opens the attempts list (per-tab flag `dqb_older_attempt`); with sessionStorage blocked a refresh in an exam opens the topic page instead of continuing it (the exam is kept). A hidden-module link opened by an admin before the admin flag is known goes to the dashboard [Likely].
**Not verified [Certain, not run]:** real phones (gesture Back, WhatsApp and Samsung in-app browsers, Safari), the phone checklist below. jsdom cannot prove them; every router claim stays [Likely] until then.
**Not started:** N2 (stack-aware Back, scroll restore, "Exam paused" toast, focus), the ops and quota rounds.
**Quota cost:** none (no request added; static files unchanged in count).
**Upload list:** `index.html`, `assets/js/app.js`, `assets/js/ui.js`, `assets/js/storage.js`, `assets/js/sync.js`, `backend-tests/fe/harness.mjs`, `backend-tests/fe/part-pages.mjs`, `backend-tests/fe/part-admin.mjs`, `README.md`, `BACKEND_GUIDE.md`, `RECALL_HANDOFF_9.md`. No SQL, no secrets, no config change.

## 26. Round log (2026-12-13, round N2: Back agreement, scroll, exam pause, focus; BUILT, not yet on a phone)
**Owner's report after N1:** the app Back arrow and the browser Back button were disconnected (app Back from page 1 went to the dashboard, then browser Back went to page 1 again). **Cause [Certain]:** every link pushed an entry, including the Back arrow.
**Done (plan section 18, N2 only):** Back arrow and breadcrumbs go up without pushing (`history.back()`, `history.go(-n)` or replace); entries numbered in `history.state` with the list in `sessionStorage` `dqb_nav` (survives reload and duplicated tab, ignores pop-up entries, falls back to replace); scroll `manual`, saved only on leaving, restored after Back, Forward and reload, forward starts at the top; leaving an exam shows "Exam paused. Your answers are saved." with no dialog; focus to the page heading after each navigation (no ring on it); the same "That page is not available." line for in-page missing-module redirects. Details: BACKEND_GUIDE 5m, README "Back, Forward, scroll and focus". Verification, e-mail, middleware, `storage.js` and `sync.js` untouched. In the second N2 pass `layers.js` (a closing window gives up its history entry at once) and `admin.html` (numbered entries, crumbs go up, no drawer entry left behind) were changed on purpose.
**Counts [Certain, measured]:** baseline on a clean clone of main (N1, 426934d): backend 315, sync 56, import 23, account 127, admin 134, pages 332 (672 front end), 0 failed (the first sync run once gave 54 passed, 2 failed and 56/0 on every later run; cause unknown [Guessing: a leftover process]). After: sync 56, import 23, account 127, admin 134, pages 332, nav 85 (757 front end), 0 failed. Backend and the quota meter were not re-run: no server or D1 file changed.
**Decisions taken without asking (easy to change):** (1) the owner approved: the exam screen's Back arrow goes to the page the exam belongs to (the topic page), not the subject page. (2) With sessionStorage blocked the list lives in memory, so Back still steps back until a reload (the spec said replace; replace still applies after a reload, a foreign entry or a throwing history call). (3) Changed after the first phone look: the header brand, the Reset progress confirm and Abandon exam now go up too (the brand pushed in the first N2 build and Back returned to the page left: the owner's report). Cards and buttons that open a page are forward links and push. `admin.html` crumbs now go up too (see the multi-press line below). (4) Forward moves now start at the top (N1 never reset the scroll). (5) Reverted after the first phone look: the heading and brand link get NO ring. The first N2 build drew a ring round the heading on every page on Android (Brave) because the tests could not see rendering; the rule book says only links keep a visible focus style. (6) The N2 tests are a new part, `part-nav`, because `part-pages` already takes about 283 s. (7) Three `part-pages` checks changed on purpose: state is `{v,s,i}`, and a Back link no longer adds an entry. (8) "No flash": N1 already shows the skeleton only when the page is not warm; unchanged.
**Second phone report (several Back presses needed):** CAUSE [Certain, reproduced]: pop-up windows left a hidden history entry behind when a page change happened while they faded (Start a new attempt: 2 presses; Submit unanswered: up to 5, with the exam and results entries). FIXED: a closing window gives up its entry at once (`layers.js` `hide`), `navigate` and `_up` wait only until that step has finished (about 10 ms; measured under 140 ms from the tap to the new address, 200 ms when waiting for the animation), submit replaces the exam entry with the results, redirects step back instead of duplicating, leftover entries are stepped over, and `admin.html` crumbs go up without pushing. `layers.js` and `admin.html` are now changed files.
**Not verified [Certain, not run]:** real phones. Every N2 claim about gesture Back, swipes, in-app browsers and scroll feel is [Likely] until the checklist below is done.
**Upload list:** `assets/js/app.js`, `assets/js/ui.js`, `assets/css/styles.css`, `README.md`, `BACKEND_GUIDE.md`, `RECALL_HANDOFF_9.md`, `assets/js/layers.js`, `admin.html`, `backend-tests/run-frontend.mjs`, `backend-tests/fe/harness.mjs`, `backend-tests/fe/part-pages.mjs`, `backend-tests/fe/part-nav.mjs`.
**Phone checklist (N2).** Back agreement: (1) Dashboard, open a module, press the app Back arrow: dashboard; press the phone's Back: the app is left, not page 1 again; reopen and press Forward in the browser (desktop) or go again: page 1 returns. (2) Dashboard, module, subject, topic: press the Dashboard breadcrumb, then browser Forward: the module page. (3) Open a topic link pasted in a new tab: app Back goes to the subject; phone Back leaves the app. (4) Reload in the middle of a path, press the app Back arrow: it steps back, no extra page appears. (5) Open the account window, press the phone Back: only the window closes; then the Back arrow still works. (6) Private browsing: repeat (1). Scroll: (7) scroll a long module page, open a subject, press Back (app arrow, then the phone's gesture): the same place returns; Forward returns to the subject at its own place. (8) Open any page from a long list: it starts at the top. (9) Reload a scrolled page: it returns to the place. Exam: (10) in a running exam press the Back arrow, then repeat with the phone's Back gesture and the swipe: each time the topic page shows "Exam paused. Your answers are saved." with no dialog, and Continue resumes at the same question. Focus: (11) header brand: open a page, press Recall in the header, press the phone's Back: the app is left, not the page again; Reset progress from a page: same. (12) after opening any page there is NO outline round the heading (dashboard greeting, module title); with a screen reader the heading is announced; tabbing to a link or button shows its ring. (13) Several-press check: start a topic exam, answer one question, press Back, start the topic again and confirm "Start new attempt": ONE Back press from the new exam returns to the topic page. Submit an exam with unanswered questions (confirm): ONE Back press from the results reaches the topic page, and the pause after tapping the confirm button is not noticeable. Admin page: open a module, tap the Content crumb, press Back: it leaves the page, not the module again; create a topic: one Back returns to the subject. Safari: (14) tap Back and forward quickly ten times: nothing freezes and no "too many history changes" error appears. In-app browsers (WhatsApp, Samsung): repeat (1) and (7).


## 27. Round log (2026-12-14, email: deliverability fixes and new layout; BUILT, not yet in a real inbox)
- **Evidence [Certain]:** hand-written plain mail with the `pages.dev` link: inbox at 3 addresses. App mail: spam. Both originals pass SPF, DKIM, DMARC. Cause not known.
- **Changed:** standard MIME nesting; one opaque logo in a navy header; fluid layout in app colours and font stack; our `Message-ID` removed; `EHLO [127.0.0.1]`; `emailVariant` switch (`full`/`html`/`plain`, temporary). Branded link unchanged.
- **Counts [Certain]:** backend 317, front end account 127, 0 failed. Other parts and quota not run (no code they cover changed). Rendered in Chromium at 320 and 360 px, light and dark, image loaded and blocked: no sideways overflow.
- **Not verified:** Gmail app rendering and inbox placement. How to test: BACKEND_GUIDE 5j (update 2026-12-14). Remove `emailVariant` once the cause is known.
- **Open:** Resend still sends Firebase's unbranded email.

## 28. Round log (2026-12-15: resend rule, branded reset email, 1-hour links, blur language switch, motion rule)
- Built as approved; details in BACKEND_GUIDE 5j (update 2026-12-15). **Owner step first:** run `db/migrate-email-links.sql` in D1, then upload.
- **Counts [Certain]:** backend 329; front end account 131, pages 332, sync 56, admin 134, nav 85, import 23; 0 failed. Quota meter not run.
- **Not verified:** real inbox placement of the reset email, the blur on a phone.
- Unverified sign-ups now create small rows in `email_sends` / `email_links` (no readable address or code).

## 29. Round log (2026-12-15: motion CSS restored; owner test results)
- The `prefers-reduced-motion` CSS removed in round 28 is restored (only the docs were meant to change). Pages 332 and account tests rerun.
- **Owner-tested [Certain]:** verify and reset emails both miss Gmail spam. Outlook puts them in Junk: owner accepts this; do not change the email to fix it.
- Android Gmail sometimes shows the logo only after reopening the app: owner accepts; no change.

## 30. Round log (2026-12-15, the ops round: High-load mode, dashboard notice, maintenance, usage card; BUILT, not yet on the live site)
- **Built as section 17 and plan section 21 describe, with these decisions.** Design and behaviour are in BACKEND_GUIDE **5n** (read it first). New files: `assets/js/ops.js`, `assets/css/ops.css`, `functions/api/admin/ops.js`, `functions/_lib/opsconfig.js`, `maintenance.js`, `opsusage.js`, `db/migrate-ops-round.sql`, `backend-tests/fe/part-ops.mjs`. Changed: `_middleware.js` (maintenance step between token check and the email rule; the `/api/send-verification` exemption untouched), `config.js` (`parseSyncConfig`), `adminops.js` + admin `config.js` (`set_dashboard`), `summary.js` (reports `refreshCostRows`), `sync.js` (High-load, shared config fetch), `ui.js` (`dashboardHeadingHTML`, `refreshHeading`), `app.js` (waits up to 1.5 s for `Ops.ready`), `admin.html` (System tab tools; sets the `dqb_is_admin` hint after a successful load, clears it on 403), `index.html`, `config/modules.json` (`dashboardTitle`, `dashboardSubtitle`), `config/sync-config.json` (blocks added, all off), tests and harness.
- **Owner steps, in order:** (1) run `db/migrate-ops-round.sql` in D1 (two statements, one at a time); (2) optional: create `CF_ACCOUNT_ID`, `CF_D1_DATABASE_ID`, `CF_API_TOKEN` (read-only Account Analytics) as Cloudflare variables for the usage card; (3) upload the files; (4) open Admin, System tab.
- **Counts [Certain]:** backend 416; quota 49; front end sync 56, import 23, account 131, admin 134, nav 85, pages 332, ops 82; 0 failed.
- **Decisions to keep:** High-load "off" still allows the ONE `/api/state` read at sign-in (attaches the account; needed for guest-import decisions); there are no cloud resume saves in the client yet, so nothing to switch for them; the maintenance server check FAILS OPEN (missing table, bad value, database error = not in maintenance); ON writes the server switch first, OFF writes the file first; Arabic fields are optional and owner-typed, the app ships no Arabic for these (section 22 rule kept).
- **Not verified:** the real Cloudflare analytics field names for Pages Functions requests ([Likely] from the docs, never run against an account); look and behaviour of the gate and notice on a real phone; a real scheduled maintenance. Test the gate once at a quiet hour.
- **Open, not mine to change:** the student action dialog title shows names with `&` or `'` double-escaped (cosmetic, safe).
- **Test trap learned:** a fake-GitHub shortcut for `/commits` must match the exact path (`/repos/recall-med/recall4/commits`), or it hijacks the git "create commit" call; a test window that signed in must sign out before `close()` or a leftover timer ends the suite.

## 31. Round log (2026-12-16, the watchdog round: bad-file protection + watchdog; BUILT and tested, the owner steps in BACKEND_GUIDE 5o are not done yet)

Design: plan v3 section 21. Only this round was done. Email-sending code untouched.
- Baselines on main (ops round `c60c5b0` confirmed on main): backend 416, quota 49, sync 56, import 23, account 131, admin 134, nav 85, pages 332, ops 79 passed / 3 failed. The 3 ops failures were a test problem: the harness copied the real `config/sync-config.json`, which carries the owner's saved test notice and maintenance wording. Fixed in `backend-tests/fe/harness.mjs` (blank ops settings in the temp copy); ops then 82.
- Final counts: backend 424, quota 49, watchdog 118 (new), sync 56, import 23, account 131, admin 134, nav 85, pages 332, ops 83 (one new heading-layout check). No failures.
- ONE schema: `functions/_lib/schema.mjs` (pure `.mjs`, no imports). `opsconfig.js` and `config.js` re-export from it. `parseSyncConfig` now also reports wrong types for `cloudEnabled`, `customVerifyEmail`, `conditionalPull` and out-of-range `pullGapSeconds` (30-3600) / `fullPullHours` (1-168). New: `syncConfigErrors`, `modulesConfigErrors`, `questionFileErrors` (errors + warnings), `topicFiles`, `topicPath`.
- Admin endpoints `ops.js`, `config.js`, `commit.js`, `question.js` validate the resulting file before committing (422 `invalid_config` / `invalid_file`). A file that is already invalid blocks further admin saves to it until fixed on GitHub (deliberate).
- `scripts/validate-config.mjs` (Pages build command, Node 18+ APIs only), `scripts/watchdog.mjs`, `.github/workflows/watchdog.yml`, `backend-tests/watchdog.mjs`. `/api/health?db=1` carries `maintenance:{on,active}` (cached flag, no extra read).
- Verified with the owner's read-only Cloudflare access: Pages project `recall-med` has an empty build command, output dir empty, previews for all branches, build image v3 (Node 22); three failed production builds on 2026-10-28 never deployed (`deploy:idle`); the D1 analytics query returns real numbers (5,328 rows read, 52 written at the time).
- Decisions: alert on state change only (Actions cache, key per check and per file); maintenance mismatch re-checked for 10 minutes before it fails (also covers the first push that ships the new health endpoint); usage 50% warn / 70% fail; actions pinned to `@v4` tags (SHA pinning is optional hardening); an old health endpoint or a failed usage query alerts once, deleting the secret turns the usage check into "skipped".
- Phone dashboard (owner request in this round): `.dashboard__heading` wrapper (also in the skeleton), `flex:1 1 0; min-width:0`; quick buttons `align-self:flex-start`; notice icon top-aligned. Measured at 390 px: buttons stay at the same spot for normal, short and long notice.
- NOT verified: a real failed preview build on a test branch (owner step 5), the GitHub-side behaviour of the workflow (cache restore/save, failed-run email), Telegram.
- Next (not started): owner steps 1-5 of BACKEND_GUIDE 5o, then a look at the first real watchdog run.

## 32. Round log (2026-12-16, PWA round: install and app icon; BUILT, not yet on a phone)
- Design: plan v3 section 23. Details: BACKEND_GUIDE 5p. No service worker, server or D1 change.
- Baseline on main before the round: backend 424, quota 49, watchdog 118, sync 56, import 23, account 131, admin 134, nav 85, pages 332, ops 83; 0 failed. (These replace the older counts in section 2.)
- New: `manifest.webmanifest`, `icons/` (4 files), `backend-tests/pwa.mjs`. Changed: `index.html`, `assets/js/app.js` (theme-color on toggle), `scripts/validate-config.mjs`, `scripts/watchdog.mjs`, docs.
- Decisions: no second apple-touch-icon (the existing one already fits the spec); `theme-color` now follows `--bg` instead of navy.
- Owner steps: upload, then run the phone checklist in plan section 23. Open: Google sign-in inside the installed app is unverified; fallback `sw.js` only if a browser offers no Install.

- After the round, every suite was run one part per call: the baseline counts above unchanged, plus pwa 22. 0 failed.
- Fix after first phone check: v1 maskable icons looked too zoomed and off-centre in Brave. Replaced by `-v2` (84% size, re-centred). v1 files are unused and can be deleted. Re-ran pwa 22 and watchdog 118 only (no code change).

## 33. Round log (2026-12-17, last-attempt sync, step 1 PART A: BUILT and tested, not yet on the live site)
- Server: review and attempt totals up to 2000; optional `review.correct`, `review.solution`, `review.meta {title, partial, retry}` (no topic list: derive it from the keys); new `POST /api/history`; `/api/state` sends `lastExamAt`.
- App: stores the richer review; splits uploads by size; an exam the server refuses moves to `parked` in the sync store (last 20 kept) instead of blocking the queue.
- No SQL, no new variables. Email sending and middleware order untouched.
- Tests: backend 430, quota 49, watchdog 118, pwa 22, sync 58, import 23, account 131, admin 134, nav 85, pages 332, ops 83. One older sync check now waits for a running upload before reading the database.
- NOT built (part B): history download and backfill, second-device results/attempts, retry outcome merge, corrected-answer violet mark, data/corrections.json, on-device accuracy, removing the 30 summaries from the pull, history high-load switches and quota meter.

## 34. Round log (2026-12-17, last-attempt sync, step 1 PART B stage 1: history download; BUILT and tested, needs step1a on the live site first)
- App (`sync.js`): after a full pull whose `lastExamAt` is newer than the local cursor (`histSince`), `runHistory` calls `POST /api/history` newest first, 100 per page, with the cursor in the body (5 minute overlap, attempts de-duplicated by `attemptId`). The cursor lives in the sync store (`histSince`, `histBefore`, `histNewest`, `histWant`) and is cleared by a reset. An interrupted download resumes at the next pull. High-load `slow` waits 5 s between pages, `off` or maintenance pauses it. Every failure is quiet.
- The newest 40 non-retry attempts are rebuilt as full results (`dqb_last_results`) from the review plus the question files, so `/results` and `/attempts` work on a second device. The score and correct counts are recomputed from today's answer keys.
- The local attempts list now holds up to 500 entries (was 100).
- Tests: sync 61 (3 new: second device result, no duplicates and no cursor in URLs, more than one page), all other front-end suites unchanged and passing.
- NOT built yet (stage 2): retry results merged across devices, the violet corrected-answer flag, `data/corrections.json` and on-device accuracy, removing the 30 summaries from the pull (kept for now so older app versions keep working), quota meter figures for history, high-load switches tested in the UI.

## 35. Round log (2026-12-19, fix for step 1B: history download did not reach devices that were already signed in)
- Cause 1 [Certain]: the download started only after a full pull. A device signed in before the update normally gets an "unchanged" pull, so it never started (and a device with no cursor now starts it once on any pull).
- Cause 2 [Likely]: `/api/history` parsed and re-encoded every review (up to 100 per page), which can exceed the free plan's 10 ms CPU for larger accounts. Now the stored review text is spliced into the answer as it is, pages hold 40 attempts or 150,000 review characters, whichever comes first.
- A failed download is remembered in the sync store (`histErr`: code, status, time) and retried after 20, 40 and 60 seconds, then at the next pull.
- Known limit: attempts uploaded before step 1A with more than 300 questions (for example the GIT final) were stored without a review, so they appear in the attempts list but cannot be rebuilt as a result on another device.
- Tests: backend 431, sync 63 (new: full exams by subject and exam type, an already signed-in device without a cursor), all other suites unchanged and passing.

## 36. Round log (2026-12-21, full exam last score still missing on a second device)
- Not reproduced with test data (tests of full exams by subject and exam type, fresh and already-signed-in devices, all pass). Changes made on the likeliest causes:
  - A result is now rebuilt from the questions that still exist; one edited or removed question no longer cancels the whole full exam (it used to).
  - The reason a rebuild was skipped is kept in the sync store (`histLog`, last 10). Opening `recall-med.pages.dev/?histdiag=1` shows the download state, the last error and the log on screen after 4 seconds; a tap closes it. Nothing is shown without the flag.
- Known cause that cannot be fixed afterwards: an exam uploaded without a review (guest exams imported at sign-in, or finished before step 1A with more than 300 questions) has nothing to rebuild from.
- Tests: sync 67 (new: idle signed-in device receives a full exam and the page lookup finds it; a removed question), all other suites unchanged and passing.

## 37. Round log (2026-12-21, step 1 part B stage 2a: retries across devices, download hardening)
- A phone that stayed signed in once failed to receive a full exam while a freshly signed-in one received it; not reproduced. Hardened: a newer exam arriving during a running download makes it go round again (the cursor can no longer jump past an exam that was not fetched), and an epoch mismatch is written to `histLog` (readable at `/?histdiag=1`) instead of stopping silently.
- Retries: a topic's retry made on another device is folded into that topic's result. Each question keeps its newest outcome (`perQuestion[].at`, the time it was answered), so arrival order does not matter and repeating a retry changes nothing; a retry that arrives before its exam waits in `S.retryQ` (10 per topic, 20 topics). The local merge in `exam.js` now stamps `at` too. Retries of full exams are not merged, same as on the device that ran them.
- Tests: sync 69 (new: retry folded in, repeat changes nothing); pages 332, account 131, ops 83, import 23, admin 134, nav 85.
- NOT built yet (stage 2b): the violet corrected-answer flag, `data/corrections.json` and accuracy that follows it, removing the 30 summaries from the pull, quota meter figures for history, high-load switch tests in the UI.

## 38. Round log (2026-12-21, retry results did not reach the other device: root cause)
- Root cause [Certain, reproduced through the real practice path]: for a retry, `ExamEngine.submit()` returns the MERGED topic result (for the page), and the sync hook queued that object. The server therefore received a retry with the whole topic's totals and score, no per-question review, and no retry flag. Effects: nothing to fold on the other device, the attempts list showed an extra normal-looking attempt, and the server's running totals counted the topic again. This predates step 1.
- Fix: `exam.js` keeps the run itself in `ExamEngine.lastRun` and the sync hook uploads that. Unchanged for every non-retry exam.
- Already uploaded retries from earlier test sessions stay wrong on the server (only test accounts). Their effect on server totals can be cleared with the admin per-student reset if the numbers matter.
- Tests: sync 71 (new: the real practice path uploads the run itself with its own totals and retry flag, and the other device shows the merged result), pages 332, account 131, ops 83, import 23, admin 134, nav 85.

## 39. Round log (2026-12-22, step 1 part B stage 2b-1: corrected answer keys)
- `config/corrections.json` (`{version:1, items:[{k, from, to, at}]}`, `k` = `module|examType|subject|topic|questionId`, the same key a stored review uses). It lives in `config/`, not `data/`, because `data/` is checked as question files. Checked by `validate-config` and by `correctionsErrors` in `functions/_lib/schema.mjs`.
- Admin save (`functions/api/admin/commit.js`): when a `q_edit` changes `answer`, the same commit also updates `config/corrections.json` (one entry per question: `from` stays the first key, `to`/`at` follow the latest edit; changing it back removes the entry). Helpers `correctionKey` and `recordAnswerChange` in `adminops.js`. The bundled commit itself is not exercised by the fake GitHub of the tests (it has no git trees), so the helpers are tested directly. Please confirm once on the live site (see the check below).
- App: `UI.setCorrections` (loaded at start, not awaited), `UI.applyCorrections` (results: new key, score recomputed both ways), `reviewItem` (Incorrect and Saved), `rvRow(changed)`: violet flag mark and a note on all review pages. Incorrect list rule: a question that is now right stays in the list, with the flag and "Your answer matches the new key" (decision 1a). The retry buttons still use the stored result.
- Known gap (as designed): an answer changed by editing the file on GitHub directly is not recorded.
- Tests: backend 444, watchdog 118 (three assertions no longer hard-code 60 question files / 2 config files), quota 49, pwa 22, sync 73, pages 332, account 131, admin 134, ops 83, import 23, nav 85.
- NOT built (stage 2b-2): account accuracy that follows corrections (device computes it from full history plus the corrections file), removing the 30 summaries from the pull, quota figures for history, high-load switch tests.

## 40. Round log (2026-12-24, step 1 part B stage 2b-2: flags after refresh, accuracy, lighter pull)
- Flags disappeared after a refresh: the corrections file was fetched without waiting, so review pages could draw before it arrived. Now the copy saved on the device (`dqb_corrections`) is applied at once, the file is fetched with a 1.5 s limit before the first page, and the saved copy is refreshed. Offline keeps the flags.
- Dashboard accuracy follows corrections: while the history downloads, each attempt is compared with the corrections (`accDeltaOf`; a right answer that is now wrong is -1, a wrong one that is now right +1). Only attempts that differ are kept in `S.accDelta`; `setLocalStats` adds the sum to the server's totals. When the corrections change (`S.accSig`) the history is read once more. The server's own totals stay "as answered" (admin views).
- The pull no longer carries the 30 attempt summaries (`functions/_lib/db.js`). Attempts come from `POST /api/history` only. Older app versions already open will not show their attempts list until they are reloaded.
- `/api/history`: the page marker's id is accepted as any string up to 64 characters (it is only compared, never stored).
- Measured (quota test): full pull 44 rows read (was 74); one history page of 40 exams 86 rows; a new device with 300 exams downloads them in 8 pages, 653 rows, once. Saving an exam is unchanged (5 to 6 rows written).
- Tests: backend 444, quota 51, watchdog 118, pwa 22, sync 79 (new: corrections kept after refresh and offline, accuracy in both directions, high-load `off` makes no history call, `slow` waits between pages), pages 332, account 131, admin 134, ops 83, import 23, nav 85. Four older tests that read attempts from the pull now read them from the history.
- Also in this zip: `backend-tests/fe/harness.mjs` gained `net.corrFile`; `sync.js` carries the earlier history-download robustness code that had not been shipped yet.
- NOT built: IndexedDB (step 2), a "restoring your history" screen, the guest nudge (off by default).

## 41. Round log (2026-12-26, step 2: IndexedDB for the heavy history)
- `storage.js`: the attempt history (`dqb_exam_history`) and the detailed results (`dqb_last_results`) live in IndexedDB (database `recall`, store `kv`) when the browser has it. They are read into memory once at start (`Storage.heavyReady`, awaited by the app and by the sync before they read anything), so every page keeps reading them synchronously; each change is written through in one write per burst. Everything small and instantly-saved (exam in progress, settings, progress, flags, Incorrect list, stats, counts) stays in localStorage.
- One-time move: copied to IndexedDB, read back and compared, and only then deleted from localStorage. If both copies exist they are merged (history by attempt id, results by newest). Any failure (no IndexedDB, blocked, mismatch, write error) leaves localStorage untouched and the app in the previous mode (`Storage.heavyMode()` is `local`; reason in `Storage._heavy.note`, also visible at `/?histdiag=1`). A later failed write keeps a copy in localStorage.
- Limits (`Storage.caps()`): IndexedDB mode keeps 100 detailed results and 3,000 history entries (was 40 / about 1.5 MB and 500); the simple mode keeps the old limits. The history download rebuilds up to that many results.
- Several tabs: when a tab becomes visible again it takes the other tab's copy if it has nothing waiting to be written (`rev` marker). `navigator.storage.persist()` is requested once, quietly.
- `resetAll` and `wipeHistory` now go through `_delete`; the safety backup made at sign-in reads the history through `Storage` (it may not be in localStorage any more).
- "Restoring your history…" (`UI.restoreBar`): a slim bar at the bottom, shown only on a device with no history while more than one page has to be downloaded; it counts against the account's completed exams and disappears at the end.
- Tests: new part `idb` (13: move and read-back, reload, two tabs, no IndexedDB, failing IndexedDB, 60 results kept, guest import and second device in IndexedDB mode, the restore bar) using `fake-indexeddb` (devDependency of `backend-tests`; run `npm install` there once). Other suites unchanged and passing: sync 79, pages 332, account 131, admin 134, ops 83, import 23, nav 85, pwa 22.
- Not verified on real hardware: IndexedDB behaviour on the owner's phones, eviction under storage pressure, memory use with 100 large results.

## Cross-device resume (2026-12-29)
- Saved only when a student leaves an unfinished exam (tab hidden, page close, leaving the exam). Unchanged exams are skipped. High-load mode: no saves.
- D1 table `sessions` (one row per topic, plus `current`), 14 days, at most 10 rows. A save writes 2 rows (the row and `users.data_version`).
- The pull sends summaries only. The answers are fetched with `POST /api/session` when Resume is tapped. No key appears in a URL.
- Cleared by: the attempt upload, abandon, reset, account delete, admin removal. Sign-out clears the device only.
- Code: `assets/js/resume.js`, `functions/api/session.js`. Test: `node fe/part-resume.mjs`.
- Deploy order: run `db/migrate-sessions.sql` in the D1 console FIRST, then upload the files. The other way round breaks sync.
- Not yet checked on a phone.

- Fix: a finished or abandoned exam leaves a closed row in `sessions` (payload `{}`), so an older copy from a closed tab cannot bring the card back. No new SQL. Costs 2 writes per finished exam.

## 42. Round log (2026-12-30, hardening round: BUILT and tested, not yet on the live site)
- Privacy notice in the account window (`sync.js`, `account.css`) and README "Privacy". The old account line "combined usage totals only" was false (admins see per-student rows) and is gone.
- Fixed: the student action dialog title escaped names twice (`admin.html`).
- Tests: `fe/harness.mjs` now blanks `config/corrections.json` in the temp copy (the real entries for CPM pharynx 2 to 4 hit the fixtures: 3 failures in `pages` on untouched main). New checks: admin title, resume and finish quota figures.
- Docs: BACKEND_GUIDE 5q (emergency exit, rate limit, recovery, load table). No SQL, variables, email code or middleware change.
- Baseline on main `0008b29` before changes: pwa 22, watchdog 118, backend 444, quota 52, sync 79, import 23, account 131, admin 134, pages 329 passed / 3 failed, nav 85, ops 83, idb 14, resume 11.
- After: pwa 22, watchdog 118, backend 444, quota 54, sync 79, import 23, account 131, admin 135, pages 332, nav 85, ops 83, idb 14, resume 11; 0 failed.

### Pilot-readiness checklist
Do these in order. Write the date and result next to each.

**P0. Fix three wrong answer keys (live now)**
1. Open `recall-med.pages.dev/admin.html`, Content, CPM card, Final Exam, Anatomy, Pharynx.
2. Edit question #2: select **Pharyngeal tonsil** (C), press Apply edit.
3. Question #3: select **Internal laryngeal nerve** (B), Apply edit. Question #4: select **Buccopharyngeal fascia** (D), Apply edit.
4. Press Save on the bottom bar. You should see one new commit on GitHub, and `config/corrections.json` with an empty `items` list.
Result: ______

**P1. First real admin Save:** done. `main` holds admin commits (`39b9285`, `e506a4b`). P0 is a further check.

**P2. Firebase API key restriction (plan section 19, S7)**
1. Open `https://console.cloud.google.com/apis/credentials?project=recall-med`.
2. Click the browser key (ends `g9j74cU`). Decline any "free trial" or "activate" offer.
3. Under Application restrictions you should see **Websites** selected, with `https://recall-med.pages.dev/*` and `https://recall-med.firebaseapp.com/*`.
4. If not, add them, Save, wait 5 minutes, then sign in by email and by Google in a private tab. If sign-in breaks, set it back to None and report the message.
Result: ______

**P3. Firebase authorized domains**
1. Open `https://console.firebase.google.com/project/recall-med/authentication/settings`.
2. Click Authorized domains. You should see `recall-med.pages.dev` and `recall-med.firebaseapp.com` (`recall-med.web.app` is normal; `localhost` may be absent).
3. A domain you do not recognise: do not delete yet, report it.
Result: ______

**P4. Real email delivery (Gmail, Outlook, ZNU)**
For each address:
1. Private tab, `https://recall-med.pages.dev/?cloud=1`, header **Sign in**, Create account.
2. You should see the verify window. Check Inbox, then Spam/Junk, for up to 5 minutes.
3. Open the link. The app should notice and show the account.
4. Sign out, Sign in, Forgot password, enter the address. Check the reset email the same way.
5. Sign in, account window, Delete account.

| Address | Verify: Inbox / Junk / none | Reset: Inbox / Junk / none | Link works |
| --- | --- | --- | --- |
| Gmail | | | |
| Outlook | | | |
| ZNU | | | |

Earlier results: Gmail inbox, Outlook Junk (accepted). ZNU has not been tried. Pass = the email arrives within 5 minutes and the link works.

**P5. D1 point-in-time recovery (look only, never press Restore)**
1. `dash.cloudflare.com`, Storage & Databases, D1 SQL database, `recall-db`.
2. Look for a **Time Travel** tab [Likely: seen in another user's report, not in your account].
3. Open it. Write down whether it offers a date/time, and the oldest date it accepts. Expected on free: 7 days back [Likely].
4. Also open Workers & Pages, Plans (or Billing): the plan should read Free.
5. No tab: write "no dashboard tab" and report it. Recovery would then need a command-line tool.
Result: tab yes/no ______ oldest date ______
If a restore is ever needed: turn maintenance on, note the time, then ask for help before pressing anything. It rewinds everyone; exams saved after that moment are lost, phones are unlikely to upload them again [Likely], and deleted accounts come back.

**P6. Kill-switch drill** (below). Result: ______

**P7. Rate-limit rule**
1. `dash.cloudflare.com`, look at the account home for Websites / Domains.
2. **No domain listed: there is no zone.** Write "accepted: no edge rate limit" (what it leaves open: BACKEND_GUIDE 5q). Stop here. No zone is recorded for this project, so this is the expected branch [Likely].
3. Domain listed: open it, Security, WAF (or Security rules), Rate limiting rules, Create rule. Name `api-limit`. Field URI Path, operator starts with, value `/api/`. Characteristics IP. 5 requests per 10 seconds (test value). Action Block, duration 10 seconds. Deploy.
4. Test: open `https://YOUR-DOMAIN/api/health` and reload 8 times quickly. You should see a Cloudflare "rate limited" page (error 1015). The same on `recall-med.pages.dev` will not block: that is the bypass.
5. Edit the rule to **100** requests, Deploy. Then sign in on the domain and finish one exam: sync must work. Before using the domain for students it must also be added to Pages custom domains, the key restriction and Firebase authorized domains.
Result: ______

**P8. Pilot addresses:** give the 30 students `https://recall-med.pages.dev/?cloud=1` (`cloudEnabled` stays false).

### Kill-switch drill
Pick a quiet hour, never in an exam week: maintenance blocks **everyone**, including guests using the question bank now. You need: your admin device; a private/incognito window that has never signed in as admin (your admin browser is never blocked); one verified test student account signed in there at `/?cloud=1`. The dashboard notice must be off.

**Query Q** (Cloudflare, D1, `recall-db`, Console):
```
SELECT key, datetime(updated_at/1000,'unixepoch','+2 hours') AS saved_cairo, length(payload) AS size FROM sessions ORDER BY updated_at DESC LIMIT 5;
```

**A. High-load mode**
1. Student window: start a topic exam, answer one question, switch to another tab for 5 seconds. Run Q: a row with the time now and size above 2.
2. Admin, System, High-load mode: switch on, Level Slow, "Ends automatically at" 30 minutes from now, Save. You should see "High-load mode saved: ON".
3. Cloudflare, Workers & Pages, recall-med, Deployments: wait for Success.
4. Student window: reload. The dashboard should say "Busy right now". The account window should say cloud sync is running slowly.
5. Resume the exam, answer another question, switch tabs for 5 seconds. Run Q: **time and size unchanged** = session saves are stopped.
6. Switch High-load off, Save, wait for Success, reload the student window. Answer one more, switch tabs, run Q: the time moves forward.

**B. Maintenance, normal exit**
1. Admin, System, Maintenance: When = Now, write a real title and message (the saved ones say "This is a test"), Preview, Turn on maintenance, confirm. You should see "Maintenance is ON".
2. Wait for the deployment Success, then reload the student window. Expect a full page: your title and message, "Your saved progress on this device is safe.", a Check again button and an Admin link.
3. Your admin device: the app still works and the dashboard says "Maintenance mode is ON".
4. Turn off maintenance. The student window should come back by itself within about 3 minutes.

**C. Maintenance, emergency exit (without the dashboard)**
1. Turn maintenance on again as in B1 and wait until the student window is blocked.
2. D1 Console: `UPDATE app_settings SET value = '{"on":false}' WHERE key = 'maintenance';`
3. GitHub, repository recall4, `config`, `sync-config.json`, pencil icon. Find `"maintenance"` and change the `"on": true` directly under it to `"on": false`. Change nothing else. Commit changes, directly to main.
4. Deployments: Success. Student window: press Check again. The page reloads within about 2 minutes.
5. Admin, System: maintenance shows off.

Note: a page already open can take up to 15 minutes to notice a switch; reloading is immediate.

| Step | Date/time | What students saw | Pass/fail |
| --- | --- | --- | --- |
| A High-load on: saves stopped | | | |
| A High-load off: saves resume | | | |
| B Maintenance on/off | | | |
| C Emergency exit | | | |
