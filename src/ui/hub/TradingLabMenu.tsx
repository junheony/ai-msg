/**
 * 트레이딩 탭 줄의 「연구소 ▾」 — 연구소 하위 탭 여덟 개를 한 칸으로 접는다 (2026-11-16 P2-1). 링크는 그대로 해시 링크(#lab=차트 …)라
 * 예전 주소와 깊은 링크는 그대로 열린다. 목록은 가로 스크롤 줄에 잘리지 않게 화면 기준(fixed)으로 띄운다.
 */
import { useEffect, useRef, useState } from 'react';
import { HubIcon } from './HubIcons';
import { labHash, TRADING_LAB_TABS } from './tradingViews';

export function TradingLabMenu({ seg }: { seg: string | null }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const cur = TRADING_LAB_TABS.find((t) => t.seg === seg);
  const place = () => {
    const r = ref.current?.querySelector('summary')?.getBoundingClientRect();
    if (r) setPos({ top: Math.round(r.bottom + 4), left: Math.max(8, Math.min(Math.round(r.left), window.innerWidth - 188)) });
  };
  useEffect(() => {
    if (!open) return;
    const close = () => { if (ref.current) ref.current.open = false; setOpen(false); };
    const down = (e: Event) => { if (!ref.current?.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('pointerdown', down); document.addEventListener('keydown', key);
    window.addEventListener('resize', close); window.addEventListener('scroll', close, true);
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key); window.removeEventListener('resize', close); window.removeEventListener('scroll', close, true); };
  }, [open]);
  return (
    <details ref={ref} className="tr-lab-menu" onToggle={(e) => { const o = e.currentTarget.open; if (o) place(); setOpen(o); }} data-testid="tr-lab-menu">
      <summary className="sf-tab" aria-current={cur ? 'page' : undefined} title="연구소 — 차트 · 장부 · 검증 · 포지션 코치 …"><HubIcon name="flask" size={13} /> 연구소{cur ? ` · ${cur.label}` : ''}<span aria-hidden="true"> ▾</span></summary>
      <div className="tr-lab-panel" style={{ top: pos.top, left: pos.left }} onClick={() => { if (ref.current) ref.current.open = false; setOpen(false); }}>
        {TRADING_LAB_TABS.map((t) => <a key={t.seg} className="sf-tab" href={labHash(t.seg)} aria-current={seg === t.seg ? 'page' : undefined} data-view={t.seg} title={t.hint}>{t.label}</a>)}
      </div>
    </details>
  );
}
