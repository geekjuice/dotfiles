import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("pr-wait.py")
FAKE_GH = """#!/usr/bin/env python3
import json, pathlib, sys
d = pathlib.Path(__file__).parent
snaps = json.loads((d / "snaps.json").read_text())
if snaps == "fail":
    sys.stderr.write("no pull requests found\\n")
    sys.exit(1)
if snaps == "garbage":
    print("<html>502</html>")
    sys.exit(0)
n = int((d / "n").read_text()) if (d / "n").exists() else 0
(d / "n").write_text(str(n + 1))
print(json.dumps(snaps[min(n, len(snaps) - 1)]))
"""


def check(name, conclusion=""):
    return {"name": name, "status": "COMPLETED" if conclusion else "IN_PROGRESS", "conclusion": conclusion}


def note(ident, login, **fields):
    return {"id": ident, "author": {"login": login}, **fields}


def snap(*checks, **fields):
    return {"state": "OPEN", "headRefOid": "a" * 40, "reviews": [], "comments": [], "statusCheckRollup": list(checks), **fields}


def run(snaps, timeout="5"):
    with tempfile.TemporaryDirectory() as d:
        gh = Path(d, "gh")
        gh.write_text(FAKE_GH)
        gh.chmod(0o755)
        Path(d, "snaps.json").write_text(json.dumps(snaps))
        env = {**os.environ, "PATH": d + os.pathsep + os.environ["PATH"]}
        p = subprocess.run(
            [sys.executable, str(SCRIPT), "7", "--interval", "0.01", "--timeout", timeout],
            capture_output=True, text=True, env=env,
        )
        return p.returncode, p.stdout.strip(), p.stderr


class PrWait(unittest.TestCase):
    def test_review_lands(self):
        review = note("r1", "coderabbitai", state="COMMENTED")
        self.assertEqual(run([snap(), snap(reviews=[review])])[:2], (0, "review coderabbitai COMMENTED"))

    def test_comment_lands(self):
        self.assertEqual(run([snap(), snap(comments=[note("c1", "octocat")])])[:2], (0, "comment octocat"))

    def test_comment_replaced_at_the_same_count(self):
        old, new = snap(comments=[note("c1", "octocat")]), snap(comments=[note("c2", "hubot")])
        self.assertEqual(run([old, new])[:2], (0, "comment hubot"))

    def test_check_fails(self):
        self.assertEqual(run([snap(check("lint")), snap(check("lint", "FAILURE"))])[:2], (0, "checks failed: lint"))

    def test_check_fails_again_after_a_rerun(self):
        red = snap(check("lint", "FAILURE"))
        self.assertEqual(run([red, snap(check("lint")), red])[:2], (0, "checks failed: lint"))

    def test_status_context_fails(self):
        self.assertEqual(run([snap(), snap({"context": "ci/x", "state": "FAILURE"})])[:2], (0, "checks failed: ci/x"))

    def test_checks_pass_after_appearing_late(self):
        self.assertEqual(run([snap(), snap(check("lint")), snap(check("lint", "SUCCESS"))])[:2], (0, "checks passed"))

    def test_a_fast_check_alone_is_not_a_pass(self):
        fast, slow = check("label", "SKIPPED"), check("build")
        snaps = [snap(), snap(fast), snap(fast, slow), snap(fast, check("build", "FAILURE"))]
        self.assertEqual(run(snaps)[:2], (0, "checks failed: build"))

    def test_old_failure_is_never_a_pass(self):
        red = check("e2e", "FAILURE")
        snaps = [snap(red, check("lint")), snap(red, check("lint", "SUCCESS"))]
        self.assertEqual(run(snaps, timeout="0.2")[:2], (1, "timeout"))

    def test_checks_already_green_is_not_an_event(self):
        self.assertEqual(run([snap(check("lint", "SUCCESS"))], timeout="0.05")[:2], (1, "timeout"))

    def test_push(self):
        self.assertEqual(run([snap(), snap(headRefOid="b" * 40)])[:2], (0, "pushed bbbbbbb"))

    def test_already_merged(self):
        self.assertEqual(run([snap(state="MERGED")])[:2], (0, "merged"))

    def test_gh_failure_is_exit_2(self):
        code, out, err = run("fail")
        self.assertEqual((code, out), (2, ""))
        self.assertIn("pr-wait: no pull requests found", err)

    def test_unreadable_gh_output_is_exit_2(self):
        code, out, err = run("garbage")
        self.assertEqual((code, out), (2, ""))
        self.assertIn("pr-wait:", err)


if __name__ == "__main__":
    unittest.main()
