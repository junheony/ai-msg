/**
 * 연구소 frame, display only (BRIEF15): the gateway's pages wear the hub's ground, type, panels, tables and tabs, and
 * their developer wording (file names, service names, commands, raw ids) reads as plain Korean. Nothing is requested
 * and nothing on the gateway changes: the frame is same-origin, so one style element and a text pass do it all.
 */

/** The gateway's tokens (tokens.css) the hub has its own value for; everything else on its pages follows from these. */
export const LAB_TOKENS: [string, string][] = [
  ['--bg-0', '--bg'], ['--bg-1', '--bg-raised'], ['--bg-2', '--panel'], ['--bg-3', '--bubble'],
  ['--line', '--line'], ['--line-2', '--line-strong'], ['--tx-1', '--fg'], ['--tx-2', '--muted'], ['--tx-3', '--faint'],
  ['--acc', '--accent'], ['--acc-w', '--accent-soft'], ['--font', '--font'], ['--mono', '--font'], ['--code', '--mono'],
  ['--up', '--hub-ok'], ['--dn', '--hub-bad'], ['--warn', '--hub-warn'],
  ['--up-w', '--hub-ok-soft'], ['--dn-w', '--hub-bad-soft'], ['--warn-w', '--hub-warn-soft'],
  ['--hf', '--hub-font'], ['--fg-strong', '--fg-strong'],
];
export const LAB_SKIN_ID = 'msg-hub-skin';

/* Every rule is under `html:root` so it outranks the gateway's own MSG layer (msg.css, html.embed …) at every width.
   The column is the hub page's: 1176 px of content between --gut gutters (32 px, 16 px on a phone), so the tab row,
   the figures and the panels start and end where the hub's title band does. */
