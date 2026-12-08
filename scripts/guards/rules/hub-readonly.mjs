// 허브는 읽기 전용(PAPER ONLY): 트레이딩 제어 버튼·쓰기 요청 금지. 오너 상시 규칙(wiki 00-start-here §2 "MSG hub is read-only: no trading control buttons").
// 모든 브리프·세션에서 되풀이되는 규칙이라 코드로 못 박는다 (현재 위반 0건이어야 한다).
import { isTestFile, matchLines, stripComments } from '../lib.mjs';

const UI_TRADING = /^src\/ui\/(?:hub\/(?:binance|lab|risk|entry|sr|pump|replay|research|vc)\/|hub\/(?:Trading|Quant|SrPaper|Updown|Stable|OpsMap|TradingLab)[^/]*$|hub\/(?:trading|quant|updown|sr|opsmap|stable)[^/]*\.(?:tsx?|css)$|nexus\/)/i;
const SERVER_TRADING = /^src\/server\/hub\/(?:trading|tradingRoom|lab|labEmbed|sr|cblabx|binance\w*|eventProposals|entry\w*|fusionRanking|proposals\/[^/]+|stock\w*|payback\w*|updown\w*|quant\w*)\.ts$/;
const WRITE_METHOD = /\bmethod\s*:\s*['"`](?:POST|PUT|PATCH|DELETE)['"`]/g;
const TRADE_WORD = /(?:실거래|라이브)\s*(?:시작|켜기|켜|전환|재개)|주문\s*(?:넣기|하기|취소)|(?:매수|매도)\s*하기|(?:전량|시장가)\s*(?:매도|청산)|긴급\s*청산|(?:킬|KILL)\s*해제|포지션\s*(?:닫기|청산하기)|\bgo[- ]?live\b|\bplace[- ]?order\b|\bcancel[- ]?order\b|\bclose[- ]?position\b|\bkill[- ]?switch\b/gi;
const FIX = '허브는 읽기 전용이다: 제어 버튼·POST/PUT/DELETE·장부/halt 쓰기를 넣지 마라. 보여 주기만(GET)하고 "PAPER ONLY"/"읽기 전용" 표시를 유지. 제어가 필요하면 오너 OK 후 QUANT 쪽 별도 경로.';

export default {
  id: 'hub-readonly',
  title: '트레이딩 허브 읽기 전용: 제어 버튼 · 쓰기 요청 · 장부 쓰기 금지',
  evidence: ['wiki 00-start-here §2 "MSG hub is read-only: no trading control buttons"', '매 브리프·세션 상시 규칙 (Ai-MSG 프로필 · 12/6 7aeecd4c PAPER ONLY 보존 테스트)'],
  ratchet: false,
  appliesTo: (p) => !isTestFile(p) && (UI_TRADING.test(p) && /\.(tsx?)$/.test(p) || SERVER_TRADING.test(p)),
  scan(path, raw) {
    const text = stripComments(raw, path);
    const out = [];
    for (const { line, m } of matchLines(text, WRITE_METHOD)) out.push({ line, found: `${m[0]} — 트레이딩 화면/프록시에서 쓰기 요청`, fix: FIX });
    if (path.startsWith('src/ui/')) {
      for (const { line, m } of matchLines(text, /from\s+['"][./]*(?:hub\/)?controls\/api['"]/g)) out.push({ line, found: `${m[0]} — 제어 API(POST) 가져옴`, fix: FIX });
      const lines = text.split('\n');
      for (const { line, m } of matchLines(text, TRADE_WORD)) {
        // 글자 자체가 버튼·라벨 안에 있을 때만 (상태 문구에 단어가 나오는 것은 괜찮다)
        const l = lines[line - 1] ?? '';
        const w = m[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*');
        if (new RegExp(`<(?:button|Btn|Button)\\b[^>]*>[^<]*${w}|\\b(?:aria-)?label\\s*[:=]\\s*\\{?\\s*['"\`][^'"\`]*${w}`, 'i').test(l)) out.push({ line, found: `"${m[0]}" 버튼/라벨 — 트레이딩 제어 문구`, fix: FIX });
      }
    } else {
      for (const { line, m } of matchLines(text, /(?:writeFile|appendFile|rename|unlink|rm|truncate)\w*\s*\([^)]*(?:ledger|anchors\.jsonl|halt\.json|\bKILL\b)/g)) out.push({ line, found: `${m[0].slice(0, 70)} — 장부/halt/KILL 쓰기`, fix: FIX });
    }
    return out;
  },
};
