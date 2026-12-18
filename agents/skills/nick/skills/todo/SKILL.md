---
user-invocable: true
description: "Add a note to the Todo strip in Herdr's sidebar, linked to this session, or mark one done, by running the `todo` CLI. Use for 'todo: X', 'add a todo', 'put X on my todo', 'done: X', 'close the X todo', or /nick:todo followed by the words. With no words, lists what is left. Flags: `--exact`, `--done`."
---

# todo

`$ARGUMENTS` is the todo, in Nick's words. `--done` first means close one: go to "Closing one".

## The words

Nick reads the note later in the sidebar, away from this session. Keep his words unless the note would not make sense there. Most notes are fine as typed.

- **Fine as typed:** change nothing. Don't tidy, shorten, expand, or fix the grammar or the capitals.
- **Points at this session** ("this PR", "that issue", "the fix", "it"): put the thing's name where the pointer is, and leave every other word. Use the shortest name Nick knows it by. A PR or issue is `#12`, or `tools#12` when its repo is not the one this session's folder is in. Never a link or a title: a link crowds the row, and a title can carry a day word.
- **A plain typo:** fix it when the word has one obvious reading. His shorthand ("w/", "re", "tmrw") is not a typo.
- **Days and hours stay as typed** ("tomorrow", "fri", "at 3pm", "in 2h", "dec 20"). Herdr reads the reminder from them. Add none he did not type. A "this" before a day ("this fri") is part of the day, not a pointer.
- **Not sure what he means?** Keep his words. Two things could be "this"? Keep his words. Use only what this session already knows: look nothing up, and don't ask.
- **`--exact`**, first or last: drop the flag and keep every other word as typed.

Examples:

- `merge this PR tomorrow`, in a session about PR 12 → `merge #12 tomorrow`
- `merge this PR tomorrow`, with two PRs in play → `merge this PR tomorrow`
- `--exact merge this PR tomorrow` → `merge this PR tomorrow`
- `Prioritize specs tomorrow` → `Prioritize specs tomorrow`

## Steps

1. **Words given:** run `todo` with the note as one single-quoted shell argument. Write an apostrophe inside as `'\''`.
   ```bash
   todo 'merge #12 tomorrow'
   ```
   It adds the note to the list and links it to the terminal this session runs in.
2. **No words:** run `todo` alone. It prints what is left.
3. Reply with the command's output and nothing else. No recap, no offer. The output shows the note as added, so a changed word needs no remark.

## Closing one

A closed note is not deleted. The strip strikes it through, and Nick can untick it.

- **Asked** ("done: X", "close the merge todo", `--done X`): run `todo --done 'X'` with enough of the note's words to pick it. `todo --done` alone closes this session's note when it has one left.
- **Done here, not asked:** close a note of this session once the session has seen the thing done: it did the work, or a tool showed it (the PR reads merged, the test passed). Then say so in one line, with the note as it reads: `Closed todo: merge #12 tomorrow`. A plan, a promise, or "should be fine" is not done. A note with two parts closes when both are done.
- **Don't know this session's notes?** `todo --mine` lists what is left for it, with ids. Run it once when the session finishes something a note could be about (a PR merged, a fix checked, a reply sent), not after every step.
- **Several left with those words?** The command lists them with ids and changes nothing. Run it again with the id when it is clear which one. Else ask.
- A note of another session closes only when Nick asks.

When asked, reply with the command's output and nothing else.

Don't read or edit the list file yourself: the CLI and Herdr's Todo strip own it.

`todo: command not found`? Say so in one line. The CLI is `~/.dotfiles/bin/todo`.
