# Recall backend guide and handoff

Last updated 2026-11-20 (v10: four exam types plus Last Year buttons, staged admin edits saved as one commit via `/api/admin/commit`, mixed runs and partial exams upload; see 5f. Earlier: admin v3: drill-down Content manager, topic and module visibility, closable-only-by-X popups; earlier: account name, navy avatar, Sync now cooldown). This file explains how the cloud side of Recall works, how to add features to it, where the project stands, and how to continue in a new chat. The older handoff files (`Recall_Cloud_Sync_Handoff_Phase3a_Status.md`, the original plan and `Recall_Security_Update_for_Next_Chat.md`) are superseded by this one where they disagree. The security update is merged into section 11.

Confidence tags used below: **[Certain]** checked in code or tests, **[Likely]** strong inference, **[Guessing]** not measured.

---

## 1. What exists

Recall is a static site (plain HTML, CSS, JavaScript, no build step) that works fully as a guest with progress saved in the browser. On top of that sits an **optional** account layer: sign in, and progress, incorrect questions, flags and exam history sync across devices.

| Layer | Choice | Where it lives |
| --- | --- | --- |
| Front end | Static files, Cloudflare Pages, auto-deploys from `main` of `github.com/recall-med/recall4` | Live at `https://recall-med.pages.dev` |
| Sign-in | Firebase Authentication (Spark plan, no card). Google and email/password. | `assets/js/auth.js` |
| API | Cloudflare Pages Functions | `functions/api/*` |
| Database | Cloudflare D1 (SQLite), database `recall-db`, bound as `DB` | `db/schema.sql` |
| Sync engine and account window | Wraps the existing storage code, does not edit it | `assets/js/sync.js`, `assets/css/account.css` |
| Switch | `config/sync-config.json` (`cloudEnabled`) | Currently `false` |

Cloudflare settings that matter: env var `FIREBASE_PROJECT_ID=recall-med`; Functions set to **Fail closed** (a capped day returns an error, never HTML); D1 bound as `DB` on Production. `ADMIN_UIDS` (admin dashboard) and `GITHUB_TOKEN` (question editor, an **encrypted secret**, optional `GITHUB_REPO`, default `recall-med/recall4`) are set only here in Cloudflare, never in code. Firebase Firestore and Storage must stay **off** (they can prompt for billing).

Do not add a root `package.json` or a root `wrangler.toml` to the repo. Either can override dashboard settings or trigger a build step.

---

## 2. Repository map (cloud-related files)

```
config/sync-config.json         the on/off switch, quota switches, and (ops round) highLoad / notice / maintenance
_headers                        security headers for the static site (Cloudflare Pages)
db/schema.sql                   the tables (applied to recall-db); db/migrate-*.sql are the one-off upgrades, newest: migrate-ops-round.sql
functions/
  _lib/adminops.js              pure helpers shared by the admin endpoints (validate/apply one config or question change)
  api/admin/commit.js           staged edits -> one commit (see section 4)
  _lib/auth.js                  verifies Firebase tokens (hand-written WebCrypto RS256, no libraries); verifyClaims() returns the claims
  _lib/db.js                    touchUser, JSON helpers
  _lib/http.js                  json(), readJson(), HttpError, errorResponse()
  _lib/merge.js                 the conflict rule (server copy)
  _lib/validate.js              LIMITS and input checks
  _lib/names.js                 name rules and the small blocklist (server copy)
  api/_middleware.js            runs before every /api route: checks the token, sets data.uid and data.authTime
  api/health.js                 public check
  api/state.js                  full account state
  api/sync.js                   upload changes and receive merged state
  api/reset.js                  reset progress
  api/session.js                in-progress exam transfer (server done, no front end yet)
  api/account.js                POST {confirm:"delete"}: delete everything for the user
  api/profile.js                POST {firstName, lastName?}: save the display name
  api/admin/summary.js          admin totals (also reports the exact rows its last recount read)
  api/admin/ops.js              ops tools: usage card data, saves High-load mode / notice / maintenance (section 5n)
  _lib/opsconfig.js             strict checker for the ops settings (admin save and server config)
  _lib/maintenance.js           the maintenance switch (app_settings row), 30 s cache, fails open
  _lib/opsusage.js              Cloudflare analytics, GitHub commit count, last recount cost
assets/js/ops.js                browser side of the ops settings: one shared fetch of sync-config.json, notice, High-load, the maintenance gate
assets/css/ops.css              the gate, the heading notice and the admin usage meters
assets/js/sync.js               sync engine, account window, guest import, reset/delete flows, name, Sync now cooldown
assets/js/names.js              name rules and blocklist (browser copy, generated from _lib/names.js; a test checks they agree)
assets/js/auth.js               Firebase provider (loaded on demand)
assets/css/account.css          account window, loading cover and toast colours (additive file)
backend-tests/run.mjs           backend tests (local Worker + local D1)
backend-tests/run-frontend.mjs  front-end test runner (runs the parts below; see section 2)
backend-tests/fe/harness.mjs    shared setup of the front-end parts (local site + D1, jsdom devices, check/until helpers)
backend-tests/fe/part-*.mjs     the parts: sync, import, account, admin, pages (each boots its own stack on its own ports)
```

`storage.js`, `exam.js` and `app.js` were **not** changed for sync. `sync.js` wraps their methods at load time.

---

## 3. Data model

```
users(uid PK, reset_epoch, session_version, created_at, last_seen, settings, session, first_name, last_name, email, blocked, is_admin,
      data_version, stat_exams, stat_attempted, stat_correct, stat_time, last_exam_at, first_exam_at,
      all_exams, all_attempted, all_correct)   -- last 10: quota round and follow-up (5k)
scopes(uid, scope_key, progress, incorrect, flags, version, PK(uid, scope_key))
attempts(uid, attempt_id, epoch, created_at, client_ts, module, exam_type, subject, sub_subject,
         scope, score, correct, total, attempted, time_sec, review, PK(uid, attempt_id))
daily(day, hour, module, subject, exams, attempted, correct, time_sec, PK(day, hour, module, subject)) WITHOUT ROWID   -- admin rollup, no identity
user_weeks(uid, week, PK(uid, week)) WITHOUT ROWID                                                                 -- admin retention rollup
TRIGGER attempts_rollup AFTER INSERT ON attempts  -- ONE users-row write per stored exam: data_version, stat_*, all_*, last/first_exam_at; plus daily and user_weeks (5k)
```

- `scope_key` = `MODULE|examType|subject|subSubject`, four parts, each `[A-Za-z0-9_-]{1,40}`.
- The cloud stores **question ids only**, never question text. Text is rebuilt from `data/**.json`. **Question ids are permanent**: never renumber or reuse one, or students' incorrect and flagged lists point at the wrong questions.
- Statistics are **derived from attempts** on the server (since the quota round as running totals on the `users` row, kept by a trigger that fires only for rows really inserted). There are no client-side counters to double count. `attempt_id` is the primary key and inserts use `INSERT OR IGNORE`, so a resent exam is stored once.
- The server stores each person's **email** (taken from the verified sign-in token, lower-cased, refreshed when it changes; accounts that have not signed in since this began have none) and the **display name** (`first_name` required, `last_name` optional). Names are not unique, can be changed any time, are kept by Reset progress, and are removed by Delete account. Emails and names are returned only by the admin-only `/api/admin/students` route, never by `/api/admin/summary`. A future leaderboard can read names from `users`.

### Conflict rule (same code on server `merge.js` and client `sync.js`)

Each synced entry is `{epoch, rev, updatedAt, ...}`. The winner is: higher `epoch`, then higher `rev`, then later `updatedAt` (client time clamped to server time), then a string compare as a final tiebreak. Removals are **tombstones** (`removed: true`). **Flags ignore the epoch**, so they survive resets.

### Reset

`POST /api/reset {fromEpoch}` raises `reset_epoch` by one, only if it still equals `fromEpoch` (safe to repeat). Older-epoch progress, incorrect answers and attempts are ignored on read. A device that was offline during a reset has its stale data dropped (`droppedStale: true`) and adopts the reset.

---

## 4. API reference

All JSON. Everything except health needs `Authorization: Bearer <Firebase ID token>` whose `email_verified` claim is `true`. The user id always comes from the verified token, never from the request body. A token that is valid but not verified gets `403 email_not_verified` (see section 5h).

