// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { LAB_CSS, LAB_SKIN_ID, plainLab, plainLabWords, skinLab } from './labSkin';

describe('plainLab', () => {
  const cases: [string, string][] = [
    ['ok (81 records, head 3a792b181a0c7af2…)', '이상 없음 · 기록 81개 · 마지막 지문 3a792b181a0c7af2…'],
    ['head 3a792b181a0c7af2cdfa6e04a50f62f40f2f76028b3284461e1225e1785e7257', '마지막 지문 3a792b181a0c7af2cdfa6e04a50f62f40f2f76028b3284461e1225e1785e7257'],
    ['✓ 기록 3개 이상 없음\nhead 3a792b181a0c7af2cdfa', '✓ 기록 3개 이상 없음\n마지막 지문 3a792b181a0c7af2cdfa'],
    ['호스트 이전 box에서 max-linuxserver로, 이전 head c289d7ec022f1934… (seq 19)', '서버 이전, 이전 마지막 지문 c289d7ec022f1934… (기록 #19)'],
    ['호스트 이전 box에서 max-linuxserver로', '서버 이전'],
    ['(seq 19)', '(기록 #19)'],
    ['kpb_15m ETH 숏 @2,415.99', 'KPB 피벗 돌파 · 15m ETH 숏 @2,415.99'],
    ['zoo3_regimehold_1d', 'zoo3 · regimehold 1d'],
    ['zoo3 · volreg 4h (forward)', 'zoo3 · volreg 4h (전진 검증)'],
    ['2026-11-04, OTS submitted', '2026-11-04, 타임스탬프 제출됨'],
    ['파일 검사 (ledger.jsonl)', '파일 검사'],
    ['일일 요약 지문 (Merkle root)', '일일 요약 지문'],
    ['근거 요약 (entry_score_v1/REPORT.md)', '근거 요약 1'],
    ['Bybit 응답 200', 'Bybit 응답 정상'],
    ['상태 ok', '상태 정상'],
    ['반등 관찰, 원문: rebound watch', '반등 관찰'],
    ['rebound watch', '반등 관찰 (OI 4h ≤ −15%, 달러 OI)'],
    ['OI 4h ≤ -15%', 'OI 4h ≤ −15% (달러 OI · 관찰만, 매매 신호 아님)'],
    ['v4 페이퍼 엔진의 실시간 상태입니다.', '모의 거래 엔진의 실시간 상태입니다.'],
  ];
  it.each(cases)('%s', (from, to) => { expect(plainLab(from)).toBe(to); });
  it('is a fixed point: a second pass changes nothing', () => {
    for (const [, to] of cases) expect(plainLab(to)).toBe(to);
  });
  it('leaves no developer words in the gateway sentences it knows', () => {
    const s = plainLab('한 번 적으면 고칠 수 없게 줄줄이 묶은 기록(해시체인, sha256)입니다. 각 기록의 hash는 sha256(seq, ts, prev, body)로 만듭니다.');
    expect(s).not.toMatch(/sha256|hash|seq|prev|body/);
    const a = plainLab('매일 그날 기록의 요약 지문(Merkle root)을 OpenTimestamps로 남깁니다(해시만 전송).');
    expect(a).not.toMatch(/Merkle|OpenTimestamps/);
  });
});

describe('the frame', () => {
  const frameDoc = () => document.implementation.createHTMLDocument('lab');
  it('takes the hub tokens from <body>, where the themes put them, once', () => {
    document.body.style.setProperty('--bg', '#0a1130');
    document.body.style.setProperty('--accent', '#8f7dff');
    const doc = frameDoc();
    skinLab(doc);
    skinLab(doc);
    const els = doc.querySelectorAll(`#${LAB_SKIN_ID}`);
    expect(els).toHaveLength(1);
    expect(els[0]!.textContent).toContain('--bg-0:#0a1130');
    expect(els[0]!.textContent).toContain('--acc:#8f7dff');
    expect(LAB_CSS).toContain('.top .bar{display:none}');
  });
  it('rewrites the page text, its tooltips, and what its scripts add later; hides the terminal commands', async () => {
    const doc = document;
    doc.body.innerHTML = '<div class="head"><h1>연구소</h1></div><span data-tip="day_root">일일 지문</span><dd>ok (3 records, head abcdef0123456789…)</dd><section class="panel"><div class="panel-h"><h2>터미널에서 검사</h2></div><pre>python3 x.py</pre></section>';
    const stop = plainLabWords(doc);
    expect(doc.querySelector('dd')!.textContent).toBe('이상 없음 · 기록 3개 · 마지막 지문 abcdef0123456789…');
    expect(doc.querySelector('span')!.getAttribute('data-tip')).toBe('일일 지문');
    expect((doc.querySelector('.head h1') as HTMLElement).hidden).toBe(true);
    expect((doc.querySelector('.panel') as HTMLElement).hidden).toBe(true);
    const later = doc.createElement('td');
    later.textContent = 'fcv_4h LINK 숏';
    doc.body.appendChild(later);
    await new Promise((r) => setTimeout(r, 50));
    expect(later.textContent).toBe('FCV VWMA 흐름 · 4h LINK 숏');
    stop();
    doc.body.innerHTML = '';
  });
});
