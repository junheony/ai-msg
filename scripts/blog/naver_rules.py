"""규칙 1~2 초안(~/jobs/20261111-task-6/REPORT.md §3)을 gate_lint.py --naver-style 경고 항목으로 만든 순수 함수.
WARN 전용: 값은 (ok, 설명). RESULT·종료 코드에는 영향 없음. 규칙은 '가설'이라 FAIL 로 올리지 않는다."""
import re

LOSS_WORDS = ["몰수", "벌금", "금지", "0개비", "못 받", "두 번", "놓치면", "폐기", "손해", "실수", "주의", "안 되는", "안되는", "넘으면"]
DEADLINE = re.compile(r"(도착|출국|입국|출발)?\s*\d+\s*(일|시간|주|개월)\s*(전|안|이내|까지)|\d+\s*일\s*전")
OPINION = re.compile(r"^(한 줄 의견\s*[:：]|저는 .*(권해요|권합니다|추천해요))", re.M)


def headings(text):
    return [l.lstrip("#").strip() for l in text.splitlines() if l.startswith("## ")]


def title_hook(title):
    """규칙 1: 제목에 숫자 1개 이상 + (손해 단어 또는 기한 표현)."""
    num = bool(re.search(r"\d", title))
    loss = [w for w in LOSS_WORDS if w in title]
    dl = bool(DEADLINE.search(title))
    ok = num and (bool(loss) or dl)
    return ok, f"숫자 {'있음' if num else '없음'}, 손해 {','.join(loss) or '없음'}, 기한 {'있음' if dl else '없음'}"


def question_headings(text):
    """규칙 2: 소제목 4~6개, 그중 질문형 2개 이상. '자주 묻는 질문' 같은 FAQ 제목은 질문형으로 세지 않는다."""
    hs = headings(text)
    q = [h for h in hs if h.rstrip().endswith("?") or re.search(r"(나요|까요|가요|인가요|할까요)\s*\??$", h)]
    ok = 4 <= len(hs) <= 6 and len(q) >= 2
    return ok, f"소제목 {len(hs)}개, 질문형 {len(q)}개"


def closing_opinion(text):
    """규칙 2: 본문에 '한 줄 의견:' 또는 '저는 ~ 권해요' 줄이 있고 출처·AI 고지보다 앞에 온다."""
    m = OPINION.search(text)
    if not m:
        return False, "마지막 의견 줄 없음"
    src = re.search(r"^출처", text, re.M)
    if src and m.start() > src.start():
        return False, "의견 줄이 출처 뒤에 있음"
    return True, "의견 줄 있음"
