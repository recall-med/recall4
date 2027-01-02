# Recall: rules for every chat

Read this first. Sources: `README.md` ("Interface Standards"), `RECALL_HANDOFF_9.md` (top and section 18), `BACKEND_GUIDE.md` ("Hard rules"). Also the owner's plan `recall-updated-plan-v3.md` (section 22, design; section 18, URL rules). Those sections apply in full; read them before the work they cover. The plan file is not in the repo; ask the owner for it.

## Workflow for every job (in this order)
1. Read the job in `BUG_HUNT_PLAN.md` and the matching step in `PROMPTS.md`. If they, or the owner's message, ask for different things, ask which before starting.
2. Bring `test` up to date with `main`.
3. Do the job and commit it yourself to `test` (use the GitHub connector if `git push` does not work). Do not ask the owner to upload files or manage branches when the chat can do it.
4. Wait for the Tests run on GitHub for that exact commit. Fix failures (at most 3 attempts). Never weaken a test.
5. Only when it is green, tell the owner what changed and what to check, and ask him to merge `test` into `main`. Never merge into `main` yourself.
6. Write to the owner in plain words: what was done, what is left, what he must do.

Audit-only jobs change only `BUGS.md` and may commit it to `main`, as `PROMPTS.md` shows.
The GitHub connector may not be able to edit `.github/workflows/`; if it refuses, give the owner the exact lines to change.

## Always
- Stay at $0. Keep every free quota under control.
- Keep changes minimal and only where the job needs them. Deliver only changed files.
- Say what was not tested. Own any regression you introduce.
- A change in behaviour also updates `README.md`, `BACKEND_GUIDE.md` and the tests.
- This repo is public and its root is served as static files: treat every file as readable by students.

## Before any UI change
- Read README "Interface Standards" and handoff section 18.
- Priorities, in order: ease of use, practicality, a calm and polished look.
- Ask the owner before any ambiguous UI decision, and state your default. Do not change things he did not mention.
- No emoji; inline SVG icons only.
- Sizes in `rem` (the README lists the only exceptions); page height in `dvh`.
- Dark mode and light mode both work; colours come from the existing variables, with AA contrast.
- Do not rewrite existing CSS or change base variables; add rules in `account.css` (admin: `console.css`).
- No class names starting with `ad-`, or containing banner or sponsor words.
- Touch targets at least 44 px, visible focus, one primary action per view, no layout shift.
- Motion only where it explains a change: short (about 150 to 400 ms), soft, no bounce, matching existing animations. Keep the `prefers-reduced-motion` CSS as it is.
- Same component for the same job; skeletons rather than spinners where possible.
- One accent colour from the existing tokens, soft contrast, generous spacing, consistent radii and borders.
- Readable at 200% text size; real links and buttons; labelled inputs.
- Global switches (such as maintenance) need a confirm step that previews what students will see.
- Nothing new on the exam screen; messages there are quiet and never block.
- Plain wording. Arabic text where the plan calls for it, with `dir="auto"`.
- Describe the change before and after. Check phone and desktop, light and dark, in a real headless browser. The tests cannot see layout. Then the owner checks on a phone.

## Secrets and safety
- Only the owner creates, sees and holds secrets. Never ask for their values or put them in the repo or a test.
- Never commit a root `wrangler.toml` or `package.json`.
- Text reaches HTML only through `UI.esc` or `textContent`.
- Never set `Cross-Origin-Opener-Policy` in `_headers`.
- Never trust a user id sent in a request; take it from the verified token.

## Data and backend
- Question ids and topic ids are permanent: never renumber or reuse one.
- Follow the safety rules in `BACKEND_GUIDE.md` section 6: every write safe to repeat, never return other users' rows, guests never depend on the server.
- New synced data needs validation, server merge, client merge and tests.
- Schema changes: update `db/schema.sql` and give the owner the SQL to run before the upload.

## URLs
- Nothing personal or secret in a URL or history state (no uid, email, token, score, answer or search text).
- A URL never grants access. Leaving an exam with Back shows a short toast, not a dialog.

## Git
- Never credit Claude or any AI in a commit or pull request.
- Commit with the email `ddxblacker.minecraft@gmail.com`; the account name does not matter (`recall-med` is fine). This replaces the `Gfhu` name rule in the handoff. A merge made on GitHub shows GitHub as committer; that is fine. Never use a made-up email.
- App changes go to `test`, not `main`.
