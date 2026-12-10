import subprocess
import sys
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("gate-scan.py")


def run(diff: str, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(SCRIPT), *args],
        input=diff,
        capture_output=True,
        text=True,
    )


def scan(diff: str, *args: str) -> tuple[int, list[str]]:
    proc = run(diff, *args)
    return proc.returncode, proc.stdout.splitlines()


DELETED_TEST = """\
diff --git a/src/user.test.ts b/src/user.test.ts
deleted file mode 100644
index 3b18e51..0000000
--- a/src/user.test.ts
+++ /dev/null
@@ -1,3 +0,0 @@
-it('loads', () => {
-  expect(load()).toBe(1);
-});
"""

DELETED_NON_TEST = """\
diff --git a/src/contest_utils.py b/src/contest_utils.py
deleted file mode 100644
index 3b18e51..0000000
--- a/src/contest_utils.py
+++ /dev/null
@@ -1,2 +0,0 @@
-def rank(xs):
-    return sorted(xs)
"""

SKIPPED = """\
diff --git a/src/cart.test.ts b/src/cart.test.ts
index 1111111..2222222 100644
--- a/src/cart.test.ts
+++ b/src/cart.test.ts
@@ -10,3 +10,3 @@ describe('cart', () => {
   beforeEach(reset);
-  it('totals', () => {
+  it.skip('totals', () => {
     expect(total()).toBe(3);
"""

ASSERTION_REMOVED = """\
diff --git a/tests/test_api.py b/tests/test_api.py
index 1111111..2222222 100644
--- a/tests/test_api.py
+++ b/tests/test_api.py
@@ -4,3 +4,2 @@ def test_get(client):
     resp = client.get("/items")
-    assert resp.status_code == 200
-    assert resp.json() == []
+    assert resp.ok
"""

SUPPRESSION = """\
diff --git a/src/api.ts b/src/api.ts
index 1111111..2222222 100644
--- a/src/api.ts
+++ b/src/api.ts
@@ -1,2 +1,4 @@
 import { db } from './db';
+// eslint-disable-next-line no-console
+const row = db.get(id) as any;
 export const get = () => row;
"""

CI_BYPASS = """\
diff --git a/.github/workflows/ci.yml b/.github/workflows/ci.yml
index 1111111..2222222 100644
--- a/.github/workflows/ci.yml
+++ b/.github/workflows/ci.yml
@@ -8,2 +8,3 @@ jobs:
       - run: pnpm lint
+        continue-on-error: true
       - run: pnpm test
"""

THRESHOLD = """\
diff --git a/jest.config.js b/jest.config.js
index 1111111..2222222 100644
--- a/jest.config.js
+++ b/jest.config.js
@@ -2,3 +2,3 @@ module.exports = {
   preset: 'ts-jest',
-  testTimeout: 5000,
+  testTimeout: 30000,
   verbose: true,
"""

SWALLOWED = """\
diff --git a/src/sync.ts b/src/sync.ts
index 1111111..2222222 100644
--- a/src/sync.ts
+++ b/src/sync.ts
@@ -5,2 +5,4 @@ export async function sync() {
   try {
+    await push();
+  } catch (e) {}
   return done();
diff --git a/app/jobs.py b/app/jobs.py
index 1111111..2222222 100644
--- a/app/jobs.py
+++ b/app/jobs.py
@@ -7,2 +7,5 @@ def run():
     try:
+        send()
+    except Exception:
+        pass
     finally:
"""

STUB = """\
diff --git a/src/pay.ts b/src/pay.ts
index 1111111..2222222 100644
--- a/src/pay.ts
+++ b/src/pay.ts
@@ -1,1 +1,3 @@
 export function refund() {
+  // TODO: call the gateway
+  throw new Error('Not implemented');
"""

CLEAN = """\
diff --git a/src/math.ts b/src/math.ts
index 1111111..2222222 100644
--- a/src/math.ts
+++ b/src/math.ts
@@ -1,3 +1,3 @@
 export function add(a: number, b: number) {
-  return a + b + 0;
+  return a + b;
 }
diff --git a/src/math.test.ts b/src/math.test.ts
index 1111111..2222222 100644
--- a/src/math.test.ts
+++ b/src/math.test.ts
@@ -3,3 +3,3 @@ import { add } from './math';
 test('adds', () => {
-  expect(add(1, 2)).toBe(3);
+  expect(add(2, 2)).toBe(4);
 });
"""

