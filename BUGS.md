# Recall bug list

Jobs 0-8 notes: read at commit `d9acad5`. Job 9: code at `d788570` (`main` `d0371db` adds only `config/` and `data/` changes). Line numbers are from those commits.

## Job status
| Job | Audit: done / partial / not started | Fixes: done / pending / none needed | Checked | Not checked |
|---|---|---|---|---|
| 0 | done | none needed | Schema; student API routes and main libs; admin routes; storage.js; resume.js; write paths of sync.js; parts of RULES.md against code | See "Not checked by job 0" |
| 1 | not started | pending | | |
| 2 | not started | pending | | |
| 3 | not started | pending | B002 noted while mapping | |
| 4 | not started | pending | | |
| 5 | not started | pending | | |
| 6 | not started | pending | B001 found while mapping | |
| 7 | not started | pending | | |
| 8 | not started | pending | | |
| 9 | done | pending (proposal below; no code changed) | All 13 parts run and timed locally (1 core); CI run 7; coverage of promises 1-14 by test name; two speed-ups prototyped in a throwaway copy | Assertion quality of each check; per-job CI times; suite on `d0371db` locally |
| 10 | not started | pending | | |
| 11 | not started | pending | | |
| 12 | not started | pending | | |

## Data map

Terms: **topic key** = `module|examType|subject|topic`. **Question key** = topic key + `|id`.

### Repository (published as static files)
| Data | Where | Written by |
|---|---|---|
| Questions | `data/<module>/<examType>/<subject>/<topic>.json` | Owner on GitHub; `admin/commit.js` |
| Modules, topics, hidden, ongoing, headings, Redline links | `config/modules.json` | Owner; `admin/commit.js` |
| Cloud switch, load settings, notice, maintenance page | `config/sync-config.json` | Owner; `admin/ops.js` |
| Changed answer keys | `config/corrections.json` | `admin/commit.js` |

`admin/config.js` and `admin/question.js` can also write modules and questions, but BACKEND_GUIDE says the dashboard no longer calls them.

### Device: localStorage
| Key | Holds | Written by | Synced |
|---|---|---|---|
| `dqb_stats` | Totals | `exam.js` submit; `sync.js` overwrites with server totals | Derived from attempts |
| `dqb_progress` | Per-topic progress | `exam.js`; `sync.js` | Yes |
| `dqb_incorrect` | Incorrect list | `exam.js`, `app.js`; `sync.js` | Yes |
| `dqb_flagged` | Saved questions | `app.js`, `exam.js`; `sync.js` | Yes |
| `dqb_settings` | Settings | `Storage.saveSetting` | Code path exists |
| `dqb_current_exam` | Dashboard resume slot | `exam.js`, `resume.js` | Yes, on leaving |
| `dqb_topic_exams` | Unfinished exam per topic | `exam.js`, `resume.js` | Yes, on leaving |
| `dqb_exam_history`, `dqb_last_results` | History, detailed results (when IndexedDB is missing or fails) | `storage.js` | Via `attempts` |
| `dqb_sync` | Sync state: uid, entry versions, dirty set, upload queue, pending reset, history cursors | `sync.js` | No |
| `dqb_resume_ended` | Resume keys waiting to be closed | `resume.js` | Sent as `endSessions` |
| `dqb_backup_guest*`, `dqb_backup_account_<uid>` | Safety copies | `sync.js` | No |
| `dqb_corrections` | Copy of corrections | `app.js` | No |
| `dqb_count_cache` | Question counts | `app.js` | No |
| `dqb_device_id`, `dqb_cloud_flag`, `dqb_cloud_preview`, `dqb_is_admin`, `dqb_pending_name`, `dqb_manual_sync_at`, `dqb_verify_*`, `dqb_theme` | Flags and preferences | `sync.js`, `app.js` | No |
| `rc_admin_draft_v1` | Unsaved admin edits | `admin.html` | No |

`dqb_last_page` is only removed now. sessionStorage holds navigation state (`dqb_nav`, `rc_nav`) and a few per-tab flags.

### Device: IndexedDB
Database `recall`, store `kv`: history (up to 3,000) and detailed results (up to 100), plus a `rev` marker for other tabs. Written by `storage.js`.

### Server: D1
| Table | Holds | Written by |
|---|---|---|
| `users` | uid, email, name, reset epoch, data version, totals, blocked, admin, settings | `touchUser`, `sync`, `reset`, `profile`, `admin/student`, `account` (delete), `attempts_rollup` and `sessions_*` triggers |
| `scopes` | Per topic: progress, incorrect, flags (JSON) | `sync`; deleted by `account`, `admin/student` |
| `attempts` | One row per exam, with review | `sync` (`INSERT OR IGNORE`); deleted by `account`, `admin/student` |
| `sessions` | Half-finished exams; a closed one has payload `{}` | `session`, `sync` (`endSessions`); deleted by `reset`, `account`, `admin/student` |
| `daily` | Totals by day, hour, module, subject; no identity | `attempts_rollup` trigger; kept after account deletion |
| `user_weeks` | uid and week active | trigger; deleted with the account |
| `email_links` | Hashed token, sealed one-time code | `send-verification`, `send-reset` |
| `email_sends` | Hashed send counters | same; not removed by account deletion |
| `app_settings` | Maintenance switch | `admin/ops` |

