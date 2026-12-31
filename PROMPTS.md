# Recall: prompts in order

Do one step at a time, top to bottom. One new chat per prompt. Give every chat GitHub access first. Tick each step when done.

**If a chat stops:** type `continue` in the same chat. If it will not continue (chat too long), open a new chat and paste the same prompt.

## Step 1. [ ] You: upload the files

Upload `RULES.md`, `BUG_HUNT_PLAN.md`, `PROMPTS.md` and `.github/workflows/tests.yml` to `main`.

## Step 2. [ ] Map

```
Clone https://github.com/recall-med/recall4 and read RULES.md and BUG_HUNT_PLAN.md. Do job 0 only. Commit BUGS.md to main.
```

## Step 3. [ ] Set up the test site

```
Clone https://github.com/recall-med/recall4 and read RULES.md and BUG_HUNT_PLAN.md, then BUGS.md. Create the test branch and guide me step by step to give its preview its own database and secrets (no GITHUB_TOKEN) and working sign-in. Check each step with read-only Cloudflare access.
```

## Step 4. [ ] Faster tests

```
Clone https://github.com/recall-med/recall4 and read RULES.md and BUG_HUNT_PLAN.md, then BUGS.md. Do job 9, then apply its test speed-ups on the test branch. Do not change app code.
```

## Step 5. [ ] You: merge

Check that Tests is green, then merge `test` into `main`.

## Step 6. [ ] Accounts: find bugs

```
Clone https://github.com/recall-med/recall4 and read RULES.md and BUG_HUNT_PLAN.md, then BUGS.md. Do job 1 only. Change no app code. Save BUGS.md to main as you go.
```

## Step 7. [ ] Accounts: fix bugs

```
Clone https://github.com/recall-med/recall4 and read RULES.md and BUG_HUNT_PLAN.md, then BUGS.md. Bring test up to date with main, then fix the confirmed critical and high bugs from job 1 on test. Update BUGS.md and tell me what to check on my phone.
```

Skip this step and the next if the chat before found no critical or high bugs.

## Step 8. [ ] Accounts: you check and merge

Check that Tests is green in the Actions tab and try the test site on your phone. Then on GitHub: Pull requests, New, from `test` into `main`, merge. If something is wrong, tell the same chat what you saw and do not merge.

## Step 9. [ ] Sync on the device: find bugs

```
Clone https://github.com/recall-med/recall4 and read RULES.md and BUG_HUNT_PLAN.md, then BUGS.md. Do job 2 only. Change no app code. Save BUGS.md to main as you go.
```

## Step 10. [ ] Sync on the device: fix bugs

```
Clone https://github.com/recall-med/recall4 and read RULES.md and BUG_HUNT_PLAN.md, then BUGS.md. Bring test up to date with main, then fix the confirmed critical and high bugs from job 2 on test. Update BUGS.md and tell me what to check on my phone.
```

Skip this step and the next if the chat before found no critical or high bugs.

## Step 11. [ ] Sync on the device: you check and merge

Check that Tests is green in the Actions tab and try the test site on your phone. Then on GitHub: Pull requests, New, from `test` into `main`, merge. If something is wrong, tell the same chat what you saw and do not merge.

## Step 12. [ ] Server: find bugs

```
Clone https://github.com/recall-med/recall4 and read RULES.md and BUG_HUNT_PLAN.md, then BUGS.md. Do job 3 only. Change no app code. Save BUGS.md to main as you go.
```

## Step 13. [ ] Server: fix bugs

```
Clone https://github.com/recall-med/recall4 and read RULES.md and BUG_HUNT_PLAN.md, then BUGS.md. Bring test up to date with main, then fix the confirmed critical and high bugs from job 3 on test. Update BUGS.md and tell me what to check on my phone.
```

Skip this step and the next if the chat before found no critical or high bugs.

## Step 14. [ ] Server: you check and merge

Check that Tests is green in the Actions tab and try the test site on your phone. Then on GitHub: Pull requests, New, from `test` into `main`, merge. If something is wrong, tell the same chat what you saw and do not merge.

## Step 15. [ ] Exams: find bugs

```
Clone https://github.com/recall-med/recall4 and read RULES.md and BUG_HUNT_PLAN.md, then BUGS.md. Do job 4 only. Change no app code. Save BUGS.md to main as you go.
```

## Step 16. [ ] Exams: fix bugs

```
Clone https://github.com/recall-med/recall4 and read RULES.md and BUG_HUNT_PLAN.md, then BUGS.md. Bring test up to date with main, then fix the confirmed critical and high bugs from job 4 on test. Update BUGS.md and tell me what to check on my phone.
```

Skip this step and the next if the chat before found no critical or high bugs.

## Step 17. [ ] Exams: you check and merge

Check that Tests is green in the Actions tab and try the test site on your phone. Then on GitHub: Pull requests, New, from `test` into `main`, merge. If something is wrong, tell the same chat what you saw and do not merge.

## Step 18. [ ] Pages: find bugs

```
Clone https://github.com/recall-med/recall4 and read RULES.md and BUG_HUNT_PLAN.md, then BUGS.md. Do job 5 only. Change no app code. Save BUGS.md to main as you go.
```

## Step 19. [ ] Pages: fix bugs

```
Clone https://github.com/recall-med/recall4 and read RULES.md and BUG_HUNT_PLAN.md, then BUGS.md. Bring test up to date with main, then fix the confirmed critical and high bugs from job 5 on test. Update BUGS.md and tell me what to check on my phone.
```