| Route | Purpose |
| --- | --- |
| `GET /api/health` | `{ok:true}`. `?db=1` also checks the database binding. Public. |
| `GET /api/state[?v=<dataVersion>]` | Epoch, settings, session, scopes, derived stats, `lastExamAt` (time of the newest exam, tells a device whether it has to download more history), `dataVersion`. The attempts are no longer part of this answer: a device downloads them with `POST /api/history`. With `?v=` equal to the account's current version the answer is `{ok, unchanged:true, isAdmin, epoch, dataVersion, serverTime}` (about 3 rows read). A wrong, stale or malformed `v` just gets the full state |
| `POST /api/history` | Body `{since?, before?:{at,id}}`. The caller's attempts in the current reset epoch with reviews, newest first, at most 40 (fewer if large, about 150,000 characters of review per page); `next` is the `before` for the following page. Read only. Not used by the app yet. |
| `POST /api/sync` | Body `{baseEpoch, deviceId, knownVersion?, scopes?, attempts?, settings?}`. Exams and topic rows are written in ONE batch. Returns merged scopes, stats, accepted and rejected attempt ids, `dataVersion` and `inSync` (true only when the sent `knownVersion` was current at the start and nothing else changed the account meanwhile, so the device may skip a full pull) |
| `POST /api/reset` | Body `{fromEpoch}` |
| `GET/PUT /api/session` | In-progress exam transfer with explicit takeover. Server tested, **no front end yet** |
| `POST /api/send-verification` | No body. Callable with an UNVERIFIED token (the only such route). Emails the token's own address a verification link from the project Gmail; `{ok:true}`, `{ok:true, alreadyVerified:true}`, or `503 custom_email_unavailable` / `429 too_soon` / `502 email_failed` (the app then uses Firebase's email). Section 5j. |
| `POST /api/profile` | Body `{firstName, lastName?}`. Letters, spaces, hyphen, apostrophe, period; 1 to 30 characters each; a small blocklist (`functions/_lib/names.js`) answers 400 `bad_name`. `/api/state` returns `profile` (or `null`). |
| `POST /api/account` | Body `{confirm:"delete"}`. Needs a sign-in no older than 10 minutes (otherwise 403 `recent_login_required`). Deletes attempts, scopes and the user row in one atomic batch. Repeating it is harmless |
| `GET /api/admin/summary[?refresh=1]` | Admin only (uid listed in `ADMIN_UIDS`). Aggregates only, read from the `daily` rollup, cached 30 minutes (`adminSummaryCacheMinutes`); `refresh=1` recomputes at most every 10 minutes (`adminRefreshGapMinutes`), otherwise answers from the cache with `refreshedTooSoon:true` and `retryAfterSec`. Always carries `generatedAt`, `serverNow` and `nextRefreshAt` (the "Updated N min ago" label and the Refresh countdown use them). Front end: `admin.html` |
| `GET /api/admin/difficulty[?refresh=1]` | Admin only. `{items, saved}`: per-question answer counts (newest `difficultyMaxAttempts` exams, last 90 days) and questions saved by most students. Loaded only when the Content tab opens; cached `difficultyCacheMinutes` (60) and a refresh cannot shorten that |
| `GET /api/admin/students` | Admin only. One row per account: name, email, joined, last exam, exams, accuracy, blocked, `is_admin`, `owner`; also `me.owner`. |
| `POST /api/admin/student` | Admin only. `{uid, action: "remove" / "unblock" / "make_admin" / "remove_admin"}`. `make_admin` and `remove_admin` are **owner only** (owners are the uids in `ADMIN_UIDS`; their rights cannot be changed in the app). An admin account cannot be removed until its admin rights are taken away. Remove deletes the person's cloud data and blocks the account (`users.blocked = 1`): every API call then answers 403 `account_blocked`, and it cannot delete its own row to start over. An administrator cannot be removed. The Firebase login is not touched. |
| `GET/POST /api/admin/config` | Admin only. (POST also takes `set_dashboard {title, subtitle}` for the dashboard heading.) GET returns `config/modules.json` fresh from GitHub plus its version. POST `{action}`: `set_module {moduleId, ongoing?, hidden?}` (ongoing is exclusive), `set_topic {moduleId, exam, subject, topicId, label?, professor?, hidden?}`, `add_topic {moduleId, exam, subject, label, professor?}` (creates an EMPTY data file first, then registers the topic with `hidden: true`). Read-modify-write on the newest file, retried once if someone committed in between. Names: 80 / 60 characters, `< > " ` \\` refused, straight apostrophe stored as a typographic one (the app puts names inside HTML attributes). Needs `GITHUB_TOKEN`. |
| `GET/POST /api/admin/ops` | Admin only (section 5n). GET: switch state, the ops part of `config/sync-config.json` read fresh from GitHub, usage numbers (cached 30 min). POST `{action:"save", highLoad?, notice?, maintenance?}`: checks each block strictly, checks the whole file again, commits it; maintenance also moves the server switch. |
| `POST /api/admin/commit` | Admin only. `{ops:[...]}`: the staged edits of the admin dashboard as ONE commit on `main` through the Git Data API (read at the head commit, one tree, one commit, fast-forward only; retried once if `main` moved). Ops: `add_topic`, `set_module`, `set_topic`, `set_redline {moduleId,exam,url}` (https link; empty url removes it), `remove_topic {moduleId,exam,subject,topicId}` (config entry AND data file deleted in the same commit; already gone = ignored), `q_add`, `q_edit {path,id,patch,base}`, `q_del {path,id,base}`; applied in that fixed order. All or nothing. `q_edit`/`q_del` carry `base` (the values the admin saw); if GitHub no longer matches it, 409 `conflict` naming the question and nothing is committed. A removed id that is already gone is ignored; a topic may be emptied; ids are never renumbered. Max 300 ops and 256 kB per save (413/400 otherwise). Returns `{commit, changed, files, config, idMap}`. `GET /api/admin/config` also returns `files`: every `data/*.json` on `main` (one recursive tree call; null when GitHub cannot say). Shared checks live in `functions/_lib/adminops.js`. |
| `GET/POST /api/admin/question` | Admin only. Edits, **adds** (`action:"add"`, next free id) or **removes** (`action:"delete"`, other ids are never renumbered, the last question of a topic cannot be removed, and a `nextId` counter in the file stops a removed id from ever being handed out again) ONE question in `data/<a>/<b>/<c>/<d>.json` through the GitHub API as one commit on `main`; Pages redeploys. GET without an id returns just the file version; `full=1` returns the whole topic fresh. `meta.totalQuestions` is kept true on add and delete. Needs `GITHUB_TOKEN`. 409 if the file changed since it was opened. Formatting of the file is kept. |

Errors look like `{ok:false, error, message}`. D1 quota errors become 503 `resource_exhausted`.

Limits (`functions/_lib/validate.js`): 256 KB body, 200 entries per sync, 40 scopes, **30 attempts per call, 60 attempts per hour per user**, review up to 300 questions, session 64 KB, settings 2 KB, one progress entry 1 KB.

### Token checks (`functions/_lib/auth.js`)
Algorithm RS256, `kid` present in Google's key list, signature, issuer `https://securetoken.google.com/recall-med`, audience, expiry, issued-at, and a valid `sub`. A test-only key override is honoured **only** when the request host is localhost. `functions/api/_middleware.js` then requires `claims.email_verified === true` (the boolean; a missing claim or the string "true" is refused) for every route except `/api/health`, admin routes included.

---

## 5. How the front end syncs (`assets/js/sync.js`)

- Local first: the app always reads and writes the browser's storage. Sync copies changes up and brings other devices' changes down.
- Bookkeeping lives in `dqb_sync` (per-entry versions, dirty set, upload queue, pending reset, base epoch, uid). Device id in `dqb_device_id`.
- Sync runs after changes (debounced about 4 s), after an exam is submitted, on reconnect, when the tab hides, when the app opens (pull throttled to 60 s), and on "Sync now". Failures back off with jitter. A non-JSON or non-`ok` response is never treated as success.
- **Sign in from guest:** the guest's progress is copied to `dqb_backup_guest`, the device is cleared, the account is loaded. A brand-new empty account (never reset) then receives the guest progress automatically. An account that already has data is only **offered** the import (button in the account window, with a confirm step). Import only adds what the account lacks and never overwrites. After import the copy is renamed `dqb_backup_guest_imported` and never deleted.
- **Different account on the same device:** the old account's leftovers go to `dqb_backup_account_<uid12>` and are never uploaded to the new account.
- **Sign out:** syncs first (8 s cap), asks before discarding unsynced changes, then clears progress keys.
- **Reset progress** (signed in): in the account window, "Your data". It reuses the existing confirmation, clears scores, progress and incorrect questions on all devices, keeps flags. The header trash icon is hidden while signed in.
- **Delete account:** asks for the password (or a Google re-sign-in), deletes the cloud data, deletes the Firebase sign-in, clears the device. If the sign-in removal fails after the data is gone, the device still signs out and clears, and the person is told to finish from a fresh sign-in.
- **Loading cover:** while a freshly signed-in device fetches its account, a full-screen "Loading your progress" cover hides the empty dashboard. It is removed when the load ends, on failure, and after 8 s at most.
- **Switch:** nothing is visible unless `cloudEnabled` is `true` or the device opted in with `?cloud=1` (stored as `dqb_cloud_preview`; `?cloud=0` removes it).
- Public hooks: `window.Sync` (`syncNow`, `isActive`, `owner`, `pending`, `status`).

---


## 5b. Visibility (admin v3)

- `config/modules.json`: a module or topic with `"hidden": true` is for admins only; no field means visible. Module `ongoing` is exclusive. New topics created in the dashboard start hidden.
- `assets/js/app.js` `_applyVisibility()` strips hidden modules and topics from the config for everyone except admin devices, which keep them and show a Hidden badge. The admin flag is `localStorage.dqb_is_admin`, written by `sync.js` from `/api/state` (`isAdmin`), removed on sign-out, and applied live through the `recall:admin` event. It is a display convenience, not security.
- **[Certain] Limit:** hiding is display-level. The data files (`data/**.json`) and `config/modules.json` stay public URLs, so a person who knows a path can still fetch hidden questions. Do not put secret material in a hidden topic.
- A student whose saved or incorrect list points at a topic that later becomes hidden simply sees nothing for it until it is visible again.
- Pop-up layers (account window, reset window, every confirmation, all admin drawers and dialogs) close only with X, Escape or Back; tapping outside never closes them. `assets/js/layers.js` adds the Back support and the shared motion: `RecallLayers.show/hide` (fade and rise in, fade and sink out, class `is-closing`) and `RecallLayers.confirm({title, message, ok, cancel, danger})`, a promise that replaces the browser `confirm()` and looks like the account window. There is no native `confirm()` left in the app. The admin drawer and dialog keep their own look; only their closing animation was added.
- Admin page (`admin.html`, `assets/css/console.css`) is built from the app's own components: `module-card`, `subject-card`, `topic-row`, `badge`, `.toggle`, `page__header`, `breadcrumb`, `stats-strip`, `empty-state`. Its own classes start with `rc-`: never use an `ad-` prefix or words like banner or sponsor for class names, because ad blockers hide them. `admin.html` loads `assets/js/ui.js` only for the module, subject and topic icons.
- Icons: the `icon` field is gone from `config/modules.json` and from `add_topic` in `functions/api/admin/config.js` (nothing read it; the app draws icons by id with `UI.moduleIcon/subjectIcon`). No emoji anywhere: all glyphs are inline SVG (`UI.examIcon(name, cls)` has the small set: check, x, star, flag, inbox, search, checkcircle, alert, info). A front-end test fails on any emoji in served files.
- Scale (v5): ONE fluid root size, `html { font-size: clamp(100%, calc(33.333% + 0.8333vw), 150%) }`, i.e. 16px up to 1280px wide, 133% at 1920px, capped at 150%. Every length in `styles.css`, `account.css`, `console.css` and the few inline styles in `ui.js`, `app.js` and `ui-skeletons.js` is in rem (only 1 to 2px borders and the two `@container` thresholds are px), so the whole interface scales together, like browser zoom. Media-query breakpoints stay in px. The earlier stepped scale (112.5/125/150% from 1440/1920/2560px) and the 12px minimum text size were removed: they scaled text but not px paddings, so proportions drifted. Page height uses `100dvh` with a `100vh` fallback (phones: `100vh` counted the area under the address bar and made false scroll space).

## 5c. Interface notes (v5, 2026-11-16)

- **Dashboard.** The resume card is inside `aside.dashboard__rail`, after the "Progress" heading and before the stats. It is one `button.resume-banner__main[data-nav="resume-exam"]` (icon, "Continue Exam", detail `CPM · Spinal Cord · Q2/23`; the name part is cut with an ellipsis, the `Q2/23` part never) plus a separate X button (`#resume-dismiss-btn`) centred on the right. It is a bare button (not an `.icon-btn`, which brings a backdrop blur and press-scale): no fill, border, blur or shadow in any state. Phones use the same card with bigger touch targets.
- **Progress bars.** One look: `.progress-bar` (exam sidebar), `.module-card__progress-track/-fill`, `.subject-card__bar` share a 0.375rem track and `linear-gradient(90deg, var(--bar-from), var(--bar-to))`. `UI.progressBar(percent)` takes no colour. Dark theme uses `#203B63 → #3B5B86`; light is unchanged.
- **Saved** = sand gold (`--saved`, `#D8C58A` in dark, a deeper `#A8842C` in light so it stays readable). It is used for the Save/Saved button, the Saved badge, the Saved page header, the dashboard Saved button and badge (the count badges on both phone dashboard buttons, Incorrect and Saved, use `--quick-badge` #2a5298 with a white number in both themes), and the ring around a saved question in the number box. The page is `saved-review` (scoped: `scoped-saved`); `App._routeName()` maps the old `flagged-review` / `scoped-flagged` for remembered last pages. Green is only "correct", red only "wrong".
- **Exam page.** The number box shows each answered question green (`palette-btn--correct`) or red (`palette-btn--wrong`); there is no legend. On desktop the sidebar is sticky, its top is level with the question card, Back sits above it (taken out of the Back/Save row with `position:absolute`), and its bottom is NOT tied to the Previous/Next row. The number box (`.palette`) is the flexible part: it scrolls inside the sidebar, and `App._keepCurrentChipInView()` scrolls it only when the current chip is out of view. Columns are `minmax(0,1fr)` and `align-content:start`; the 5.5rem minimum height is dropped when there are fewer than 6 chips (before this, a short deck stretched the one row and `aspect-ratio:1` made the cells overflow the card).
- **Topic row meta.** `UI.topicMeta(count, professor)`: with a professor `14 Qs · Prof. Samaa` (one `span.topic-row__line`, plain text, ellipsis at the end), without one `14 Questions`. `professorBadge` is still used by the topic page header and the admin page. The module page has no "Done" badge. `.account-signin` is 2.25rem tall like the `.icon-btn` buttons beside it.
- **Question change.** `App._renderExam('change')` swaps ONLY `.exam-main` (the question column) and calls `_updatePalette()`; the sidebar element is never re-drawn, so the number box keeps its scroll and nothing flickers. `#app[data-qdir=next|prev]` drives a short slide-in (220ms, starts at 40% opacity). Opening an exam, or a re-render for any other reason, still draws the whole page.
- **Explanation.** The live explanation is inserted inside `.explanation-reveal > .explanation-reveal__inner`; the row grows from `0fr` to `1fr` while the box fades in, then it is scrolled fully into view. Explanations drawn as part of a normal render are plain.
- **Pressing.** Rows, cards and chips (module card, subject card, topic row, exam option, number-box button, rail action, resume card) have no scale-on-press; a `::after` tint with `border-radius: inherit` fades in (`--press-tint`). `-webkit-tap-highlight-color` is transparent everywhere.
- **Module page.** The Redline Data link has no vertical padding, so its row is exactly as tall as a plain title and the section rule is level with the "Progress" rule on every module.

## 5d. Interface notes (v6, 2026-11-17): rebuilt pages

Pages rebuilt from scratch (old markup and ~300 lines of CSS removed; nothing of them is left in `styles.css`): topic page (`subsubject`), full-exam start (`wide-exam-start`), `results`, Incorrect (`review`, `scoped-review`) and Saved (`saved-review`, `scoped-saved`). Route names, `Storage` shapes and `data-nav` targets are unchanged.

- **Launch card.** `UI.launchCard({eyebrow, count, unit, note, startId, startLabel, last})`. The topic page has ONE button, `#start-exam-btn` (label "Start exam", or "Retry exam" once there is progress); the old separate `#retry-exam-btn` did exactly the same thing (same params) and is gone. The full-exam page uses `#start-wide-exam-btn`. `last` = `{pct, date}` draws the "Last attempt" line with `UI.progressBar`; the score is neutral text, not green or red.
- **Full-exam page list.** `renderWideExamStart(mod, params, total, config, countMap)` now receives the question `countMap` that `_renderPage` already builds, and lists only topics (subject scope) or subjects (exam-type scope) that have questions, with counts that add up to the exam size. Before, it listed every topic, including empty ones.
- **Phone review rows.** `UI._reviewActions(f, st)` is the Incorrect/Saved pair shared by the rail (`scopeRail`) and the phone list (`UI.scopeReview`, `.scope-review`, hidden from 768px).
- **Results.** `UI.resultRing(results)` draws three arcs (correct / incorrect / skipped, CSS animation `ringIn`, off under reduced motion); `scoreRing` is removed. Rows are `UI.rvRow` with `state` `correct | wrong | skipped`; an explanation that only restates the right answer is dropped (`isRedundantExplanation`). `_bindResultsEvents` binds the Retry button on the button itself. The old version used `document.addEventListener('click', ..., {once:true})`, so any earlier click on the page used the listener up and Retry then did nothing (test: "Retry still works after other taps"). Retry still starts the same scope, randomized. There is no "retry incorrect only" button; the `retryIncorrectOnly` plumbing in `_startExam` is still there.
- **Incorrect and Saved.** One renderer `UI._reviewPage(kind, ...)` (`renderReview` / `renderFlagged` are thin wrappers, names kept) and one binder `App._bindReviewList(kind)`; `UI.reviewItem(kind, q, config)` is the only place a row is written (the old code had the row markup twice, once in the page and once in the search handler). Ids: `#rv-list`, `#rv-search`, `#rv-module`, `#rv-subject`, `#rv-count`, `#rv-clear`. Scoped pages (`scoped-review`, `scoped-saved`) have no search box and always stay inside their scope (`App._scopeMatch`). Removing a row fades it out; removing the last one re-opens the page, which then shows its empty state. Page titles: "Incorrect Questions" and "Saved Questions". The Saved header keeps `--mod-color:var(--saved)` (the icon is gold; no stripe).
- **Review row markup.** `.rv > button.rv__head[aria-expanded] + .rv__body > .rv__inner > .rv__pad`. The body opens with `grid-template-rows 0fr -> 1fr`; while closed it is `visibility:hidden`, so Tab never lands on its buttons. Padding lives on `.rv__pad` (padding on the clipped element itself would leave a sliver when closed).
- **Topic badge.** `UI.renderExam(engine, config, shownTopics)` takes the Set `App._topicShown` (question indexes the student has opened; reset when an exam starts or resumes). `App._revealTopic(veil)` swaps the real name in, adds `.is-open`, and animates the width in rem from the measured closed width to the measured open width (inline width is cleared after 400ms so it follows resizes). The closed text is the constant "Reveal topic" (the real name is only in `data-topic`), so the badge leaks nothing, not even the length. It does not toggle closed again. The topic line inside the explanation box is unchanged (it only appears after answering).
- **Phone dashboard count badges** (`.quick-icon-btn__badge`): number weight 600 (was 700).
- **Last attempt record (Analytics).** `ExamEngine.submit` saves the full result of every non-practice attempt with `Storage.saveLastResults(Storage.resultsKey(config), ...)`: one record per topic / subject scope / exam type, newest 12 scopes kept, skipped above 600 kB, stored under `dqb_last_results` (in `STORAGE_KEYS`, so reset, sign-out wipe and delete remove it; left out of `snapshotLocal` on purpose). It lives on this device only (not synced): after signing in on another device the Analytics button appears after the first attempt there. The button (`#analytics-btn`, `launchCard({analyticsKey})`) only renders when a record exists; it opens `navigate('results', {stored:true, key})`, which loads the record into `App.lastResults` (title "Last attempt" plus the date). Records written before this version do not exist, so the button shows after the next attempt.
- **Previous attempt.** `results.previous` = the newest earlier history entry of the same scope, ignoring practice runs (`history.retry`). The results page shows the difference in points; nothing is coloured red or green for it.
- **Retry incorrect** (`#retry-incorrect-btn`): `App._retryPool` holds the questions answered wrongly in that attempt (skipped ones are not included), `_startExam({retryFromResults:true})` builds a shuffled exam with `config.retryOf = true`. A practice run records its history entry with `retry: true`, but does NOT write topic progress, the last-attempt record or the previous-attempt baseline. It still counts in the statistics and is uploaded like any attempt. The older `retryIncorrectOnly` path (matches the stored Incorrect list by topic) is unchanged and still has no button.
- **Results page extras.** Filter chips and topic rows only hide rows (`hidden`) and recount; `UI.tidyList` marks the first visible row so no row loses or doubles its top rule. "By topic" shows for exams with 2 or more topics, 5 rows plus "Show all". Saved state of a row is read from `Storage.getFlagged()` at draw time (so the stored Last attempt view is always current); Save uses the same entry shape and uid as the star in the exam (`Storage.questionUid`). `perQuestion` now carries the question `id`.
- **Incorrect / Saved order.** `UI.reviewListHTML(kind, items, config, sort)`: `newest` (default; `updatedAt`/`addedAt`, or `flaggedAt`), `oldest`, `topic` (headings `.rv-group`, topics A to Z, newest first inside). The order select `#rv-sort` is on every Incorrect/Saved page; the order is not remembered between visits.

## 5e. Interface notes (v7, 2026-11-19)

- **Refresh keeps the exam.** `ExamEngine.init` and every practice start save the exam at once (`save()`), and `App._resumeRoute(page, params)` (used by `init` for the stored last page and by `popstate`) turns the `exam` route into `resume-exam` when `Storage.loadCurrentExam()` holds an unfinished exam. Before, the exam route started a new exam from its params and `ExamEngine.init` wiped the saved one.
- **Per-topic unfinished exam.** `STORAGE_KEYS.TOPIC_EXAMS` (`dqb_topic_exams`): a map `resultsKey -> {config, questions, state}` for normal single-topic exams only (`ExamEngine._isTopic`: no scope, not a practice run). Written by `ExamEngine.save()` next to the single current-exam slot the dashboard card uses; cleared on submit, on abandon (dashboard X; the topic card has none, "Start a new attempt" discards it) and when a new attempt of that topic starts. `Storage.getTopicExam / saveTopicExam / clearTopicExam`; entries above 600 kB are not stored. Device-local: wiped with the other progress, left out of `snapshotLocal`. `ExamEngine.resume(topicKey)` resumes from it (`navigate('resume-exam', {key})`).
- **Retry incorrect merges into the topic.** `ExamEngine._mergeIntoLast(run)`: for a practice run of ONE topic (no scope, not mixed) whose last-attempt record exists, each answered retried question replaces its outcome in the record (matched by `_subject|_subSubject|id`), counts/score/time are recalculated, the record and `setSubjectProgress` are rewritten, and `submit()` returns that merged object (`updated: {retried, fixed}`, title shows "Updated after retry"). The history entry is still a practice run (`retry: true`), so it is not the "previous attempt" baseline. Without a stored record the run's own results are shown. Wide scopes (subject / exam type) are not merged.
- **Incorrect-list exams.** `App._incorrectPool(filter, picks)` turns stored Incorrect entries into exam questions (each keeps `_module`, `_examType`, `_subject`, `_subSubject`, `_subSubjectLabel`); `App._startPractice(pool, title)`: one topic -> a topic practice run (merges, see above); several -> `config.scope = 'custom'`, `mixed: true`, `module`/`examType` filled only when all questions share them. Routes: `exam` with `{mode:'incorrect', filter}` (topic page "Retry incorrect", Master incorrect Qs exam) or `{mode:'custom', picks:[module|examType|subject|subSubject, ...]}` (custom exam page, route `custom-exam`). `ExamEngine.submit/toggleFlag` and the results rows use the question's own `_module/_examType` when present. A correct answer never removes a question from the Incorrect list. History entries of a mixed run carry `scope:'custom'` and an empty `module` when modules differ, which `sync.js` skips (`ID_RE`): mixed runs now upload as module/exam type `mixed` (see 5f).
- **Results card.** Retry buttons live in `.res-hero > .res-retries` (`#retry-incorrect-btn` wide primary, `#retry-all-btn` compact `btn--ghost`; with 0 incorrect, Retry exam is the primary). No Dashboard button, no confetti (`launchConfetti` and its CSS removed). `title`: "Last attempt" (stored view), "Excellent" at 100%, else "Exam complete". Row bodies list every option with `.rv-opt--ok / --bad` (as `UI.reviewItem`) and a "Not answered" note for skipped; the old `.rv-ans` rows are removed.
- **Attempts.** A topic keeps ONE last-attempt record (`dqb_last_results[key]`, retries merge into it). Full exams (scope `subject`/`examtype`) and custom exams (`resultsKey` = `'custom'`) keep EVERY attempt as `key#<completedAt>` (`Storage.saveAttempt / listAttempts`; `getLastResults(key)` falls back to the newest). Pruning: newest 40 records and about 1.5 MB. Route `attempts` (`UI.renderAttempts`) lists them with the topics covered (from `perQuestion._subSubjectLabel`), tag "All topics" / "Some topics" (`config.partial`) / the custom title; a row opens `results` with `{stored, key, backTo}` (title "Attempt", Back returns to the list). `topicStats(..., attempts)` makes "View last attempt" open the list (full-exam pages, custom page) instead of the single record (topic page).
- **Full-exam start pages** are the topic page's pieces again (Stats list, `.exam-card--compact`, no description) plus a picker (`.cx-*`, `App._bindPicker`, shared with the custom exam page) listing topics with check marks, all ticked; unticked topics are sent as `picks` (`subject|topic` keys that stay ticked) and `_startExam` filters `subSubjectList` / `subjectMap`; `config.partial` marks such an exam. Retry exam / Retry incorrect(n) after an attempt; Retry incorrect there = `{mode:'incorrect', filter}` over the scope (a mixed practice run, not merged into the full-exam record).
- **Topic page.** `UI.renderSubSubject(..., resume)`: exam card (`.exam-card`; professor badge moved here from the header; no description line), Continue card `UI.topicResume` (the dashboard's `.resume-banner` plus `.resume-banner--topic`: arrow instead of the X, no progress bar; drawn in the rail above the Stats list from 768 px and under the exam card below it; no abandon button, "Start a new attempt" asks and discards), Stats `UI.topicStats` (View last attempt only when `Storage.getLastResults(key)` exists, Incorrect, Saved, Last score). Buttons: first visit `Start exam` ("Start a new attempt" while a Continue card is shown); after an attempt `Retry exam` + `Retry incorrect (nQ)` (only when n > 0).
- **Drop-downs.** `UI.enhanceSelect` is called by `_bindReviewList` for `#rv-sort`, `#rv-module`, `#rv-subject`; one document listener closes an open menu on an outside tap; Escape and arrow keys work.

## 5f. Exam types and staged admin edits (v10, 2026-11-20)

- **Exam types** (`config/modules.json` `examTypes`, order = module page order): `final_exam`, `end_module`, `tbl_exam` (TBL Exam), `lecture_questions` (Lecture Questions), then the variants `final_exam_last_year` and `end_module_last_year` with `variantOf`. A variant is ONE exam per module: its only topic is `exam` under the pseudo-subject `exam` (file `data/<MODULE>/<variant>/exam/exam.json`). `App._loadConfig` and the admin add `{id:'exam',label:'Exam'}` to `subjects` in code, so the config file does not list it; `adminops.listOf` creates the list on demand, rejects `add_topic` for any other subject of a variant, but still lets old-style topics (subject anatomy etc.) be removed. Ids pass the same `[A-Za-z0-9_-]{1,40}` checks as before, so sync, scope keys, `validate.js` and the admin tools needed no change. `UI.renderModule` skips variants as sections; each variant with visible questions becomes `.wide-exam-btn.wide-exam-btn--variant` after the parent's full-exam button inside `.wide-exam-actions` (the grid cell "action"); a parent with no questions of its own but a visible variant still gets its section (header + the button). The variant button opens the topic page (`subsubject`, subject `exam`, topic `exam`) with the exam type's label as its title and breadcrumb; results pages do the same. Count key: `MODULE|variant|exam|exam`; old-style topics under a variant are ignored by students. Hidden until approved = the topic's `hidden` flag, as for every topic.
- **Staged edits** (`admin.html`): `draft = {v, uid, seq, ops}` in `localStorage['rc_admin_draft_v1']` (tied to the account; other tabs follow through the `storage` event). `baseCfg` = GitHub's config, `cfg` = base + draft (`recompute()`), `qs(t)` = GitHub's questions + draft (flags `_new`, `_edited`, `_del`), so every view shows staged work. Ops are merged per target (one per topic, module, question); an edit that returns to the original drops its op. `opsToSend()` builds the request; `saveDraft()` posts it, on success clears the draft and replaces `baseCfg` with the returned config. The bar (`#savebar`, fixed at the bottom, above the phone navigation) follows the "contextual save bar" pattern of Shopify admin: shown only while dirty, message "Unsaved changes", actions Save and Discard. `beforeunload` warns while dirty; sign-out asks first. Topic removal: op `remove_topic` (staged ops for that topic are dropped; Review shows "deletes N questions and its data file"); Redline: op `set_redline`. **Sync with GitHub:** `repoFiles` (from `GET /api/admin/config`) marks topics whose file is gone (`missingTopic`: badge, banner with Remove, no fetch); `baseCfg` and the file cache are re-read when older than 15 s on the Content tab or when the tab becomes visible; `pruneOps()` drops draft ops whose topic or module no longer exists in the fresh config.
- **Cloud sync of the new exam types**: nothing to add for the types themselves. Backlog item 6.1d of the v8 handoff is done: `sync.js` `enqueueAttempt` now uploads mixed runs (custom exam, multi-topic Master exam) with `module`/`examType` = `mixed`, scope `custom`, and per-question keys from each question's own `_module/_examType`; a partial full exam (`config.partial`) gets scope `<scope>_partial`. No schema change. The admin Overview lists `mixed` as a module in exam counts. Still open: 6.1 a, b, c, e.

## 5g. Case-based questions (2026-11-29)

- **Format, no schema change.** A question that belongs to a clinical case keeps the case inside its `question` text: `Case N: Title` + case lines (a `Label: value` line such as `Examination:` becomes a labelled row) + a blank line + `Question N: the question`. Documented for content authors in README ("Case-based questions"). It is deliberately NOT a new field: attempts, the Incorrect and Saved lists, cloud sync, `validate.js` and the admin editor copy fixed question fields (`id, question, options, answer, explanation`), so a new field would be dropped in some of them and a reviewed case question would lose its case.
- **Reading it:** `UI.examCaseSplit(text)` returns `{num, title, body[], facts[{label,value}], stem}` or `null` (anything that is not exactly this shape renders as before). `UI.examCaseCard(cs, mode)` draws the card: `open` / `folded` (exam page; the question after one of the same case starts folded) or `static` (inside an opened review row, nothing to tap).
- **Reveal:** the card's body, inner wrapper and chevron use the review rows' own rules (`.rv__body, .case-card__body`, `.rv__inner, .case-card__inner`, grid rows 0fr to 1fr in .28 s, hidden when closed, reduced motion). The toggle is a delegated click in `App._bindExamEvents` (`.case-card__head` button: `is-open` + `aria-expanded`).
- **Review rows:** `UI.rvRow` (results page, Incorrect, Saved) shows only the stem in the row, `Case N · ` in front of the meta line, and puts the static card first in the opened row. The global search result label uses `Case N: stem`.
- **Tests (`fe/part-pages.mjs`, last block):** CSS reuse, text parsing, exam-page open/folded/toggle, ordinary question unchanged, review row, real Incorrect page, search. `fe/harness.mjs` now clears every topic's `hidden` flag in the temp copy of the config: a topic waiting for approval in the real repo made the admin test "approval: Make visible ..." fail (it expects nothing waiting in the ongoing module).

## 5h. Email verification (2026-12-04)

**Why:** proves the person owns the address (typos, password-reset reliability, address squatting). It does not stop throwaway inboxes and does not prove someone is a ZNU student.

**Server:** `functions/api/_middleware.js`, after the token is verified, throws `403 email_not_verified` unless `email_verified === true`. It runs before every route, so an unverified person creates **no D1 row** and uses no write quota. `/api/health` stays public. Admin routes need a verified token too (`admin.html` shows its generic "not an administrator" message for such a 403: an admin with an unverified email account should verify first). No D1 change. Cost per student per day: zero extra requests, zero rows read or written (the claim check is in memory); an unverified device makes **no** `/api` calls.

**Client:**
- `assets/js/auth.js`: `describe()` adds `emailVerified`; provider methods `sendVerification()` and `refreshVerified()` (reload the Firebase user, and only if verified refresh the ID token; one network call per check). Firebase does not fire `onAuthStateChanged` after `reload()`, so `sync.js` re-runs its own `onAuth` after a successful check.
- `assets/js/sync.js`: `onAuth(u)` treats only an explicit `emailVerified === false` as unverified (`onUnverified`): the account is shown in the header, `S`, `S.uid`, local data and the guest backup are not touched, so `tracking()` stays false (no outbox, no sync, no `/api`). One safeguard: if the device still holds a *different* account's data (`S.uid` set, other uid), that data is backed up to `dqb_backup_account_<uid12>` and cleared, the same rule as for a verified sign-in. `canSync()` also requires a verified user.
- **Verified later:** `becameVerified()` runs the normal `onAuth` path: guest snapshot, pull, and the Phase 4 merge (empty new account gets the guest data, an existing account is offered the import). Toast "Email verified. Cloud sync is on." (skipped when the import toast is already showing).
- **Views:** `verify-email` (explanation, spam hint, *I have verified*, *Resend email*, *Sign out*) is also the pop-up; it opens once per sign-in session (`sessionStorage dqb_verify_popup` = uid) and **never over an exam page**. The Account view for an unverified person is reduced: banner, the same buttons, Delete account; no Cloud sync card, name editor, Reset progress, Reset password or admin link. The header Reset Progress button stays visible for them (they are still local-only).
- **Header dot:** while unverified, the header account button gets class `has-dot` (a small accent dot, CSS in `account.css`) and the label "Account, email not verified"; it disappears once verified.
- **Resend:** 60 s cooldown kept as a timestamp (`dqb_verify_sent` = `{e: email, t: ms}`) so a reload does not reset it; `auth/too-many-requests` is shown plainly. Sign-up sends the first email and opens the verify view (a throttle error is shown there); an email sign-in by an unverified person opens the same view and sends nothing by itself.
- **Noticing verification:** on sign-in (once), every 4 s while the verify view is open (stops after 10 minutes or when the window closes), when the tab becomes visible again (at most every 5 s), and from the button. These calls go to Firebase only, never to Cloudflare or D1.
- **Sign-out as unverified:** no flush and **no `wipeLocalData()`**; the pending sign-up name is kept (it flushes only for a matching verified account).
- **Delete as unverified:** password re-check, `provider.deleteAccount()`, **no `/api/account` call**, local data kept, the pending name for that email cleared, toast "Your account was deleted. Your progress on this device was kept."
- **Backstop:** `handleSyncError` handles `403 email_not_verified`: status `unverified` ("Verify your email to enable cloud sync."), no backoff retry; one `refreshVerified()` first (a stale token claim), and if that succeeds one retry.
- **Owner steps (no code):** Firebase console, Authentication, Templates: sender name Recall, reply-to the project Gmail, short subject, Arabic and English body; run the baseline email test on Gmail, Outlook, Yahoo and a ZNU address (the default sender may land in spam). Existing accounts (owner and testers) verify once.
- **Tests:** `run.mjs` token helper defaults to `email_verified: true` (`emailVerified: false` / `null` / `'true'` for the refusal checks); `fe/harness.mjs` fake provider has `emailVerified`, `currentUser`, `sendVerification`, `refreshVerified`; the V1 to V10 blocks at the end of `fe/part-account.mjs`.
- **Not verified:** real Firebase emails and links, `reload()` behaviour in WhatsApp's in-app browser, the new views on a real phone in light and dark.

## 5i. Branded email links page (2026-12-07)

**What:** `auth-action.html` is the page Firebase's emailed links open once the template's **Customize action URL** is set to `https://recall-med.pages.dev/auth-action`. Firebase adds `?mode=verifyEmail|resetPassword|recoverEmail&oobCode=...`; the page applies the code itself and never signs anyone in. It uses the app's own stylesheets (`styles.css`, `account.css`) plus `assets/css/auth-action.css`, the Recall logo (`assets/images/brand.png`, `brand-dark.png`, cropped and resized from the owner's `branding_with_name.png`), English only (Arabic removed 2026-12-11 at the owner's request), light and dark (same `dqb_theme` choice as the app), 44 px buttons, no emoji.

**States:** busy; verified; link expired or used (points to Open Recall and Resend email); no connection (Try again, never a false "expired"); reset form (checks the code first, shows the address, 6 character minimum, both fields must match, Firebase's own refusals shown; success "Password updated"); email-change undo; no or unknown parameters (explains the page). Strings are written with `textContent` only (an address from the server cannot become markup); the code is never written into the page; `continueUrl` is used only when it points to this same site.

**Code:** `assets/js/auth.js` gains `verifyEmailCode`, `checkResetCode`, `confirmReset`, `recoverEmailCode` (used only by this page). No server, D1 or secret change. No sync.js change.

**Status (2026-12-07): NOT switched on, blocked by Firebase.** Saving a custom action URL in the console fails with "an error occurred when updating action URL" (the owner reports the code EMAIL_TEMPLATE_UPDATE_NOT_ALLOWED: a Firebase security restriction; the fix is Firebase support, which the owner, on the Spark plan, chose not to contact). The page is harmless and unused; verification and reset keep using Firebase's own page. If the restriction is ever lifted: Authentication, Templates, pencil, Customize action URL = `https://recall-med.pages.dev/auth-action` for Email address verification and Password reset (undo by restoring the default). Workaround that needs no console setting (not built, bigger): send our own emails and build the link to this page from the `oobCode` of an Admin-generated link; needs an email service, a domain and a service-account secret in Cloudflare.

**Tests:** `fe/part-pages.mjs`, block "Email action page" (26 checks, fake provider). **Not run:** the real Firebase calls (`applyActionCode`, `verifyPasswordResetCode`, `confirmPasswordReset`, `checkActionCode`), because the sandbox cannot reach Google; the first real verification and reset link are the real test. The look was checked with screenshots in a headless browser (phone and desktop, light and dark) with a stubbed Firebase.

## 5j. Branded verification email from our own Gmail (2026-12-08)

**What:** instead of Firebase's plain email, the verification email is sent from the project Gmail (now `recall.vaults@gmail.com`; the first account, `recall.znu@gmail.com`, got stuck on a Google security hold) in Recall's look: a clean light card, a live-text Recall wordmark that links to the app (no image), one big button, English only (redesigned 2026-12-11). The button opens our own `auth-action.html` page (section 5i) with Firebase's one-time code, so Firebase's console setting for a custom action URL (blocked) is not needed. **Ships OFF.**

**Flow:** the app (sign-up, or Resend) calls `POST /api/send-verification` with the person's own token (the one route an unverified token may call, see `_middleware.js`). The server asks Firebase for a verification link through the Identity Toolkit REST API (service-account access token, WebCrypto RS256, `functions/_lib/googleauth.js`), takes the `oobCode`, builds `https://recall-med.pages.dev/auth-action?mode=verifyEmail&oobCode=...`, and sends the message over SMTP to `smtp.gmail.com:465` with TLS (`functions/_lib/mail.js`, Cloudflare `cloudflare:sockets`, no npm package; loaded only when a mail is sent). Wording: `functions/_lib/verifymail.js`.

**Safety by design:** it emails ONLY the address inside the verified token (no body is read, so a caller cannot choose a recipient); it writes nothing to D1; one email a minute per person (soft limit in the edge cache, reserved before sending and released if sending fails); errors are generic (`503 custom_email_unavailable`, `429 too_soon`, `502 email_failed`) and never contain a secret; nothing logs a secret. Any failure makes the app fall back to **Firebase's own email**, so nobody is stuck; `429 too_soon` means one was just sent, so no second email. The app calls the route only when `config/sync-config.json` has `"customVerifyEmail": true`.

**Secrets (owner only, Cloudflare dashboard, encrypted; never in the repo, a chat or a zip):**
- `FIREBASE_SERVICE_ACCOUNT` = the whole JSON text of a key for a dedicated service account (suggested name `recall-mailer`, role Firebase Authentication Admin).
- `MAIL_PASSWORD` = the 16-character Google App password of the Gmail account (no spaces).
- `MAIL_USER` = `recall.vaults@gmail.com` (the sending Gmail account).
(`FIREBASE_PROJECT_ID` already exists.) Changes apply to the next deployment. **If a key is ever exposed:** Google Cloud console, IAM & Admin, Service Accounts, `recall-mailer`, Keys, delete the key, create a new one, update the Cloudflare secret. A leaked key could sign in as any user, so treat it like a password; delete the downloaded JSON file after pasting it.

**Switching on and off:** on = edit `config/sync-config.json`, `"customVerifyEmail": true` (needs the three secrets); off = set it to `false`, or remove a secret (the route then answers 503 and the app uses Firebase's email).

**Limits and risks:** Gmail's daily sending limit (about 500 recipients a day for a normal account, [Likely, check Google's current figure]); Google can suspend an account that looks like a bulk sender, so keep this Gmail dedicated and watch for warnings; deliverability to ZNU, Outlook and Yahoo addresses is untested. Password-reset emails are NOT part of this (a reset can be requested by anyone, which needs extra abuse protection first).

**Tests:** `run.mjs` block "branded verification email" (25 checks: fake Google token endpoint, fake Identity Toolkit, fake SMTP server, all on localhost; token claims checked with the fake service account's public key; recipient, cooldown, failure and retry, no D1 rows, no secrets in answers, SMTP header injection, dot-stuffing, wrong password) and `fe/part-account.mjs` block "Branded verification email" (10 checks). **Not run:** real Google, real Gmail, real inboxes; the first real email is the real test.

## 5k. Quota optimisation round (2026-12-09)

Goal: keep the app inside the free D1 limits (5 million rows read and 100,000 rows written per day) with about 600 students, without changing what anyone sees. Every standing quota rule of RECALL_HANDOFF section 16 still holds (no polling, no write per click, no scan per request, results cached, one batch per sync, limits in `validate.js`, idempotent inserts, failures visible).

**What changed**

1. **Conditional pull.** `users.data_version` is raised by one in the same batch as every accepted change (exam batch, topic batch, settings, profile name, saved session, reset, admin remove). The app remembers the version of its last full pull and asks `GET /api/state?v=<n>`; if nothing changed it gets a few bytes and reads about 3 rows. After its own sync the server says `inSync:true` only when the device was up to date at the start and the version moved by exactly this request's own bumps, so the device keeps its version and its next pull is again the cheap answer. Anything doubtful (another device wrote, an older app, a malformed version) simply gives a full pull. A full pull is also forced every `fullPullHours` (24) as a self-check.
2. **Stats without scanning.** Totals for the current reset epoch are kept on the `users` row by the `attempts_rollup` trigger and zeroed by a reset. A pull and a sync no longer count a student's exams.
3. **Admin summary.** One uncached run reads the small `daily` rollup (last 30 days), one pass over `users`, and a few bounded lookups instead of about eight scans of every exam. Studying, activation and cohorts come from `users.last_exam_at`, `users.first_exam_at` and `user_weeks`. Cached 30 minutes; Refresh recomputes at most every 10 minutes.
4. **Question statistics moved** to `/api/admin/difficulty` (loaded when the Content tab opens, cached an hour, reads only the newest `difficultyMaxAttempts` exams as a row-number range).
5. **New switches** in `config/sync-config.json` (all safe by default; a bad value is ignored with the default and reported as `configProblem` in the admin responses):

| Switch | Default | Effect |
| --- | --- | --- |
| `lowLoadMode` | `false` | `true`: automatic pulls 5 times further apart (the tab-return refresh waits 15 minutes), admin summary and statistics cache 3 times longer and Refresh answers from the cache |
| `conditionalPull` | `true` | `false`: every pull asks for the full state (old behaviour), instant rollback |
| `pullGapSeconds` | `60` | shortest time between automatic pulls (30 to 3600) |
| `fullPullHours` | `24` | a full pull is done at least this often (1 to 168) |
| `adminSummaryCacheMinutes` / `adminRefreshGapMinutes` | `30` / `10` | admin summary cache and Refresh gap |
| `adminStudentsCacheMinutes` | `2` | the Students list is kept this long (dropped at once by an admin action or an account deletion) |
| `difficultyCacheMinutes` / `difficultyMaxAttempts` | `60` / `3000` | question statistics cache and how many newest exams they read |

The device switches take effect when a student next opens the app (the file is read at start); the admin ones within a minute.

**Run in the D1 console BEFORE uploading the code** (also saved as `db/migrate-quota-round.sql`; a fresh database needs only `db/schema.sql`): part 1 seven `ALTER TABLE` lines, part 2 two `CREATE TABLE`, part 3 the backfill (safe to run again), part 4 the trigger as one statement on its own, last. Check afterwards: `SELECT COUNT(*) FROM daily;` and `SELECT name FROM sqlite_master WHERE type='trigger';`. The old code keeps working with the new columns present. If the console refuses part 4, send me the error text: the file ran fine through `wrangler` in the tests, but the dashboard console with a multi-statement trigger is **[Guessing]**.

**Measured costs** (local test `backend-tests/quota.mjs`: 600 students x 300 exams plus one with 3,000, 183,000 exams, 24,040 topic rows; rows are what the local database reports as read/written)

| Route | Before | After |
| --- | --- | --- |
| Full pull, 300 exams / 3,000 exams | about 380 / about 3,100 reads | 74 / 74 reads |
| Pull when nothing changed | same as full | 3 reads, 0 writes |
| Sync, 1 exam + 1 topic | (unmeasured) 4 writes | 10 reads, 8 writes, 8 database calls |
| Biggest sync (30 exams of 100 questions, 40 topics, settings) | n/a | 188 reads, 195 writes, 9 calls, 81 statements |
| Admin summary, uncached | at least 1.49 million reads (6 of its 14 queries measured) | about 11,400 reads |
| Question statistics, uncached | inside the summary | about 46,000 reads (5,000-exam window, 2 questions per exam); real cost is about exams x questions per exam |

**Budget recount (handoff Q3/Q4).** One stored exam costs **8 rows written** in a normal sync, not the 2 to 4 assumed before: the exam row 1, its two indexes 2, the trigger's `users` update 1 and `daily` upsert 1 (plus 1 for a student's first exam of a week), two version bumps 2, the topic row 1, so more than the old 4. That is the price of cheap dashboards; writes, not reads, are now the tighter limit. The `sessions` table of the resume round must be created `WITHOUT ROWID` (not built yet).

**Expected cost per student per day** (usage assumptions are **[Guessing]**, the per-route numbers above are **[Certain]** for the local database): a normal day (5 exams, 12 pulls of which 1 full) about 160 reads and 43 writes; a heavy exam night (15 exams, 25 pulls of which 3 full) about 440 reads and 126 writes. For 600 students: normal day 94,000 reads (2% of 5 million) and 26,000 writes (26% of 100,000); a night when every student does 15 exams 263,000 reads (5%) and 76,000 writes (**76%**). The admin dashboard adds about 11,400 reads per uncached refresh.

**Findings of the first round.** (1) and (2) are fixed in 5k-2 (Students list reads about 1,200 rows; one batch, one version step). (3) Totals on the dashboard keep the exams of deleted accounts (they hold no identity); "Topic rows" is an upper bound that does not shrink after deletions.

### 5k-2. Follow-up (2026-12-11): admin flash, cheaper Students list, fewer writes

**Run in the D1 console BEFORE uploading** (saved as `db/migrate-quota-followup.sql`; needs the 5k migration already run; a fresh database needs only `db/schema.sql`): part 1 three `ALTER TABLE` lines (lifetime totals `all_exams`, `all_attempted`, `all_correct`), part 2 `DROP TRIGGER IF EXISTS attempts_rollup;`, part 3 the new trigger as one statement on its own (CREATE to END;), part 4 the totals rebuild. Do it when nobody is submitting an exam; the old code keeps working with the new trigger (it bumps the version twice, so devices just do full pulls until the upload). Check with `SELECT all_exams FROM users LIMIT 3;` and `SELECT name FROM sqlite_master WHERE type='trigger';`.

1. **The flashing admin page [Certain, reproduced with `backend-tests/fe/probe-return.mjs`].** There is no timer in `admin.html`. Coming back to the tab after more than 15 seconds on Content called `show(true)`, which threw away the configuration and the question cache, re-read GitHub, downloaded every question file again, and drew the page inside the fade-and-rise entrance animation, even when nothing had changed. In production that was 1 API request (a GitHub read through `/api/admin/config`, 0 database rows) plus 53 question files (about 396 KB, each fetched with a changing `?v=` so never cached) per return; 3 returns in a minute meant 3 flashes. That the owner's "every 30 seconds" is tab or window switching is **[Likely]** (the page has no periodic trigger), not proven.
   Now: a tab return updates only the label; on Content, at most every 5 minutes, one quiet configuration check runs and the page is redrawn only if GitHub really differs. Opening another page after a minute re-reads the configuration (one request) but keeps the downloaded question files; the Refresh button reloads them. A redraw of the page you are on has no entrance animation, and is skipped completely when the content is identical (focus, typed text and scroll stay). A manual Refresh keeps the menu and the page and only redraws what changed. No hidden polling: the only timer is a text-only ticker for the label and countdown (every 30 s, every second during a cooldown, stopped while the tab is hidden), and the test asserts that an idle page makes no request.
2. **"Updated N min ago" and the Refresh countdown.** The label sits next to Refresh (hidden on phones; the same text is in the button's title and spoken label). During the 10-minute wait the button shows `m:ss`, stays focusable and is marked `aria-disabled`; clicking it then reloads the site content (GitHub) and says when the dashboard numbers can be refreshed again, without asking the server for a recount.
3. **Students list.** `GET /api/admin/students` reads the lifetime totals from the `users` row (one pass over the accounts) instead of four subqueries per student, and is cached 2 minutes (`adminStudentsCacheMinutes`). `remove`, `unblock`, `make_admin`, `remove_admin` and an account deletion drop the cache, so the list never shows an action as undone. The numbers shown are lifetime (all reset epochs) exactly as before.
4. **Fewer writes per sync.** The exam rows and the topic rows now go in ONE batch. The trigger's single `users` update carries the version bump with the totals (epoch and lifetime), so an exam needs no separate bump; a topic-only sync carries one explicit bump. If exams were sent but none was really inserted (a concurrent request stored them first) while a topic changed, one corrective bump follows the commit (rare; this branch is not covered by a test). `daily` costs one write per exam, which is the minimum for an exact per-day rollup; `user_weeks` costs 0 when the row exists (ignored insert), 1 for a student's first exam of a week. With N exams in one sync the trigger writes the `users` row N times (one per stored exam), which is what keeps a repeated exam from ever being counted twice.

**Measured (same 183,000-exam test database)**

| Route | Before this follow-up | After |
| --- | --- | --- |
| Sync, 1 exam + 1 topic | 8 rows written, 10 read, 8 calls | **6 written**, 8 read, 7 calls |
| Sync, exam only | 6 written [Likely, derived: 8 minus the topic row and its bump] | **5 written** |
| Sync, topic only | 2 written | 2 written |
| Biggest sync (30 exams, 40 topics, settings) | 195 written | 193 written |
| `GET /api/admin/students`, uncached | about 552,700 reads | **about 1,200 reads**, 0 when cached |
| Admin summary, uncached | about 11,400 reads | about 12,000 reads (not changed in this follow-up; the small difference is the test data) |

**Writes per stored exam (with its topic update): 8 before, 6 now.** The exam row and its two indexes 3, the user row 1, the daily rollup 1, the topic row 1.

**Expected cost per student per day** (usage assumptions **[Guessing]**, per-route numbers **[Certain]** for the local database): normal day (5 exams, 12 pulls of which 1 full) about 150 reads and 33 writes; heavy exam night (15 exams, 25 pulls of which 3 full) about 410 reads and 96 writes. For 600 students: normal day 88,000 reads (1.8% of 5 million) and 19,800 writes (**20%** of 100,000); a night when every student does 15 exams 245,000 reads (5%) and 57,600 writes (**58%**, down from 76%). Admin: one summary recount about 12,000 reads, one Students list about 1,200 reads.

**Still not verified [Certain, not run]:** the migration in the real D1 console, the real Workers CPU time, the admin page on a real phone (the layout rule that hides the label under 36rem is untested on a device), and `env.ASSETS` config reading on Cloudflare.

**Update 2026-12-11 (owner feedback on the first real email, which landed in spam, showed a broken logo in the Gmail app, and used Arabic the owner did not like):**
- **Look:** a clean light card; the brand is live text ("Recall" in a serif face, a divider, "BY KAREEM FAROUK") and a link to the app, so there is no image to drag, download or have blocked (the Gmail app showed a broken picture because an external image was not loaded). Dark colours for mail apps that honour `prefers-color-scheme`; Gmail darkens light emails by itself. English only. No hidden preheader text.
- **Spam hygiene:** text parts are quoted-printable instead of base64 (base64 text is a small spam signal); the SMTP greeting uses a real host name (`EHLO recall-med.pages.dev`); `Auto-Submitted: auto-generated`; the link is shorter (no `lang`). Not controllable from here: a brand-new Gmail sender has no reputation, and the link domain `pages.dev` is shared with many throw-away sites. Expect the first emails to some inboxes to land in spam until people mark them Not spam. [Likely]
- **Resend:** the first email is ours; a Resend means it may not have arrived, so Firebase's own email goes out instead (a different, Google-trusted sender). `verifyAlreadySent()` in `sync.js`; to go back to always-ours, pass `false` in `sendVerify()`.
- **Timeouts:** Google calls abort after 8 s, each SMTP step after 8 s, and the app falls back to Firebase's email after 20 s.
- **Arabic:** only inside the verify window: a small pill button (globe icon, "العربية" / "English") under the title translates the title, text, buttons and messages; the choice is remembered in `dqb_verify_lang`; the e-mail address stays left to right; the Account (banner) view, the sign-in view and error messages stay English.
- **Risks to watch:** Google may put the sending account on a security hold again when a data-centre address logs in over SMTP (what happened to the first account) [Likely]; then the route answers 502 and the app falls back to Firebase's email, so nobody is stuck. If emails from Recall stop arriving, open the Gmail account and look for a security alert.

**Update 2026-12-12 (the redesigned email still landed in spam; the owner wanted the real logo, clickable and not draggable; supersedes the "Look" and link statements above):**
- **Logo:** the owner's logo exactly as supplied (navy on a white plate, 8 KB PNG in `functions/_lib/emaillogo.js`) travels INSIDE the message as an inline attachment (`multipart/related`, `Content-ID: <recall-logo>`, `src="cid:recall-logo"`). No picture is fetched from the web, which is why it now shows in the Gmail app (the earlier hosted image showed as a broken picture there). It is a link to the app and marked `draggable="false"` with `-webkit-user-drag:none; user-select:none; pointer-events:none`: best effort only, the mail app has the last word and anything visible can be screenshotted. In dark mode it sits on a white strip so it stays readable.
- **Link:** new setting `verifyLinkMode` in `config/sync-config.json` (read by the server through `env.ASSETS`, validated in `functions/_lib/config.js`). `"firebase"` (the default) puts Firebase's own hosted verification link in the email (a Google domain; the server also asks Firebase to continue back to the app with `continueUrl`); `"branded"` uses our own `auth-action.html` page on `siteUrl`. Why: pages.dev is the most abused cloud domain in phishing (one security report puts it first at about a quarter of all cloud-hosted phishing links), and the sender is a brand-new Gmail account with no reputation, so a "verify your account" email linking to a pages.dev address looks like phishing. [Likely, not proven for this case] Switch to `"branded"` once the app has its own domain (also set `siteUrl`, and add the domain to Firebase's authorized domains).
- **Verify window:** a visible note (icon, same card style as the Account banner) says to check the Spam or Junk folder and press Not spam; translated by the Arabic button. The sentence "it may land in spam" was moved out of the main text into it.
- **What actually decides inbox or spam for this setup** (from the deliverability guides the owner asked us to consult): a new sender has no reputation and Gmail scores only authentication and behaviour; mail sent from `@gmail.com` through Gmail's own servers is authenticated, so the lever is reputation and engagement: recipients pressing Not spam, replying, starring or adding the sender to contacts, steady low volume instead of bursts, and a reputable link domain. Reputation recovery or build-up takes weeks, not days. Google Postmaster Tools (needs an own domain) shows the spam rate. A custom domain used for the app links, and later for sending through a proper email service, is the structural fix.
- **Next experiments if it still lands in spam** (one at a time): remove the logo's link to the app (it is still a pages.dev address), or stop using the custom email for the first send and use Firebase's email only.

**Update 2026-12-12 (owner decision):** the link in the branded email is Recall's own page again (`verifyLinkMode: "branded"`, also the code default). The logo is no longer a link and has no white plate. Two inline logos travel: light ink (shown by default) and dark ink (swapped in by `prefers-color-scheme` / `[data-ogsc]`). Gmail ignores both rules, so in Gmail dark mode the navy logo sits on a dark card (known limit; the owner rejected a white outline). This replaces anything earlier in this section about the Firebase link, the logo link or the white plate. Inbox placement is not proven: the email again carries a `pages.dev` link from a free Gmail sender. `recall.qd.je` reportedly cannot be added to Cloudflare (not on the Public Suffix List); a `dpdns.org` or `qzz.io` name can, if a domain is tried.

## 5l. Routing and URLs (round N1, 2026-12-13)

Front end only (`app.js`, `ui.js`, `storage.js`, `index.html`, two lines in `sync.js`); no server or D1 change. Plan section 18.

- **The address is the single source of truth.** `Router` (top of `app.js`) is pure: `Router.href(page, params, suffix)` builds a hash, `Router.parse(hash)` returns candidate routes, most specific first (a topic may be called `exam` or `start`). `App._validRoute` then accepts a route only if its module, exam type, subject and topic exist in the loaded config (hidden items are not in it for students). Segment length (80), count (8) and the whole address (600) are capped; decoding is inside try/catch; no route value reaches `innerHTML`.
- **Address list:** see README, Links and Sharing. Exam, results and attempts are addressed by the page they belong to (`App._pageOfKey`, `_pageOfConfig`, `_examParent`, `_resumeParent`, `_resultsParent`); the tail goes before the query (`.../start/exam?scope=examtype`). A specific older attempt has no address: while it is open the address is `.../results`, a per-tab flag (`dqb_older_attempt`) makes a reload land on `.../attempts`.
- **`App.navigate(page, params, { replace })`** builds the address, replaces the entry when it equals the current one or when `replace` is set, and otherwise pushes. History state is `{ v: 2 }` plus the `layer` field of `layers.js` (kept on replace). Params such as an exam's settings or a pick list stay in memory. Every history call is in try/catch with a `location.hash` fallback. `App._redirect` = replace; all redirects in `_renderPage`, `recall:admin`, sign-out and account delete use it.
- **Start-up and Back/Forward** both call `_openFromUrl()`: it draws the page the address names. Empty or old-style hashes (`#module`...) open the dashboard quietly; an unknown or unavailable `#/...` shows "That page is not available." and replaces to the dashboard. `dqb_last_page` is removed on start and never read.
- **Exam address:** `parent + /exam`. It only continues an exam when the per-tab flag `dqb_exam_live` (sessionStorage; set when the exam screen shows, cleared on submit, abandon and reset) is set AND an unfinished exam is stored (`_resumeRoute`); otherwise it replaces to the parent page. Nothing in `_openFromUrl` starts an exam. With sessionStorage blocked the flag is never set, so a refresh opens the topic page (the exam is kept; Continue card).
- **Stale render guard:** `_navId` counter; `_renderPage(page, params, id)` returns after any `await` if the id changed.
- **Titles:** `_setTitle` per page (`Larynx · Recall`), plain text through `document.title`.
- **Links:** `UI.navHref(page, params)`. Brand, breadcrumbs and Back buttons are `<a href="#/...">`; cards and buttons carry `data-href`; the single click handler opens them (ctrl, meta, shift or middle click is left to the browser). Only the resume card keeps a bare `data-nav="resume-exam"`.
- **Tests:** `fe/part-pages.mjs` blocks "Round N1" (router round trips, history length, deep links, legacy and invalid addresses, redirect and Back-trap walk, exam address in three cases, privacy, titles, stale guard, throwing history/sessionStorage, pop-up windows) and the hostile-data sweep (every title, question and option holds HTML, quotes and `&`, drawn on every page type). `part-admin.mjs`: the hidden-module check now opens `#/m/URINARY`. `harness.mjs` `boot` takes `hash` and `session`.
- **Round N2 (history, scroll, exam pause, focus) is section 5m below.** Where 5l says history state is `{ v: 2 }` and links push, 5m supersedes it: state is `{ v: 2, s, i }` and Back arrows and breadcrumbs go up.

## 5m. Back agreement, scroll, exam pause and focus (round N2, 2026-12-13)

Front end only (`app.js`, `ui.js`, `styles.css`); no server, D1, verification, e-mail or middleware change, no new request (quota cost none). Plan section 18, round N2.

- **Entries.** `App._writeUrl(url, replace)` stamps every entry with `{ v: 2, s, i }` (`s` random id of this tab's numbering, `i` the entry number; the `layer` field of `layers.js` is kept on replace). A push uses `i + 1` and drops the saved addresses and scroll positions of the entries ahead (the browser discarded them). A replace keeps `i` and drops the saved scroll when another address now stands in the entry. An entry without this tab's `s` (a fresh tab, an entry made by the hash fallback, an old entry) starts a new numbering; before a push the entry being left is numbered 0. `sessionStorage` `dqb_nav` = `{ s, u: { i: address }, y: { i: scrollY } }`, trimmed to the last 100 entries; it is read once into `App._nav` and written after each change. If sessionStorage throws, `App._nav` (memory) is used until a reload.
- **Up.** `UI.backBtn` and breadcrumb links carry `data-up`; the click handler sends them to `App._openUp(href)` (same route checks as `_openHref`), then `App._up(page, params)`: `_upSteps(target)` looks for the nearest earlier entry of this tab with that address (1 = previous: `history.back()`; n: `history.go(-n)`; at most 60 back; 0 when a pop-up is open, the entry is not numbered or nothing matches). 0 or a throwing call: `navigate(..., { replace: true })`. A 700 ms safety net replaces if the browser did nothing; any popstate in that time (`App._pops`) cancels it. The header brand (`.site-header__brand`) is also an up link, and the Reset progress and Abandon exam confirmations call `App._upWhenQuiet('dashboard')`, which waits until a closing pop-up has given up its history entry and then calls `_up` (a plain `navigate` would push, and the pop-up's own `history.back()` would leave the address and the page out of step). `_up` only replaces when the target is the page already shown. Cards and buttons that open a page are forward links and push. `admin.html` is covered in the next bullets.
- **Pop-up windows.** A pop-up's entry copies `history.state` (same `s`, `i`) and the URL, so it is not a page of its own; `layers.js` swallows the popstate that closes it before `App` sees it. `RecallLayers.hide(el)` now gives up the window's history entry at once (`closed(layer)`), not after the 160 ms fade, so the page change that follows waits only a few milliseconds. `App._layerClosing()` is true while a window's entry is still on top without a window in the stack; `navigate` and `_up` then wait through `App._afterLayers(fn)` (12 ms steps, at most 0.7 s, only the newest request runs). Without this a page change made while the window faded left the window's entry behind and every such entry cost the person one wasted Back press.
- **popstate.** First saves the scroll of the page left, then skips drawing when the address did not change (it only refreshes `_curIdx`), else `_openFromUrl('pop')`. An entry that already carries this tab's number is not re-stamped (no history call on Back or Forward); only a first or foreign entry is.
- **Scroll.** `history.scrollRestoration = 'manual'`. `_saveScroll(idx)` runs only before a push, on popstate, on `pagehide` and when the page becomes hidden; never from a scroll event, never with `replaceState`; it does nothing before the page is drawn (`_pageReady`) or on the exam screen. `_show(page, params, { scroll, focus })`: `'top'` (forward and redirects), `'keep'` (same page, redraws), `'restore'` (Back, Forward, reload: `_restoreScroll` waits up to about 0.7 s until `scrollHeight` allows the saved place, then jumps with `behavior: 'instant'` because the page style has `scroll-behavior: smooth`).
- **Exam pause.** `_pauseExamIfLeaving` pauses and shows "Exam paused. Your answers are saved." only when the exam screen was shown (`_examShown`), is not submitted and not already paused. No dialog. The exam screen's Back arrow leads to `App._pageOfConfig(config)` (the page the exam belongs to); before N2 it led to the subject page, which disagreed with the browser Back button for topic exams.
- **Focus.** `_focusPage()` after each drawn page (not after redraws): the first `h1` in `#app`, else `#app`, with `tabindex="-1"`, `preventScroll`. It does nothing while a pop-up is open or when the page focused a field itself. CSS: `#app` and `#app h1` show no outline when focused (Android Chrome and Brave draw `:focus-visible` rings on focus that code sets after a load); the global ring for links, buttons and fields is unchanged and the brand link keeps its deliberate no-ring press style.
- **Every Back press does something (found on the phone after the first N2 build).** (1) Dialogs: see Pop-up windows above. (2) `_submitExam` replaces the exam entry with the results (`navigate('results', {}, { replace: true })`): the exam address is dead after a submit. (3) `_redirect` is `_up`: a page that cannot be shown or a dead exam address steps back when the page it should lead to is just behind, else replaces; before, it replaced and left two identical entries. (4) A popstate onto a leftover pop-up entry (state has `layer`, no window open) is stepped over: `history.back()` when moving back, `history.forward()` (or back when its address is another page) otherwise. (5) `admin.html`: entries are numbered the same way (`history.state` `{ rcs, rci }`, sessionStorage `rc_nav`, memory fallback; a pop-up's entry carries the number), `.breadcrumb__link` clicks call `hUp(href)` (step back, or replace), removing the topic page being viewed calls `hUp(module)`, and `goHash(h)` waits for the pop-up history chain before a post-action `location.hash = h`. The `part-nav` checks press Back until it stops moving and fail on any press that changes nothing or lands on a pop-up entry.
- **Friendly failures.** N1 already delivered unknown or unavailable addresses (toast, dashboard, replace). N2 adds the same toast to the in-page redirects for a missing module (`App._unavailable()`), including after an admin flag change.
- **Tests:** new part `fe/part-nav.mjs` (85): the owner's scenario, breadcrumbs over three entries, deep link, reload and duplicated tab, blocked sessionStorage and throwing or ignored history calls, pop-up open, scroll, exam pause, focus, failures, privacy. Run alone: `node run-frontend.mjs nav` (about 95 s). `part-pages` changed in three checks (state is now `{v,s,i}`; a Back link no longer adds an entry). `harness.mjs` `boot` takes `blockSession`. Run against the N1 code, the new part fails from its first checks (history length 3 after Back, browser Back returns to page 1).
- **Limits [Certain]:** jsdom cannot prove gesture Back, edge swipes, in-app browsers or how scrolling feels; the phone checklist in RECALL_HANDOFF_9.md section 26 is the proof. Script files are not versioned (`index.html` has no `?v=`): a phone holding an old `app.js` with a new `ui.js` (or the reverse) falls back to N1 behaviour for the arrows and does not break.

**Update 2026-12-14 (current email design; replaces earlier notes here about the logo, layout, MIME and headers):** one opaque logo (light ink on navy `#1B3A6B`) in a navy header, the card follows light/dark, and the picture can shrink so a blocked image cannot widen the message. MIME is `alternative(text, related(html, logo))`. No `Message-ID` of our own (Gmail adds one). `EHLO [127.0.0.1]`. New switch `emailVariant` in `config/sync-config.json`: `full` (default), `html` (no picture), `plain`; temporary, for finding what spam filters dislike. **Spam test:** evidence so far: a hand-written plain mail with the same link reached the inbox, the app's mail went to spam, SPF/DKIM/DMARC passed on both. Test `full` with 3 addresses that never received mail from the sender (sign up new accounts; **Resend sends Firebase's email**, so it does not test ours). If any lands in spam, try `html`, then `plain`, with new addresses each time.

**Update 2026-12-15 (email links, reset email; replaces earlier notes where they differ):**
- **Setup:** run `db/migrate-email-links.sql` once in the D1 console BEFORE deploying. Without the tables the app falls back to Firebase's emails.
- **Links:** our emails carry `?t=<token>`; `/api/email-link` releases Firebase's code for 1 hour (stored encrypted, key derived from the token). Firebase's back-up emails keep Firebase's own lifetimes (verification about 3 days).
- **Send rule:** per account (verify) or address (reset), 3 of ours per 24 h, so the 3rd Resend is Firebase's. Any failure of ours also falls back to Firebase.
- **Reset:** `/api/send-reset`, signed out; 1 per minute per address, 30/hour per network, 200/day in all. Same answer for unknown addresses.
- `emailVariant` is removed. For animation guidance see the motion rule in the handoff, section 8.

## 5n. Ops round: High-load mode, dashboard notice, maintenance, usage card (2026-12-15)

**One-time setup, in this order.** (1) Run `db/migrate-ops-round.sql` in the D1 console (two statements, one at a time). (2) Optional, for the usage card: in Cloudflare, Workers & Pages, recall-med, Settings, Variables, add `CF_ACCOUNT_ID`, `CF_D1_DATABASE_ID` (plain) and `CF_API_TOKEN` (encrypted; a token with only *Account Analytics: Read*). Without them the card still shows everything free and says which numbers are missing. (3) Upload the files. The code works before the SQL is run: the maintenance check treats a missing table as "off".

**Where the switches live.** `config/sync-config.json` has three new blocks, edited only from the admin System tab (a bad hand edit is ignored by students, and the dashboard shows a red Config problem card):

- `highLoad {on, sync: "slow"|"off", until?}`. Slow: pulls at least 5 minutes apart, the tab-return refresh waits 15 minutes, uploads are batched at least 30 seconds, the admin caches stretch like `lowLoadMode`. Off: `canSync()` is false, so no sync calls; progress waits in the outbox and uploads when it ends. The one exception is the single `/api/state` read at sign-in, which attaches the right account to the device (it is user-started and needed for guest-import decisions). The old `lowLoadMode` boolean still works and means the same as slow without the notice. High-load mode (either level) also stops cloud session saves: the app stops sending them (an open page notices within 15 minutes, a reload at once) and `/api/session` refuses them (`skipped: high_load`). Clearing a finished or abandoned session still works.
- `notice {on, title{en,ar?}, subtitle{en,ar?}, until?}`: replaces the dashboard heading (never shown on the exam screen).
- `maintenance {on, mode: "now"|"scheduled", from?, back?, title, message}`: the full-screen gate.

**Rules.** Every date is ISO with a zone and is judged by the server's clock (the `Date` header of the settings file), so a wrong phone clock changes nothing. The file is fetched once by `ops.js` (sync.js shares it) and again every 15 minutes while the page is visible (every minute while the gate is up). Anything wrong in the file means normal behaviour (fail open). Text from the file is inserted with `textContent`/`esc()` only. Arabic fields are optional and typed by the owner; the app ships no Arabic of its own for this.

**The maintenance gate.** It is not a route: nothing is pushed to History, Back is not trapped, and it sits over whatever page is open (`inert` on everything behind it). Scheduled: the dashboard shows a heads-up first; at the start time students on the exam screen are not interrupted (up to 10 minutes). "Now": the exam is paused and saved first and the same exam resumes after the reload. Admins (device hint `dqb_is_admin`, set by the main app and by admin.html) are never stopped and see "Maintenance mode is ON" in the heading. When maintenance ends the gate lifts and the page reloads.

**The server half.** `functions/api/_middleware.js` order: verify token, maintenance (503 `maintenance` for everyone but owners and database admins), then the email-verification rule (the `/api/send-verification` exemption belongs to that last step and is unchanged). The switch is one row in `app_settings`, read at most once per instance per 30 seconds; an admin check costs one read, kept 60 seconds. Turning maintenance ON writes the server switch first (instant) and then the file; turning it OFF writes the file first and then the switch, so a failed commit never leaves students locked out by a stale page. `from` in the row makes a scheduled maintenance start by itself. Env var `MAINTENANCE_CACHE_SECONDS` (0 to 300) exists for tests only.

**Usage card** (`GET /api/admin/ops`, cached 30 minutes, builds 60): database reads and writes today and function requests today (Cloudflare GraphQL: `d1AnalyticsAdaptiveGroups`, `pagesFunctionsInvocationsAdaptiveGroups`; asked separately, so one refusal never hides the other), commits to main this month (an upper bound on builds), the exact rows the last Overview recount read, and table sizes. Green under 50% of the free limit, amber 50 to 70, red above 70. Limits reset at 00:00 UTC. The Pages Functions field names come from Cloudflare's documentation and have not been confirmed against a real account: if Cloudflare refuses the query the card shows its message.

**Tests.** Backend (middleware order, fail-open, scheduled start, endpoint checks, commit order, usage numbers), quota meter (a refused request reads at most 2 rows, the next none; migration twice), FE `ops` part (heading, notice, server-clock end times, fail-open cases, High-load slow/off, gate, Back/History, exam-night waiting, admin System tab).

---

## 5o. Watchdog round: bad-file protection and the watchdog (2026-12-16)

Owner requirement (plan section 21): be told when a setting or JSON file is bad or corrupt, and never let one reach students. Four layers.

**Layer 1: one schema.** `functions/_lib/schema.mjs` (pure, no imports, `.mjs` so any Node runs it) holds the rules for `config/sync-config.json`, `config/modules.json` and every `data/**/*.json` question file. `opsconfig.js` and the check helpers of `config.js` only re-export from it. The admin endpoints `ops.js`, `config.js`, `commit.js` and `question.js` check the whole resulting file before they commit (422 `invalid_config` / `invalid_file`, nothing written). The build check and the watchdog use the same file, so they cannot drift. Strictness rule: refuse only what would really break the app. Unknown extra keys are fine; an out-of-date `meta.totalQuestions` or `nextId` is a warning, never an error.

**Layer 2: the build check.** `scripts/validate-config.mjs` (no dependencies, Node 18 or newer). Cloudflare Pages build command: `node scripts/validate-config.mjs`; leave the output directory as it is. If anything is wrong the build fails and Cloudflare keeps the previous deployment live. Verified from this project's own history [Certain]: the three failed production builds of 2026-10-28 show `build:failure` with `deploy:idle` (never deployed), the successful builds either side are unchanged and the live deployment is always the newest successful one. This project is on build image v3, which runs Node 22 [Certain]. It also checks that every topic in `modules.json` has its file (hidden topics: warning only) and warns about data files nothing lists.
- Escape hatch if the check itself blocks a deploy that must go out: Pages, Settings, Builds, Build configuration, clear the Build command, save. Restore it afterwards.

**Layer 3: the watchdog.** `.github/workflows/watchdog.yml` runs `scripts/watchdog.mjs` on every push to main, every 3 hours and by hand. Checks: `repo-files`, `live-config` (the live settings files pass the schema), `site`, `api` (`/api/health?db=1`, one retry), `maintenance-match` (the server switch from `/api/health?db=1` equals the live maintenance setting; a difference, or an old health endpoint, is re-checked every 60 s for up to 10 minutes before it fails), `d1-usage` (today's rows against the free caps: 50% warns, 70% fails; skipped without the secrets), `questions-live` (every topic file listed in the live `modules.json` is fetched and checked; static files, no function requests).
- **Alert only on a state change.** The last result is kept in the Actions cache. A run exits 1 (GitHub emails the failed run) only when a failing key appears that was not failing before; keys are per check and, for file checks, per file. The same outage on the next runs exits 0 with a warning annotation; the first clean run says RECOVERED and exits 0. If the cache is evicted the next run treats everything as new (at worst one extra email). Telegram is optional and sends on the same two events.
- `/api/health?db=1` now also returns `maintenance:{on,active}` from the existing 30-second cached flag (no extra database read). Plain `/api/health` is unchanged.
- The Cloudflare analytics query was run against this account and returns real numbers [Certain] (field names `rowsRead`, `rowsWritten` confirmed). The token in the GitHub secret needs Account Analytics read [Likely]; the token behind `CF_API_TOKEN` in Pages already does the same job for the usage card.

**Owner steps (in this order).**
1. Cloudflare, Workers and Pages, `recall-med`, Settings, Builds, Build configuration: Build command `node scripts/validate-config.mjs`. Leave Build output directory empty as it is.
2. GitHub, repo, Settings, Secrets and variables, Actions, New repository secret: `CF_API_TOKEN` (read-only analytics), `CF_ACCOUNT_ID`, `CF_D1_DATABASE_ID`. Optional: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`. Never paste them in a chat or a file.
3. GitHub, your profile, Settings, Notifications, Actions: email for failed workflow runs (and "only failed workflows" if you want less mail). Also optional: Cloudflare, Notifications, add a Pages "deployment failed" email [Likely].
4. Actions tab, Recall watchdog, Run workflow once. Open the run's Summary: every line should be OK, `d1-usage` should show numbers (if it says refused or 403, the token lacks analytics read; to turn the check off, delete the secret and it is skipped).
5. Proof that a broken file fails the build and production stays live: on GitHub create a branch `test-broken-json`; on that branch only, open `config/sync-config.json`, delete the last few lines, commit. This project builds previews for all branches [Certain], so Cloudflare, Deployments, shows a preview build that FAILS with "validate-config: FAILED" in its log. Open `recall-med.pages.dev`: it loads, and the Production deployment keeps the same id and time. The watchdog run for that branch does not run (it watches main). Delete the branch.
6. (Optional, same proof on production) Do not do this on a real class day.