const R = 'html:root';
export const LAB_CSS = `
${R} body{background:var(--bg-0);color:var(--tx-1);font-family:var(--font);font-size:14px;font-variant-numeric:tabular-nums}
${R} a{color:var(--acc)}
${R} :focus-visible{box-shadow:0 0 0 2px var(--bg-0),0 0 0 4px var(--acc);border-radius:6px}
${R} .top{background:var(--bg-0);-webkit-backdrop-filter:none;backdrop-filter:none}
/* The gateway's top bar (a.brand 연구소·크바연 + nav.tabs 화면 + .bar-end 모의 전용) repeats the Trading room's own header
   and view row, which lists every one of its pages (tradingViews.ts); its page title (.head h1: 차트, 포지션 코치 …) is the
   current tab's name. Both leave the frame visually, the title staying for screen readers. Nothing is removed from the DOM:
   the gateway's own scripts (chrome.js) still find their elements, and a page opened outside the frame has no skin at all. */
${R} .top .bar{display:none}
${R} .head h1{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;border:0}
${R} .tape{max-width:1176px;margin:0 auto;padding:10px var(--gut,32px) 2px;box-sizing:content-box;gap:6px 22px;flex-wrap:wrap;min-height:0;background:none;border:0}
${R} .tape-i{height:auto;gap:6px;padding:0;border:0;border-radius:0;background:none;font-size:13px;color:var(--tx-3)}
${R} .tape-i b{font-family:var(--font);font-size:13px;font-weight:600;color:var(--tx-1)}
${R} .tape-i b.up{color:var(--up)}${R} .tape-i b.dn{color:var(--dn)}${R} .tape-i b.warn{color:var(--warn)}
${R} .page{max-width:1176px;margin:0 auto;padding:20px var(--gut,32px) 48px;box-sizing:content-box}
${R} .head{position:relative;margin:0 0 16px}
${R} .head h1{font-family:var(--hf,var(--font));font-size:23px;font-weight:600;letter-spacing:0;color:var(--fg-strong,var(--tx-1))}
${R} .head p{color:var(--tx-2);font-size:14px;line-height:1.6}
${R} :is(.stack,.cols){gap:16px}
${R} .panel{background:var(--bg-1);border:1px solid var(--line);border-radius:12px;overflow:hidden}
${R} .panel-h{min-height:48px;padding:8px 16px;border-bottom:1px solid var(--line)}
${R} .panel-h h2{font-size:15px;font-weight:600;color:var(--fg-strong,var(--tx-1))}
${R} .panel-h .meta{color:var(--tx-3);font-size:13px}
${R} .panel-b{padding:16px}
${R} .panel-n{color:var(--tx-3);font-size:13px}
${R} .kpis{gap:0;background:var(--bg-1);border:1px solid var(--line);border-radius:12px;overflow:hidden}
${R} .kpi{min-height:96px;margin:-1px 0 0 -1px;padding:14px 18px 12px;border:0;border-left:1px solid var(--line);border-top:1px solid var(--line);border-radius:0;background:none}
${R} .kpi .k{color:var(--tx-2);font-size:13px}
${R} .kpi .v{margin-top:8px;font-family:var(--hf,var(--font));font-size:28px;font-weight:500;line-height:1.1;letter-spacing:0;color:var(--fg-strong,var(--tx-1))}
${R} .kpi .v.sm{font-size:20px;line-height:1.3}
${R} .kpi .v.txt{font-family:var(--font);font-weight:600}
${R} .kpi .v.up{color:var(--up)}${R} .kpi .v.dn{color:var(--dn)}
${R} .kpi .d{color:var(--tx-3);font-size:12px;margin-top:6px}
${R} .tbl{font-size:13px}
${R} .tbl th{background:var(--bg-1);color:var(--tx-3);font-size:12px;font-weight:500;padding:10px 12px;border-bottom:1px solid var(--line)}
${R} .tbl td{padding:10px 12px;border-bottom:1px solid var(--line)}
${R} .tbl :is(th,td):first-child{padding-left:16px}${R} .tbl :is(th,td):last-child{padding-right:16px}
${R} .tbl tbody tr:hover td{background:var(--hover,rgba(255,255,255,.04))}
${R} .tbl :is(.pin,th.pin){background:var(--bg-1)}
${R} .tbl th[aria-sort]{color:var(--acc)}
${R} .b{height:22px;padding:0 8px;border-radius:6px;font-size:12px}
${R} .chip{height:24px;padding:0 8px;border-radius:6px;border-color:var(--line);background:none;color:var(--tx-2);font-size:12px}
${R} .btn{height:36px;padding:0 16px;border:1px solid transparent;border-radius:8px;background:var(--acc);color:var(--acc-ink);font-weight:600}
${R} .btn:hover{background:var(--acc);filter:brightness(1.08)}
${R} .btn.sub{background:none;color:var(--tx-1);border-color:var(--line-2)}
${R} .btn.sub:hover{background:var(--hover,rgba(255,255,255,.06));filter:none}
${R} .seg{gap:2px;padding:3px;border:1px solid var(--line);border-radius:8px;background:none}
${R} .seg button{height:28px;padding:0 10px;border:0!important;border-radius:6px}
${R} .seg button.on{background:var(--acc-w);color:var(--fg-strong,var(--tx-1))}
${R} .inp{height:36px;padding:0 12px;border-radius:8px;background:var(--bg-0);border-color:var(--line-2)}
${R} .notice{border-radius:8px}
${R} .meter,${R} .meter i{border-radius:3px}
${R} #tip{background:var(--bg-2);border:1px solid var(--line-2);border-radius:8px}
${R} .foot{border-top:1px solid var(--line);color:var(--tx-3);font-size:12px}
${R} .ef{--card:var(--bg-1);--line:var(--line);--ac:var(--acc)}
${R} .ef :is(.tab.on,.pill){background:var(--acc);color:var(--acc-ink);border-color:var(--acc)}
${R} .ef{--bg:var(--bg-0);--card:var(--bg-1);color:var(--tx-1)}
${R} .ef h1{font-family:var(--hf,var(--font));font-size:23px;font-weight:600;color:var(--fg-strong,var(--tx-1))}
${R} .ef :is(.sub,summary,.px,.rrow,.m,.rg,.ch-leg){color:var(--tx-3)}
${R} .ef .banner{background:var(--acc-w);border-color:color-mix(in srgb,var(--acc) 40%,transparent);color:var(--tx-1);border-radius:8px}
${R} .ef .tab{background:none;border-color:var(--line-2);color:var(--tx-2);border-radius:8px}
${R} .ef input:not([type=checkbox]){background:var(--bg-0);border-color:var(--line-2);color:var(--tx-1);border-radius:8px}
${R} .ef .pill{border-radius:8px}
${R} .ef .cfg{background:var(--bg-1);border-color:var(--line);color:var(--tx-3);border-radius:8px}
${R} .ef :is(.card,.chartbox){background:var(--bg-1);border-color:var(--line);border-radius:12px}
${R} .ef .card:hover{transform:none;border-color:var(--line-2)}
${R} .ef .card.sel{border-color:var(--acc);box-shadow:0 0 0 1px var(--acc)}
${R} .ef .ch-leg{border-top-color:var(--line)}
${R} .ef .ma-tg label{background:none;border-color:var(--line);color:var(--tx-2);border-radius:6px}
${R} .ef .ma-tg input{accent-color:var(--acc)}
${R} .ef .n{background:var(--bg-3);color:var(--tx-2)}
${R} .ef .b{border-radius:6px}
${R} .ef .gauge{background:var(--bg-3)}${R} .ef .gauge i{background:var(--acc)}
${R} .ef .rrow b{color:var(--acc)}
${R} .ef :is(.up,.L){color:var(--up)}${R} .ef :is(.dn,.S,.rrow b.neg){color:var(--dn)}
${R} .ef .L{background:var(--up-w)}${R} .ef .S{background:var(--dn-w)}${R} .ef .w{background:var(--warn-w);color:var(--warn)}
${R} .ef .edge{background:var(--warn-w);border-color:color-mix(in srgb,var(--warn) 40%,transparent);color:var(--tx-1);border-radius:8px}
${R} .ef .edge :is(summary,ul){color:var(--tx-2)}
${R} :is(pre,code){font-family:var(--code,monospace)}${R} dd.hash{overflow-wrap:anywhere}
@media (max-width:900px){${R} .cols.c21{grid-template-columns:minmax(0,1fr)}}
@media (max-width:640px){
  ${R} .tape{flex-wrap:nowrap;overflow-x:auto;padding-top:8px;gap:18px}
  ${R} .page{padding-top:16px}
  ${R} .kpis{grid-template-columns:1fr 1fr}
  ${R} .kpi{min-height:84px;padding:12px 14px 10px}
  ${R} .kpi .v{font-size:24px}
}`;

