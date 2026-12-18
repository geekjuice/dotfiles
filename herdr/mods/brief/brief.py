#!/usr/bin/env python3
"""What the session in a Herdr terminal is up to, for the right panel (mods/brief).

  brief.py <terminal>            free notes, read off the session's transcript: how the last reply
                                 closed, Claude Code's latest recap, the links it wrote
  brief.py <terminal> --digest   the same, and asks Haiku for a fresh summary and next steps when the
                                 session has moved on since the last one (kept in ~/.cache/herdr-brief)
  ... --digest --done <json>     a list of next steps the person ticked off, for Haiku to leave out
  ... --working                  the session is mid-turn: a summary written now lists nothing for the
                                 person, and is due again once the turn ends
  brief.py --opened <terminal>…  for the sidebar: per terminal, whether its session has been typed
                                 into, and what a review or go command that opened it named
  brief.py --name <issue title>  for the sidebar: asks Haiku for a short name for a session about
                                 that issue (kept in ~/.cache/herdr-brief, so asked once per title)
  brief.py --resume <terminal>…  for the sidebar's Closed list: per terminal, the command that brings
                                 its session back once its tab is gone, and the folder to run it in
  brief.py --closed <session id> for the Closed list's peek box: the free notes of a session whose
                                 terminal is gone, with what it was last asked and the last summary
                                 kept of it

Haiku is also shown the steps its last summary left open, and says which of them the session has
since got done (`finished` in the digest): the panel checks those off by itself.
A step for the person counts only when the latest exchange (their last message and what came after)
raises it: what an older reply asked and they moved on from is not listed again.

A Claude Code session is found by its process: ~/.claude/sessions/<pid>.json names the session, and
the process's environment names the Herdr terminal (HC_TERMINAL_ID). Any other agent is read off its
screen with `hc read`. Prints one JSON object. `blank` in it says the session is new: it has not
replied yet, so there is nothing to brief and the sidebar keeps the panel shut.
"""
import datetime, glob, hashlib, json, os, re, shutil, subprocess, sys, time

HOME = os.path.expanduser("~")
CACHE = os.path.join(HOME, ".cache", "herdr-brief")
ARTIFACTS = os.path.join(HOME, ".cache", "herdr-artifacts.json")
TAIL = 4 << 20  # bytes of transcript read from the end; widened once when that holds too little talk
URL = re.compile(r"https?://[^\s<>\"'`\])}]+")
NAMED = re.compile(r"\[([^\]\n]{1,80})\]\((https?://[^)\s]+)\)")
BALL = re.compile(r"^\s*(Waiting on you\s*:|Next\s*:)", re.I)
GITHUB = re.compile(r"https?://github\.com/[^/\s]+/[^/\s]+/(?:pull|issues)/\d+")
LOCAL = re.compile(r"https?://(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?=[:/]|$)")
COMMAND = re.compile(r"<command-name>\s*(/[^<\s]+)\s*</command-name>")
ARGS = re.compile(r"<command-args>([^<]*)</command-args>")
SHELL = re.compile(r"<bash-input>(.*?)</bash-input>", re.S)
HEAD = 256 << 10  # bytes of transcript read from the start, for what the session was opened with
# /review, /code-review and a plugin's own (/nick:review), with whatever they were pointed at.
REVIEW = re.compile(r"/(?:[\w-]+:)?(?:code-)?review(?:\s+(.*))?$", re.S)
GO = re.compile(r"/(?:[\w-]+:)?go(?:\s+(.*))?$", re.S)
NAMER = """You name work sessions. The message is the title of a GitHub issue. Reply with a short name \
for the work on it, the way a person labels a tab: 2 to 4 words, at most 30 characters, in Title Case. \
Say what is being done. Leave out customer or team tags in brackets and the issue number. Keep product \
names and acronyms as written. No quotes, no full stop. Reply with the name only."""
# The launch flags a session is brought back with (--resume): alone, and with a value. PASSED
# flags are left off, and their value with them.
KEPT = {"--dangerously-skip-permissions"}
VALUED = {"--model", "--permission-mode"}
PASSED = {"--resume", "-r"}
VERDICT = re.compile(r"^\s*(DONE_WITH_CONCERNS|DONE|BLOCKED|NEEDS_CONTEXT)\b")
LATEST = "=== latest exchange ==="
TESTS = re.compile(r"\b(?:yarn|npm|pnpm|npx)\b[^|;&]*\btest\b|\b(?:vitest|jest|pytest|go test|cargo test)\b|\.test\.\w+")

