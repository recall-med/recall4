# Recall bug-hunt plan

Goal: polish the whole app. One chat takes one job, so no chat runs out of context or changes things it has not read.

## Owner: how to use this

1. Upload this file to the root of `recall-med/recall4`.
2. Open a new chat and send:
   `Clone https://github.com/recall-med/recall4, read BUG_HUNT_PLAN.md, and do job <number> only.`
3. Upload the files the chat gives back before starting the next job.
4. If a chat runs low, it saves its progress in `BUGS.md`. Send the same prompt to a new chat.

## Rules for every chat

- **Save progress as you go:** update `BUGS.md` after each confirmed bug, not only at the end.
- **Read `RULES.md` first.** It holds the UI, security and git rules.
- Do your job only. Note problems elsewhere in `BUGS.md` under the job that owns them.
- **Audit jobs do not change app code.** They only update `BUGS.md`.
- Read the code. The handoff and guides are background and may be wrong or out of date; record where they disagree with the code.
- Read `BUGS.md` first. Do not report the same bug twice.
- Read large files in sections, and only the sections your job needs.
- A bug is **confirmed** only with a reproduction (script or exact steps). Otherwise mark it **suspected**.
- Say what you did not check. Never imply full coverage.
- Never ask for or print secrets. Never test against the live database.
- Stay at $0. Search online when unsure how a service behaves.
- Follow the git commit rules at the top of the latest `RECALL_HANDOFF_*.md`.

## Start and end of every chat

**Start:** read the Job status table in `BUGS.md`. If `BUGS.md` does not exist, only job 0 may run; it creates the file. If no job number was given, take the first job or fix round that is not done, and say which before starting. If your job is marked partial, continue from "Not checked".

**End (also when running low):** update your row in Job status (done, partial or not started; fixes done or pending; what was and was not checked). Give the owner the updated `BUGS.md`, even if no bugs were found, and remind them to upload it.

## Access, testing and release

- **Cloudflare is read-only.** Never create, change or delete anything, even if the tool allows it. Do not read students' emails or other personal data; use counts and schema.
- **Full tests run on GitHub Actions** (`.github/workflows/tests.yml`), on every push to `test` or `main`. Do not run the full suite in the chat. While fixing, run only the affected part (`cd backend-tests && npm install && node run-frontend.mjs <part>`).
- **After pushing to `test`, wait for the result and fix failures before finishing.** Check the run for your exact commit through the GitHub API (public repo), sleeping a few minutes between checks to save usage. If it fails, read the check-run annotations, fix, push and check again.
- **Never make a test pass by deleting, skipping or weakening it.** Change a test only when it is wrong, and tell the owner why.
- **Stop after 3 failed fix attempts,** or if the result cannot be read, and tell the owner. Report green only when every job in that run succeeded, and name the commit.
- **A missing or skipped run is not a pass.** A new test part must be added to the list in `tests.yml`.
- **App changes go to the `test` branch**, never straight to `main`. The owner tries the preview on a phone, then merges.
- **Before any preview use,** confirm the preview environment has its own D1 database and secrets. If it shares the live ones, stop and tell the owner the steps.
- **The `test` preview must not use the live database, and must not have `GITHUB_TOKEN`** (a test admin save could change the live question files). Sign-in there needs the address added to both Firebase Authorized domains and the API key's website list.
- **Admin saves commit to `main`,** so bring `test` up to date with `main` before each job.
- **Database changes:** the owner runs the SQL in the D1 console before the code is uploaded.
- **Tokens:** never print one, write it to a file in the repo, or commit it.
- **This repo is public.** Do not write how to exploit an open security bug in `BUGS.md`. Record a short title there and give the owner the details in chat.
- If a chat has GitHub write access, it may commit `BUGS.md` itself; otherwise it gives the file to the owner.

## Promises the app must keep

A broken promise is a bug. Job 0 checks and extends this list.

1. A finished exam is never lost or counted twice.
2. Two signed-in devices end up showing the same data.
3. Sign-out and account switching never mix one user's data with another's.
4. Guests can use the whole question bank with no account.
5. The app keeps working when the server is down or the quota is used up, and says so.
6. Scores match the current answer key.
7. An admin edit never attaches old progress to a different question.
8. No user can read or change another user's data.
9. A heavy exam day stays under 50% of every free quota.