**Phone dashboard fix (same round, owner request).** The heading block (`.dashboard__heading`) may shrink and wrap, and the two round buttons are top-right (`align-self:flex-start`), so a long notice goes onto more lines and the buttons do not move or drop to their own row. Measured at 390 px: the buttons stay at the same position with the normal heading, a short notice and a long one, with no sideways overflow.

## 5p. PWA round: install and app icon (2026-12-16)

- `manifest.webmanifest` (linked from `index.html` only): standalone, `id`/`start_url`/`scope` = `/`, colours = light `--bg` #f0f4f9 (also the splash).
- Icons: `any` 192 (a byte copy of `favicon-192.png`) and 512 (same crop and corners, from the logo); `maskable` 192 and 512 (`-v2`: logo at 84%, re-centred, background extended). Android shows only the central 72/108 (67%) of a maskable icon, so the mark fills about 57% of the visible tile. Preview changes with that crop, not the 80% safe zone. Never use `"any maskable"`.
- `apple-touch-icon` and the favicon links are unchanged.
- `theme-color` is one meta tag set from the app theme (head script and `App._toggleTheme`), because the theme is a toggle, not the system setting. Values are `--bg`: #f0f4f9 light, #0c1117 dark. It replaced #1B3A6B, which also tints the phone browser's address bar.
- `?cloud=1` is stored in `localStorage`, so an app installed from the same browser should keep it (not verified on a phone).
- Checks: `validate-config.mjs` and the watchdog warn about a bad manifest or missing icon; they never fail for it. Tests: `node backend-tests/pwa.mjs`.
- No service worker, server or D1 change. 0 function requests added.

