#!/usr/bin/env python3
"""List diff hunks that weaken a check, so a person decides on each one.

Reads a unified diff on stdin (`git diff <base>...HEAD`, `gh pr diff <n>`).
Prints one line per hit: class<TAB>path:line<TAB>text. Added lines carry the
new-file line, removed lines `path:-<old line>`, whole files `path:0`.
Prose files (.md, .mdx, .rst) get no added-line or threshold hits.
No hits prints nothing. It lists, it never judges.
Exit 0 with or without hits, 2 on empty, truncated or unusable input.
"""

from __future__ import annotations

import argparse
import re
import sys

TEST_PATH = re.compile(r"[._](test|spec)\.|\.cy\.[jt]sx?$|(^|/)test_|(^|/)(tests?|__tests__|spec)/")
PROSE_PATH = re.compile(r"\.(md|mdx|rst)$")
CI_PATH = re.compile(r"^\.github/workflows/|(^|/)package\.json$")
TS_PATH = re.compile(r"\.(ts|tsx|mts|cts)$")
ANY_PATH = re.compile("")
ASSERTION = re.compile(r"expect\(|assert")
TEST_DECL = re.compile(r"^\s*(x?(it|test)(\.(each|only|skip|failing))*\s*[(`]|(async\s+)?def\s+test_|func\s+Test)")
COUNTED = [("test-removed", TEST_DECL), ("assertion-removed", ASSERTION)]
RUN_STEP = re.compile(r"^\s*(-\s+)?run:")
ADDED = {
    "test-skipped": [
        (ANY_PATH, re.compile(
            r"\bxit\(|\bxdescribe\(|\bit\.todo\(|@pytest\.mark\.(skip|xfail)|@unittest\.skip|\bt\.Skip\(")),
        (TEST_PATH, re.compile(r"\.(skip|only)[.(]|\.failing\(")),
    ],
    "suppression": [
        (ANY_PATH, re.compile(
            r"@ts-ignore|@ts-expect-error|eslint-disable|biome-ignore|oxlint-disable|#\s*noqa|#\s*type:\s*ignore"
            r"|istanbul ignore|c8 ignore|nosemgrep|gitleaks:allow")),
        (TS_PATH, re.compile(r"\bas\s+any\b|:\s*any\b|[<,]\s*any(\[\])*\s*[>,]")),
    ],
    "ci-bypass": [
        (ANY_PATH, re.compile(r"\[skip ci\]|--no-verify|continue-on-error:\s*true")),
        (CI_PATH, re.compile(r"\|\|\s*true\b")),
    ],
    "swallowed-error": [(ANY_PATH, re.compile(
        r"\bcatch\s*(\([^)]*\))?\s*\{\s*(/\*.*?\*/\s*)?\}|^\s*except\b.*:\s*pass\b"
        r"|\.catch\(\s*\(?\s*\w*\s*\)?\s*=>\s*\{\s*(/\*.*?\*/\s*)?\}\s*\)"))],
    "stub": [(ANY_PATH, re.compile(r"(?i:not[\s_-]?implemented)|\b(TODO|FIXME)|\b(unimplemented|todo)!\("))],
}
EMPTY_BLOCK = [
    (re.compile(r"^\s*except\b.*:\s*(#.*)?$"), re.compile(r"^\s*pass\s*(#.*)?$")),
    (re.compile(r"\bcatch\s*(\([^)]*\))?\s*\{\s*$"), re.compile(r"^\s*\}\s*$")),
]
KNOB = re.compile(
    r"(timeout|retries|retry|threshold|coverage|max-?warnings)[\w-]*['\"]?\s*[:=\s]\s*(\d+(?:\.\d+)?)", re.I)
HUNK = re.compile(r"^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@")
GIT_HEADER = re.compile(r"^diff --git a/(.+) b/(.+)$")


def knobs(body: str) -> dict[str, str]:
    return {k.lower().replace("-", ""): n for k, n in KNOB.findall(body)}


def header_path(raw: str) -> str | None:
    path = raw.split("\t")[0].strip()
    if path == "/dev/null":
        return None
    return path[2:] if path[:2] in ("a/", "b/") else path


