import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[2] / 'scripts' / 'msg-report-line'


def run(report_text):
    with tempfile.TemporaryDirectory() as d:
        report = Path(d) / 'REPORT.md'
        report.write_text(report_text, encoding='utf-8')
        out = subprocess.run([sys.executable, str(SCRIPT), 'process', str(report)], capture_output=True, text=True, check=True)
    return out.stdout.splitlines()


class ProcessLine(unittest.TestCase):
    def test_line_without_evidence_warns_once(self):
        lines = run('요약\n남긴 프로세스: 없음\nSTATUS: DONE\n')
        self.assertEqual(len([l for l in lines if l.startswith('경고:')]), 1)
        self.assertEqual(lines[-1], '경고 1건')

    def test_line_with_evidence_is_clean(self):
        self.assertEqual(run('남긴 프로세스: 없음 (evidence/ps-ss.txt)\n'), ['경고 0건'])

    def test_missing_line_warns(self):
        self.assertEqual(run('STATUS: DONE\n')[-1], '경고 1건')


if __name__ == '__main__':
    unittest.main()
