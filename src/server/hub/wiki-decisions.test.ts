import { describe, expect, it } from 'vitest';
import { parseOpenDecisions, parseSettled } from './wiki';

const OPEN = `updated: 2026-12-06, source: x

# Open owner decisions

| # | Decision | Area / bot |
|---|---|---|
| 1 | MSG sales model / license; release checklist | Ai-MSG |
| 6 | ver2 v6 design / v5 migration | Trading ROOM (ver2) |
| 7 | BBai Korean removal | Web3-BBai |
| 10 | phone push | Ai-MSG |
| 12 | Close old ai-msg PRs | Ai-MSG |
| 23 | MSG integration choice | 아티스트 |
| 40 | Something new with \`a_b\` and ~/x | tooling |

## Answered / log

- 2026-11-09 - #7 - BBai 한글 제거는 완료 → 닫힘.
- 2026-11-28 - #10 - 폰 푸시: 구현됨 → 닫힘.
- 2026-11-28 - #12 - 여전히 열림: GitHub 열린 PR 4건.
- 2026-12-06 - #23 - 아티스트 프로젝트 폐기 → 중단(오너 12/6).
`;

describe('parseOpenDecisions', () => {
  it('lists the table rows minus the ones the answer log closed or stopped, in Korean', () => {
    const r = parseOpenDecisions(OPEN);
    expect(r.map((d) => d.n)).toEqual([1, 6, 12, 40]);
    expect(r[0]).toEqual({ n: 1, text: 'MSG 판매 모델과 라이선스, 출시 체크리스트', area: 'Ai-MSG' });
  });
  it('a decision the log later says is still open stays open, and a new number keeps its words without developer strings', () => {
    const r = parseOpenDecisions(OPEN);
    expect(r.find((d) => d.n === 12)).toBeTruthy();
    const n40 = r.find((d) => d.n === 40)!;
    expect(n40.text).not.toMatch(/a_b|~/);
  });
  it('gives nothing for a page without a table', () => {
    expect(parseOpenDecisions('# nothing')).toEqual([]);
  });
});

describe('parseSettled', () => {
  it('reads the dated headings, newest first, without the decision number', () => {
    const r = parseSettled(`# 확정 결정\n\n### 2026-11-09 — #7 BBai 한글 제거는 완료로 닫힘\n- x\n\n### 2026-12-06 — #23 아티스트 프로젝트 중단\n\n### 2026-11-28 — #22 키보드 모델·표시는 완료로 닫힘\n`);
    expect(r).toEqual([
      { date: '2026-12-06', text: '아티스트 프로젝트 중단' },
      { date: '2026-11-28', text: '키보드 모델·표시는 완료로 닫힘' },
      { date: '2026-11-09', text: 'BBai 한글 제거는 완료로 닫힘' },
    ]);
  });
});
