---
user-invocable: true
description: "DRAFT — QA a PR or stack: restack on latest base, spotlight, plan cases from the change's intent and diff, run each one yourself (Playwright MCP, CLI, GraphQL, SQL) with cited evidence, and hand Nick only the steps that need a human, then uncomment each PR's QA block as it passes. Use for 'start QA', 'QA this', 'restack then QA', 'automated QA'. Flags: `--manual` (hand every step over one at a time)."
---

# qa

The chain you type by hand: restack on latest develop, spotlight, generate data as needed, QA per PR (automated by default), then show the QA sections on the PRs.

## 1. Target

The PR or stack named in the args, else the current branch's PR (and its stack, if
`gh pr list --base <branch>` finds children). Print the PR URLs. Then the mode in one line:
`QA: automated (Playwright + CLI); will stop at any step that needs you` or `QA: manual (--manual)`.

## 2. Restack

Run the `/nick:restack` flow on the target (whole stack if there is one). If it stops on a
conflict or a refused push, QA waits.

## 3. Pick the unit

Say it in one line: per PR when each PR's body has its own QA block, otherwise the top PR of the
stack covers all. Order bottom-up, and finish sections 4 and 5 for one unit before the next.

## 4. Plan the unit

1. Write what the change should do in 2-3 plain sentences, from the issue, the PR body and the
   diff. Print it under `QA understood:`. A correction from Nick replans; don't wait for one.
2. Spawn a fresh `general-purpose` agent. Give it the `QA understood:` paragraph, the issue body,
   the PR's What and Why verbatim (QA comment cut), the worktree path, and
   `git diff origin/<base>...<branch>`. Here and in step 5.6, `<base>` is the PR's base branch,
   or the stack's root base when the top PR covers the stack. Tell it not to read the PR body, PR comments or this session. It plans one case
   per branch the diff adds or changes: each filter clause, each permission (one role allowed,
   one refused), each input edge (empty, zero, malformed, past a cap), each data source, and the
   neighbor that has to keep working (the flag off, the old path). It returns each case as
   `C<n>: <title>` with role, setup and steps, then checks `C<n>.1`, `C<n>.2`…, one per line: what a
   person observes, then `stated: "<quote from the text it was given>"` or
   `inferred: <file:line in the worktree>`.
3. Fold the QA block's steps in as cases or checks. A check nobody can make by hand (it needs
   more rows than the seed has, or proves something never happens) goes to **left to tests**,
   with the reason and the test file that covers it. Run that file; its count line is the evidence.
4. Print the plan as `Case | Checks that | Source`.

A change with no screen still gets cases. Call the GraphQL query, endpoint or ops tool directly,
once per role, and check the result with SQL.

## 5. Run the unit

1. `spotlight start <branch>` (`spotlight refresh` if it's already spotlit; `spotlight stop`
   first if another branch is). Never `--force`. Tell Nick whether the dev server should
   hot-reload or needs a restart. Find the backend's log: the dev server's tmux pane
   (`tmux capture-pane -p -S -1000 -t <pane>`) or its log file. Ask Nick once if you can't.
2. Seed what the cases need: local DB rows (SQL printed with `-- DB: <name>, port <n>`), a
   feature-flag flip (flag caches ~60s), a stubbed external call. Run what you can yourself;
   print what Nick has to run.
3. Run each case yourself first (under `--manual`, Nick runs every step per step 5; the rest of
   this step and step 4 still apply): Playwright MCP against the
   spotlit dev server for UI, the CLI, GraphQL or ops tool for commands, SQL for data. Record
   each check as exactly one of:
   - `passed`: cites evidence from this run: a screenshot path, response, SQL row, log line, or
     Nick's reply to a handed-over step, quoted. No citation, no pass.
   - `failed`: what you saw against what the check expects, with the evidence.
   - `blocked`: the local stack can't do it. Name what's missing.
   - `unverified`: it ran without evidence, or a workaround reached it (rows seeded by SQL in
     place of the path under test).
   - `plan_error`: the check expected the wrong thing. Cite why (a quote or `file:line`). It
     doesn't fail the case.

   Check the saved state, not the toast: reload, or query the row. Record the state before the
   action; a check needs a real change (a flag that was already on proves nothing). A case fails
   on any failed check, is blocked on any blocked or unverified one, and passes otherwise.
4. After each case, sweep for errors: `browser_console_messages` and `browser_network_requests`
   with a 4xx or 5xx for UI cases, and the backend log for every case: capture it just before
   the case starts, and read only the lines the capture after it adds.
   Quote the first error. An error tied to a check fails that check. Any other error goes to
   **noticed**, with anything else off-plan. Noticed items don't fail a case, and they never get
   dropped. No log found: `backend log: not swept` goes under **not checked**.
5. Hand Nick only a step that needs a human: a login or 2FA he holds, an external approval, a
   visual judgment. Say how many of those there are before the first one. Each goes over as
   `**Step N of M.**` with its checks, opened by the previous result (`Step N-1 passed.`) and
   closed with `Waiting on you: "pass", or what you see.` Stop and wait. Quote UI labels as the
   frontend source has them. With `--manual`, every step goes over this way; the plan stays.
6. A failed check on behavior the base already had (a neighbor, the old path): run that case on
   the base. `git worktree add --detach <tmp>/base origin/<base>`, `spotlight stop`,
   `spotlight start <tmp>/base`, rerun, then `spotlight stop`, `spotlight start <branch>` and
   `git worktree remove <tmp>/base`. Each swap may need a dev-server reload. If the branch adds a
   migration, the base runs on the migrated DB; say so next to the result. If the base fails the
   same way, the bug was already there: move the check to noticed with both results, and judge
   the case on its other checks. Otherwise (or for behavior this PR adds) this PR broke it.
   Diagnose, fix in the worktree, commit, `spotlight refresh`, and rerun every case in the unit
   with its checks unchanged. Editing a check until it passes isn't a fix. Push the fix before
   step 8, restacking any children.
7. If the unit's PR qualifies under the `/nick:pr` Screenshots rule, take the before/after shots
   while the app is spotlit. For the before shot, run the step-6 base swap even if nothing
   failed. Hand them to the step-8 refresh.
8. When every case in the unit passed, uncomment that PR's QA block per the `/nick:pr` QA rule:
   pull the body, write at most five steps (stated cases first, then the neighbor that has to keep
   working), drop givens, `gh pr edit --body-file`. A step whose checks are all `inferred` stays
   out until Nick confirms it at the close; add it on his yes.

## 6. Close

`spotlight stop`. Lead with the verdict from the cases: `✅ QA passed`, `⚠️ QA couldn't test
everything` or `❌ QA failed`, then `N of M cases passed, K blocked · X to look at`. Then these
lists, skipping empty ones:

- **Needs a look:** failed checks, `plan_error` checks with their reason, noticed items, and
  **to confirm**: each `inferred` check that passed, with its `file:line`. That pass only shows
  the code does what the code does, so Nick confirms it's what was wanted.
- **Not checked:** each blocked or unverified check, and why.
- **Left to tests:** each item with its reason, test file and count line.

Then a table: PR URL, QA'd | skipped (why), QA block uncommented yes/no.
End with the next action, usually "Waiting on you: merge <URL>".
