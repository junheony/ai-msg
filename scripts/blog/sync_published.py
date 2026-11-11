#!/usr/bin/env python3
"""발행 기록(published_url)과 48시간 성과 칸(performance)을 meta.yaml 에 자동으로 채운다.

입력은 수집기가 이미 만든 ~/.msg/blog/naver.json 뿐이다(네트워크·로그인·쿠키 없음, 발행 동작 없음).
기본은 미리보기(dry-run), --apply 를 줘야 meta.yaml 에 쓴다.
  1) published_url 이 비어 있고 제목이 발행 목록과 같으면 URL 을 채운다.
  2) performance 칸이 없으면 만든다: views(자동), likes·comments(사람이 적는 선택 칸, 비워 둬도 됨).
  3) 발행 48시간이 지났고 수집기에 조회수가 있으면 views_48h 를 한 번만 채운다(이미 있으면 건드리지 않는다).
사용: python3 sync_published.py [--apply] [--naver-json PATH] [--now ISO] <meta.yaml 또는 글 폴더>..."""
import argparse, json, re, sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
import yaml

KST = timezone(timedelta(hours=9))
BLOCK = "performance:\n  views_48h: null\n  views_collected_at: null\n  likes_48h: null      # 선택: 사람이 적음\n  comments_48h: null   # 선택: 사람이 적음\n"


def parse_time(s):
    if not s:
        return None
    try:
        t = datetime.fromisoformat(str(s))
    except ValueError:
        return None
    return t if t.tzinfo else t.replace(tzinfo=KST)  # 날짜만 있으면 그날 00:00 KST


def find_meta(paths):
    out = []
    for p in map(Path, paths):
        if p.is_dir():
            p = p / "meta.yaml"
        if p.exists():
            out.append(p)
    return out


def sync_one(meta_path, posts, now):
    text = meta_path.read_text(encoding="utf-8")
    meta = yaml.safe_load(text) or {}
    changes, new = [], text
    url = (meta.get("published_url") or "").strip()
    match = next((p for p in posts if url and str(p["id"]) in url), None)
    if not match:
        match = next((p for p in posts if p.get("status") == "PUBLISHED" and p.get("title") == meta.get("title")), None)
    if not match or match.get("status") != "PUBLISHED":
        return ["발행 목록에 없음(건너뜀)"], text
    if not url:
        new, n = re.subn(r'^published_url:.*$', f'published_url: "{match["url"]}"', new, count=1, flags=re.M)
        if n:
            changes.append(f"published_url ← {match['url']}")
    if "performance" not in meta:
        new = new.rstrip("\n") + "\n" + BLOCK
        changes.append("performance 칸 추가")
        meta["performance"] = {}
    perf = meta.get("performance") or {}
    pub_at = parse_time(match.get("published_at"))
    views = match.get("views")
    if perf.get("views_48h") is None and views is not None and pub_at and now - pub_at >= timedelta(hours=48):
        new, n = re.subn(r"^  views_48h:.*$", f"  views_48h: {int(views)}", new, count=1, flags=re.M)
        new = re.sub(r"^  views_collected_at:.*$", f'  views_collected_at: "{match.get("views_collected_at") or now.isoformat(timespec="seconds")}"', new, count=1, flags=re.M)
        if n:
            changes.append(f"views_48h ← {views}")
    elif perf.get("views_48h") is None:
        why = "수집기에 조회수 없음(로그인 필요)" if views is None else "발행 48시간 전"
        changes.append(f"views_48h 대기: {why}")
    return changes, new


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("targets", nargs="+")
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--naver-json", default=str(Path.home() / ".msg/blog/naver.json"))
    ap.add_argument("--now")
    a = ap.parse_args(argv)
    now = parse_time(a.now) if a.now else datetime.now(KST)
    posts = json.loads(Path(a.naver_json).read_text(encoding="utf-8")).get("posts", [])
    for mp in find_meta(a.targets):
        changes, new = sync_one(mp, posts, now)
        print(f"{mp.parent.name}: " + "; ".join(changes or ["변경 없음"]))
        if a.apply and new != mp.read_text(encoding="utf-8"):
            mp.write_text(new, encoding="utf-8")
    print("(미리보기: --apply 로 저장)" if not a.apply else "(저장함)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