/**
 * Plain words for the gateway's developer wording, in order. Every rule is a fixed point (its output never matches a
 * rule again), so the pass can rerun on every refresh of the page without drifting. Numbers, names and hashes stay.
 */
const BOOK: Record<string, string> = { kpb: 'KPB 피벗 돌파', fcv: 'FCV VWMA 흐름' };
const KIND: Record<string, string> = { signal: '신호', exit: '청산', stop: '손절', tp: '목표 도달', day_root: '일일 지문', gap: '공백', rules: '규칙 동결', migration: '버전 이전', baseline: '기준선' };
const RULES: [RegExp, string | ((...m: string[]) => string)][] = [
  [/^ok \((\d+) records, head ([0-9a-f]+)(…?)\)$/, (_, n, h, e) => `이상 없음 · 기록 ${n}개 · 마지막 지문 ${h}${e}`],
  [/^head ([0-9a-f]{16,})$/gm, (_, h) => `마지막 지문 ${h}`],
  [/^호스트 이전 \S+에서 \S+로$/, '서버 이전'], [/^, 이전 head$/, ', 이전 마지막 지문'], [/^\(seq (\d+)\)$/, (_, n) => `(기록 #${n})`],
  [/호스트 이전 \S+에서 \S+로, 이전 head ([0-9a-f]+…?) \(seq (\d+)\)/g, (_, h, n) => `서버 이전, 이전 마지막 지문 ${h} (기록 #${n})`],
  [/\b(kpb|fcv)_(\d+[mhd])\b/g, (_, b, tf) => `${BOOK[b]} · ${tf}`],
  [/\bzoo3_([a-z0-9]+)_(\d+[mhd])\b/g, (_, n, tf) => `zoo3 · ${n} ${tf}`],
  [/ \(forward\)/g, ' (전진 검증)'],
  [/\(해시체인, sha256\)/g, '(해시체인)'],
  [/각 기록의 hash는 sha256\(seq, ts, prev, body\)로 만듭니다\./g, '각 기록의 지문은 번호, 시각, 바로 앞 기록의 지문, 내용을 합쳐 만듭니다.'],
  [/지문\(sha256\)/g, '지문'],
  [/원장 첫 기록\(rules\)/g, '원장 첫 기록'],
  [/ ?\(first price after record\)/g, ''],
  [/기준선\(baseline\)/g, '기준선'],
  [/\bgap 기록/g, '공백 기록'],
  [/ ?\(Merkle root\)/g, ''],
  [/요약 지문\(Merkle\)/g, '요약 지문'],
  [/OpenTimestamps로/g, '공개 타임스탬프 서비스에'],
  [/\(해시만 전송\)/g, '(지문만 보냄)'],
  [/\bOTS submitted\b/g, '타임스탬프 제출됨'],
  [/^OTS$/, '타임스탬프'], [/^submitted$/, '제출됨'], [/^confirmed$/, '확정됨'], [/^pending$/, '대기 중'],
  [/^root$/, '요약 지문'], [/^hash$/, '지문'],
  [/v4 페이퍼 엔진의/g, '모의 거래 엔진의'],
  [/^파일 검사 \(ledger\.jsonl\)$/, '파일 검사'],
  [/원장 파일\(JSONL\)/g, '원장 파일'],
  [/^원장 JSON$/, '원장 원본 보기'], [/^모의 체결 JSON$/, '모의 체결 원본 보기'], [/^자산 곡선 JSON$/, '자산 곡선 원본 보기'],
  [/^JSON 내보내기$/, '백업 파일 내보내기'],
  [/ ?\(localStorage\)/g, ''],
  [/\/lab\/api\/[a-z_/]+, /g, ''],
  [/ \(\/app, v5 로그인\)/g, ' (별도 로그인)'],
  [/^근거 요약 \(entry_score_v1\/REPORT\.md\)$/, '근거 요약 1'],
  [/^근거 요약 2 \(entry_score_v2\/REPORT\.md, 신규 20종목 OOS\)$/, '근거 요약 2 (신규 20종목, 만들 때 쓰지 않은 자료로 검증)'],
  [/ \(PAPER ONLY \/ research\)/g, ' (PAPER ONLY)'],
  [/^(\S+) 응답 200$/, (_, s) => `${s} 응답 정상`],
  [/^상태 ok$/, '상태 정상'],
  [/, 원문: .*$/, ''],
  [/^pump \+ OI surge \+ negative funding$/, '가격 급등, OI 급증, 펀딩 음수'],
  // P2 is OI 4h ≤ −15% on USD notional (oi_scanner.py OI_DROP_4H_PCT, sumOpenInterestValue), not "12h" (audit X6)
  [/^rebound watch$/, '반등 관찰 (OI 4h ≤ −15%, 달러 OI)'],
  [/^OI 4h ≤ (-?\d+(?:\.\d+)?)%$/, (_, v) => `OI 4h ≤ ${v.replace('-', '−')}% (달러 OI · 관찰만, 매매 신호 아님)`],
  [/^volatility signal only$/, '변동성 신호 (방향 없음)'],
];