SYSTEM = """You write the side panel for one coding-agent session, for the person running it.
Plain words, short sentences, no em-dashes, no filler. Say what is true now, not the history.
Reply with JSON only."""

ASK = """From the session below, write:
- summary: at most 3 short sentences. What this session is for and where it stands right now.
- next_steps: what is open right now, at most 6, most urgent first. Each has who ("you" for the
  person, "agent" for the coding agent, "other" for anyone else), text (at most 16 words, starting
  with a verb, naming the exact thing: the command, the file, the pull request), kind:
    must       it has to happen for this session's work to be finished
    choice     a decision the work is stopped on until the person makes it
    offer      more work the agent offered to do ("say X and I'll ...")
    optional   an idea, a nice-to-have, a check that was only suggested, or a request to try
               something out and report back
    follow_up  what the agent does by itself once another listed step is done
  and since:
    latest     the latest exchange raises it, or asks for it again
    earlier    it comes from before the latest exchange, which does not bring it up
  The latest exchange starts at the line "=== latest exchange ===": the person's last message and
  everything after it. Leave out anything the session shows is already done, and anything the
  person's own messages or commands have since answered, decided or done, even when nobody says so.
- finished: the numbers of the earlier open steps, listed below, that the session shows are done
  now. A step that only stopped mattering is not finished: leave its number out.
- links: at most 6 of the candidate links that are worth keeping at hand: a pull request, an
  issue, an artifact, a doc, a dashboard. Leave out files, commits, CI runs and search pages.
  Each has a label of at most 5 words. Copy each url exactly.

In the session, <person_ran> is a command the person ran themselves ("/compact", "! ls"), and
<earlier_summary> marks where the conversation was compacted: a request to run /compact made before it is done.
"""

SCHEMA = {
    "type": "object",
    "properties": {
        "summary": {"type": "string"},
        "next_steps": {"type": "array", "items": {"type": "object", "properties": {
            "who": {"type": "string", "enum": ["you", "agent", "other"]}, "text": {"type": "string"},
            "kind": {"type": "string", "enum": ["must", "choice", "offer", "optional", "follow_up"]},
            "since": {"type": "string", "enum": ["latest", "earlier"]}},
            "required": ["who", "text", "kind", "since"]}},
        "finished": {"type": "array", "items": {"type": "integer"}},
        "links": {"type": "array", "items": {"type": "object", "properties": {
            "url": {"type": "string"}, "label": {"type": "string"}}, "required": ["url", "label"]}},
    },
    "required": ["summary", "next_steps", "finished", "links"],
}


def tool(name, fallback):
    return shutil.which(name) or fallback


def claude_sessions():
    """Each Herdr terminal's interactive Claude Code session, by terminal id."""
    records = {}
    for path in glob.glob(os.path.join(HOME, ".claude", "sessions", "*.json")):
        try:
            record = json.load(open(path))
            records[int(record["pid"])] = record
        except (OSError, ValueError, KeyError):
            pass
    if not records:
        return {}
    out = subprocess.run(["ps", "eww", "-o", "pid=,command=", "-p", ",".join(map(str, records))],
                         capture_output=True, text=True, errors="replace").stdout
    found = {}
    for line in out.splitlines():
        pid, _, rest = line.strip().partition(" ")
        terminal = re.search(r" HC_TERMINAL_ID=(\S+)", rest)
        if terminal and pid.isdigit():
            found.setdefault(terminal.group(1), []).append(records[int(pid)])
    sessions = {}
    for terminal, here in found.items():
        here = [r for r in here if r.get("kind", "interactive") == "interactive"] or here
        # A headless run (claude -p) started from the session's shell inherits the terminal's id and
        # writes a record of its own. It is that session's helper, not the terminal's session.
        here = [r for r in here if r.get("entrypoint") != "sdk-cli"] or here
        sessions[terminal] = max(here, key=lambda r: r.get("startedAt", 0))
    return sessions