def parse(text: str) -> list[dict]:
    files: list[dict] = []
    cur: dict | None = None
    old_no = new_no = old_left = new_left = 0
    for line in text.removesuffix("\n").split("\n"):
        line = line.removesuffix("\r")
        if old_left > 0 or new_left > 0:
            tag, body = line[:1], line[1:]
            if tag == "\\":
                continue
            if tag == "+":
                cur["hunks"][-1].append(("+", new_no, body))
                new_no, new_left = new_no + 1, new_left - 1
            elif tag == "-":
                cur["hunks"][-1].append(("-", old_no, body))
                old_no, old_left = old_no + 1, old_left - 1
            else:
                cur["hunks"][-1].append((" ", new_no, body))
                old_no, new_no, old_left, new_left = old_no + 1, new_no + 1, old_left - 1, new_left - 1
            continue
        if m := GIT_HEADER.match(line):
            cur = {"path": m.group(2), "deleted": False, "hunks": []}
            files.append(cur)
        elif line.startswith("--- "):
            if cur is None or "old" in cur:
                cur = {"path": None, "deleted": False, "hunks": []}
                files.append(cur)
            cur["old"] = header_path(line[4:])
            cur["path"] = cur["old"] or cur["path"]
        elif line.startswith("+++ ") and cur is not None:
            new = header_path(line[4:])
            cur["deleted"] = cur["deleted"] or new is None
            cur["path"] = new or cur["path"]
        elif line.startswith("deleted file mode") and cur is not None:
            cur["deleted"] = True
        elif m := HUNK.match(line):
            if cur is None or not cur["path"]:
                raise ValueError(f"hunk without a file header: {line}")
            old_no, new_no = int(m.group(1)), int(m.group(3))
            old_left = int(m.group(2) or 1)
            new_left = int(m.group(4) or 1)
            cur["hunks"].append([])
    if old_left > 0 or new_left > 0:
        raise ValueError("diff ends inside a hunk, is it truncated?")
    return [f for f in files if f["path"]]


def scan(files: list[dict]) -> list[tuple[str, str, str]]:
    hits = []
    for f in files:
        path = f["path"]
        is_test = bool(TEST_PATH.search(path))
        if f["deleted"] and is_test:
            hits.append(("test-removed", f"{path}:0", "deleted"))
            continue
        is_prose = bool(PROSE_PATH.search(path))
        is_workflow = path.startswith(".github/workflows/")
        removed = {cls: [] for cls, _ in COUNTED}
        added = dict.fromkeys(removed, 0)
        runs, added_lines = [], set()
        for hunk in f["hunks"]:
            old_knobs = [knobs(body) for tag, _, body in hunk if tag == "-"]
            for i, (tag, no, body) in enumerate(hunk):
                if tag == " ":
                    continue
                text = body.strip()
                counted = [cls for cls, pattern in COUNTED if pattern.search(body)]
                if tag == "-":
                    for cls in counted:
                        removed[cls].append((no, text))
                    if is_workflow and RUN_STEP.match(body):
                        runs.append((no, text))
                    continue
                for cls in counted:
                    added[cls] += 1
                added_lines.add(text)
                if is_prose:
                    continue
                for cls, checks in ADDED.items():
                    if any(scope.search(path) and pattern.search(body) for scope, pattern in checks):
                        hits.append((cls, f"{path}:{no}", text))
                nxt = hunk[i + 1] if i + 1 < len(hunk) else None
                if nxt and nxt[0] == "+" and any(o.search(body) and c.match(nxt[2]) for o, c in EMPTY_BLOCK):
                    hits.append(("swallowed-error", f"{path}:{no}", text))
                new = knobs(body)
                if any(k in old and old[k] != n for old in old_knobs for k, n in new.items()):
                    hits.append(("threshold", f"{path}:{no}", text))
        for cls, lines in removed.items():
            if is_test and len(lines) > added[cls]:
                hits.extend((cls, f"{path}:-{no}", text) for no, text in lines)
        hits.extend(("ci-bypass", f"{path}:-{no}", text) for no, text in runs if text not in added_lines)
    return hits


def main() -> int:
    argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter).parse_args()
    text = sys.stdin.read()
    try:
        files = parse(text)
    except ValueError as err:
        print(f"gate-scan: {err}", file=sys.stderr)
        return 2
    if not files:
        print("gate-scan: no unified diff on stdin (from git diff, pass --no-ext-diff)", file=sys.stderr)
        return 2
    for cls, where, text in scan(files):
        print(f"{cls}\t{where}\t{text}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