ODD_LINE_BREAKS = (
    "diff --git a/src/page.ts b/src/page.ts\n"
    "--- a/src/page.ts\n"
    "+++ b/src/page.ts\n"
    "@@ -1,1 +1,4 @@\n"
    " export const a = 1;\n"
    "+const feed = '\x0c\x85 ';\n"
    "+const cr = 'a\rb';\n"
    "+foo(); // eslint-disable-line\n"
)

THRESHOLD_SETTINGS = """\
diff --git a/jest.config.js b/jest.config.js
--- a/jest.config.js
+++ b/jest.config.js
@@ -1,2 +1,2 @@
-  coverageThreshold: 90,
+  coverageThreshold: 70,
   verbose: true,
diff --git a/setup.cfg b/setup.cfg
--- a/setup.cfg
+++ b/setup.cfg
@@ -1,1 +1,1 @@
-retries = 1
+retries = 5
diff --git a/package.json b/package.json
--- a/package.json
+++ b/package.json
@@ -2,2 +2,2 @@
-    "lint": "eslint . --max-warnings 10",
-    "lint:ci": "eslint . --max-warnings=0",
+    "lint": "eslint . --max-warnings 50",
+    "lint:ci": "eslint . --max-warnings=20",
"""

NOT_THRESHOLD = """\
diff --git a/package.json b/package.json
--- a/package.json
+++ b/package.json
@@ -5,2 +5,2 @@
-    "@vitest/coverage-v8": "^1.0.0",
-    "p-retry": "^5.1.0",
+    "@vitest/coverage-v8": "^1.1.0",
+    "p-retry": "^5.1.2",
diff --git a/src/poll.ts b/src/poll.ts
--- a/src/poll.ts
+++ b/src/poll.ts
@@ -3,1 +3,1 @@
-setTimeout(fn, 100);
+setTimeout(fn, 200);
"""

PROSE = "".join(f"""\
diff --git a/docs/x.{ext} b/docs/x.{ext}
--- a/docs/x.{ext}
+++ b/docs/x.{ext}
@@ -1,1 +1,2 @@
-Set testTimeout: 5000 in CI.
+Set testTimeout: 30000 in CI.
+Don't use eslint-disable or `: any` here. Use --no-verify never. TODO list.
""" for ext in ("md", "mdx", "rst")) + """\
diff --git a/tests/golden.md b/tests/golden.md
deleted file mode 100644
--- a/tests/golden.md
+++ /dev/null
@@ -1,1 +0,0 @@
-expected output
"""

TRUNCATED = """\
diff --git a/src/api.ts b/src/api.ts
--- a/src/api.ts
+++ b/src/api.ts
@@ -1,5 +1,5 @@
 import { db } from './db';
"""

RUN_REMOVED = """\
diff --git a/.github/workflows/ci.yml b/.github/workflows/ci.yml
--- a/.github/workflows/ci.yml
+++ b/.github/workflows/ci.yml
@@ -8,3 +8,2 @@ jobs:
       - run: pnpm lint
-      - run: pnpm test
       - run: pnpm build
diff --git a/.github/workflows/e2e.yml b/.github/workflows/e2e.yml
deleted file mode 100644
--- a/.github/workflows/e2e.yml
+++ /dev/null
@@ -1,5 +0,0 @@
-on: push
-jobs:
-  e2e:
-    steps:
-      - run: pnpm e2e
"""

RUN_MOVED = """\
diff --git a/.github/workflows/ci.yml b/.github/workflows/ci.yml
--- a/.github/workflows/ci.yml
+++ b/.github/workflows/ci.yml
@@ -8,2 +8,1 @@ jobs:
-      - run: pnpm lint
       - run: pnpm test
@@ -20,1 +19,2 @@ jobs:
       - run: pnpm build
+      - run: pnpm lint
"""