## 5q. Hardening round (privacy, emergency exit, rate limit, recovery, pilot load)

**Privacy notice.** `privacyHtml()` in `sync.js` (account window: sign in, create account, both account views) and README "Privacy". Change them together with anything that changes what is stored, who sees it or what deleting removes.

**Emergency exit (the admin dashboard is unavailable).**
1. Cloudflare, Storage & Databases, D1, `recall-db`, Console: `UPDATE app_settings SET value = '{"on":false}' WHERE key = 'maintenance';` The server stops refusing students within 30 seconds.
2. GitHub, `config/sync-config.json`, pencil: in the `maintenance` block only, change `"on": true` to `"on": false` (for High-load, the same in `highLoad`). Commit to `main`.
3. Cloudflare, Workers & Pages, `recall-med`, Deployments: the newest one must say Success. A failed build keeps the old file (and the old gate) live.

A Pages rollback alone is not an exit: it does not change the D1 switch.

**Rate limit.** A free WAF rate-limit rule needs a zone (a domain in the Cloudflare account). The free plan has 1 rule, 10-second counting and 10-second block (Cloudflare docs, checked 2026-12-30). Rule for a zone: URI Path starts with `/api/`, 100 requests per 10 s per IP, Block. Without a zone there is no edge limit: anyone can spend the 100,000 daily function requests (invalid tokens count too), which pauses cloud sync until 00:00 UTC; studying continues locally. Even with a zone, `recall-med.pages.dev/api/*` bypasses the rule.