## Read before reporting (from `BACKEND_GUIDE.md`)

- Section 3: the merge and reset rules. `merge.js` and `sync.js` must behave identically (jobs 2 and 3).
- Section 6: recipes and safety rules for new endpoints, synced data and columns.
- Section 10: known limits. These are not new bugs; note them only if worse than described.
- Sections 9 and 12 are partly out of date. Its "not verified" items go to the owner's phone checklist.
- Decided behaviour: if an answer key changes after a student answered, review shows the new answer with a note and a violet flag mark, and the score follows the new key both ways.

## Jobs, in order

Run order: 0, set up the `test` branch, 9, then 1 to 8 (audit, fix, merge `test` into `main`, next), 10, 11, low-priority bugs, 12.

| # | Job | Look at | Questions to answer |
|---|---|---|---|
| 0 | Map (no bug hunting) | whole tree, `db/schema.sql` | Where does each piece of data live, and who writes it? Write the map at the top of `BUGS.md`, with file sections per job. Check `RULES.md` against the code and docs; correct or extend it. |
| 1 | Accounts | `auth.js`, account parts of `sync.js`, `account.js`, `reset.js`, `profile.js`, email endpoints | Guest, verify, sign-in, sign-out, reset, delete: what stays and what goes? |
| 2 | Sync on the device | `sync.js`, `storage.js`, `resume.js` | Offline, retries, two tabs, two devices. Does every saved item sync or stay local on purpose? |
| 3 | Server | `functions/`, `db/schema.sql` | Validation, access control, partial failures, rows read and written per request. |
| 4 | Exams | `exam.js`, exam parts of `app.js` and `ui.js` | Scoring, refresh, resume, retry, flags, attempt history. |
| 5 | Pages | `ui.js`, `app.js`, `layers.js`, `index.html`, CSS | Back button, links, phone layout, dark mode. Use a real headless browser. |
| 6 | Admin and content | `admin.html`, admin endpoints, `config/`, `data/` | Edit, delete and hide: what happens to saved progress? Are question IDs reused? |
| 7 | Seams | `BUGS.md` map | Test combinations (below). |
| 8 | Safety nets | `ops.js`, watchdog, maintenance, manifest | Do the switches and alerts really work, including when they fail? |
| 9 | Tests | `backend-tests/` | Why slow? Which promises have no test? Propose a quick check (under 1 minute) and a full run on GitHub Actions. |
| 10 | Dead code | whole tree | List it with proof nothing uses it. Remove only after job 9's changes pass. |
| 11 | Quota (after all serious fixes) | `functions/`, `sync.js`, `backend-tests/quota.mjs`, Cloudflare usage | Rows read, rows written and requests per student action. Model an exam day with 600 students. Compare with the estimates in section 10 of the owner's plan. Optimise anything over 50%. |
| 12 | Docs (last) | all `.md` files | Rewrite into `RULES.md` plus one accurate guide; archive the rest. |

Jobs 2, 4 and 5 may need two chats each.

### Job 7 combinations

- Answer key edited while a student is offline mid-exam.
- Sign out while an upload is still waiting.
- Reset progress on one device while another is offline.
- Delete account while a second device is signed in.
- Maintenance or quota failure during exam submit.
- An old cached tab talking to a newer server.

## Fix chats

After each audit job, send:
`Read BUG_HUNT_PLAN.md and BUGS.md. Fix the confirmed critical and high bugs from job <number>.`

- Fix one bug at a time, with the smallest change that works.
- Write a test that fails before the fix and passes after, for every fixed bug.
- Run the affected test parts before and after (commands are in the handoff).
- Check every other caller of anything you change.
- Do not redesign, rename or tidy along the way.
- Deliver only the changed files, and list any step the owner must do.
- Update `BUGS.md` and any doc the change made wrong.

## BUGS.md format

```
## Job status
| Job | Audit: done / partial / not started | Fixes: done / pending / none needed | Checked | Not checked |

## Bugs
### B001 - short title
Job: 2 | Severity: critical / high / low | Confirmed or suspected | Open / fixed
Where: file and function
Reproduce: steps or script
Effect: what the student sees
```

Critical: lost data, wrong score, security hole. High: a feature fails. Low: cosmetic.