### Outside D1
- Firebase Auth: sign-in accounts. Deleted by the client on Delete account; admin Remove leaves them.
- Cloudflare edge cache: admin lists and summaries, usage numbers, verify cooldown.

## File sections per job
| Job | Read |
|---|---|
| 1 | `auth.js`; `sync.js` onAuth to name handling (about 1041-1346), account window and delete (1489-1780); `functions/api/{account,profile,reset,send-reset,send-verification,email-link}.js`; `functions/_lib/{auth,emaillinks,googleauth,mail,verifymail,names}.js`; `auth-action.html`; `assets/js/names.js` |
| 2 | `sync.js` store, wrappers, payload (79-424), apply, history, loop (450-1040); `storage.js`; `resume.js` |
| 3 | `functions/api/{_middleware,sync,state,history,session,reset,account,profile}.js`; `functions/_lib/{db,merge,validate,http,maintenance,config}.js`; `db/schema.sql` |
| 4 | `exam.js`; `app.js` 1023-1515 and 1575-1715; `ui.js` 767-1275; `storage.js` 240-305 |
| 5 | `app.js` 110-1022; `ui.js` 1-766 and 1276-1750; `layers.js`; `ui-skeletons.js`; `index.html`; `assets/css/` |
| 6 | `admin.html`; `functions/api/admin/*`; `functions/_lib/{admin,adminops,github,schema.mjs,opsusage}`; `config/`; `data/` |
| 7 | This map |
| 8 | `ops.js`; `functions/_lib/{maintenance.js,opsconfig.js,schema.mjs}`; `scripts/`; `.github/workflows/`; `manifest.webmanifest`; `_headers` |

## Promises the app must keep
Keep 1-9 from `BUG_HUNT_PLAN.md`. Add:
10. Refreshing or leaving mid-exam never loses progress.
11. A question id or topic id is never reused for different content.
12. A reset stays reset, even when an offline device reconnects. Saved flags survive it.
13. An unverified account's local progress is never wiped.
14. No personal data, score, answer or search text appears in a URL.

Promises 7 and 11 are currently broken (B001).

## Bugs

### B001 - A removed topic's id is reused by a new topic of the same name
Job: 6 | Severity: critical | Confirmed (server function; not run end to end) | Open
Where: `functions/_lib/adminops.js` `applyConfigOp` (`add_topic`); `admin.html` `stageNewTopic`
Reproduce: add topic "Heart", save; remove it, save; add "Heart" again. Both get id `heart`, the same file path, and question ids starting at 1. Calling `applyConfigOp` add, remove, add shows this.
Effect: saved progress, Incorrect, Saved and attempt reviews for the removed topic can attach to the new questions. The single Last Year exam (id `exam`) is exposed the same way.

### B002 - A stale device may close a newer half-finished exam
Job: 3 | Severity: high | Suspected | Open
Where: `functions/api/sync.js`, `endSessions` handling
Reproduce (not run): device A is offline with a finished exam; reset on B; B starts and leaves the same topic; A reconnects. `endSessions` runs even when the request is stale (`baseEpoch` behind).
Effect: B's resume card may disappear.

### B003 - A leftover test server silently serves the next test run
Job: 9 | Severity: low | Confirmed | Open
Where: `backend-tests/fe/harness.mjs` `ready()`, fixed ports
Reproduce: kill a running front-end part (or only `workerd`), leaving `wrangler pages dev` alive; run a part on the same port.
Effect: parts fail within seconds or with unrelated errors; `ready()` only checks `/api/health`, so the old server passes it. Developer-only; CI runners are fresh.

## Tests (job 9)

### Why slow
Local run, one core, parts one after another: all passed, about 1,450 s in total. CI run 7 (parts side by side): 5 m 22 s, success.

| Part | Seconds | Checks |
|---|---|---|
| pages | 282 | 332 |
| admin | 220 | 135 |
| account | 216 | 131 |
| nav | 175 | 85 |
| ops | 145 | 83 |
| backend | 124 | 444 |
| sync | 116 | 79 |
| import | 62 | 23 |
| quota | 56 | 54 |
| idb | 37 | 14 |
| resume | 14 | 11 |
| watchdog | 3 | 118 |
| pwa | <1 | 22 |

