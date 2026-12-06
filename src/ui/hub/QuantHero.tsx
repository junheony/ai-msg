import { useEffect, useRef, type ReactNode } from 'react';
import { ReloadIcon } from './HubIcons';
import { Ic } from './HudParts';
import './hud.css';
import { LiveInventory, LoopLine, type LiveSec } from './HubSections';

/**
 * QUANT 머리 (오너 2026-11-15 06:42 「quant 화면 개편」, 디자이너 목업 2026-11-16 적용): 실계좌 Han 을 한눈에 —
 * 첫 줄(실계좌 · 엔진 · 오른쪽 끝 시각 + 새로고침) → 주 목표 고리 + 결론 + 오늘 · 누적 큰 숫자 → 칩 한 줄(390 가로 스크롤).
 * 아래는 개편 전 설명(숫자를 두 번 쓰지 않는 규칙은 그대로):
 * 상태 한 줄(점 · 실계좌 · 엔진) → 결론 한 문장 → 오늘 · 누적 손익 큰 숫자(손익 색) → 거래대금 · 수수료 보조 한 줄 →
 * 현재 전략 · 보유 재고는 접힘. 같은 숫자를 결론과 숫자 칸에 두 번 쓰지 않는다(5억 하한은 결론에만).
 */
export const TODAY = '오늘 실제 손익';
export const CUM = '누적 손익';
export const FLOOR = '5억 하한 진행률';

/** + 는 이익(up), − 는 손실(down), 0 · 집계 중은 색 없음. */
export function pnlTone(value: string): 'up' | 'down' | '' {
  if (/^\+(?![$₩]?0(?:\.0+)?(?:원)?$)[$₩]?\d/.test(value)) return 'up';
  if (/^[−-][$₩]?\d/.test(value)) return 'down';
  return '';
}

/** 남은 시간을 쉬운 말로: 1일 16시간 · 5시간 · 40분. */
export function leftText(h: number): string {
  const d = Math.floor(h / 24), hh = Math.floor(h % 24), m = Math.floor((h % 1) * 60);
  if (d > 0) return hh ? `${d}일 ${hh}시간` : `${d}일`;
  return hh > 0 ? `${hh}시간` : `${Math.max(1, m)}분`;
}
/** 돈을 쉬운 말로: 957,967 → 96만 원 · 1.2억 원 · 8,000원. 필요액이라 만 원 아래는 올림. */
export function wonText(v: number): string {
  if (v >= 1e8) return `${(Math.round(v / 1e7) / 10).toLocaleString('ko-KR')}억 원`;
  if (v >= 1e4) return `${Math.ceil(v / 1e4).toLocaleString('ko-KR')}만 원`;
  return `${Math.ceil(v).toLocaleString('ko-KR')}원`;
}

/** 이번 주 5억 하한을 한 문장으로 (숫자는 서버의 실데이터). 진행률은 내림이라 99.6% 가 100% 로 보이지 않는다. */
export function floorSentence(f: NonNullable<LiveSec['floor']>): string {
  const pct = Math.floor(f.ratio * 100);
  if (f.ratio >= 1) return `이번 주 거래대금 목표 5억을 채웠어요. 지금 ${pct}%예요.`;
  if (f.hoursLeft <= 0 || f.perHour === null) return `이번 주 거래대금 목표를 못 채우고 마감됐어요. ${pct}%까지 왔어요.`;
  return `이번 주 거래대금 목표까지 ${pct}% 왔어요. 남은 ${leftText(f.hoursLeft)}, 시간당 ${wonText(f.perHour)} 필요해요.`;
}

/** 결론 한 문장: 멈춤 · 엔진 이상이 먼저, 정상이면 이번 주 5억 하한까지 얼마나 왔는지 말로. */
export function heroVerdict(s: LiveSec): string {
  const who = s.real ? '실계좌 Han' : '모의 Han';
  if (s.engine.tone !== 'ok') return `${who} 엔진 ${s.engine.state}${s.engine.reason ? ` — ${s.engine.reason}` : ''}`;
  if (s.floor) return `${s.real ? '' : '(모의) '}${floorSentence(s.floor)}`;
  const floor = s.nums.find((n) => n.label === FLOOR);
  if (!floor || floor.missing) return `${who} 정상 가동 중이에요.`;
  // 구버전 서버(구조값 없음): 예전 한 줄 그대로
  return `${who} 정상 가동 · 이번 주 5억 하한 ${floor.value} 채움${floor.sub ? ` — ${floor.sub}` : ''}`;
}