Skip this step and the next if the chat before found no critical or high bugs.

## Step 20. [ ] Pages: you check and merge

Check that Tests is green in the Actions tab and try the test site on your phone. Then on GitHub: Pull requests, New, from `test` into `main`, merge. If something is wrong, tell the same chat what you saw and do not merge.

## Step 21. [ ] Admin and content: find bugs

```
Clone https://github.com/recall-med/recall4 and read RULES.md and BUG_HUNT_PLAN.md, then BUGS.md. Do job 6 only. Change no app code. Save BUGS.md to main as you go.
```

## Step 22. [ ] Admin and content: fix bugs

```
Clone https://github.com/recall-med/recall4 and read RULES.md and BUG_HUNT_PLAN.md, then BUGS.md. Bring test up to date with main, then fix the confirmed critical and high bugs from job 6 on test. Update BUGS.md and tell me what to check on my phone.
```

Skip this step and the next if the chat before found no critical or high bugs.

## Step 23. [ ] Admin and content: you check and merge

Check that Tests is green in the Actions tab and try the test site on your phone. Then on GitHub: Pull requests, New, from `test` into `main`, merge. If something is wrong, tell the same chat what you saw and do not merge.

## Step 24. [ ] Seams: find bugs

```
Clone https://github.com/recall-med/recall4 and read RULES.md and BUG_HUNT_PLAN.md, then BUGS.md. Do job 7 only. Change no app code. Save BUGS.md to main as you go.
```

## Step 25. [ ] Seams: fix bugs

```
Clone https://github.com/recall-med/recall4 and read RULES.md and BUG_HUNT_PLAN.md, then BUGS.md. Bring test up to date with main, then fix the confirmed critical and high bugs from job 7 on test. Update BUGS.md and tell me what to check on my phone.
```

Skip this step and the next if the chat before found no critical or high bugs.

## Step 26. [ ] Seams: you check and merge

Check that Tests is green in the Actions tab and try the test site on your phone. Then on GitHub: Pull requests, New, from `test` into `main`, merge. If something is wrong, tell the same chat what you saw and do not merge.

## Step 27. [ ] Safety nets: find bugs

```
Clone https://github.com/recall-med/recall4 and read RULES.md and BUG_HUNT_PLAN.md, then BUGS.md. Do job 8 only. Change no app code. Save BUGS.md to main as you go.
```

## Step 28. [ ] Safety nets: fix bugs

```
Clone https://github.com/recall-med/recall4 and read RULES.md and BUG_HUNT_PLAN.md, then BUGS.md. Bring test up to date with main, then fix the confirmed critical and high bugs from job 8 on test. Update BUGS.md and tell me what to check on my phone.
```

Skip this step and the next if the chat before found no critical or high bugs.

## Step 29. [ ] Safety nets: you check and merge

Check that Tests is green in the Actions tab and try the test site on your phone. Then on GitHub: Pull requests, New, from `test` into `main`, merge. If something is wrong, tell the same chat what you saw and do not merge.

## Step 30. [ ] Quota: find bugs

```
Clone https://github.com/recall-med/recall4 and read RULES.md and BUG_HUNT_PLAN.md, then BUGS.md. Do job 11 only. Change no app code. Save BUGS.md to main as you go.
```

## Step 31. [ ] Quota: fix bugs

```
Clone https://github.com/recall-med/recall4 and read RULES.md and BUG_HUNT_PLAN.md, then BUGS.md. Bring test up to date with main, then fix the confirmed critical and high bugs from job 11 on test. Update BUGS.md and tell me what to check on my phone.
```

Skip this step and the next if the chat before found no critical or high bugs.

## Step 32. [ ] Quota: you check and merge

Check that Tests is green in the Actions tab and try the test site on your phone. Then on GitHub: Pull requests, New, from `test` into `main`, merge. If something is wrong, tell the same chat what you saw and do not merge.

## Step 33. [ ] Dead code: list it

```
Clone https://github.com/recall-med/recall4 and read RULES.md and BUG_HUNT_PLAN.md, then BUGS.md. Do job 10 only: list dead code with proof. Remove nothing. Save BUGS.md to main.
```

## Step 34. [ ] Dead code: remove it

```
Clone https://github.com/recall-med/recall4 and read RULES.md and BUG_HUNT_PLAN.md, then BUGS.md. Bring test up to date with main, then remove the dead code job 10 proved unused, on test.
```

## Step 35. [ ] You: check and merge

Check that Tests is green in the Actions tab and try the test site on your phone. Then on GitHub: Pull requests, New, from `test` into `main`, merge. If something is wrong, tell the same chat what you saw and do not merge.

## Step 36. [ ] Small bugs

```
Clone https://github.com/recall-med/recall4 and read RULES.md and BUG_HUNT_PLAN.md, then BUGS.md. Bring test up to date with main, then fix the confirmed low bugs on test.
```

## Step 37. [ ] You: check and merge

Check that Tests is green in the Actions tab and try the test site on your phone. Then on GitHub: Pull requests, New, from `test` into `main`, merge. If something is wrong, tell the same chat what you saw and do not merge.

## Step 38. [ ] Clean up the docs

```
Clone https://github.com/recall-med/recall4 and read RULES.md and BUG_HUNT_PLAN.md, then BUGS.md. Bring test up to date with main, then do job 12 on test.
```

## Step 39. [ ] You: check and merge

Check that Tests is green in the Actions tab and try the test site on your phone. Then on GitHub: Pull requests, New, from `test` into `main`, merge. If something is wrong, tell the same chat what you saw and do not merge.
