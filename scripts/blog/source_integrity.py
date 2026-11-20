"""Source integrity check for the naver views package.

Fixed files (code) must match the baseline sha256 in inventory.json.
Dynamic files are auto-updated data, classified by EXACT path only; for them we
record whether the hash changed and whether the file still reads as JSON.
A hash change on a dynamic file is NOT proof of who wrote it, so no "live_writes"
claim is made here.
"""
import hashlib
import json
import sys
from pathlib import Path

DYNAMIC_JSON_PATHS = frozenset({"/home/max/.msg/blog/naver.json"})


def _sha_bytes(data):
    return hashlib.sha256(data).hexdigest()


def _contract_error(doc):
    """Minimal naver.json data contract: top-level dict, updated_at str, posts list of dicts with id."""
    if not isinstance(doc, dict):
        return f"top-level must be object, got {type(doc).__name__}"
    if not isinstance(doc.get("updated_at"), str) or not doc["updated_at"]:
        return "updated_at must be a non-empty string"
    posts = doc.get("posts")
    if not isinstance(posts, list):
        return "posts must be a list" if "posts" in doc else "missing key: posts"
    for i, post in enumerate(posts):
        if not isinstance(post, dict):
            return f"posts[{i}] must be object"
        pid = post.get("id")
        if isinstance(pid, bool) or not isinstance(pid, (str, int)) or pid == "":
            return f"posts[{i}].id must be a non-empty string or int"
    return None


def _check_dynamic(name, expected):
    entry = {"path": name, "baseline_sha256": expected}
    p = Path(name)
    if not p.is_file():
        entry.update(exists=False, changed=None, read_ok=False, error="missing")
        return entry, f"dynamic missing: {name}"
    try:
        data = p.read_bytes()  # single read: hash and parse the same bytes
    except OSError as e:
        entry.update(exists=True, changed=None, read_ok=False, error=f"read error: {e}")
        return entry, f"dynamic unreadable: {name}"
    actual = _sha_bytes(data)
    entry.update(exists=True, actual_sha256=actual, changed=actual != expected)
    try:
        err = _contract_error(json.loads(data.decode("utf-8")))
    except ValueError as e:  # includes JSONDecodeError and UnicodeDecodeError
        entry.update(read_ok=False, error=f"invalid json: {e}")
        return entry, f"dynamic unreadable: {name}"
    if err:
        entry.update(read_ok=False, error=f"contract: {err}")
        return entry, f"dynamic unreadable: {name}"
    entry["read_ok"] = True
    return entry, None


def _check_fixed(name, expected):
    entry = {"path": name, "expected_sha256": expected}
    p = Path(name)
    if not p.is_file():
        entry.update(exists=False, ok=False)
        return entry, f"fixed missing: {name}"
    try:
        actual = _sha_bytes(p.read_bytes())
    except OSError as e:
        entry.update(exists=True, ok=False, error=f"read error: {e}")
        return entry, f"fixed unreadable: {name}"
    entry.update(exists=True, actual_sha256=actual, ok=actual == expected)
    return entry, (None if actual == expected else f"fixed changed: {name}")


def _failed_result(message):
    return {"ok": False, "failures": [message], "fixed_checked": 0, "fixed_ok": 0,
            "dynamic_checked": 0, "dynamic_changed": 0, "fixed": [], "dynamic": [],
            "note": "inventory/manifest invalid; no file was checked"}


def _load_baseline(inventory_path):
    """Return (baseline dict, error message)."""
    try:
        inventory = json.loads(Path(inventory_path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        return None, f"manifest unreadable: {e}"
    if not isinstance(inventory, dict):
        return None, "manifest invalid: top-level must be object"
    baseline = inventory.get("source_sha256")
    if not isinstance(baseline, dict) or not baseline:
        return None, "manifest invalid: source_sha256 must be a non-empty object"
    for name, expected in baseline.items():
        if not isinstance(expected, str) or len(expected) != 64 or \
                any(c not in "0123456789abcdef" for c in expected):
            return None, f"manifest invalid: bad sha256 for {name}"
    return baseline, None


def check(inventory_path, dynamic_paths=DYNAMIC_JSON_PATHS):
    baseline, err = _load_baseline(inventory_path)
    if err:
        return _failed_result(err)
    fixed, dynamic, failures = [], [], []
    for name, expected in baseline.items():
        if name in dynamic_paths:  # exact string match only
            entry, fail = _check_dynamic(name, expected)
            dynamic.append(entry)
        else:
            entry, fail = _check_fixed(name, expected)
            fixed.append(entry)
        if fail:
            failures.append(fail)
    if not fixed:
        failures.append("manifest invalid: no fixed files to check")
    return {
        "ok": not failures,
        "failures": failures,
        "fixed_checked": len(fixed),
        "fixed_ok": sum(1 for e in fixed if e["ok"]),
        "dynamic_checked": len(dynamic),
        "dynamic_changed": sum(1 for e in dynamic if e.get("changed")),
        "fixed": fixed,
        "dynamic": dynamic,
        "note": "dynamic hash change is observed, not attributed; no write-source claim is made",
    }


def main(argv):
    inv, out = argv[1], argv[2]
    result = check(inv)
    Path(out).write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n")
    print(f"SOURCE_INTEGRITY ok={result['ok']} fixed={result['fixed_ok']}/{result['fixed_checked']} "
          f"dynamic_changed={result['dynamic_changed']}/{result['dynamic_checked']} "
          f"dynamic_read_ok={sum(1 for e in result['dynamic'] if e.get('read_ok'))}/{result['dynamic_checked']}")
    for f in result["failures"]:
        print("FAIL", f)
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
