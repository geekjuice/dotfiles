#!/usr/bin/env bash
#
# move-to-herdr — move Claude Code sessions out of tmux panes into Herdr tabs.
#
#   move-to-herdr.sh                     dry run over every tmux Claude pane
#   move-to-herdr.sh --go [pane ...]     move them (panes like work:3.1 or %157; default: all)
#   --with-background                    also move sessions that have a background shell
#
# A move types /exit into the tmux pane, waits for Claude to leave, then opens a
# background Herdr tab that runs `claude <same flags> --resume <id>` from the
# folder the session was launched in. The tmux pane is left as a shell.
# A session is skipped when it is mid-turn, has a dialog open, or has unsent
# text in its input box.

set -euo pipefail
export LC_ALL=en_US.UTF-8

SESS=$HOME/.claude/sessions
PROJ=$HOME/.claude/projects
GO=0 BG=0 ONLY=()
for a in "$@"; do
  case $a in
    --go) GO=1 ;;
    --with-background) BG=1 ;;
    -*) echo "unknown option: $a" >&2; exit 1 ;;
    *) ONLY+=("$a") ;;
  esac
done

wanted() {
  [ ${#ONLY[@]} -eq 0 ] && return 0
  local p; for p in "${ONLY[@]}"; do [ "$p" = "$1" ] && return 0; done
  return 1
}

# The launch flags, minus any earlier --resume/--continue.
flags_of() {
  local args=() out=() skip=0 a
  read -r -a args <<<"$1"
  for a in "${args[@]:1}"; do
    if ((skip)); then skip=0; continue; fi
    case $a in
      --resume|-r) skip=1 ;;
      --resume=*|--continue|-c) ;;
      *) out+=("$a") ;;
    esac
  done
  printf '%s' "${out[*]:-}"
}

# The space for a folder: one rooted there, else one named after it (any case).
space_id() {
  herdr-app ls | jq -r --arg f "$1" --arg n "$(basename "$1")" \
    'first((.spaces[] | select(.folder == $f)), (.spaces[] | select((.name | ascii_downcase) == ($n | ascii_downcase))) | .id) // empty'
}

