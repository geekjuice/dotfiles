---
user-invocable: true
description: "Find the one fact a change is safe because of, prove it by running the real code, and name what else it could break. Read-only on the repo (scratch scripts only). Never posts. Use for 'blast radius of X', 'what could this break', 'is this diff safe', or /nick:blast-radius <target>."
---

# blast-radius

"What could this break?" answered with one proven fact, not a list of callers. Grep finds callers in a second, and `oh-my-claudecode:blast-radius` maps and grades them. The job here is the breakage grep won't show.

## 1. Resolve the target

`$ARGUMENTS` picks it. Announce it in one line, `Target: <ref> vs <base> at <sha>, N files.` First match wins:

- **PR number or URL** → `gh pr view <n> --json number,title,body,baseRefName,headRefOid,commits` and `gh pr diff <n>`.
- **A named change** (a commit, a range, a file, "the cache change") → find it in the branch or its history. Ask only if two candidates fit.
- **Nothing** → the current branch against its base: the PR's `baseRefName` if one exists, else `git symbolic-ref --short refs/remotes/origin/HEAD`. Diff `git diff --no-ext-diff origin/<base>...HEAD`, plus uncommitted changes (`git diff --no-ext-diff HEAD`).

A caller that names a directory and a diff has already resolved the target: work there.

## 2. Read the change

The diff, the symbols it adds, changes and deletes, and what it now does differently. Include what the diff doesn't spell out: a changed default, a new call order, a side effect that's gone. For a PR, read the body and commits too.

## 3. Find the one fact

Most risky-looking changes are safe because of one fact, such as "this call only drops cache entries that are already dead". Write it as one sentence that could be false. If it holds, most of the scary cases clear at once. Spend the time here, not on a long list of maybes. Two facts at most. If no such fact exists, say so. That is a finding.

## 4. Look where grep stops

- The library's source at the version the lockfile pins, plus any local patch.
- When things run: async order, retries, teardown, jobs and crons, migration order against deploy.
- Wire formats: the JSON an API returns, a queue payload, a cache key.
- DB columns, their nulls and defaults.
- Flags and config that switch the path.
- Other consumers of the same bytes: another service, another language, a client, code three hops away.

## 5. Weigh each risk

Each risk gets a real chance of happening, a real cost if it does, and a real `file:line`. Keep confirmed risks apart from the ones you checked and cleared. A search that finds nothing is an answer, so say what you searched. Never invent a caller, an API or a line number.

## 6. Prove the one fact

Write a throwaway script or a focused test that calls the real code (the same library and version the app ships) and fails loud if the fact is false. Put it in the session scratchpad, never the repo. Run it and paste what happened, exit code included. If it can only run from inside the repo, don't write it there: hand it back under "Before you merge" and leave the rung where it stopped. A script proves the checkout it runs in: if that checkout isn't the target (its SHA, or the directory the caller named), stop at `traced` and say so.

Push every fact as far down this ladder as is cheap, and say where it stopped:

| Rung | Means |
|---|---|
| said so | You claimed it. Worth nothing. |
| `read` | You pointed at the line: a real `file:line`, or the library's own source. |
| `traced` | You walked the failure step by step and it doesn't reach. |
| `ran` | A script or test called the real code and would have failed loud. |
| `live` | You reproduced it in the running app. |

## 7. Hand back

- **What it does.** Including the part that isn't obvious.
- **The one fact.** One sentence, its rung, and the proof (script path plus pasted output), or the word "unproven".
- **Risks.** Each: how it breaks, `file:line`, chance and cost, rung, how to check.
- **Cleared.** What you checked, why it's fine, and its rung.
- **Before you merge.** The cheapest test or repro that would catch the real bug, with the script.

## Rules

- `/nick:review` (deep) and `/nick:go` run this on their own when a diff changes shared code, and `/nick:pr` offers it. A surface marked `ran` here can be cited in their Merge verdict.
- Read-only on the repo. Scratch files go in the session scratchpad.
- Never posts, comments, pushes or edits a PR.
- Prose follows the Voice rules in `~/.claude/CLAUDE.md`.

Adapted from pstack's blast-radius by Lauren Tan (MIT, see LICENSE-pstack).