1. `sql()` starts the wrangler CLI for every query (about 1.5 s each). Backend: 121 of 124 s. Account 88 s, sync 46 s, ops 16 s, admin 7 s.
2. `boot()` waits for `.dashboard` or `.error-screen`, which a deep-link boot never shows, so it sits out the full 8 s. Confirmed in nav (9 times, 72 s). Pages has 8 expired waits (64 s), same cause by experiment.
3. Fixed sleeps: requested totals are pages 208 s, admin 195 s, account 120 s, ops 102 s, nav 95 s, sync 57 s. This includes 1.5 s in every `boot()` (about 270 s over the front-end parts). Some overlap other work, so these are not pure savings.

### Proposal (not applied)
| Order | Change | Result in a throwaway copy |
|---|---|---|
| 1 | `run.mjs` `sql()` reads the local SQLite file with `node:sqlite` (Node 22.13+) | backend 124 s to 21 s, 444/444 |
| 2 | `boot()` waits 500 ms, not 8 s, when a hash is given (better: wait for the page it expects) | nav 175 s to about 108 s (85/85), pages 282 s to 223 s (332/332) |
| 3 | Same as 1 in `fe/harness.mjs` | not tried; up to about 150 s over account, sync, ops, admin |
| 4 | `ready()` fails if the port is already in use (B003) | not tried |
| 5 | Replace fixed sleeps with `until()` only where a part is still slow | not tried; highest risk of flaky tests |

**Quick check (under 1 minute):** `pwa`, `watchdog`, `run.mjs` (after change 1), `resume`, plus `scripts/validate-config.mjs`. Measured parts add to about 38 s on one core. It does not cover layout, account, admin or page navigation: after such a change also run that part.

**Full run:** keep `tests.yml` as it is (13 parts side by side on every push to `main` and `test`). Its length is set by the slowest part, so change 2 matters most there.

### Promises without a (complete) test
| Promise | Gap |
|---|---|
| 5 server down or quota used up, app says so | Offline, HTML fallback, maintenance and high load are tested. No front-end test of 429, 500 or a D1 daily-limit error from `/api/*` (the harness cannot inject one). |
| 7, 11 ids never reused | No test of remove then re-add (B001). |
| 9 under 50% of quota on an exam day | `quota.mjs` budgets single requests; no whole-day total for 600 students (job 11). |
| 2, device and server merge the same way | No test feeds the same input to `merge.js` and `sync.js`; only end-to-end cases. |
| 12 reset stays reset | Server epoch rules are tested; no test of a stale `endSessions` after a reset (B002). |
| 4 guests need no account | "Guest makes no API call" is tested; no explicit test of a guest exam with the server failing. |
| Layout, dark mode, phone width | Not testable in jsdom; no browser test exists. |

Promises 1, 3, 6, 8, 10, 13 and 14 have tests (judged by test names, not by reading every assertion).

## Where the docs disagree with the code
| Doc says | Code does |
|---|---|
| Handoff: seven front-end parts; backend 416, quota 49, front end 843 | Nine parts; backend 444, quota 54, front end 893 |
| BACKEND_GUIDE: review kept up to 300 questions | `validate.js` and `sync.js` allow 2,000 |
| Handoff: at most 10 `sessions` rows | `session.js` `MAX_ROWS = 30` |
| BACKEND_GUIDE: `/api/session` is GET/PUT with no front end | PUT and POST; used by `resume.js` |
| BACKEND_GUIDE: `/api/history` not used by the app | The app downloads history through it |
| BUG_HUNT_PLAN job 1 lists `account.js`, `reset.js`, `profile.js` among client files | They are in `functions/api/` |
| RULES.md and handoff cite `recall-updated-plan-v3.md` | Not in the repository |
| README: page height uses `dvh`, not `vh` | `console.css` lines 11, 12, 129 and `account.css` line 29 use `vh` only (job 5) |

## RULES.md check

Holds in the code at this commit: no root `wrangler.toml`; no `Cross-Origin-Opener-Policy`; no `ad-` class names found; no emoji found in the app JS, CSS, HTML or `modules.json` (scan of common emoji ranges); the last 400 commit messages contain no Claude credit.

Needs attention:
- "App changes go to `test`": the `test` branch exists, with its own preview (test.recall-med.pages.dev), D1 `recall-test-db`, sign-in verified, no `GITHUB_TOKEN` (owner's report; Cloudflare not re-checked by job 9). Bring it up to date with `main` before each job.

Added to RULES.md in the same commit as this file: permanent question and topic ids; no root `package.json`; escape text with `UI.esc` or `textContent`; behaviour changes update docs and tests; the repo is publicly readable; the plan file is held outside the repo.

Not compared: the UI layout, motion, contrast and touch-target rules, and the data safety rules.

## Not checked by job 0
- Test suites were not run; CI status for `d9acad5` could not be read.
- Not read in full: `sync.js`, `app.js`, `ui.js`, `exam.js`, `admin.html`, `ops.js`, `auth.js`, `layers.js`, CSS, tests, `scripts/`, `functions/_lib/{auth,googleauth,mail,opsusage,schema.mjs,names}.js`, question files.
- Cloudflare (live tables, preview database and secrets, as of job 0) and the live site were not looked at.
- No browser check.
