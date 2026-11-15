/** QUANT 리포트: 탭 맨 위 카드(최신 항목) + 카드가 여는 `#report=<id>` 화면. 항목은 quant-reports/index.json 에서 온다. */
import { useEffect, useRef, useState } from 'react';
import { DOC_SCOPE, fitSvgText, prepareDoc } from './doc';
import { parseReportIndex, reportFileUrl, reportHash, REPORT_INDEX_URL, type QuantReportEntry } from './model';
import './quantReports.css';

async function getText(url: string): Promise<string> {
  const r = await fetch(url, { credentials: 'same-origin' });
  if (!r.ok) throw new Error(String(r.status));
  return r.text();
}

type Index = { state: 'loading' } | { state: 'ready'; reports: QuantReportEntry[] } | { state: 'failed' };

function useReportIndex(): Index {
  const [idx, setIdx] = useState<Index>({ state: 'loading' });
  useEffect(() => {
    let live = true;
    getText(REPORT_INDEX_URL).then((t) => { if (live) setIdx({ state: 'ready', reports: parseReportIndex(JSON.parse(t)) }); }).catch(() => { if (live) setIdx({ state: 'failed' }); });
    return () => { live = false; };
  }, []);
  return idx;
}

/** 탭 맨 위: 리포트마다 카드 하나 (제목 + 한 줄 결론). 리포트가 없거나 못 읽으면 아무것도 그리지 않는다. */
export function QuantReportCards() {
  const idx = useReportIndex();
  if (idx.state !== 'ready' || idx.reports.length === 0) return null;
  return (
    <section className="qrp-cards" aria-label="리포트" data-testid="quant-report-cards">
      {idx.reports.slice(0, 3).map((r) => (
        <a key={r.id} className="qrp-card" href={reportHash(r.id)} data-report={r.id}>
          <span className="qrp-card-k">리포트</span>
          <span className="qrp-card-t">{r.title}</span>
          {r.headline && <span className="qrp-card-h">{r.headline}</span>}
          <span className="qrp-card-go" aria-hidden="true">열어 보기 →</span>
        </a>
      ))}
    </section>
  );
}

/** 리포트 한 편을 MSG 틀 안에서 읽는 화면. */
export function QuantReportView({ id }: { id: string }) {
  const idx = useReportIndex();
  const entry = idx.state === 'ready' ? idx.reports.find((r) => r.id === id) : undefined;
  const host = useRef<HTMLDivElement>(null);
  const [fail, setFail] = useState(false);
  const [title, setTitle] = useState('');

  useEffect(() => {
    if (!entry) return;
    let live = true;
    let sheet: CSSStyleSheet | null = null;
    let ro: ResizeObserver | null = null;
    setFail(false);
    getText(reportFileUrl(entry)).then((html) => {
      const el = host.current;
      if (!live || !el) return;
      const doc = prepareDoc(html);
      // CSP 가 인라인 <style> 을 막는다(빈 <style> 의 sheet 도 null) → 만들어 쓰는 스타일시트로 규칙을 넣는다.
      sheet = new CSSStyleSheet();
      for (const rule of doc.rules) { try { sheet.insertRule(rule, sheet.cssRules.length); } catch { /* 못 읽는 규칙 하나는 건너뛴다 */ } }
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      const wrap = document.createElement('div');
      wrap.className = doc.mainClass;
      for (const n of doc.nodes) wrap.appendChild(document.importNode(n, true));
      wrap.querySelectorAll<HTMLElement>('[data-qrp-s]').forEach((n) => {
        for (const d of (doc.inline[Number(n.getAttribute('data-qrp-s'))] ?? '').split(';')) {
          const k = d.indexOf(':');
          if (k > 0) n.style.setProperty(d.slice(0, k).trim(), d.slice(k + 1).trim());
        }
        n.removeAttribute('data-qrp-s');
      });
      el.replaceChildren(wrap);
      fitSvgText(wrap);
      ro = new ResizeObserver(() => fitSvgText(wrap));
      ro.observe(el);
      setTitle(wrap.querySelector('h1')?.textContent ?? '');
    }).catch(() => { if (live) setFail(true); });
    return () => { live = false; ro?.disconnect(); if (sheet) document.adoptedStyleSheets = document.adoptedStyleSheets.filter((x) => x !== sheet); host.current?.replaceChildren(); };
  }, [entry]);

  return (
    <div className="qrp" data-testid="quant-report-view" data-report={id}>
      <a className="qrp-back" href="#">← QUANT 으로 돌아가기</a>
      {entry && <h2 className="qrp-title">{entry.title}</h2>}
      {idx.state === 'loading' && <p className="qrp-note" role="status">리포트를 불러오는 중…</p>}
      {(idx.state === 'failed' || (idx.state === 'ready' && !entry)) && <p className="qrp-note" role="alert">이 리포트를 찾지 못했어요. QUANT 로 돌아가서 다시 열어 주세요.</p>}
      {fail && <p className="qrp-note" role="alert">리포트를 불러오지 못했어요. 잠시 뒤 다시 열어 주세요.</p>}
      <div ref={host} className={DOC_SCOPE.slice(1)} aria-label={title || entry?.title} />
    </div>
  );
}
