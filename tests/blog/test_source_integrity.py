import contextlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts/blog"))
import source_integrity as si  # noqa: E402
import hashlib  # noqa: E402


real_check = si.check


def h(b):
    return hashlib.sha256(b).hexdigest()


GOOD = '{"updated_at":"t","posts":[{"id":"1"}]}'


class SourceIntegrityTest(unittest.TestCase):
    def setUp(self):
        self.td = tempfile.TemporaryDirectory()
        self.addCleanup(self.td.cleanup)
        self.d = Path(self.td.name)
        (self.d / "a.py").write_bytes(b"a=1\n")
        (self.d / "b.py").write_bytes(b"b=1\n")
        (self.d / "c.py").write_bytes(b"c=1\n")
        (self.d / "sub").mkdir()
        (self.d / "sub" / "naver.json").write_text('{"x":1}')
        self.dyn = self.d / "naver.json"
        self.dyn.write_text(GOOD)
        self.dyn_set = frozenset({str(self.dyn)})
        files = ["a.py", "b.py", "c.py"]
        self.sha = {str(self.d / f): h((self.d / f).read_bytes()) for f in files}
        self.sha[str(self.dyn)] = h(self.dyn.read_bytes())
        self.inv = self.d / "inventory.json"
        self._write_inv()

    def _write_inv(self, extra=None):
        sha = dict(self.sha, **(extra or {}))
        self.inv.write_text(json.dumps({"source_sha256": sha}))

    def run_check(self):
        return si.check(self.inv, self.dyn_set)

    def test_baseline_ok(self):
        r = self.run_check()
        self.assertTrue(r["ok"])
        self.assertEqual((r["fixed_ok"], r["dynamic_changed"]), (3, 0))

    def test_dynamic_update_passes_and_is_recorded(self):
        self.dyn.write_text(GOOD.replace('"t"', '"t2"'))
        r = self.run_check()
        self.assertTrue(r["ok"])
        self.assertEqual(r["dynamic_changed"], 1)
        self.assertTrue(r["dynamic"][0]["read_ok"])

    def test_fixed_code_tamper_fails(self):
        (self.d / "b.py").write_bytes(b"b=2\n")
        r = self.run_check()
        self.assertFalse(r["ok"])
        self.assertIn(f"fixed changed: {self.d / 'b.py'}", r["failures"])

    def test_fixed_code_missing_fails(self):
        (self.d / "c.py").unlink()
        r = self.run_check()
        self.assertFalse(r["ok"])
        self.assertIn(f"fixed missing: {self.d / 'c.py'}", r["failures"])

    def test_dynamic_missing_fails(self):
        self.dyn.unlink()
        r = self.run_check()
        self.assertFalse(r["ok"])
        self.assertIn(f"dynamic missing: {self.dyn}", r["failures"])

    def test_dynamic_corrupt_fails(self):
        self.dyn.write_text("{not json")
        r = self.run_check()
        self.assertFalse(r["ok"])
        self.assertIn(f"dynamic unreadable: {self.dyn}", r["failures"])

    def test_same_name_other_path_not_exempt(self):
        other = self.d / "sub" / "naver.json"
        self._write_inv({str(other): h(other.read_bytes())})
        other.write_text('{"x":2}')
        r = self.run_check()
        self.assertFalse(r["ok"])
        self.assertIn(f"fixed changed: {other}", r["failures"])

    def test_unknown_file_is_fixed(self):
        extra = self.d / "unknown.txt"
        extra.write_text("1")
        self._write_inv({str(extra): h(b"1")})
        extra.write_text("2")
        self.assertFalse(self.run_check()["ok"])

    def test_default_dynamic_set_is_exactly_one_path(self):
        self.assertEqual(si.DYNAMIC_JSON_PATHS, frozenset({"/home/max/.msg/blog/naver.json"}))

    def _assert_dynamic_rejected(self, content):
        if isinstance(content, bytes):
            self.dyn.write_bytes(content)
        else:
            self.dyn.write_text(content)
        r = self.run_check()
        self.assertFalse(r["ok"], content)
        self.assertIn(f"dynamic unreadable: {self.dyn}", r["failures"])
        self.assertFalse(r["dynamic"][0]["read_ok"])

    def test_dynamic_empty_or_vacuous_json_fails(self):
        for c in ("", b"", "{}", "null", "[]", "0", '"x"'):
            with self.subTest(c=c):
                self._assert_dynamic_rejected(c)

    def test_dynamic_missing_required_key_fails(self):
        self._assert_dynamic_rejected('{"updated_at":"t"}')
        self._assert_dynamic_rejected('{"posts":[]}')

    def test_dynamic_wrong_type_fails(self):
        for c in ('{"updated_at":"t","posts":{}}', '{"updated_at":"t","posts":"x"}',
                  '{"updated_at":1,"posts":[]}', '{"updated_at":"t","posts":[1]}',
                  '{"updated_at":"t","posts":[{}]}', '{"updated_at":"t","posts":[{"id":true}]}',
                  '{"updated_at":"t","posts":[{"id":null}]}'):
            with self.subTest(c=c):
                self._assert_dynamic_rejected(c)

    def test_dynamic_invalid_utf8_fails(self):
        self._assert_dynamic_rejected(b"\xff\xfe{")

    def test_dynamic_read_oserror_recorded(self):
        real = Path.read_bytes

        def fake(path):
            if str(path) == str(self.dyn):
                raise PermissionError("denied")
            return real(path)

        with mock.patch.object(Path, "read_bytes", fake):
            r = self.run_check()
        self.assertFalse(r["ok"])
        self.assertIn(f"dynamic unreadable: {self.dyn}", r["failures"])
        self.assertIn("read error", r["dynamic"][0]["error"])

    def test_dynamic_hash_and_parse_use_same_single_read(self):
        reads = []
        real = Path.read_bytes

        def counting(path):
            if str(path) == str(self.dyn):
                reads.append(1)
            return real(path)

        with mock.patch.object(Path, "read_bytes", counting):
            r = self.run_check()
        self.assertEqual(len(reads), 1)
        self.assertEqual(r["dynamic"][0]["actual_sha256"], h(self.dyn.read_bytes()))

    def _assert_manifest_rejected(self, content):
        self.inv.write_text(content)
        r = self.run_check()
        self.assertFalse(r["ok"], content)
        self.assertTrue(any(f.startswith("manifest") for f in r["failures"]), r["failures"])

    def test_manifest_vacuous_or_corrupt_fails(self):
        good = h(b"a")
        for c in ('{"source_sha256":{}}', "{}", '{"source_sha256":[]}', '{"source_sha256":null}',
                  '{"source_sha256":"x"}', "[]", "", "{bad",
                  json.dumps({"source_sha256": {str(self.d / "a.py"): 5}}),
                  json.dumps({"source_sha256": {str(self.d / "a.py"): "abc"}}),
                  json.dumps({"source_sha256": {str(self.dyn): good}})):  # no fixed files
            with self.subTest(c=c):
                self._assert_manifest_rejected(c)

    def test_manifest_missing_file_fails(self):
        self.inv.unlink()
        r = self.run_check()
        self.assertFalse(r["ok"])
        self.assertTrue(r["failures"][0].startswith("manifest unreadable"))

    def _run_main(self, out):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf), \
                mock.patch.object(si, "check", lambda inv: real_check(inv, self.dyn_set)):
            rc = si.main(["x", str(self.inv), str(out)])
        return rc, buf.getvalue()

    def test_main_writes_result_and_exit_code(self):
        out = self.d / "res.json"
        rc, text = self._run_main(out)
        self.assertEqual(rc, 0)
        self.assertTrue(json.loads(out.read_text())["ok"])
        self.assertIn("SOURCE_INTEGRITY ok=True", text)
        (self.d / "a.py").write_bytes(b"x")
        rc, text = self._run_main(out)
        self.assertEqual(rc, 1)
        self.assertFalse(json.loads(out.read_text())["ok"])
        self.assertIn("FAIL fixed changed", text)

    def test_main_corrupt_manifest_writes_failure_json_and_exit_1(self):
        out = self.d / "res.json"
        self.inv.write_text("{bad")
        rc, text = self._run_main(out)
        self.assertEqual(rc, 1)
        res = json.loads(out.read_text())
        self.assertFalse(res["ok"])
        self.assertTrue(res["failures"][0].startswith("manifest unreadable"))


if __name__ == "__main__":
    unittest.main()
