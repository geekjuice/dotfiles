---
name: shipping
user-invocable: true
description: "DRAFT — Turn a list of merged PRs into grouped, paste-ready #shipping Slack posts with their screenshots, fact-checked, and published as a private artifact page with Copy buttons. Use for 'shipping posts for these PRs', 'artifact shipping posts', 'group/summarize these for #shipping', or /nick:shipping <PR URLs or numbers>. Never posts to Slack or comments on a PR. Flags: `--no-artifact`, `--skip <n,...>`."
---

# shipping

Input is PR URLs or numbers (`$ARGUMENTS`). Output is one artifact page, the same posts in a file on the clipboard, and the screenshots open in Preview. Read-only on GitHub.

## 1. Resolve and fetch

Print the list with a count. Drop anything in `--skip`. Then, in parallel per PR:

- `gh pr view <n> --json number,title,state,mergedAt,mergeCommit,headRefName,baseRefName,additions,deletions,files,body`
- Stack links: `gh api graphql` on `timelineItems(itemTypes:[BASE_REF_CHANGED_EVENT])` and `closingIssuesReferences`, plus `Relates to #N` and "Stacked on #N" lines in the body.
- Linked issues: `gh issue view <n>` for the customer. Issue titles often carry `[domain.com]`, bodies say "Request from X and Y".
- Memory: grep `~/.claude/projects/-Users-nickhwang-dev-ashby-Ashby/memory/` for the PR and issue numbers. Those files name customers and follow-ups.

An unmerged PR: say so and ask before including it.

The hidden `<!-- #shipping ... -->` draft at the bottom of each body is a starting point only. Most break the house style below ("X now…", "Ashby can now…").

## 2. Check what could be stale

- **Live yet?** Latest production deploy: `gh api repos/ashbyhq/Ashby/deployments -X GET -f per_page=10`. Then, for each merge commit, `git merge-base --is-ancestor <mergeCommit> <prodSha>`. Not in prod means "hold until it deploys" in chat.
- **Flags.** For each flag the diff reads, check `git show origin/develop:shared/src/feature_flags.ts`, and `git grep` where it gates the UI. `defaultOnForDevelopment: true` says nothing about prod. If an org must turn it on to see the change, the post ends "To use it, enable `Flag` for the org." Flags are the one code identifier a post may name.
- **Related PRs not on the list** (a revert, a stack parent, a just-merged follow-up). Name them in chat with one line on why. Never add one silently.

## 3. Group

- Stacked or paired PRs share one post: base-ref chain, "feeds the next PR", or the same change for two providers. A flag-only PR or a backend groundwork PR folds into the post for the change people see.
- Link the visible PR first: `[PR 1](url) [PR 2](url)`. A single link is `[PR](url)`.
- If a PR finishes a feature that was never announced (its parent PRs merged days earlier with no post), ask whether to post the whole feature instead. Pull the parent PRs from the issue (`gh pr list --state all --search "<issue> in:body"`). A feature post can drop its links when there are more than about 4, and the page still lists every PR.
- Changes to the same screen or feature in one batch share one post, even when they're separate PRs (picker + its backend query + copy fixes on the same section = one post). Lead with the biggest change and fold the smaller ones into sentence 1.
- Group headers are plain text named by product area: "Workday hires", "Workday sync", "Accounts and sign-in".

## 4. Write each post

The reader is the whole company: CS, support, sales, engineers.

- Open with `:emoji:` in Slack shortcode for the kind of change: `:bug:` fix, `:mag:` find or pick, `:memo:` copy, `:speech_balloon:` comments, `:zap:` speed, `:lock:` security, `:broom:` cleanup.
- Sentence 1 opens with a past-tense verb: Added, Fixed, Updated, Shortened, Removed. Never "We now", never "X now does Y", never "Ashby" as the subject.
- Customer in parens at the end of sentence 1 when known: `(AppFolio)`, `(ClickUp, Kraken, Thoughtworks)`.
- The next sentence says what it used to do and what it does now. Both halves must describe the same thing. "Passed through as-is" and "sent as plain text" read alike, so the contrast vanishes.
- At most 3 sentences, 20 words each, about 60 words. No em-dashes. Plain words. No file, function, or GraphQL names.
- Use the product's own word: "inactive" for Workday's marker, "archived" for what Ashby does, never "expired" or "retired".
- A fix for someone else's regression reads as a win: "Sped up…", not "Fixed a slowdown since Nov 4". No regression dates, and no "before" line in red or orange.

