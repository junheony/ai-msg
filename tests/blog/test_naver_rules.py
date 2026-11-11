import sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts/blog"))
from naver_rules import title_hook, question_headings, closing_opinion

POST = "# t\n## 한도는 얼마인가요?\n본문\n## 세금은 어떻게 붙나요?\n## 신고는 어디서?\n## 자주 묻는 질문\n한 줄 의견: 담배는 빼세요.\n출처: x\n"


class T(unittest.TestCase):
    def test_title(self):
        self.assertTrue(title_hook("싱가포르 면세한도 담배는 0개비, 주류 기준")[0])
        self.assertTrue(title_hook("태국 입국신고서 TDAC 무료, 도착 3일 전부터 제출")[0])
        self.assertFalse(title_hook("일본 면세 환급 방식 정리")[0])
        self.assertFalse(title_hook("꿀팁 모음 금지")[0])  # 숫자 없음

    def test_questions(self):
        ok, d = question_headings(POST)
        self.assertTrue(ok, d)
        self.assertFalse(question_headings("## 가\n## 나\n## 다\n## 라")[0])
        self.assertFalse(question_headings("## 가요?\n## 나요?")[0])  # 4개 미만

    def test_opinion(self):
        self.assertTrue(closing_opinion(POST)[0])
        self.assertFalse(closing_opinion("본문만\n출처: x")[0])
        self.assertFalse(closing_opinion("출처: x\n한 줄 의견: 늦음")[0])
        self.assertTrue(closing_opinion("저는 술은 하나만 사는 쪽을 권해요.\n출처: x")[0])


if __name__ == "__main__":
    unittest.main()