**Point-in-time recovery.** D1 Time Travel: 7 days on the free plan, 30 on paid (Cloudflare docs, checked 2026-12-30). D1 only (not Firebase accounts, GitHub content or Cloudflare variables). A restore rewinds the whole database, including the maintenance switch and deleted accounts.

**Load per action (quota meter, local D1).**

| Action | Rows read | Rows written | Function requests |
| --- | --- | --- | --- |
| First call of a visit (`last_seen`) | 3 | 2 | (part of the call) |
| Full pull | 44 | 0 | 1 |
| Unchanged pull | 3 | 0 | 1 |
| Exam only | 7 | 5 | 1 |
| Topic change only | 7 | 2 | 1 |
| Session save | 9 | 2 | 1 |
| Session fetch (Resume) | 4 | 0 | 1 |
| Exam that ends a saved session | 7 | 7 | 1 |
| History, 40 exams | 86 | 0 | 1 |

Heavy day, assumed per student [Guessing]: 10 exams (each ending a saved session), 20 topic syncs, 10 session saves, 5 resumes, 20 unchanged and 10 full pulls, 12 `last_seen` touches, 10 other calls.

| Students, all heavy the same day | Requests (of 100,000) | Rows written (of 100,000) | Rows read (of 5,000,000) |
| --- | --- | --- | --- |
| 30 (pilot) | about 2,600 (3%) | about 4,600 (5%) | about 45,000 (1%) |
| 30, five times heavier | about 13,000 (13%) | about 23,000 (23%) | about 225,000 (5%) |
| 600 | about 51,000 (51%) | about 92,000 (92%) | about 900,000 (18%) |

