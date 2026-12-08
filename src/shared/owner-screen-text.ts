/**
 * 오너 규칙 (2026-12-08): 화면에 개발자 문자열을 보이지 않는다. "그건 너나봐." 경로(/…/, ~/), 파일 확장자(.md .sh .ts .json …), snake_case·camelCase
 * 이름, 커밋 접두어("digest:", "docs:"), 보고 낱말(STATUS:, REPORT, BRIEF). 위키 탭의 목록·제목·빵부스러기·검색 결과·알약(pills)에 하나라도 있으면
 * 검사가 실패한다. 열어 본 문서의 본문(`[data-wiki-body]`)은 위키에 적힌 그대로라 검사하지 않는다.
 */
export interface DevStringHit { kind: string; text: string; line: string }

const EXT = 'md|sh|tsx|ts|mjs|cjs|jsx|js|jsonl|json|ya?ml|toml|py|log|csv|env|bak|txt|html|css';
const RULES: [string, RegExp][] = [
  // 물결표는 경로일 때만: "~/x", 낱말 앞의 "~/". "7~8배", "12/06 22:20~12/07" 같은 범위 표시는 경로가 아니다.
  ['경로', /~\/|(?:^|\s)~(?=[\w.])/],
  ['경로', /(?:^|[\s(\[「'"])\/[\w.@-]+(?:\/[\w.@-]+)*/],
  // 날짜·비율·단계("11/2,", "1/12회", "31/24시간")는 경로가 아니다: 빗금 앞뒤가 모두 숫자면 뺀다.
  ['경로', /(?:^|[\s(\[「'"])(?![\d.]+\/[\d.]+(?!\/[\w.-]*[A-Za-z]))[\w.-]+\/[\w.@-]+(?:\/[\w.@-]+)*/],
  ['파일 확장자', new RegExp(`\\.(?:${EXT})\\b`, 'i')],
  ['snake_case 이름', /\b[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+\b/],
  ['camelCase 이름', /\b[a-z]+(?:[A-Z][a-z0-9]*)+\b/],
  ['커밋 접두어', /(?:^|[\s(])(?:digest|docs|wiki|quant|quant-tuning-log|handoff|bots?|rules|tools|design|bbai|stable|research|goals|log|assign|feat|fix|chore|products|handover|ai-msg|creditscend|x-bot):\s/i],
  ['보고 낱말', /\bSTATUS:\s*\w+|\b(?:REPORT|BRIEF)\b/],
  // 영어 낱말을 하이픈으로 이은 이름("led-units", "jobs-fix-2", "trading-room")과 영어 항목 이름("source:", "owner words")
  ['하이픈 이름', /\b[a-z][a-z0-9]*(?:-[a-z0-9]+)+\b/],
  ['영어 항목 이름', /(?:^|\s)(?:source|owner words|answered)(?:\s*\/\s*log)?\s*[:：]/i],
  // 터미널 명령("git log", "ls ~")
  ['명령', /\b(?:git|ls|cd|cat|grep|rg|npm|npx|ssh|curl|systemctl|docker|tmux)\s+(?:-{1,2}[\w-]+|[a-z][\w:-]*|~)/],
];

/** Every developer string in one line (one hit per rule that matches). */
export function devStringsIn(line: string): DevStringHit[] {
  const out: DevStringHit[] = [];
  for (const [kind, re] of RULES) {
    const m = re.exec(line);
    if (m) out.push({ kind, text: m[0].trim(), line });
  }
  return out;
}

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);

/** The visible text lines under `root`, one per text node, leaving out the opened doc body and hidden elements. */
export function visibleLines(root: Element): string[] {
  const out: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      const t = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (t) out.push(t);
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    if (SKIP_TAGS.has(el.tagName) || el.hasAttribute('data-wiki-body') || el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return;
    for (const c of [...el.childNodes]) walk(c);
  };
  walk(root);
  // a placeholder, a tooltip and a label for screen readers are text the owner reads too
  for (const el of root.querySelectorAll('[placeholder], [title], [aria-label]')) {
    if (el.closest('[data-wiki-body]')) continue;
    for (const a of ['placeholder', 'title', 'aria-label']) { const v = el.getAttribute(a)?.trim(); if (v) out.push(v); }
  }
  return out;
}

export function scanVisible(root: Element): DevStringHit[] {
  return visibleLines(root).flatMap(devStringsIn);
}