def claude_session(terminal):
    """The interactive Claude Code session whose process runs in this terminal, or None."""
    return claude_sessions().get(terminal)


def tail(path, size):
    with open(path, "rb") as f:
        f.seek(0, os.SEEK_END)
        end = f.tell()
        f.seek(max(0, end - size))
        data = f.read()
    lines = data.split(b"\n")
    return lines[1:] if end > size else lines


def text_of(content):
    if isinstance(content, str):
        return content
    return "\n".join(b.get("text", "") for b in content or [] if isinstance(b, dict) and b.get("type") == "text")


def ran(text):
    """A command the person ran themselves, as they typed it ("/compact", "! ls"), else None."""
    shell = SHELL.match(text)
    if shell:
        return "! " + shell.group(1).strip()
    command = COMMAND.search(text)
    if not command:
        return None
    args = ARGS.search(text)
    return f"{command.group(1)} {args.group(1) if args else ''}".strip()


def did(e, calls):
    """What a transcript entry shows the session doing, for the pup (mods/pup): "edit", "read",
    "pass" or "fail" (a test run), "pr" (gh pr create), "merge" (gh pr merge), else None.
    `calls` holds each shell command by its call's id until the result comes back."""
    content = (e.get("message") or {}).get("content")
    found = None
    for block in content if isinstance(content, list) else []:
        if not isinstance(block, dict):
            continue
        if block.get("type") == "tool_use":
            name = block.get("name")
            if name in ("Edit", "Write", "MultiEdit", "NotebookEdit"):
                found = "edit"
            elif name in ("Read", "Grep", "Glob"):
                found = "read"
            elif name == "Bash":
                calls[block.get("id")] = str((block.get("input") or {}).get("command", ""))
        elif block.get("type") == "tool_result":
            command, failed = calls.pop(block.get("tool_use_id"), ""), bool(block.get("is_error"))
            if re.search(r"\bgh pr (merge|create)\b", command):
                found = None if failed else "merge" if "gh pr merge" in command else "pr"
            elif TESTS.search(command):
                found = "fail" if failed else "pass"
    return found


def talk(path):
    """The transcript's tail as (who, text, when, id), its latest recap, and the last thing the
    session did ({kind, at, id}, see did())."""
    said, recap, act = [], None, None
    for size in (TAIL, TAIL * 6):
        said, recap, act, calls = [], None, None, {}
        for raw in tail(path, size):
            # Most of a transcript is tool traffic and request records: skip them before parsing.
            if not (raw.startswith(b'{"parentUuid"') or b'"away_summary"' in raw):
                continue
            try:
                e = json.loads(raw)
            except ValueError:
                continue
            if e.get("isSidechain"):
                continue
            doing = did(e, calls)
            if doing:
                try:
                    at = int(datetime.datetime.fromisoformat(str(e.get("timestamp")).replace("Z", "+00:00")).timestamp() * 1000)
                except ValueError:
                    at = 0
                act = {"kind": doing, "at": at, "id": e.get("uuid")}
            kind = e.get("type")
            if kind == "system" and e.get("subtype") == "away_summary" and e.get("content"):
                recap = {"text": e["content"], "at": e.get("timestamp")}
            elif kind in ("user", "assistant") and not e.get("isMeta"):
                text = text_of((e.get("message") or {}).get("content")).strip()
                # After a compaction the first user entry is Claude Code's summary of what came before.
                if e.get("isCompactSummary"):
                    kind = "earlier_summary"
                # A user entry that opens with a tag is the app talking (a reminder, a command's
                # output), not the person. All that counts of those is a command the person ran.
                elif kind == "user" and text.startswith("<"):
                    kind, text = "person_ran", ran(text)
                if text:
                    said.append((kind, text, e.get("timestamp"), e.get("uuid")))
        if len(said) >= 12 or os.path.getsize(path) <= size:
            break
    return said, recap, act