/** 고리가 % 를 보여 줄 때의 결론: % 는 고리에만 (같은 숫자 두 번 금지). 5억은 손익이 아니라 거래대금 목표라고 말로 밝힌다. */
export function ringSentence(f: NonNullable<LiveSec['floor']>): string {
  if (f.ratio >= 1) return '이번 주 거래대금 목표를 넘겼어요.';
  if (f.hoursLeft <= 0 || f.perHour === null) return '이번 주 거래대금 목표를 못 채우고 마감됐어요.';
  return `이번 주 거래대금 목표까지 남은 ${leftText(f.hoursLeft)}, 시간당 ${wonText(f.perHour)} 더 거래해야 해요.`;
}

/** 칩 값: 85,588,204원 → 8,559만원 · 814,121,511원 → 8.14억원. 1백만 원 미만 · 글자는 그대로. */
export function chipWon(v: string): string {
  const m = /^([+\u2212-]?)([\d,]+)원$/.exec(v);
  if (!m) return v;
  const n = Number(m[2]!.replace(/,/g, ''));
  if (n < 1e6) return v;
  return n >= 1e8 ? `${m[1]}${(Math.round(n / 1e6) / 100).toFixed(2)}억원` : `${m[1]}${Math.round(n / 1e4).toLocaleString('ko-KR')}만원`;
}
const CHIP_LABEL: Record<string, string> = { '이번 주 거래대금': '이번 주', '실제 부과 수수료': '수수료' };
/** 전략 칩 값: 엔진 문구의 첫 마디(「XRP 주력·BTC 유지」). 길면 칸에서 말줄임. */
export const strategyHead = (t: string): string => t.split(/[,.]\s/)[0]!.trim();

/** 주 목표 고리: 바깥 = 첫 바퀴, 안쪽 = 넘친 만큼(둘째 바퀴). 가운데 % 는 내림(99.6% 가 100% 로 보이지 않게).
 * 「거래대금 목표 5억」은 고리 안(지름 76px)에 한 줄로 안 들어가서, 고리 위 12px 「거래대금」 + 고리 안 「목표 5억」으로 나눈다. */
