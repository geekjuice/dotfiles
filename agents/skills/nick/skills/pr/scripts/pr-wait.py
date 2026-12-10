#!/usr/bin/env python3
"""Block until a pull request changes, print what changed, exit.

Run it in the background so the exit wakes the session and nothing polls in the conversation:
    pr-wait.py <pr number or url> [--timeout 900] [--interval 30]
Prints one line: merged | closed | pushed <sha> | review <login> <STATE> | comment <login>
| checks failed: <names> | checks passed | timeout.
Exit 0 on a change, 1 on timeout, 2 when gh fails.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time

FIELDS = "state,headRefOid,reviews,comments,statusCheckRollup"
BAD = {"FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"}


def snapshot(pr: str) -> dict:
    # shortcut: asks gh every --interval seconds, switch to a webhook if quota or latency matters
    try:
        run = subprocess.run(["gh", "pr", "view", pr, "--json", FIELDS], capture_output=True, text=True)
        if run.returncode:
            raise OSError(run.stderr.strip())
        return json.loads(run.stdout)
    except (OSError, ValueError) as err:
        print(f"pr-wait: {err}", file=sys.stderr)
        sys.exit(2)


def failed(snap: dict) -> set[str]:
    return {
        c.get("name") or c.get("context")
        for c in snap["statusCheckRollup"]
        if (c.get("conclusion") or c.get("state")) in BAD
    }


def pending(snap: dict) -> bool:
    checks = snap["statusCheckRollup"]
    return not checks or any(
        c.get("status", "COMPLETED") != "COMPLETED" or c.get("state") in ("PENDING", "EXPECTED") for c in checks
    )


def change(first: dict, prev: dict, new: dict, waited: bool) -> str | None:
    if new["state"] != "OPEN":
        return new["state"].lower()
    if new["headRefOid"] != first["headRefOid"]:
        return f"pushed {new['headRefOid'][:7]}"
    for key, word in (("reviews", "review"), ("comments", "comment")):
        seen = {item["id"] for item in first[key]}
        if fresh := [item for item in new[key] if item["id"] not in seen]:
            return f"{word} {fresh[-1]['author']['login']} {fresh[-1].get('state', '')}".rstrip()
    if newly := failed(new) - failed(prev):
        return "checks failed: " + ", ".join(sorted(newly))
    # Two quiet reads in a row: one alone can be a fast check finishing before the slow ones register.
    if waited and not pending(prev) and not pending(new) and not failed(new):
        return "checks passed"
    return None


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("pr")
    parser.add_argument("--timeout", type=float, default=900)
    parser.add_argument("--interval", type=float, default=30)
    args = parser.parse_args()
    first = prev = snapshot(args.pr)
    if first["state"] != "OPEN":
        print(first["state"].lower())
        return 0
    waited = pending(first)
    deadline = time.monotonic() + args.timeout
    while time.monotonic() < deadline:
        time.sleep(args.interval)
        new = snapshot(args.pr)
        if what := change(first, prev, new, waited):
            print(what)
            return 0
        waited, prev = waited or pending(new), new
    print("timeout")
    return 1


if __name__ == "__main__":
    sys.exit(main())