Write all posts to `<scratchpad>/shipping/shipping-posts.md`: group header, blank line, posts separated by blank lines. Then run the style check (step 7).

## 5. Screenshots

Asset URLs return GitHub's login page. Use the rendered body instead:

```bash
gh api repos/ashbyhq/Ashby/pulls/<n> -H "Accept: application/vnd.github.html+json" --jq .body_html \
  | grep -o 'src="https://private-user-images[^"]*"' | sed 's/^src="//;s/"$//;s/&amp;/\&/g'
```

Curl each URL right away, because the signed links expire within minutes. Save as `img/<pr>-<label>.png`, and match the labels to the body's table headers. View every image. Choose:

- UI change: the "after", or a before/after pair when the change is copy or layout.
- One PR's "after" is often the next PR's "before" (same bytes). Use the pair that tells the whole story once.
- Backend-only or sync behavior: no screenshot. Say why in chat.

## 6. Fact-check, then build the page

Send the drafts to one independent agent (`model: "opus"`). Give it the drafts path, which PRs back each post, the style rules, and the specific claims to check: flag gating, counts ("four sentences"), "any value", scope of "hires and job changes", whether a fix repairs old records. Ask for a verdict per post, citing the body line or diff hunk, with corrected phrases that keep the length rules. Apply its fixes.

While it runs, build `index.html` in the same folder. First read the artifact guide (`pages` and `design` topics) if this session hasn't. The page:

- Title "Shipping posts, <Mon D>", one sub line (merge dates, live or not), post and PR counts, "Copy all posts".
- Per group: header and "Copy group".
- Per post: the exact paste text (emoji highlighted, flags as code, links shown by their labels), "Copy post", a list of `#n title` links, then the screenshots captioned "Attach: …".
- Posts live in one JS array, and copy text is built from it, so the page and the file can't drift.
- `navigator.clipboard.writeText` from the click, with a select-the-text fallback.

Render check: `file://` is blocked in Playwright. Serve with `python3 -I -m http.server <port> --bind 127.0.0.1 --directory <dir>` in the background. Screenshot to `.playwright-mcp/` in the repo (the only allowed root), full page at 1280 wide, and read the console errors. Fix once, stop the server.

Publish with `publish_files`: `index.html` plus every `img/*.png` under the same paths, title and icon `chart`. It starts private.

## 7. Verify before delivering

```bash
python3 -I - <<'EOF' <scratchpad>/shipping/shipping-posts.md
import re,sys
for p in [l for l in open(sys.argv[1]) if l.startswith(':')]:
    body=re.sub(r'\s*\[PR[^\]]*\]\([^)]*\)','',p.split(' ',1)[1]).strip()
    s=[x for x in re.split(r'(?<=[.!?])\s+',body) if x]
    bad=[f'{len(s)} sentences']*(len(s)>3)+[f'{len(x.split())}w: {x[:40]}' for x in s if len(x.split())>20]
    bad+=['em-dash']*('—' in p)+['verb: '+s[0].split()[0]]*(not s[0].split()[0].endswith('ed'))
    print('OK ' if not bad else 'FIX', p[:50].strip(), bad)
EOF
```

"Verb" misses irregular past tense ("Cut", "Sped", "Built"), so check those by eye. Also check:

- Every listed PR is linked in exactly one post, or named as skipped with a reason.
- The fact-check verdicts are applied.
- The page has 0 console errors (a favicon 404 is fine).

## 8. Deliver

- The artifact URL, in one sentence.
- `pbcopy < shipping-posts.md`, and the posts in a fenced block (just the path if over ~40 lines).
- `open -a Preview <the Attach images>`.
- One line per group naming its PRs. Then the concerns: PRs added or skipped, holds for deploys, follow-ups the post leaves out (like old records the fix didn't repair). Then `cut: X, Y` for detail left out.
- Close with "Waiting on you: …" and DONE / DONE_WITH_CONCERNS.

## Follow-ups

- "humanize": rewrite every post in plainer words, rerun the fact-check, republish with `edit_version` or `publish_files` against the same slug.
- A word question ("is expired right?"): answer first, then fix the post on the page, in the file, and on the clipboard.
- An artifact deleted from /artifacts can't be republished. Publish a new one.

## Never

Post to Slack, comment on or edit a PR, or put a teammate's name next to a regression.
