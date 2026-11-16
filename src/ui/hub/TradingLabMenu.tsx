/**
 * 트레이딩 탭 줄의 「연구소 ▾」 — 연구소 하위 탭 여덟 개를 한 칸으로 접는다 (2026-11-16 P2-1). 링크는 그대로 해시 링크(#lab=차트 …)라
 * 예전 주소와 깊은 링크는 그대로 열린다. 목록은 가로 스크롤 줄에 잘리지 않게 화면 기준(fixed)으로 띄운다.
 */
import { useEffect, useRef, useState } from 'react';
import { HubIcon } from './HubIcons';
import { labHash, TRADING_LAB_TABS } from './tradingViews';

export function TradingLabMenu({ seg }: { seg: string | null }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const cur = TRADING_LAB_TABS.find((t) => t.seg === seg);
  const place = () => {
    const r = ref.current?.querySelector('summary')?.getBoundingClientRect();
    if (r) setPos({ top: Math.round(r.bottom + 4), left: Math.max(8, Math.min(Math.round(r.left), window.innerWidth - 188)) });
  };
  // 닫기 감시는 처음부터 걸어 두고 열려 있을 때만 움직인다 — 연 직후(toggle 이벤트 전)에 눌러도 닫힌다
  useEffect(() => {
    const close = (back?: boolean) => { const d = ref.current; if (!d?.open) return; d.open = false; if (back) d.querySelector('summary')?.focus(); };
    const down = (e: Event) => { if (!ref.current?.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(true); };
    const away = () => close();
    document.addEventListener('pointerdown', down); document.addEventListener('keydown', key, true);
    window.addEventListener('resize', away); window.addEventListener('scroll', away, true);
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key, true); window.removeEventListener('resize', away); window.removeEventListener('scroll', away, true); };
  }, []);
  return (
    <details ref={ref} className="tr-lab-menu" onToggle={(e) => { const o = e.currentTarget.open; if (o) place(); }} data-testid="tr-lab-menu">
      <summary className="sf-tab" aria-current={cur ? 'page' : undefined} title="연구소 — 차트 · 장부 · 검증 · 포지션 코치 …"><HubIcon name="flask" size={13} /> 연구소{cur ? ` · ${cur.label}` : ''}<span aria-hidden="true"> ▾</span></summary>
      <div className="tr-lab-panel" style={{ top: pos.top, left: pos.left }} onClick={() => { if (ref.current) ref.current.open = false; }}>
        {TRADING_LAB_TABS.map((t) => <a key={t.seg} className="sf-tab" href={labHash(t.seg)} aria-current={seg === t.seg ? 'page' : undefined} data-view={t.seg} title={t.hint}>{t.label}</a>)}
      </div>
    </details>
  );
}