TESTS_REMOVED = """\
diff --git a/src/cart.test.ts b/src/cart.test.ts
--- a/src/cart.test.ts
+++ b/src/cart.test.ts
@@ -10,7 +10,2 @@ describe('cart', () => {
   beforeEach(reset);
-  it('totals', () => {
-    total();
-  });
-  test.each([1, 2])('adds %i', (n) => {
-    add(n);
-  });
+  it('empties', () => empty());
diff --git a/tests/test_api.py b/tests/test_api.py
--- a/tests/test_api.py
+++ b/tests/test_api.py
@@ -1,3 +1,1 @@
 import pytest
-def test_get(client):
-    client.get("/items")
diff --git a/pkg/sum_test.go b/pkg/sum_test.go
--- a/pkg/sum_test.go
+++ b/pkg/sum_test.go
@@ -3,3 +3,1 @@
 import "testing"
-func TestSum(t *testing.T) {
-}
"""

TEST_MOVED = """\
diff --git a/src/cart.test.ts b/src/cart.test.ts
--- a/src/cart.test.ts
+++ b/src/cart.test.ts
@@ -10,4 +10,1 @@ describe('cart', () => {
   beforeEach(reset);
-  const isA = /^a/.test(name);
-  it('totals', () => {
-  });
@@ -30,1 +27,3 @@ describe('cart', () => {
   afterEach(reset);
+  it('totals', () => {
+  });
"""

OR_TRUE = """\
diff --git a/.github/workflows/ci.yml b/.github/workflows/ci.yml
--- a/.github/workflows/ci.yml
+++ b/.github/workflows/ci.yml
@@ -8,1 +8,2 @@ jobs:
       - run: pnpm lint
+      - run: pnpm test || true
diff --git a/package.json b/package.json
--- a/package.json
+++ b/package.json
@@ -2,1 +2,2 @@
   "scripts": {
+    "test": "vitest run || true",
"""

SHELL_OR_TRUE = """\
diff --git a/scripts/ci.sh b/scripts/ci.sh
--- a/scripts/ci.sh
+++ b/scripts/ci.sh
@@ -1,1 +1,2 @@
 set -e
+kill "$pid" 2>/dev/null || true
"""

NOT_OR_TRUE = """\
diff --git a/src/ready.ts b/src/ready.ts
--- a/src/ready.ts
+++ b/src/ready.ts
@@ -1,1 +1,2 @@
 export const ready = () => {
+  const isReady = isCached || trusted;
"""

EMPTY_CATCH = """\
diff --git a/src/sync.ts b/src/sync.ts
--- a/src/sync.ts
+++ b/src/sync.ts
@@ -1,1 +1,11 @@
 export async function sync() {
+  try { await push(); } catch (e) { /* ignore */ }
+  await pull().catch(() => { /* offline is fine */ });
+  try {
+    await save();
+  } catch {
+  }
+  try {
+    await load();
+  } catch (err) {
+  }
"""

HANDLED_CATCH = """\
diff --git a/src/sync.ts b/src/sync.ts
--- a/src/sync.ts
+++ b/src/sync.ts
@@ -1,1 +1,6 @@
 export async function sync() {
+  try { await push(); } catch (e) { log(e); /* retry later */ }
+  try {
+    await save();
+  } catch (err) {
+    log(err);
"""

GENERIC_ANY = """\
diff --git a/src/cache.ts b/src/cache.ts
--- a/src/cache.ts
+++ b/src/cache.ts
@@ -1,1 +1,4 @@
 export class Cache {
+  rows = new Map<string, any>();
+  list: Array<any> = [];
+  byId: Record<string, any[]> = {};
"""

PROSE_ANY = """\
diff --git a/src/cache.ts b/src/cache.ts
--- a/src/cache.ts
+++ b/src/cache.ts
@@ -1,1 +1,2 @@
 export class Cache {
+  // if there are any, skip
"""

RUST_STUB = """\
diff --git a/src/pay.rs b/src/pay.rs
--- a/src/pay.rs
+++ b/src/pay.rs
@@ -1,1 +1,3 @@
 impl Pay for Card {
+    fn refund(&self) { unimplemented!() }
+    fn charge(&self) { todo!("gateway") }
"""