moved=0 skipped=0
rows=()
for f in "$SESS"/*.json; do
  pid=$(basename "$f" .json)
  kill -0 "$pid" 2>/dev/null || continue
  ref=$(jq -r '.tmux // empty' "$f"); [ -n "$ref" ] || continue
  pane_id="%${ref##*%}"
  pane=$(tmux display -p -t "$pane_id" '#{session_name}:#{window_index}.#{pane_index}' 2>/dev/null) || continue
  rows+=("$pane|$pane_id|$pid|$f")
done

while IFS='|' read -r pane pane_id pid f; do
  [ -n "$pane" ] || continue
  wanted "$pane" || wanted "$pane_id" || continue
  id=$(jq -r .sessionId "$f")
  title=$(jq -r '.name // ""' "$f")
  transcript=$(ls -S "$PROJ"/*/"$id".jsonl 2>/dev/null | head -1 || true)
  run_from=$(jq -r .cwd "$f")
  [ -n "$transcript" ] && run_from=$(grep -m1 -o '"cwd":"[^"]*"' "$transcript" | cut -d'"' -f4 || echo "$run_from")
  flags=$(flags_of "$(ps -o args= -p "$pid")")

  screen=$(tmux capture-pane -p -t "$pane_id" -S -40)
  bottom=$(printf '%s\n' "$screen" | grep -v '^[[:space:]]*$' | tail -14)
  model_name=$(printf '%s\n' "$bottom" | grep -oE 'Model: [A-Za-z]+ [0-9.]+' | tail -1 | sed 's/Model: //' || true)
  model=""
  [ -n "$model_name" ] && model="claude-$(printf '%s' "$model_name" | tr 'A-Z .' 'a-z--')"
  input=$(printf '%s\n' "$bottom" | grep -E '^❯' | tail -1 || true)
  background=$(printf '%s\n' "$bottom" | grep -oE '· [0-9]+ (shell|monitor|agent|task)s?' | tail -1 | sed 's/^· //' || true)

  why=""
  if [ -z "$transcript" ]; then why="no transcript on disk"
  elif [ ! -e "$PROJ/$(printf '%s' "$run_from" | sed 's/[^A-Za-z0-9]/-/g')/$id.jsonl" ]; then why="transcript is not under its launch folder"
  elif printf '%s\n' "$screen" | grep -qE '^[^[:space:][:alnum:]] [^ ]+… \('; then why="mid-turn"
  elif printf '%s\n' "$bottom" | grep -qE 'Enter to (select|confirm)|Esc to cancel'; then why="a dialog is open"
  elif [ -z "$input" ]; then why="can't see its input box"
  elif [ -n "$(printf '%s' "$input" | sed 's/^❯[[:space:]]*//')" ]; then why="unsent text in the input box"
  elif [ -n "$background" ] && ((!BG)); then why="has $background running (add --with-background to move it anyway)"
  fi

  argv=(claude)
  [ -n "$flags" ] && read -r -a extra <<<"$flags" && argv+=("${extra[@]}")
  [[ " $flags " == *" --model "* ]] || { [ -n "$model" ] && argv+=(--model "$model"); }
  argv+=(--resume "$id")
  space=$(basename "$run_from")

  printf -- '- %-10s %s\n' "$pane" "${title:-$id}"
  if [ -n "$why" ]; then
    echo "    skip: $why"; skipped=$((skipped + 1)); continue
  fi
  echo "    space $space · ${model_name:-model as saved} · from ${run_from/#$HOME/~}"
  if ((!GO)); then
    echo "    would run: ${argv[*]}"; moved=$((moved + 1)); continue
  fi

  # Everything that can fail is done before the session is touched.
  json=$(printf '%s\n' "${argv[@]}" | jq -R . | jq -cs .)
  [ "$(printf '%s' "$json" | jq 'length')" -eq ${#argv[@]} ] || { echo "    STOP: could not build the command"; exit 1; }
  sid=$(space_id "$run_from")

  # 1. End it in tmux.
  printf '%s\n' "$bottom" | grep -q -- '-- NORMAL --' && tmux send-keys -t "$pane_id" i
  tmux send-keys -t "$pane_id" -l '/exit'
  tmux send-keys -t "$pane_id" Enter
  n=0 kept=0 stopped=0
  while kill -0 "$pid" 2>/dev/null && [ $n -lt 30 ]; do
    sleep 1; n=$((n + 1))
    # A worktree session asks whether to keep its worktree. Keep it: the resume needs it.
    if ((!kept)) && tmux capture-pane -p -t "$pane_id" | grep -q '❯ 1\. Keep worktree'; then
      tmux send-keys -t "$pane_id" Enter; kept=1
    fi
    # Claude asks before it stops background work (shells, teammates, scheduled tasks).
    # With --with-background that is confirmed; without it the exit is called off.
    if ((!stopped)) && tmux capture-pane -p -t "$pane_id" | grep -q '❯ 1\. Exit and stop tasks'; then
      if ((BG)); then tmux send-keys -t "$pane_id" Enter; stopped=1
      else tmux send-keys -t "$pane_id" n; stopped=2; break; fi
    fi
  done
  if ((stopped == 2)); then
    echo "    skip: has background work running (exit called off; add --with-background to stop it and move)"
    skipped=$((skipped + 1)); continue
  fi
  if kill -0 "$pid" 2>/dev/null; then
    echo "    STOP: still running in tmux 30s after /exit. Nothing opened in Herdr."; exit 1
  fi
  # Claude prints how to resume; a worktree session only comes back with its --worktree flag.
  worktree=$(tmux capture-pane -p -t "$pane_id" | grep -A1 'Resume this session with:' | tail -1 | sed -nE 's/.*--worktree "?([^" ]+)"?.*/\1/p' || true)
  if [ -n "$worktree" ] && [[ " ${argv[*]} " != *" --worktree "* ]]; then
    argv=("${argv[@]:0:${#argv[@]}-2}" --worktree "$worktree" --resume "$id")
    json=$(printf '%s\n' "${argv[@]}" | jq -R . | jq -cs .)
    echo "    worktree session: resuming with --worktree $worktree"
  fi

  # 2. Resume it in a background Herdr tab, in a space named after its folder.
  if [ -n "$sid" ]; then
    out=$(herdr-app do tab.new --space "$sid" --folder "$run_from" --argv "$json" --focus false 2>&1) || true
  else
    out=$(herdr-app do space.new --name "$space" --folder "$run_from" --argv "$json" --focus false 2>&1) || true
  fi
  term=$(printf '%s' "$out" | jq -r '.terminal // empty')
  if [ -z "$term" ]; then
    echo "    STOP: Herdr did not open a tab: $out"
    echo "    By hand: cd $(printf '%q' "$run_from") && ${argv[*]}"; exit 1
  fi

  # 3. Wait for Claude to report in, then compare the model.
  n=0
  until [ "$(hc ls --json | jq -r --arg t "$term" '.terminals[] | select(.address == $t) | .agent')" = claude-code ] || [ $n -ge 120 ]; do
    sleep 2; n=$((n + 2))
  done
  after=$(hc read "$term" --lines 14 | grep -oE 'Model: [A-Za-z]+ [0-9.]+' | tail -1 | sed 's/Model: //' || true)
  if [ $n -ge 120 ]; then
    echo "    STOP: $term opened but Claude did not start within 2 min. Its screen:"
    hc read "$term" --lines 8 | sed 's/^/      /'; exit 1
  fi
  note="model ${after:-not shown yet}"
  [ -n "$model_name" ] && [ -n "$after" ] && [ "$after" != "$model_name" ] && note="MODEL CHANGED: was $model_name, now $after"
  echo "    moved to $term after ${n}s · $note"
  moved=$((moved + 1))
done < <(printf '%s\n' "${rows[@]}" | sort -V)

if ((GO)); then echo "moved $moved, skipped $skipped"; else echo "dry run: would move $moved, skip $skipped"; fi