The 600 row is the limit to watch before announcing: writes run out first. Workers CPU time (10 ms per request on free) is not measured.

---

## 6. Recipes for adding features

**Add a new endpoint.** Create `functions/api/<name>.js` exporting `onRequest({request, env, data})`. The middleware already verifies the token and gives you `data.uid`. Copy the shape of `functions/api/account.js`: check the method, validate the body, run D1 queries with `.bind(...)` (never string-concatenate input), return `json(...)`, and wrap everything in `try/catch` that returns `errorResponse(err)`. Add it to the "must be refused without a token" list and write tests in `backend-tests/run.mjs`.

**Column for admin roles (run once in the D1 console, BEFORE uploading this code):** `ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0;`

**Columns for emails and blocking (already run):** `ALTER TABLE users ADD COLUMN email TEXT;` then `ALTER TABLE users ADD COLUMN blocked INTEGER NOT NULL DEFAULT 0;`

**Column added for the name (already run):** `ALTER TABLE users ADD COLUMN first_name TEXT;` then `ALTER TABLE users ADD COLUMN last_name TEXT;`

**Add a column or table.** Edit `db/schema.sql` so new installs match, **and** run the matching `ALTER TABLE` / `CREATE TABLE` in the Cloudflare D1 console for the live database (the schema file is not re-applied automatically). Use `CREATE TABLE IF NOT EXISTS`. Remember every extra row written per exam counts against the free write cap.