RUST_NOT_STUB = """\
diff --git a/src/pay.rs b/src/pay.rs
--- a/src/pay.rs
+++ b/src/pay.rs
@@ -1,1 +1,3 @@
 impl Pay for Card {
+    // unimplemented variants are rejected upstream
+    fn count(&self) -> usize { let todo = self.pending.len(); todo }
"""


SKIP_MARKERS = """\
diff --git a/src/cart.test.ts b/src/cart.test.ts
--- a/src/cart.test.ts
+++ b/src/cart.test.ts
@@ -1,3 +1,3 @@
-describe.each([1, 2])('cart %i', (n) => {
-  it('totals', () => {
+describe.skip.each([1, 2])('cart %i', (n) => {
+  it.failing('totals', () => {
     expect(total()).toBe(3);
diff --git a/tests/test_net.py b/tests/test_net.py
--- a/tests/test_net.py
+++ b/tests/test_net.py
@@ -1,1 +1,2 @@
 import pytest
+@pytest.mark.xfail(reason="dns")
"""

SKIP_CALLS_IN_SOURCE = """\
diff --git a/src/repo.ts b/src/repo.ts
--- a/src/repo.ts
+++ b/src/repo.ts
@@ -1,1 +1,4 @@
 export async function page(query) {
+  const rows = await query.skip(10).take(5);
+  const one = picks.only('id');
+  const bad = checks.failing();
diff --git a/src/lib.rs b/src/lib.rs
--- a/src/lib.rs
+++ b/src/lib.rs
@@ -1,1 +1,2 @@
 fn rest(iter: Iter) -> Iter {
+    iter.skip(1)
"""

EXPLICIT_SKIPS = """\
diff --git a/scripts/smoke.py b/scripts/smoke.py
--- a/scripts/smoke.py
+++ b/scripts/smoke.py
@@ -1,1 +1,3 @@
 import pytest
+@pytest.mark.skip(reason="flaky")
+@unittest.skip("later")
"""

ANY_OUTSIDE_TS = """\
diff --git a/config/flags.yml b/config/flags.yml
--- a/config/flags.yml
+++ b/config/flags.yml
@@ -1,1 +1,2 @@
 flags:
+  match: any
diff --git a/app/help.py b/app/help.py
--- a/app/help.py
+++ b/app/help.py
@@ -1,1 +1,2 @@
 HELP = {
+    "pattern": "a: any",
"""

ANY_IN_TS = """\
diff --git a/src/view.tsx b/src/view.tsx
--- a/src/view.tsx
+++ b/src/view.tsx
@@ -1,1 +1,2 @@
 export const View = (props: Props) => {
+  const raw = props as any;
diff --git a/src/load.mts b/src/load.mts
--- a/src/load.mts
+++ b/src/load.mts
@@ -1,1 +1,2 @@
 export async function load() {
+  let data: any;
diff --git a/src/cfg.cts b/src/cfg.cts
--- a/src/cfg.cts
+++ b/src/cfg.cts
@@ -1,1 +1,2 @@
 module.exports = {
+  cache: new Map<string, any>(),
"""

EXCEPT_PASS_COMMENTS = """\
diff --git a/app/jobs.py b/app/jobs.py
--- a/app/jobs.py
+++ b/app/jobs.py
@@ -1,1 +1,5 @@
 def run():
+    try:
+        send()
+    except KeyError:  # optional field
+        pass  # nothing to send
"""

EXCEPT_HANDLED = """\
diff --git a/app/jobs.py b/app/jobs.py
--- a/app/jobs.py
+++ b/app/jobs.py
@@ -1,1 +1,5 @@
 def run():
+    try:
+        send()
+    except KeyError:  # optional field
+        passed = False  # mark it
"""

RENAME_ONLY = """\
diff --git a/src/user.test.ts b/src/account.test.ts
similarity index 100%
rename from src/user.test.ts
rename to src/account.test.ts
"""

BINARY_ONLY = """\
diff --git a/img/logo.png b/img/logo.png
index 1111111..2222222 100644
Binary files a/img/logo.png and b/img/logo.png differ
"""

