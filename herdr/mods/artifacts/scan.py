#!/usr/bin/env python3
"""Lists your live Claude artifacts as JSON, newest first, each with the session it came from.

Links come from Claude Code's transcripts. Which ones still exist comes from the newest
unfiltered `list_artifacts` result in those transcripts: an artifact that listing lacks is
dropped, unless it was published after the listing. A link with no title beside it is only
talk (a test, an example), never an artifact. One deleted from /artifacts leaves at once, by
the `artifact-deleted` note Claude Code writes; one deleted on claude.ai leaves once any
session lists artifacts again.
The source session is the one with the oldest mention outside a listing (a line naming three
or more artifacts). Cached for two minutes; --fresh rescans.
"""
import json, os, re, shutil, subprocess, sys, time

ROOT = os.path.expanduser("~/.claude/projects")
CACHE = os.path.expanduser("~/.cache/herdr-artifacts.json")
GLOBS = ["--glob", "*.jsonl", "--glob", "!**/subagents/**"]
SLUG = r"claude\.ai/artifact/([A-Za-z0-9_-]{6,})"
TITLE = re.compile(r'\\*"title\\*":\\*"([^"\\]{1,120})')
# A type (Whiteboard, Docs, ...) is a template, not one of your artifacts: it is named as a `type_url`.
TYPE = re.compile(r"type_url[^A-Za-z]{0,12}https?://$")
DELETED = re.compile(r"artifact-deleted url=[^A-Za-z]{0,8}https?://$")
NAME = re.compile(r'"(customTitle|aiTitle)":"([^"\\]{1,120})"')
CALL = r'"id":"(toolu_\w+)","name":"mcp__claude-artifacts__list_artifacts","input":(\{[^{}]*\})'
FILTERS = {"query", "shared_only", "by_name", "type", "cursor"}


def rg(*args):
    exe = shutil.which("rg") or "/opt/homebrew/bin/rg"
    return subprocess.run([exe, "--no-heading", "--with-filename", *args], capture_output=True, text=True, errors="replace").stdout


def rows(out, numbered):
    """Splits rg output into (file, line number, text)."""
    for row in out.splitlines():
        file, sep, rest = row.partition(".jsonl:")
        if not sep:
            continue
        number, text = rest.split(":", 1) if numbered else ("", rest)
        yield file + ".jsonl", number, text


def listing():
    """The newest complete list_artifacts result, as (when, {id: entry}); (None, None) without one."""
    calls = {}  # file -> tool-use ids of unfiltered calls
    for file, _, text in rows(rg("-o", "-N", *GLOBS, CALL, ROOT), False):
        m = re.search(CALL, text)
        try:
            asked = json.loads(m.group(2))
        except ValueError:
            continue
        if not FILTERS & asked.keys():
            calls.setdefault(file, []).append(m.group(1))

    best = (None, None)
    for file, ids in calls.items():
        for _, _, text in rows(rg("-N", '"tool_use_id":"(' + "|".join(ids) + ')"', file), False):
            try:
                line = json.loads(text)
            except ValueError:
                continue
            content = line.get("message", {}).get("content", [])
            for part in content if isinstance(content, list) else []:
                if not isinstance(part, dict) or part.get("type") != "tool_result":
                    continue
                body = part.get("content")
                if not isinstance(body, str):
                    body = "".join(x.get("text", "") for x in body or [] if isinstance(x, dict))
                at = body.find('{"artifacts"')
                if at < 0:
                    continue
                try:
                    data, _ = json.JSONDecoder().raw_decode(body[at:])
                except ValueError:
                    continue
                when = line.get("timestamp", "")
                if "next_cursor" in data or (best[0] or "") >= when:
                    continue
                entries = {}
                for group in data.values():
                    for entry in group if isinstance(group, list) else []:
                        m = re.search(SLUG, entry.get("url", "")) if isinstance(entry, dict) else None
                        if m:
                            entries[m.group(1)] = entry
                best = (when, entries)
    return best


def scan():
    lines = {}  # (file, line number) -> [(slug, text before it)]
    for file, number, text in rows(rg("-o", "-n", *GLOBS, r".{0,320}" + SLUG, ROOT), True):
        for m in re.finditer(SLUG, text):
            lines.setdefault((file, number), []).append((m.group(1), text[:m.start()]))

    stamps = {}  # (file, line number) -> when that line was written
    files = sorted({file for file, _ in lines})
    if files:
        for file, number, text in rows(rg("-o", "-n", r'"timestamp":"[^"]+"', *files), True):
            stamps.setdefault((file, number), text[13:-1])

    found, types, deleted = {}, set(), set()
    for (file, number), hits in lines.items():
        in_listing = len({slug for slug, _ in hits}) > 2
        when = stamps.get((file, number)) or time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(os.stat(file).st_birthtime))
        for slug, before in hits:
            if TYPE.search(before):
                types.add(slug)
            if DELETED.search(before):
                deleted.add(slug)
            a = found.setdefault(slug, {"title": "", "first": when, "origin": None})
            titles = TITLE.findall(before)
            if titles and not a["title"]:
                a["title"] = titles[-1]
            a["first"] = min(a["first"], when)
            if not in_listing and (a["origin"] is None or when < a["origin"][0]):
                a["origin"] = (when, file)

    names = {}
    origins = sorted({a["origin"][1] for a in found.values() if a["origin"]})
    if origins:
        for file, _, text in rows(rg("-o", "-N", NAME.pattern, *origins), False):
            m = NAME.search(text)
            names.setdefault(file, {})[m.group(1)] = m.group(2)

    listed_at, live = listing()
    items = []
    for slug, a in found.items():
        entry = (live or {}).get(slug, {})
        if slug in types or slug in deleted or entry.get("soft_deleted"):
            continue
        if slug not in (live or {}) and (not a["title"] or (live is not None and a["first"] <= listed_at)):
            continue
        file = a["origin"][1] if a["origin"] else None
        named = names.get(file, {})
        items.append({
            "slug": slug, "url": f"https://claude.ai/artifact/{slug}",
            "title": entry.get("title") or a["title"] or slug,
            "updated": entry.get("updated_at") or entry.get("accepted_at") or a["first"],
            "session": named.get("customTitle") or named.get("aiTitle") or "",
            "sessionId": os.path.basename(file)[:-6] if file else "",
        })
    items.sort(key=lambda a: a["updated"], reverse=True)
    return items


def main():
    fresh = "--fresh" in sys.argv
    if not fresh and os.path.exists(CACHE) and time.time() - os.path.getmtime(CACHE) < 120:
        sys.stdout.write(open(CACHE).read())
        return
    text = json.dumps(scan())
    os.makedirs(os.path.dirname(CACHE), exist_ok=True)
    with open(CACHE, "w") as f:
        f.write(text)
    sys.stdout.write(text)


main()