def label_for(url, titles):
    found = re.search(r"github\.com/[^/]+/([^/]+)/(pull|issues)/(\d+)", url)
    if found:
        return f"{'PR' if found.group(2) == 'pull' else 'Issue'} #{found.group(3)}"
    found = re.search(r"claude\.ai/artifact/([\w-]+)", url)
    if found:
        return titles.get(found.group(1), "Artifact")
    host, _, path = re.sub(r"^https?://(www\.)?", "", url).partition("/")
    path = path.split("?")[0].strip("/")
    return f"{host}/{path}" if path else host


def links_in(said):
    """Links the session or the person wrote, newest first, each once. A link into a pull request
    or issue (a comment, a review thread, its files) counts as the pull request or issue itself, and
    local addresses are left out. `top` marks the kinds the panel always lists: pull requests,
    issues and Claude artifacts. The rest are only there for Haiku to pick from."""
    try:
        titles = {a["slug"]: a["title"] for a in json.load(open(ARTIFACTS))}
    except (OSError, ValueError, KeyError, TypeError):
        titles = {}
    found = {}
    for _, text, when, _ in said:
        named = {url.rstrip(".,;:*"): label for label, url in NAMED.findall(text)}
        for url in URL.findall(text):
            url = url.rstrip(".,;:*")
            if LOCAL.match(url):
                continue
            label = named.get(url)
            whole = GITHUB.match(url)
            if whole:
                url, label = whole.group(0), None  # a name given to a comment's link is not the pull request's
            # A link written as its own address has no name worth keeping.
            found[url] = {"url": url, "label": label if label and not label.startswith("http") else label_for(url, titles),
                          "top": bool(whole) or "claude.ai/artifact/" in url, "at": when}
    return list(reversed(list(found.values())))[:20]


def closing(text, whole=True):
    """How a reply ended: the lines that say who has the ball, else its last paragraph.
    A screen (`whole` false) ends in the program's own chrome, so there only the ball lines count."""
    lines = [line.rstrip() for line in text.splitlines()]
    ball = [line.strip() for line in lines if BALL.match(line)]
    verdict = next((line.strip() for line in reversed(lines) if VERDICT.match(line)), None)
    if not ball and whole:
        paragraphs = [p.strip() for p in re.split(r"\n\s*\n", text) if p.strip() and not VERDICT.match(p)]
        ball = [paragraphs[-1][:400]] if paragraphs else []
    return {"lines": ball[-2:], "verdict": verdict} if ball or verdict else None


def opening(path):
    """The first thing the person typed in the session, a command as they typed it
    ("/nick:review 12"). None while they have typed nothing."""
    with open(path, "rb") as f:
        head = f.read(HEAD)
    for raw in head.split(b"\n"):
        if not raw.startswith(b'{"parentUuid"'):
            continue
        try:
            e = json.loads(raw)
        except ValueError:
            continue
        if e.get("type") != "user" or e.get("isMeta") or e.get("isSidechain") or e.get("isCompactSummary"):
            continue
        text = text_of((e.get("message") or {}).get("content")).strip()
        first = ran(text) if text.startswith("<") else text
        if first:
            return first
    return None