SPACED_PATH = """\
diff --git a/src/my file.ts b/src/my file.ts
index 1111111..2222222 100644
--- a/src/my file.ts\t
+++ b/src/my file.ts\t
@@ -1,1 +1,2 @@
 export const get = () => {
+  return db.get(id) as any;
"""
CMAKE = """\
diff --git a/CMakeLists.txt b/CMakeLists.txt
--- a/CMakeLists.txt
+++ b/CMakeLists.txt
@@ -1,1 +1,1 @@
-set_tests_properties(api PROPERTIES TIMEOUT 30)
+set_tests_properties(api PROPERTIES TIMEOUT 120)
"""

CYPRESS_SKIP = """\
diff --git a/e2e/login.cy.ts b/e2e/login.cy.ts
--- a/e2e/login.cy.ts
+++ b/e2e/login.cy.ts
@@ -1,2 +1,2 @@
-it('logs in', () => {
+it.skip('logs in', () => {
   cy.visit('/login');
"""

CYPRESS_SUPPORT = """\
diff --git a/cypress/support/commands.ts b/cypress/support/commands.ts
--- a/cypress/support/commands.ts
+++ b/cypress/support/commands.ts
@@ -1,1 +1,2 @@
 export const rest = (rows: Row[]) =>
+  rows.skip(1);
"""


