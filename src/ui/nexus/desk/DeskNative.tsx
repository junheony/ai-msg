/**
 * /desk 「책상」 — 원본 화면(app/desk/page.tsx) 그대로 + 맨 위 '정하실 일' 허브판(DeskDecisions).
 * 원본의 '결정 대기' 칸(질문·선택지 글·기다림 표 + '결정됨' 칩)은 눌리지 않아서(허브 안 NEXUS 는 읽기 전용) 가리고,
 * 같은 결정을 여기서 버튼으로 받는다. 자료는 원본과 같은 /api/obs/desk(읽기 전용 프록시).
 */
import { useEffect, useState } from 'react';
import DeskPage from '@nexus-dash/app/desk/page';
import { __nxFetch } from '../shims/fetch';
import { DeskDecisions } from './DeskDecisions';
import type { DeskDecision } from './deskChoices';

export default function DeskNative() {
  const [rows, setRows] = useState<DeskDecision[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => __nxFetch('/api/obs/desk', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`응답 ${r.status}`))))
      .then((j: { decisions?: DeskDecision[] }) => { if (live) { setRows(Array.isArray(j.decisions) ? j.decisions : []); setError(null); } })
      .catch((e: unknown) => { if (live) setError(e instanceof Error ? e.message : '읽기 실패'); });
    void load();
    const t = setInterval(() => { if (document.visibilityState !== 'hidden') void load(); }, 30_000);
    return () => { live = false; clearInterval(t); };
  }, []);
  return (
    <div className="nx-desk-native">
      <DeskDecisions rows={rows} error={error} />
      <DeskPage />
    </div>
  );
}