def opened(terminals):
    """For the sidebar's Reviews shelf. Per terminal: whether its session has been typed into yet,
    and what it was pointed at when a review command opened it ("" for the current branch)."""
    told, sessions = {}, claude_sessions()
    for terminal in terminals:
        session = sessions.get(terminal)
        paths = glob.glob(os.path.join(HOME, ".claude", "projects", "*", session["sessionId"] + ".jsonl")) if session else []
        first = opening(paths[0]) if paths else None
        review = REVIEW.match(first) if first else None
        go = GO.match(first) if first else None
        # Not Claude Code: nothing more will be known, so it counts as typed into.
        told[terminal] = {"opened": first is not None or not session, "review": (review.group(1) or "").strip() if review else None,
                          "go": (go.group(1) or "").strip() if go else None}
    return told


def name(title):
    """A short name for a session about the issue with this title, in Haiku's words. Tools are off
    and no settings load. Kept per title, so the same issue is asked about once."""
    saved = os.path.join(CACHE, "name-" + hashlib.sha1(title.encode()).hexdigest()[:16] + ".json")
    try:
        return json.load(open(saved))
    except (OSError, ValueError):
        pass
    os.makedirs(CACHE, exist_ok=True)
    run = subprocess.run(
        [tool("claude", "/opt/homebrew/bin/claude"), "-p", "--model", "haiku", "--no-session-persistence",
         "--tools", "", "--setting-sources", "", "--output-format", "json", "--system-prompt", NAMER],
        input=title, capture_output=True, text=True, errors="replace", timeout=60, cwd=CACHE)
    reply = json.loads(run.stdout)
    said = (str(reply.get("result") or "").strip().splitlines() or [""])[0].strip(" \"'.")
    # Only a name is kept: a failed run's message, or a sentence, would stay for good.
    if run.returncode != 0 or reply.get("is_error") or not said or len(said) > 40:
        return {"name": ""}
    told = {"name": said}
    with open(saved, "w") as f:
        json.dump(told, f)
    return told


def flags(args):
    """The launch flags a session keeps when it is brought back. The read stops at the first word
    that is not a flag: from there on it is the session's first message, which must not be sent a
    second time, nor have a flag it names taken for one."""
    words, kept = args.split()[1:], []
    while words and words[0].startswith("-"):
        word = words.pop(0)
        name, _, value = word.partition("=")
        if word in KEPT or (name in VALUED and value):
            kept.append(word)
        elif word in VALUED | PASSED and words and not words[0].startswith("-"):
            value = words.pop(0)
            if word in VALUED:
                kept += [word, value]
    return kept


def named(path):
    """Whether the person gave the session a name of their own (/rename). Claude Code notes the
    name again as the session goes on, so the end of the transcript tells."""
    with open(path, "rb") as f:
        f.seek(0, os.SEEK_END)
        f.seek(max(0, f.tell() - TAIL))
        return b'{"type":"custom-title"' in f.read()


def resume(terminals):
    """For the sidebar's Closed list. Per terminal: its Claude Code session's id, the folder it
    runs in and the command that brings it back there, or None with nothing to bring back.
    `named`: the person named the session themselves, so the sidebar leaves its name alone."""
    told, sessions = {}, claude_sessions()
    for terminal in terminals:
        session, told[terminal] = sessions.get(terminal), None
        if not session:
            continue
        # A session is found again only from its folder: its transcript sits under that folder's
        # name. With nothing said yet there is no transcript, and nothing to bring back.
        under = re.sub(r"[^A-Za-z0-9]", "-", session["cwd"])
        path = os.path.join(HOME, ".claude", "projects", under, session["sessionId"] + ".jsonl")
        if not os.path.exists(path):
            continue
        args = subprocess.run(["ps", "-o", "args=", "-p", str(session["pid"])], capture_output=True, text=True, errors="replace").stdout
        told[terminal] = {"id": session["sessionId"], "cwd": session["cwd"], "argv": ["claude", *flags(args), "--resume", session["sessionId"]],
                          "named": named(path)}
    return told