**Add a new kind of synced data.** Decide whether it fits an existing scope entry. If not, add validation in `validate.js`, merge handling in `merge.js` **and** the matching client code in `sync.js` (the two merge implementations must stay identical), then extend both test suites.

**Add an admin metric.** Add a query in `functions/api/admin/summary.js`. Keep it aggregated (no per-person data) and cheap, because the result is cached for 10 minutes and each load scans attempt rows.

**Change the blocklist.** Edit the lists in `functions/_lib/names.js`, then copy the same change into `assets/js/names.js` (or regenerate it from the server file). The backend test fails if the two disagree.

**Change a limit.** Edit `LIMITS` in `validate.js`. Keep the client in step (it chunks attempts at 30 per call).

**Rules that keep it safe:** never trust a uid from the request body; never return other users' rows; keep error bodies JSON; keep every write idempotent (a resent request must not duplicate anything); keep the front end working with the API unreachable (guest behaviour must never depend on the cloud).

---

## 7. Checks you can run in the Cloudflare D1 console

```sql
SELECT uid, reset_epoch, created_at, last_seen FROM users ORDER BY last_seen DESC LIMIT 20;
SELECT COUNT(*) FROM users;
SELECT COUNT(*) FROM scopes;
SELECT COUNT(*) FROM attempts;
SELECT date(created_at/1000,'unixepoch') AS day, COUNT(*) FROM attempts GROUP BY day ORDER BY day DESC LIMIT 14;
```

Dashboards to watch: Cloudflare, Workers & Pages, Usage (requests and CPU time); D1, Metrics (rows read and written).

---

## 8. Testing

Both suites start a **local** Worker and a **local** database with `wrangler pages dev`. Nothing touches the live site.

```
git clone https://github.com/recall-med/recall4.git site && cd site/backend-tests
npm install
node run.mjs            # backend: expect 416 passed, 0 failed
node quota.mjs          # quota meter on a seeded database (about 90 seconds): expect 49 passed, 0 failed
node fe/probe-return.mjs   # prints what a tab return costs (API calls, file downloads, re-renders); ADMIN_HTML=path tries another admin.html
node run-frontend.mjs   # front end in jsdom, all parts: expect 843 passed, 0 failed (about 8 minutes on one core; side by side on 4+ cores)
node run-frontend.mjs pages   # only the part about pages and styles: expect 167 passed, about 25 seconds
```

Front-end parts (`backend-tests/fe/`): `sync` 56, `import` 23, `account` 131, `admin` 134, `nav` 85, `pages` 332, `ops` 82 (ops takes about 150 seconds; pages about 280, so run the parts one per command). Each part boots its own local site and database on its own ports and creates what it needs, so any part can be run alone (`node fe/part-pages.mjs`) and in any order. After a change to pages or styles, `pages` is the one to run (and the others only when sync, account or admin code changed). Each part stays well under the 300 s limit of a single sandbox command. The runner runs the parts side by side when the machine has 4 or more cores (`FE_PARALLEL=1` / `0` forces it), prints a one-line summary per part, and exits non-zero if any failed. A part that stops on an exception now reports it as a failure instead of ending without a summary.

```
```

The front-end suite uses a fake sign-in provider and a simulated browser (jsdom), so it cannot prove real Firebase sign-in, the Google popup, or how things look on a phone. Test those by hand. Look (sizes, spacing, animation) was checked separately with a headless Chromium (Playwright) at 390, 820, 1366, 1536, 1919 and 2560px wide; that script is not part of the repo.

Test-harness lessons: jsdom does not run `type="module"` scripts (the admin test extracts the inline module script and evals it); all tests share one local D1, so seeded test data must use ids/scopes no other test touches; `pkill -f <name>` inside the same shell command kills the shell; backgrounded processes do not survive between separate tool calls, so run a suite in the foreground; jsdom's loader reads the middle dot as two characters, so tests match it loosely; the front-end suite uses the real `config/modules.json` with a tiny fixture `data/` (larynx = 6, pharynx = 4 questions), so a test must never hard-code which module is ongoing (it changes from the admin page).

---

### Watchdog round suites (2026-12-16, current counts)
Run one part per call, in this order: `node run.mjs` (backend, 424), `node quota.mjs` (49), `node watchdog.mjs` (118, no wrangler or browser, seconds), then `node run-frontend.mjs sync` (56), `import` (23), `account` (131), `admin` (134), `nav` (85), `pages` (332), `ops` (83). `watchdog.mjs` covers: the build check on every kind of bad file (truncated JSON, wrong types, unknown mode, missing title or message, bad date, bad question) and on things that must pass, the schema being defined in one file only, the workflow file, and dry runs of the watchdog against fixtures (state change, recovery, maintenance mismatch and settling, D1 thresholds, bad live files, Telegram). The front-end harness now starts from blank ops settings so the real committed notice or maintenance wording cannot break the ops part.

## 9. Where we are

| Phase | What | Status |
| --- | --- | --- |
| 0 | Audit of the repo | Done |
| 1 | Accounts and dashboards (D1, Firebase, env var) | Done |
| 2 | Backend code and tests | Done, live |
| 3a | Sign-in UI and sync engine behind the flag | Done, live, verified on a real phone |
| 4 | Guest progress import | Done, live, both paths verified on a real phone |
| 4+ | Reset progress moved to the account window; Delete account (`/api/account`); false "reset on another device" notice fixed; loading cover; navy notifications | Built and tested in the sandbox; Reset progress in the account window and the last three still need a phone check |
| 4++ | Security hardening: safe headers file, recent sign-in required to delete an account, retention line in the account window | Built and tested in the sandbox; needs the sign-in re-test after upload |
| 4+++ | Display name at sign-up and in the account window (shown as Dr. First Last), generic navy avatar, opening animation, 30 s "Sync now" cooldown (button only; automatic syncing untouched). Needs two `ALTER TABLE` lines in the D1 console before the upload (section 6) | Built and tested in the sandbox; needs a phone check |
| 3b | Service worker (offline caching) and the full Content-Security-Policy | Not started |
| 5 (admin, v2) | Questions tab is a full browser of every question (Module, Exam type, Subject, Topic; search; Add / Edit / Remove). Saving a question (formerly Flag, now a star) is a student's own review list: the dashboard shows it as a neutral "saved by" count, not as reports. Owners can make or remove admins in the Students tab; the app shows admins an "Open admin dashboard" button in the account window (`/api/state` returns `isAdmin`; the server still checks every admin call). | Built and tested in the sandbox |
| 5 (dashboard) | `admin.html`: Overview, Questions (flagged, possible wrong key, hardest, Edit here / Edit on GitHub), Students (emails, search, Remove / Unblock), Retention (weekly cohorts, activation), System. Needs two more `ALTER TABLE` lines (section on the D1 console) and `GITHUB_TOKEN`. Server side is `/api/admin/summary` (cache key v=2). Needs `ADMIN_UIDS` set | Built and tested in the sandbox; needs `ADMIN_UIDS` and a phone/desktop check |
| 5 (UI v5) | Fluid scale for every screen, one-tap resume card under Progress, correct/wrong number box, gold Saved, unified progress bars, directional question transition and real explanation reveal, press tint instead of shrinking, dvh page height, no emoji, no `icon` fields (section 5c) | Built and tested in the sandbox; needs a real-phone look |
| 5 (verification) | Email verification (section 5h): the server refuses unverified tokens, unverified email accounts study as guests, verify view and banner, resend, polling | Built and tested in the sandbox (jsdom, local Worker); real Firebase email delivery and real phones NOT checked |
| 5 (rest) | Cross-device exam resume, past-attempt review | Not started (server parts exist) |
| 6 | Pilot with 20 to 30 students, then announce | Not started |

Test status: backend 314 of 314, quota meter 44 of 44, front end 506 of 506 in five parts (jsdom). Quota optimisation round (5k) and its follow-up (5k-2): committed and live after the SQL; the follow-up needs the 5k-2 SQL before its upload.

### Verified on real devices
Email sign-up and sign-in, studying uploads data, second-device pull, automatic import for a new account, offered import for an existing account, sign-out and sign-in, Delete account with a password (the real Firebase deletion).

### Not verified yet
1. Google sign-in popup on phones (in-app browsers such as Telegram and Instagram may fail; a message is shown). Delete account through Google re-sign-in is untested for the same reason.
2. Behaviour with many real users at once. All load figures are **[Guessing]** until measured. The tightest limit is probably D1 row writes (100,000 per day on the free plan).
3. CPU time per request: your own testing averaged about 2.6 ms, against a 10 ms free-plan limit, but heavy syncs were not measured.
4. The Firebase key restriction (done by the owner, not yet confirmed by screenshot or by a sign-in test).
5. Whether `DB` is bound on Preview deployments (only matters for non-`main` branches). Do not bind the production database to Preview.
6. Visual check of the newest changes (loading cover, navy notifications in both themes, and the v5 interface on a real phone: false scroll on the dashboard and exam pages, the resume card, the press tint, the question transition, the number box in a 200+ question exam).

---

## 10. Known limits and honest caveats

