import json, sys, tempfile, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts/blog"))
import sync_published as sp

POSTS = [{"id": "111", "title": "A 제목", "status": "PUBLISHED", "published_at": "2026-11-10T07:30:00+09:00",
          "url": "https://blog.naver.com/x/111", "views": 42, "views_collected_at": "2026-11-12T09:00:00+09:00"},
         {"id": "222", "title": "B 제목", "status": "PUBLISHED", "published_at": "2026-11-11T07:30:00+09:00", "url": "u2"}]


def run(meta, now, apply=True):
    d = Path(tempfile.mkdtemp()); (d / "meta.yaml").write_text(meta, encoding="utf-8")
    nj = d / "n.json"; nj.write_text(json.dumps({"posts": POSTS}))
    sp.main(["--naver-json", str(nj), "--now", now] + (["--apply"] if apply else []) + [str(d)])
    return (d / "meta.yaml").read_text(encoding="utf-8")


class T(unittest.TestCase):
    def test_fills_url_and_views_after_48h(self):
        out = run('title: A 제목\npublished_url: ""\n', "2026-11-12T10:00:00+09:00")
        self.assertIn('published_url: "https://blog.naver.com/x/111"', out)
        self.assertIn("views_48h: 42", out)

    def test_waits_before_48h(self):
        out = run('title: A 제목\npublished_url: ""\n', "2026-11-11T10:00:00+09:00")
        self.assertIn("views_48h: null", out)

    def test_no_views_stays_null_and_idempotent(self):
        out = run('title: B 제목\npublished_url: ""\n', "2026-11-20T00:00:00+09:00")
        self.assertIn("views_48h: null", out)
        self.assertEqual(out.count("performance:"), 1)
        again = run(out, "2026-11-20T00:00:00+09:00")
        self.assertEqual(again.count("performance:"), 1)

    def test_never_overwrites_and_dry_run(self):
        m = 'title: A 제목\npublished_url: "keep"\nperformance:\n  views_48h: 7\n  views_collected_at: null\n'
        self.assertIn("views_48h: 7", run(m, "2026-11-30T00:00:00+09:00"))
        self.assertEqual(run('title: A 제목\npublished_url: ""\n', "2026-11-30T00:00:00+09:00", apply=False), 'title: A 제목\npublished_url: ""\n')


if __name__ == "__main__":
    unittest.main()