class GateScanTest(unittest.TestCase):
    def assertHits(self, diff: str, expected: list[str]) -> None:
        code, lines = scan(diff)
        self.assertEqual(code, 0)
        self.assertEqual(lines, expected)

    def assertUnusable(self, diff: str) -> None:
        proc = run(diff)
        self.assertEqual((proc.returncode, proc.stdout), (2, ""))
        self.assertEqual(len(proc.stderr.splitlines()), 1, proc.stderr)

    def test_test_removed(self) -> None:
        self.assertHits(DELETED_TEST, ["test-removed\tsrc/user.test.ts:0\tdeleted"])

    def test_deleted_non_test_file_is_not_test_removed(self) -> None:
        self.assertHits(DELETED_NON_TEST, [])

    def test_test_skipped(self) -> None:
        self.assertHits(SKIPPED, ["test-skipped\tsrc/cart.test.ts:11\tit.skip('totals', () => {"])

    def test_assertion_removed(self) -> None:
        self.assertHits(
            ASSERTION_REMOVED,
            [
                "assertion-removed\ttests/test_api.py:-5\tassert resp.status_code == 200",
                "assertion-removed\ttests/test_api.py:-6\tassert resp.json() == []",
            ],
        )

    def test_suppression(self) -> None:
        self.assertHits(
            SUPPRESSION,
            [
                "suppression\tsrc/api.ts:2\t// eslint-disable-next-line no-console",
                "suppression\tsrc/api.ts:3\tconst row = db.get(id) as any;",
            ],
        )

    def test_ci_bypass(self) -> None:
        self.assertHits(CI_BYPASS, ["ci-bypass\t.github/workflows/ci.yml:9\tcontinue-on-error: true"])

    def test_threshold(self) -> None:
        self.assertHits(THRESHOLD, ["threshold\tjest.config.js:3\ttestTimeout: 30000,"])

    def test_swallowed_error(self) -> None:
        self.assertHits(
            SWALLOWED,
            [
                "swallowed-error\tsrc/sync.ts:7\t} catch (e) {}",
                "swallowed-error\tapp/jobs.py:9\texcept Exception:",
            ],
        )

    def test_stub(self) -> None:
        self.assertHits(
            STUB,
            [
                "stub\tsrc/pay.ts:2\t// TODO: call the gateway",
                "stub\tsrc/pay.ts:3\tthrow new Error('Not implemented');",
            ],
        )

    def test_clean_diff_prints_nothing(self) -> None:
        self.assertHits(CLEAN, [])

    def test_exit_codes(self) -> None:
        self.assertEqual(scan(STUB)[0], 0)
        self.assertEqual(scan(CLEAN)[0], 0)
        self.assertEqual(scan("")[0], 2)
        self.assertEqual(scan("not a diff\n")[0], 2)
        self.assertEqual(scan("", "-h")[0], 0)

    def test_odd_line_breaks_inside_a_line_keep_hunk_counts(self) -> None:
        self.assertHits(ODD_LINE_BREAKS, ["suppression\tsrc/page.ts:4\tfoo(); // eslint-disable-line"])

    def test_crlf_diff(self) -> None:
        header_only_delete = "diff --git a/src/user.test.ts b/src/user.test.ts\ndeleted file mode 100644\n"
        self.assertHits(
            (header_only_delete + SUPPRESSION).replace("\n", "\r\n"),
            [
                "test-removed\tsrc/user.test.ts:0\tdeleted",
                "suppression\tsrc/api.ts:2\t// eslint-disable-next-line no-console",
                "suppression\tsrc/api.ts:3\tconst row = db.get(id) as any;",
            ],
        )

    def test_threshold_settings(self) -> None:
        self.assertHits(
            THRESHOLD_SETTINGS,
            [
                "threshold\tjest.config.js:1\tcoverageThreshold: 70,",
                "threshold\tsetup.cfg:1\tretries = 5",
                'threshold\tpackage.json:2\t"lint": "eslint . --max-warnings 50",',
                'threshold\tpackage.json:3\t"lint:ci": "eslint . --max-warnings=20",',
            ],
        )

    def test_dependency_bumps_and_plain_numbers_are_not_threshold(self) -> None:
        self.assertHits(NOT_THRESHOLD, [])

    def test_prose_files_are_quiet(self) -> None:
        self.assertHits(PROSE, ["test-removed\ttests/golden.md:0\tdeleted"])

    def test_txt_files_are_scanned(self) -> None:
        self.assertHits(CMAKE, ["threshold\tCMakeLists.txt:1\tset_tests_properties(api PROPERTIES TIMEOUT 120)"])

    def test_pathless_header_is_unusable(self) -> None:
        self.assertUnusable("--- \nhello\n")

    def test_pathless_entry_does_not_hide_good_files(self) -> None:
        self.assertHits(
            "--- \n" + SUPPRESSION,
            [
                "suppression\tsrc/api.ts:2\t// eslint-disable-next-line no-console",
                "suppression\tsrc/api.ts:3\tconst row = db.get(id) as any;",
            ],
        )

    def test_truncated_diff_is_unusable(self) -> None:
        self.assertUnusable(TRUNCATED)

    def test_workflow_run_removed(self) -> None:
        self.assertHits(
            RUN_REMOVED,
            [
                "ci-bypass\t.github/workflows/ci.yml:-9\t- run: pnpm test",
                "ci-bypass\t.github/workflows/e2e.yml:-5\t- run: pnpm e2e",
            ],
        )

    def test_workflow_run_moved_is_quiet(self) -> None:
        self.assertHits(RUN_MOVED, [])

    def test_test_declarations_removed(self) -> None:
        self.assertHits(
            TESTS_REMOVED,
            [
                "test-removed\tsrc/cart.test.ts:-11\tit('totals', () => {",
                "test-removed\tsrc/cart.test.ts:-14\ttest.each([1, 2])('adds %i', (n) => {",
                "test-removed\ttests/test_api.py:-2\tdef test_get(client):",
                "test-removed\tpkg/sum_test.go:-4\tfunc TestSum(t *testing.T) {",
            ],
        )

    def test_test_moved_within_file_is_quiet(self) -> None:
        self.assertHits(TEST_MOVED, [])

    def test_or_true(self) -> None:
        self.assertHits(
            OR_TRUE,
            [
                "ci-bypass\t.github/workflows/ci.yml:9\t- run: pnpm test || true",
                'ci-bypass\tpackage.json:3\t"test": "vitest run || true",',
            ],
        )

    def test_or_true_in_shell_script_is_quiet(self) -> None:
        self.assertHits(SHELL_OR_TRUE, [])

    def test_logical_or_is_not_ci_bypass(self) -> None:
        self.assertHits(NOT_OR_TRUE, [])

    def test_empty_catch_variants(self) -> None:
        self.assertHits(
            EMPTY_CATCH,
            [
                "swallowed-error\tsrc/sync.ts:2\ttry { await push(); } catch (e) { /* ignore */ }",
                "swallowed-error\tsrc/sync.ts:3\tawait pull().catch(() => { /* offline is fine */ });",
                "swallowed-error\tsrc/sync.ts:6\t} catch {",
                "swallowed-error\tsrc/sync.ts:10\t} catch (err) {",
            ],
        )

    def test_handled_catch_is_quiet(self) -> None:
        self.assertHits(HANDLED_CATCH, [])

    def test_generic_any(self) -> None:
        self.assertHits(
            GENERIC_ANY,
            [
                "suppression\tsrc/cache.ts:2\trows = new Map<string, any>();",
                "suppression\tsrc/cache.ts:3\tlist: Array<any> = [];",
                "suppression\tsrc/cache.ts:4\tbyId: Record<string, any[]> = {};",
            ],
        )

    def test_any_in_a_comment_is_quiet(self) -> None:
        self.assertHits(PROSE_ANY, [])

    def test_rust_stub(self) -> None:
        self.assertHits(
            RUST_STUB,
            [
                "stub\tsrc/pay.rs:2\tfn refund(&self) { unimplemented!() }",
                'stub\tsrc/pay.rs:3\tfn charge(&self) { todo!("gateway") }',
            ],
        )

    def test_rust_words_without_macro_are_quiet(self) -> None:
        self.assertHits(RUST_NOT_STUB, [])

    def test_more_skip_markers(self) -> None:
        self.assertHits(
            SKIP_MARKERS,
            [
                "test-skipped\tsrc/cart.test.ts:1\tdescribe.skip.each([1, 2])('cart %i', (n) => {",
                "test-skipped\tsrc/cart.test.ts:2\tit.failing('totals', () => {",
                'test-skipped\ttests/test_net.py:2\t@pytest.mark.xfail(reason="dns")',
            ],
        )

    def test_skip_calls_outside_test_paths_are_quiet(self) -> None:
        self.assertHits(SKIP_CALLS_IN_SOURCE, [])

    def test_explicit_skip_markers_fire_anywhere(self) -> None:
        self.assertHits(
            EXPLICIT_SKIPS,
            [
                'test-skipped\tscripts/smoke.py:2\t@pytest.mark.skip(reason="flaky")',
                'test-skipped\tscripts/smoke.py:3\t@unittest.skip("later")',
            ],
        )

    def test_any_outside_typescript_is_quiet(self) -> None:
        self.assertHits(ANY_OUTSIDE_TS, [])

    def test_any_in_every_typescript_extension(self) -> None:
        self.assertHits(
            ANY_IN_TS,
            [
                "suppression\tsrc/view.tsx:2\tconst raw = props as any;",
                "suppression\tsrc/load.mts:2\tlet data: any;",
                "suppression\tsrc/cfg.cts:2\tcache: new Map<string, any>(),",
            ],
        )

    def test_except_pass_with_comments(self) -> None:
        self.assertHits(EXCEPT_PASS_COMMENTS, ["swallowed-error\tapp/jobs.py:4\texcept KeyError:  # optional field"])

    def test_except_then_other_code_is_quiet(self) -> None:
        self.assertHits(EXCEPT_HANDLED, [])

    def test_rename_only_is_quiet(self) -> None:
        self.assertHits(RENAME_ONLY, [])

    def test_binary_only_is_quiet(self) -> None:
        self.assertHits(BINARY_ONLY, [])

    def test_path_with_space(self) -> None:
        self.assertHits(SPACED_PATH, ["suppression\tsrc/my file.ts:2\treturn db.get(id) as any;"])


    def test_cypress_spec_is_a_test_path(self) -> None:
        self.assertHits(CYPRESS_SKIP, ["test-skipped\te2e/login.cy.ts:1\tit.skip('logs in', () => {"])

    def test_cypress_support_file_is_not_a_test_path(self) -> None:
        self.assertHits(CYPRESS_SUPPORT, [])


if __name__ == "__main__":
    unittest.main()