function GoalRing({ ratio }: { ratio: number }) {
  const r1 = 54, r2 = 42, c1 = 2 * Math.PI * r1, c2 = 2 * Math.PI * r2;
  const first = Math.max(0, Math.min(1, ratio)), over = Math.max(0, Math.min(1, ratio - 1));
  const pct = Math.floor(ratio * 100);
  return (
    <div className="qh-goal">
    <span className="qh-goal-l" aria-hidden="true">거래대금</span>
    <div className={`qh-ring${ratio >= 1 ? ' won' : ''}`} role="img" aria-label={`이번 주 거래대금 목표 5억 · ${pct}%${ratio >= 1 ? ' · 달성' : ''}`} data-testid="qh-ring">
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <circle cx="60" cy="60" r={r1} className="tr1" />
        <circle cx="60" cy="60" r={r1} className="v1" strokeDasharray={`${(first * c1).toFixed(1)} ${c1.toFixed(1)}`} />
        {ratio > 1 && <circle cx="60" cy="60" r={r2} className="tr2" />}
        {ratio > 1 && <circle cx="60" cy="60" r={r2} className="v2" strokeDasharray={`${(over * c2).toFixed(1)} ${c2.toFixed(1)}`} />}
      </svg>
      <div className="mid"><b className="num">{pct}%</b><span>목표 5억</span></div>
      {ratio >= 1 && <><div className="shine" aria-hidden="true" /><span className="medal" title="이번 주 달성"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" fill="currentColor" /></svg></span></>}
    </div>
    </div>
  );
}

/** 칩의 ⓘ: 누르면 칩 아래에 설명이 뜬다(불투명 바탕, 칩 줄을 밀지 않음). */
function ChipWhy({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  // 열린 설명은 바깥을 누르거나 Esc 로 닫힌다 (다른 칩의 ⓘ 를 열면 앞의 것은 닫힘).
  useEffect(() => {
    const close = (e: Event) => {
      const d = ref.current;
      if (!d?.open) return;
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !d.contains(e.target as Node)) d.open = false;
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
  }, []);
  return (
    <details ref={ref} className="hud-why qh-why">
      <summary aria-label={label} title={label}><Ic n="info" size={16} /></summary>
      <div className="qh-tip" role="note">{children}</div>
    </details>
  );
}

/** 「08:15」: 허브 자료를 읽은 시각(KST). */
export const stampOf = (iso: string | null | undefined): { hm: string; full: string } | null => {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return null;
  const k = new Date(t + 9 * 3600e3).toISOString();
  return { hm: k.slice(11, 16), full: `${k.slice(0, 10)} ${k.slice(11, 16)} 기준` };
};

export function QuantHero({ s, at, onRefresh, loading = false }: { s: LiveSec; /** 허브 자료 시각 (첫 줄 오른쪽 끝). */ at?: string | null; onRefresh?: () => void; loading?: boolean }) {
  const big = [TODAY, CUM].map((l) => s.nums.find((n) => n.label === l)).filter((n): n is LiveSec['nums'][number] => !!n);
  const rest = s.nums.filter((n) => n.label !== TODAY && n.label !== CUM && n.label !== FLOOR);
  const cumSub = s.nums.find((n) => n.label === CUM)?.sub ?? '';
  const inv = s.inventory;
  const ring = s.engine.tone === 'ok' && s.floor ? s.floor : null;
  const say = ring ? `${s.real ? '' : '(모의) '}${ringSentence(ring)}` : heroVerdict(s);
  const stamp = stampOf(at);
  const [resid, residWhy] = s.residual ? s.residual.text.replace(/^손익 맞춤 차이\s*/, '').split(/\s+—\s+/) : [];
  return (
    <section className={`qh${s.real ? ' real' : ' test'}${s.warn ? ' stale' : ''}`} data-testid="hub-lead" data-real={s.real ? 'true' : 'false'} aria-label="실계좌 Han">
      <div className="qh-top">
        <p className="qh-meta" data-testid="live-engine">
          <span data-testid="live-badge">{s.badge}</span>
          <span className={`qh-eng ${s.warn || s.engine.tone === 'bad' ? 'bad' : s.engine.tone}`} role="img" aria-label={`QUANT 엔진 ${s.engine.state}`}><i className="qh-dot" aria-hidden="true" />엔진 {s.engine.state}{s.engine.uptime !== '수집 전' && ` · ${s.engine.uptime}`}</span>
        </p>
        {(stamp || onRefresh) && (
          <span className="qh-stamp" data-testid="qh-stamp" title={stamp?.full}>
            {stamp && <time className="num" dateTime={at ?? undefined}>{stamp.hm}</time>}
            {onRefresh && <button type="button" className="qh-reload" onClick={onRefresh} disabled={loading} aria-label={loading ? '불러오는 중' : '지금 새로고침'}><ReloadIcon /></button>}
          </span>
        )}
      </div>
      <h2 className="qh-h">{say}</h2>
      {s.warn && <p className="qh-warn" role="alert">{s.warn}</p>}
      {(ring || big.length > 0) && (
        <div className={`qh-head${ring ? '' : ' no-ring'}`}>
          {ring && <GoalRing ratio={ring.ratio} />}
          {big.length > 0 && (
            <div className="qh-nums">
              {big.map((n) => (
                <div key={n.label} className={`qh-num${n.missing ? ' missing' : ''}`} data-label={n.label}>
                  <span className="qh-l">{n.label === TODAY ? '오늘 손익' : n.label}</span>
                  <b className={`qh-v ${n.missing ? '' : pnlTone(n.value)}`}>{n.value}</b>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="qh-chips-wrap">
        <div className="qh-chips" data-testid="hero-secondary">
          {rest.map((n) => (
            <span key={n.label} className={`qh-chip${n.missing ? ' missing' : ''}`} title={n.missing ? undefined : `${n.label} ${n.value}`}>
              <span className="k">{CHIP_LABEL[n.label] ?? n.label}</span><b className="v num">{n.missing ? n.value : chipWon(n.value)}</b>
            </span>
          ))}
          {s.residual && (
            <span className={`qh-chip qh-resid ${s.residual.tone}`} data-testid="live-residual" title={s.residual.text}>
              <span className="k">맞춤 차이</span><b className="v num">{resid}</b>
              {residWhy && <ChipWhy label="맞춤 차이 설명">{residWhy}</ChipWhy>}
            </span>
          )}
          <span className="qh-chip qh-chip-strat" data-testid="live-strategy">
            <span className="k">전략</span><b className="v">{strategyHead(s.strategy.text)}</b>
            <ChipWhy label="전략 설명">
              <span className="qh-strat">{s.strategy.text}{s.strategy.basis && <span className="qh-basis"> · {s.strategy.basis}</span>}</span>
              <LoopLine loop={s.loop} />
            </ChipWhy>
          </span>
          {inv && (
            <span className="qh-chip" data-testid="hero-inventory">
              <span className="k">재고</span><b className="v num">{inv.total.hold}원</b><span className="s num">기준 {inv.total.diff}</span>
              <ChipWhy label="재고 설명">
                {cumSub && <span className="qh-cum" data-testid="qh-cum-sub">누적 손익 = {cumSub}</span>}
                <LiveInventory s={s} />
              </ChipWhy>
            </span>
          )}
        </div>
      </div>
    </section>
  );
}

/** The owner's three accounts have one large figure each; collection uses a quieter horizontal strip. */
export function QuantStatusCards({ s, collection = false }: { s: Extract<import('../../shared/hub-types').HubSection, { kind: 'cards' }>; collection?: boolean }) {
  return (
    <section className={`qo-status${collection ? ' qo-collection' : ''}`} data-testid={collection ? 'quant-collection' : 'quant-accounts'} aria-label={s.title}>
      <div className="qo-heading"><h2>{s.title}</h2>{!collection && <span>읽기 전용</span>}</div>
      {s.note && <p className="qo-caption">{s.note}</p>}
      <div className="qo-status-list">
        {s.items.map((card) => {
          const [main, ...rest] = card.rows;
          // Historical trial totals stay folded even when the current trial is unavailable.
          const secondary = rest.filter((row) => row.label !== '지난 시험 손익').slice(0, collection ? 3 : 2);
          const details = rest.filter((row) => !secondary.includes(row));
          return <article className="qo-account" key={card.title} aria-label={card.title}>
            <div className="qo-account-head"><h3>{card.title}</h3><span className={`qo-state ${card.badgeTone ?? ''}`}><i aria-hidden="true" />{card.badge || '확인 불가'}</span></div>
            {card.sub && <p className="qo-account-mode">{card.sub}</p>}
            {main && <dl className="qo-main"><dt>{main.label}</dt><dd className={`${pnlTone(main.value)}${main.value === '확인 불가' ? ' missing' : ''}`}>{main.value}</dd></dl>}
            <dl className="qo-secondary">{secondary.map((row) => <div key={row.label}><dt>{row.label}</dt><dd>{row.value}</dd></div>)}</dl>
            {(details.length > 0 || card.note || card.detail) && <details className="qo-account-details"><summary>자세히</summary><dl className="qo-secondary">{details.map((row) => <div key={row.label}><dt>{row.label}</dt><dd>{row.value}</dd></div>)}</dl>{card.note && <p>{card.note}</p>}{card.detail && <p>{card.detail}</p>}</details>}
          </article>;
        })}
      </div>
    </section>
  );
}

/** Results retain their measurement period; missing readings are plain text. */
export function QuantTiles({ s }: { s: Extract<import('../../shared/hub-types').HubSection, { kind: 'kvgrid' }> }) {
  return <section className="qo-results" aria-label={s.title} data-testid="quant-result-tiles">
    <div className="qo-heading"><h2>{s.title}</h2></div>
    {s.note && <p className="qo-caption">{s.note}</p>}
    <dl className="qo-tiles">{s.rows.map((row, i) => {
      const period = row.sub?.startsWith('구간 ') ? row.sub : '';
      const note = (row.desc || (period ? '' : row.sub) || '').split(/\r?\n/, 1)[0]!.trim();
      const missing = !row.value || ['읽기 실패', '확인 불가', '—'].includes(row.value);
      return <div className="qo-tile" key={`${row.label}#${i}`}>
        <dt>{row.label}</dt><dd className={`qo-tile-value ${missing ? 'missing' : pnlTone(row.value)}`}>{row.value || '확인 불가'}</dd>
        {period && <dd className="qo-tile-period">{period}</dd>}
        {note && <dd className="qo-tile-note" title={note}>{note}</dd>}
      </div>;
    })}</dl>
  </section>;
}