export function plainLab(text: string): string {
  let out = text;
  for (const [re, to] of RULES) out = typeof to === 'string' ? out.replace(re, to) : out.replace(re, to);
  return out;
}

/** A tooltip that is only the ledger's raw kind (`day_root`) gets the kind's name instead. */
function plainTip(tip: string): string { return KIND[tip] ?? plainLab(tip); }

function plainPass(doc: Document): void {
  const body = doc.body;
  if (!body) return;
  const walk = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const p = n.parentElement;
    if (!p || p.closest('script,style,textarea')) continue;
    const t = n.nodeValue ?? '';
    const trimmed = t.trim();
    if (!trimmed || !/[A-Za-z]/.test(trimmed)) continue;
    const next = plainLab(trimmed);
    if (next !== trimmed) n.nodeValue = t.replace(trimmed, next);
  }
  for (const el of Array.from(body.querySelectorAll<HTMLElement>('[data-tip],[title],[aria-label]'))) {
    for (const a of ['data-tip', 'title', 'aria-label']) {
      const v = el.getAttribute(a);
      if (!v) continue;
      const next = a === 'data-tip' ? plainTip(v) : plainLab(v);
      if (next !== v) el.setAttribute(a, next);
    }
  }
  // the hub's title band already says 연구소; commands for a terminal are for the people running the server
  for (const h of Array.from(body.querySelectorAll<HTMLElement>('.head h1'))) if (h.textContent?.trim() === '연구소' && !h.hidden) h.hidden = true;
  for (const h of Array.from(body.querySelectorAll<HTMLElement>('.panel-h h2'))) {
    const panel = h.closest<HTMLElement>('.panel');
    if (panel && !panel.hidden && h.textContent?.trim() === '터미널에서 검사') panel.hidden = true;
  }
}