def read(session_id, turn=""):
    """A Claude Code session's notes, read off its transcript."""
    # A session nothing has been sent to has no transcript yet.
    paths = glob.glob(os.path.join(HOME, ".claude", "projects", "*", session_id + ".jsonl"))
    said, recap, act = talk(paths[0]) if paths else ([], None, None)
    last = next((s for s in reversed(said) if s[0] == "assistant"), None)
    return {
        "id": session_id, "agent": "claude", "blank": last is None and recap is None,
        # The key moves on each prompt and each reply, so the summary is written again after either.
        "key": said[-1][3] + turn if last else None,
        "closing": closing(last[1]) if last else None,
        "recap": recap, "links": links_in(said), "act": act,
    }, said, recap


def notes(terminal, working=False):
    """`working`: the session is mid-turn. Its key says so, which makes a summary written now due
    again when the turn ends, even if nothing more is said."""
    turn = ":w" if working else ""
    session = claude_session(terminal)
    if session:
        return read(session["sessionId"], turn)
    # Not Claude Code: the screen is all there is.
    hc = tool("hc", os.path.join(HOME, ".local", "bin", "hc"))
    screen = subprocess.run([hc, "read", terminal, "--lines", "400"], capture_output=True, text=True, errors="replace").stdout.strip()
    if not screen:
        return None, [], None
    try:
        info = json.loads(subprocess.run([hc, "get", terminal, "--json"], capture_output=True, text=True, errors="replace").stdout)
    except ValueError:
        info = {}
    said = [("screen", screen, None, None)]
    return {
        "id": "screen-" + terminal, "agent": "screen",
        # New until Herdr has seen it finish a turn. A Claude session that could not be matched to
        # its transcript is not held to that: Herdr's count starts over when a session is resumed.
        "blank": info.get("turn") == 0 and (info.get("status") or {}).get("app") != "claude-code",
        "key": hashlib.sha1(screen[-4000:].encode()).hexdigest()[:16] + turn,
        "closing": closing(screen, whole=False), "recap": None, "links": links_in(said),
    }, said, None