- Imported guest exams have no per-question review and show the import time on other devices.
- Guest totals that have no matching exam in history are not carried over, because totals are derived from exams.
- More than 60 guest exams take more than an hour to finish uploading (the per-hour limit); nothing is lost while they wait.
- Whole-module exams over 300 questions count, but their per-question review is not stored.
- `settings` sync exists but the app does not use settings yet.
- Counters come from client-submitted attempts, so analytics are a rough guide, not tamper-proof. Exams are practice only.
- Firebase password-reset emails have their own sending limits (unconfirmed). Google sign-in is the more reliable path on exam night.
- Daily Cloudflare limits reset at 00:00 UTC (about 02:00 to 03:00 in Cairo), so a late study night can cross the reset.
- The backend tests folder and `db/schema.sql` are publicly downloadable on the site (they contain no secrets). The Firebase web config in `auth.js` is public by design.
- Rolling back a bad deploy: Cloudflare, Workers & Pages, the project, Deployments, Rollback. Switching sync off for everyone: set `cloudEnabled` to `false` and commit.

---

## 11. Security (standing priority)

The app is free, but students' emails, study history and exam results are personal data. Treat security as part of every change.

### The GitHub "publicly leaked secret" alert
- **What it is [Certain]:** the Firebase web API key (`AIzaSy...`) that sits in `assets/js/auth.js`. Every Firebase web app has to ship this key in its client code, and Google documents it as a public project identifier, not a secret. GitHub flags every Google-format key it finds, so the alert is a false positive in the usual sense.
- **What it does not allow [Certain]:** reading or changing anyone's data. The backend trusts only a verified Firebase ID token and takes the user id from the token, never from the request.
- **What it does allow (the real, smaller risk):** anyone with the key can call Firebase's sign-up, sign-in and password-reset endpoints directly: bot accounts filling the `users` table, password-reset emails sent to addresses the attacker picks, and use of the project's Firebase quotas. Existing limits that help: 60 exam uploads per hour per account; Firebase also throttles per IP **[Likely]**.
- **Do not regenerate the key.** That would break sign-in until `auth.js` is updated and redeployed. Restrict it instead.

### Key restriction (Google Cloud console, no billing needed)
Status: the owner reports the website restriction is **done**. It is **not yet verified by screenshot**, and sign-in has not been re-tested after it. To verify:
1. Open `https://console.cloud.google.com/apis/credentials?project=recall-med`, open the key ending in `...g9j74cU`, reload, and check that Application restrictions shows **Websites** with two rows: `https://recall-med.pages.dev/*` and `https://recall-med.firebaseapp.com/*` (the second is needed for the Google popup). Decline any "activate" or "start free trial" prompt.
2. Wait about 5 minutes after any change, then on a phone: sign out and sign in with **email**; sign out and sign in with **Google**; open a **private tab** at `https://recall-med.pages.dev/?cloud=1` and sign in (closest to a student's first visit).
3. If anything fails, switch Application restrictions back to **None** and note the exact message shown.
4. Only after sign-in is confirmed: close the GitHub alert as **False positive**.
5. In Firebase, Authentication, Settings, User actions: confirm **email enumeration protection** is on (unverified).

The API restriction was left at Firebase's default list (it includes the Identity Toolkit and Token Service APIs, so sign-in and token refresh work). Narrowing it to those two is optional, after the website restriction is proven. A website restriction is a speed bump, not a lock, because a script can fake the referrer header. If a new address is ever added (custom domain), add it to the key **and** to Firebase Authorized domains. Sign-in will not work on preview deployment links; that is expected.

**Never set `Referrer-Policy: no-referrer`** (or any policy that removes the origin from cross-origin requests) in `_headers`, because the website restriction depends on the referrer. `strict-origin-when-cross-origin` is safe.

### The bigger weak spot: no rate limiting on `/api/*`
Anyone can call `/api/*` without any key, and every request counts against Cloudflare's daily Functions limit. Because Functions are set to **Fail closed**, a flood that exhausts the limit would pause cloud sync for **everyone** (studying keeps working locally; changes queue and upload after the reset at 00:00 UTC).
- Requests without a valid token are rejected before any database work, so a flood costs requests but not D1 writes **[Certain]**.
- **Rate limiting rules are free** on Cloudflare's Free plan: one rule, counted per client IP in a short fixed window, matched on the path (for example `/api/`) **[Certain, per Cloudflare's rate-limiting docs and plan tables]**. The catch is that these rules are configured per **zone**, meaning a domain added to your Cloudflare account **[Likely]**. A bare `recall-med.pages.dev` address is not a zone in your account, so the Security, WAF menu is probably unavailable for it. To check: open the Cloudflare dashboard and see whether any domain is listed under Websites. If none is, you cannot use it. A domain costs money (roughly the price of a `.com` per year), which breaks the $0 rule.
- If you ever get a domain: one rule on `/api/`, for example block an IP that sends more than about 100 requests in 10 seconds. A normal sync is a handful of requests. Many students can share one campus IP, so do not set it low.
- Whether Pages Functions can use Cloudflare's separate in-code rate-limiting binding for Workers is **unverified [Guessing]**. Check Cloudflare's Pages bindings docs before relying on it.
- Realistic options: accept the risk for now (the damage is a paused sync, not lost or exposed data), or move to a custom domain later. Decide this before the wide rollout and write the decision down.

### Done in the security round
- `_headers` with the safe set above (no `no-referrer`, no Cross-Origin-Opener-Policy, no enforced CSP, on purpose).
- Deleting an account now needs a sign-in no older than 10 minutes, checked on the server from the token's `auth_time`. If the app ever shows "sign out, sign in again, then delete your account", that is this check. **[Likely]** Firebase's re-confirmation step refreshes `auth_time`, so the normal flow works; if it does not, a fresh sign-in certainly does, and the message says so.
- API responses were already `no-store` and `nosniff`; unchanged.
- The account window states that progress is kept until the account is deleted.

### Other security work, in priority order
| Priority | Item | Notes |
| --- | --- | --- |
| 1 | Rate limiting (above) | Decide: accept the risk, or custom domain. Test that exam-night traffic is not blocked. |
| 2 | Security headers | **Partly done:** `_headers` sets `X-Content-Type-Options`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `frame-ancestors 'none'` and a Permissions-Policy. **Still open:** a full CSP allowing only what sign-in needs (`gstatic.com` scripts, Google and Firebase auth domains and popup, same-origin API). It cannot be tested without real Google and Firebase sign-in, and a wrong CSP breaks sign-in for everyone, so it waits for Phase 3b and a real-phone test. |
| 3 | Bot sign-ups | Firebase App Check or email verification is not enforced (deliberate, to avoid blocking students before exams). Decide and document. |
| 4 | Account and data deletion | **Done.** Delete account removes cloud data and the Firebase sign-in, and the server requires a sign-in no older than 10 minutes. The account window now says progress is kept until the account is deleted. Names and emails are stored in Firebase and in D1 `users`; Delete account removes both (an admin *Remove* keeps them on a blocked row). |
| 5 | Public repo exposure | `backend-tests/` and `db/schema.sql` are downloadable on the live site. No secrets inside. **Left as is:** Pages has no free way to exclude a folder without a build step, and moving them would break the test setup. |
| 6 | Pinned Firebase SDK | `auth.js` loads Firebase `10.14.1` from `gstatic.com` with no integrity check (dynamic imports cannot use it). **Verified by use** (real sign-ins and a real account deletion worked). Keep the version pinned, never `latest`. |
| 7 | Admin access | Set `ADMIN_UIDS` **only** in Cloudflare variables. Copy the owner's uid as **text** from the D1 `users` table; do not retype it from a screenshot (capital I vs lowercase l). `/api/admin/summary` returns aggregates only. Emails and per-student rows exist only in `/api/admin/students`, which checks the same admin list. **Secrets:** the GitHub token is a fine-grained token limited to this one repository (Contents: read and write), stored only as an encrypted Cloudflare variable, never in the repo; `GITHUB_API` is honoured only on localhost so a variable can never redirect the token. |

### Hard rules
- **Secrets and variables are allowed when the project truly needs them, but only the owner creates, sees and holds them** (clarified by the owner 2026-12-08; an earlier wording of this rule was misread as "never any secret"). They are set only in the Cloudflare dashboard as encrypted secrets, and never appear in the repo, in a chat, in a test file or in a zip. Claude never asks for a secret's value and never writes one into code; code only reads it from `env`. One thing stays forbidden on Cloudflare: the test-only key override variable (named in `functions/_lib/auth.js`), because it would let anyone sign in with a test key; the code honours it only on localhost. A repo test fails if private keys, `wrangler.toml` or `.dev.vars` are committed, or if that variable's name appears anywhere except `auth.js` and the test files.
- Never commit a root `wrangler.toml` (it overrides dashboard settings).
- Never set `Cross-Origin-Opener-Policy` in `_headers`: it breaks the Google sign-in popup.
- Never trust a user id from the request; it comes only from the verified token.
- When unsure whether something is secret or safe, say so and tag it **[Certain] / [Likely] / [Guessing]**.

---

## 12. Next steps, in order

Refreshed 2026-12-04. The roadmap and designs live in `recall-updated-plan-v3.md`; the state of the repo and the rules for working with the owner live in `RECALL_HANDOFF_9.md` (it is newer than this section where they differ).

1. **Housekeeping and checks on a real phone:** upload the newest zip, check the v7 to v10 interface items, the first real admin Save (needs `GITHUB_TOKEN` with write access to contents), and the new email verification views (section 5h) in light and dark.
2. **Email verification (section 5h): built.** Owner steps: Firebase email templates and the baseline email test.
3. **Quota optimisation round: built (section 5k), waiting for the SQL and the upload.** Original plan: (conditional pull with `users.data_version`, stats without scanning, admin summary cost fixes, a seeded-dataset quota test, new `sync-config.json` switches). Needs `ALTER TABLE`: run the SQL first. Before the staged pilot and before any new sync feature.
4. **Ops round** (high-load mode, dashboard notice, maintenance mode with a server flag, usage card), then the **watchdog round** (config validation script, GitHub Actions checks, failure emails), then the small **input-hardening round**.
5. **Routing rounds N1 and N2** (the URL becomes the single source of truth), never in an exam week.
6. **Last-attempt sync** and **minimal cross-device resume** (`sessions` table `WITHOUT ROWID`, saved only when the student leaves).
7. **Hardening:** rate-limit rule, privacy notice, D1 recovery check, quota alert emails, tested kill switch (the maintenance mode).
8. **Staged pilot** (one cohort through `?cloud=1`, about a week), then announce in waves. Then Phase 3b: service worker and the full CSP (with a kill switch, real-phone tested).
9. Optional: custom email domain (`recall.qd.je`), narrower API-key restriction, self-hosted fonts.

---

## 13. Continuing in a new chat

1. Start the new chat **inside the same Claude Project** ("Medical Question bank REPO") so its saved notes are available.
2. Give the new chat `RECALL_HANDOFF_9.md` and `recall-updated-plan-v3.md` (and this file is in the repo). Say, for example: *"Continue Recall. Read the handoff and the plan first, then BACKEND_GUIDE.md."* Each round has its own starter prompt in the handoff, section 11.
3. The repo is public. The assistant can fetch it with `git clone https://github.com/recall-med/recall4.git` in its sandbox, then run both test suites (section 8). Fetching raw GitHub URLs only works if the URL appeared earlier in the chat.
4. Working style the assistant should follow:
   - Owner goes by Notnt, a medical student, not a developer. Everything is done through web dashboards and the GitHub web uploader. No command line.
   - Short, direct answers. Tag claims **[Certain] / [Likely] / [Guessing]**. Put the uncomfortable truth first.
   - Deliver **only new or changed files**, say exactly where each goes, never a full-project zip.
   - No emojis in the UI. Do not rewrite existing CSS or change base variables; add rules in `account.css` instead. Keep dark mode working. Small surgical changes. **Ask before consequential or ambiguous UI decisions.**
   - The owner owns the budget limit: zero dollars, no card, free plans only. Keep replies and tool use compact because of usage limits.
   - Test in the sandbox before delivering, and say plainly what could not be tested (real Firebase, real phones).

### Quick reference

| Item | Value |
| --- | --- |
| Live site | `https://recall-med.pages.dev` (test sign-in on one device with `?cloud=1`) |
| Repo | `https://github.com/recall-med/recall4`, branch `main` |
| D1 database | `recall-db`, binding `DB` |
| Firebase project | `recall-med` (Spark plan) |
| Env var set | `FIREBASE_PROJECT_ID=recall-med` |
| Env var pending | `ADMIN_UIDS` |
| Switch file | `config/sync-config.json` |

## Input hardening (2026-12-11)
Rule: any value that is not markup written in the code goes through `UI.esc` (or `textContent`) at the point where it enters HTML, including attribute values (links no longer carry JSON in attributes: see 5l). Helpers that take text (`toast`, `showLoading`, `emptyState`, page titles, `rvRow` meta and question, breadcrumbs) escape it themselves: pass them plain text, never HTML and never pre-escaped text. Question and config text therefore cannot use HTML formatting. The search query is never put in a URL. `sync.js` keeps its own identical helper (left untouched in this round); `admin.html` was not audited beyond its existing helper. Tests: the "escaping" block in `backend-tests/fe/part-pages.mjs` (pages part: 166).

## config/corrections.json
Written only by `POST /api/admin/commit` (a `q_edit` that changes `answer`), in the same commit as the edit. Checked by `scripts/validate-config.mjs`. Direct edits of a question file on GitHub do not update it.

## History on the device (client side, no server change in step 2)
The server does not know where a device keeps the history. In the browser, `assets/js/storage.js` keeps the attempt history and the detailed results in IndexedDB when available (limits: 100 results, 3,000 attempts) and in localStorage otherwise (40 results, 500 attempts). `/?histdiag=1` shows which one a device uses. A new device downloads the history through `POST /api/history`: for 300 exams that is 8 pages and about 650 rows read, once; a normal pull reads about 44 rows.

## Cross-device resume (2026-12-29)
- Saved only when a student leaves an unfinished exam (tab hidden, page close, leaving the exam). Unchanged exams are skipped. High-load mode: no saves.
- D1 table `sessions` (one row per topic, plus `current`), 14 days, at most 10 rows. A save writes 2 rows (the row and `users.data_version`).
- The pull sends summaries only. The answers are fetched with `POST /api/session` when Resume is tapped. No key appears in a URL.
- Cleared by: the attempt upload, abandon, reset, account delete, admin removal. Sign-out clears the device only.
- Code: `assets/js/resume.js`, `functions/api/session.js`. Test: `node fe/part-resume.mjs`.
- Deploy order: run `db/migrate-sessions.sql` in the D1 console FIRST, then upload the files. The other way round breaks sync.
- Not yet checked on a phone.

- Fix: a finished or abandoned exam leaves a closed row in `sessions` (payload `{}`), so an older copy from a closed tab cannot bring the card back. No new SQL. Costs 2 writes per finished exam.