/** Runs the pass now and after every change the page's own scripts make (they render and refresh asynchronously). */
export function plainLabWords(doc: Document): () => void {
  const win = doc.defaultView;
  if (!doc.body || !win) return () => {};
  let queued = 0;
  const run = () => { queued = 0; plainPass(doc); };
  run();
  const obs = new win.MutationObserver(() => { if (!queued) queued = win.requestAnimationFrame(run); });
  obs.observe(doc.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-tip', 'title', 'aria-label'] });
  return () => { obs.disconnect(); if (queued) win.cancelAnimationFrame(queued); };
}

/** The hub's own heading face, for the frame's figures: its @font-face rules, with their files resolved to this origin. */
function hubFontFaces(): string {
  const out: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch { continue; }
    for (const r of Array.from(rules)) {
      if (!r.cssText.startsWith('@font-face') || !/Barlow/.test(r.cssText)) continue;
      const base = sheet.href ?? document.baseURI;
      out.push(r.cssText.replace(/url\((['"]?)([^'")]+)\1\)/g, (_, q, u) => `url(${q}${new URL(u, base).href}${q})`));
    }
  }
  return out.join('');
}

/** Puts the frame in the hub's colours, type and shapes; a reload of the frame brings the current theme. */
export function skinLab(doc: Document | null | undefined, from: Element = document.body): void {
  if (!doc?.head || doc.getElementById(LAB_SKIN_ID)) return;
  const css = getComputedStyle(from);
  const vars = LAB_TOKENS.map(([lab, hub]) => [lab, css.getPropertyValue(hub).trim()] as const).filter(([, v]) => v);
  if (!vars.length) return;
  const theme = document.documentElement.getAttribute('data-theme');
  const light = (theme ?? (matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark')) === 'light';
  const narrow = !!matchMedia?.('(max-width: 720px)').matches;
  const style = doc.createElement('style');
  style.id = LAB_SKIN_ID;
  style.textContent = `${hubFontFaces()}:root{color-scheme:${light ? 'light' : 'dark'};${vars.map(([k, v]) => `${k}:${v}`).join(';')};--acc-ink:${light ? '#fff' : css.getPropertyValue('--bg').trim()};--hover:${css.getPropertyValue('--hover').trim()};--gut:${narrow ? 16 : 32}px;--r-1:6px;--r-2:6px;--r-3:12px}${LAB_CSS}`;
  doc.head.appendChild(style);
}