def excerpt(said, recap, budget=26000):
    """The newest talk that fits the budget, oldest first. The last reply is kept nearly whole.
    A line marks where the latest exchange starts: at the person's last message."""
    parts, used, marked = [], 0, False
    for i, (who, text, _, _) in enumerate(reversed(said)):
        limit = 5000 if i == 0 or who == "earlier_summary" else 1800
        if len(text) > limit:
            text = text[: limit // 2] + "\n[...]\n" + text[-limit // 2:]
        if used + len(text) > budget:
            break
        parts.append(f"<{who}>\n{text}\n</{who}>")
        used += len(text)
        if who == "user" and not marked:
            parts.append(LATEST)
            marked = True
    if not marked:
        parts.append(LATEST)  # all that fits was said after it
    if recap:
        parts.append(f"<earlier_recap>\n{recap['text']}\n</earlier_recap>")
    return "\n\n".join(reversed(parts))


def digest(note, said, recap, done, before, working=False):
    """Asks Haiku. Tools are off and no settings load: it only reads the excerpt and answers.
    `done` is what the person ticked off, `before` the steps the last summary left open."""
    # Nothing was said since a compaction: a request to compact is done, whoever ran it. The
    # transcript holds no "/compact" for one Claude Code ran on its own, only the summary.
    compacted = bool(said) and said[-1][0] == "earlier_summary"
    candidates = "\n".join(f"- {link['url']} ({link['label']})" for link in note["links"]) or "(none)"
    ticked = "".join(f"- {str(text)[:200]}\n" for text in done[-12:])
    if ticked:
        ticked = f"\nThe person has ticked these off as done. Leave them out of next_steps:\n{ticked}"
    earlier = "".join(f"{n}. [{step['who']}] {step['text']}\n" for n, step in enumerate(before, 1)) or "(none)\n"
    prompt = f"{ASK}{ticked}\nEarlier open steps:\n{earlier}\nCandidate links:\n{candidates}\n\nSession:\n{excerpt(said, recap)}"
    os.makedirs(CACHE, exist_ok=True)
    run = subprocess.run(
        [tool("claude", "/opt/homebrew/bin/claude"), "-p", "--model", "haiku", "--no-session-persistence",
         "--tools", "", "--setting-sources", "", "--output-format", "json",
         "--system-prompt", SYSTEM, "--json-schema", json.dumps(SCHEMA)],
        input=prompt, capture_output=True, text=True, errors="replace", timeout=120, cwd=CACHE)
    reply = json.loads(run.stdout)
    answer = reply.get("structured_output")
    if not isinstance(answer, dict):
        answer = json.loads(re.search(r"\{.*\}", reply["result"], re.S).group(0))
    return {
        "key": note["key"], "at": int(time.time() * 1000),
        "summary": str(answer.get("summary", "")).strip(),
        # Haiku sorts the open items by kind and by where they come from. The panel lists the ones
        # that have to happen. For the person that is only what the latest exchange asks of them,
        # and nothing while the session is still working on what they last said.
        "next": [{"who": s.get("who", "you"), "text": str(s.get("text", "")).strip()}
                 for s in answer.get("next_steps", []) if s.get("kind") in ("must", "choice")
                 and (s.get("who") != "you" or (s.get("since") == "latest" and not working))
                and not (compacted and s.get("who") == "you" and re.search(r"\bcompact", str(s.get("text", "")), re.I))][:4],
        "finished": [before[n - 1] for n in dict.fromkeys(answer.get("finished", [])) if isinstance(n, int) and 1 <= n <= len(before)],
        "links": [{"url": l.get("url"), "label": str(l.get("label", "")).strip()} for l in answer.get("links", [])][:6],
    }


def main():
    if sys.argv[1] == "--opened":
        print(json.dumps(opened(sys.argv[2:])))
        return
    if sys.argv[1] == "--resume":
        print(json.dumps(resume(sys.argv[2:])))
        return
    if sys.argv[1] == "--name":
        print(json.dumps(name(sys.argv[2])))
        return
    working = "--working" in sys.argv
    gone = sys.argv[1] == "--closed"
    if gone:
        # A session that closed has no terminal to be found by: the sidebar kept its id.
        note, said, recap = read(sys.argv[2])
        # One that closed before it replied still has what it was asked. Claude Code's own note
        # that a turn was interrupted reads as the person's words, and is not.
        note["asked"] = next((text[:300] for who, text, _at, _id in reversed(said)
                              if who in ("user", "person_ran") and not text.startswith("[Request interrupted")), None)
    else:
        note, said, recap = notes(sys.argv[1], working)
    if note is None:
        print(json.dumps({"error": "nothing to read in this terminal"}))
        return
    saved = os.path.join(CACHE, note["id"] + ".json")
    try:
        note["digest"] = json.load(open(saved))
    except (OSError, ValueError):
        note["digest"] = None
    stale = note["key"] is not None and (note["digest"] or {}).get("key") != note["key"]
    # A closed session's summary is never written again: it is only peeked at.
    if "--digest" in sys.argv and stale and not gone:
        try:
            done = json.loads(sys.argv[sys.argv.index("--done") + 1]) if "--done" in sys.argv else []
            before = [step for step in (note["digest"] or {}).get("next", []) if step["text"] not in done]
            note["digest"] = digest(note, said, recap, done, before, working)
            with open(saved, "w") as f:
                json.dump(note["digest"], f)
        except Exception as e:  # the panel still has the free notes; say why the digest is missing
            note["failed"] = f"{type(e).__name__}: {e}"[:300]
    if note["digest"]:
        # Haiku's picks are held to the candidates as they are now, kept summaries included.
        known = {link["url"] for link in note["links"]}
        note["digest"]["links"] = [link for link in note["digest"]["links"] if link["url"] in known]
    print(json.dumps(note))


if __name__ == "__main__":
    main()
