/* 허브판 /opwallets (오너 2026-11-11 01:57 "화면쪽 가독성이 안좋다"). 원본 components/obs/screens/opwallets.tsx 를 옮겨 와
   지갑 표만 바꿨다 — 열 10개 → 6개(종목 · 지갑 · 확신 · 보유 · 점수 · 최근), 역할 칩 + '확신' 칸 → 한국어 칩 하나(확인/추정/미확인),
   긴 라벨은 짧은 이름 먼저 + 흐린 둘째 줄, 주소·복사·형제·접촉·지문·풀행·사건은 줄을 누르면 펼쳐지는 상세로. 위 숫자 칸·출처 막대는 원본 그대로.
   nexus-native.vite.ts OVERRIDES 가 원본 대신 이 파일을 연다(/opwallets · /drive 탭 둘 다). */
import { Fragment, useMemo, useState } from "react";
import "@nexus-dash/components/obs/obs.css";
import "@nexus-dash/components/obs/v3/wallet.css";
import "@nexus-dash/components/obs/v3/polish.css";
import "@nexus-dash/components/obs/a/wallets.css";
import { Age, Head, Tabs, Waiting, num, useFeedAt as useFeedAtAny, Tb } from "@nexus-dash/components/obs/kit";
import { LaneVerdict as LaneVerdictUI, useSort as useSortAny } from "@nexus-dash/components/obs/ui";
import { Grid, Kpi, Panel } from "@nexus-dash/components/obs/term";
import { TIER_KO, VENUE_KO } from "@nexus-dash/components/obs/ko";
import { Ev } from "../HomeHero";
import { walletEvidence, walletName, pct1 } from "./opwallets";
import "./opwallets.css";

/* 대시보드 모듈은 허브 tsc 에서 any(dash.d.ts) — 피드·정렬 훅만 타입을 다시 입힌다. */
const useFeedAt = useFeedAtAny as <T>(url: string, ms: number) => { data: T | null; err: string | null; age: number | null; tries: number };
const useSort = useSortAny as <T>(rows: T[], keys: Record<string, (r: T) => unknown>, init: { k: string; dir: "asc" | "desc" }) => { rows: T[]; th: any };

/**
 * /opwallets — ★라벨 지갑 보드★ (2026-08-27 신설)
 *
 * ★왜 생겼나★ Max: "라벨링 된 지갑 전부 어디서 볼 수 있지? 대시보드?"
 *   답은 **없었다**. `/wallets` 는 이름만 비슷하고 다른 장부(engine smart-money 711개)를
 *   본다. 운전주체 지문으로 라벨한 227개는 desk_watchlist.json → 감시기로만 흐르고
 *   화면이 없었다. ★기록만 하고 소비자가 없으면 조용한 실패다★
 *
 * ★이 화면이 답하는 질문★ "우리가 아는 운전 지갑이 지금 무엇을 하고 있나."
 *   (09-15 점검) 풀행(DEX 행) 판정 문자열은 7일 원장에 0건이다 — 원천이 생기기 전까지 풀행 칸은 NA 다.
 *   특히 Max 가 지목한 것: **DEX 풀로 보내기 시작하면 그게 엑싯 시작이다.**
 *   그래서 정렬 1순위가 등급이 아니라 ★풀행★ 이다 — 가만히 있는 A등급보다
 *   지금 파는 C등급이 급하다.
 */

type Row = {
  addr: string; source: string; hygiene?: string | null;
  token?: string | null; tokens: string[]; chain?: string | null;
  role: string; grade: string; label: string;
  score?: number | null; patterns?: string[]; tags?: string[];
  sharePct?: number | null; siblings: string[];
  links: { peer: string; role: string; label: string; qty: number; dir: string; share: number }[];
  nMoves: number; nPool?: number | null; lastMoveTs?: number | null; lastMove?: string | null;
};
type Feed = { ok: boolean; ts: number; rows: Row[]; counts: any; errors: string[];
  coverage: { n: number; syms: string[]; t0: number | null; t1: number | null;
    n_rail_excluded?: number | null; n_pool_src?: number | null; n_keywallet_excluded?: number | null;
    n_keywallet_used?: number | null; n_addr?: number | null; capped?: boolean } | null };
/* ★출처 구분★ (09-15 점검) desk_watchlist role 로 가른다. 운전주체 = operator_suspect·treasury·team·loan·dwf_* */
const SOURCES = ["운전주체", "KOL", "코호트", "아비봇", "거래소·인프라", "장부"];

const ROLE_KO: Record<string, string> = {
  operator_suspect: "운전 의심", treasury: "트레저리", team: "팀", kol: "KOL",
  /* 옛 'DWF Labs · Loan'·DWF 계보 라벨 — label_hygiene 에서 같은 계열이 Gate Deposit 로 드러났다. 확인 전까지 미확인 */
  loan: "미확인(라벨 위생 대상)", dwf_linked: "미확인(라벨 위생 대상)", dwf_labs: "미확인(라벨 위생 대상)",
  cohort: "코호트(BSC 고래매수)", arb_bot: "아비봇(재고 운반)", cex_infra: "거래소 인프라",
  infra_obj: "컨트랙트·볼트", rail_hub: "레일 허브", cex_deposit_collector: "거래소 입금 집결지",
  cex_hot_wallet: "거래소 핫월렛", book: "스마트머니 장부(명부)",
  fund_mm: "펀드·MM(하이퍼리퀴드, 제3자 주장)", listing_sniper: "상장 스나이퍼",
};
/* KOL 태그 — 운전 지문과 어휘가 다르다. 이 사람들은 던지는 쪽이 아니라 사는 쪽이다. */
const KOL_TAG_KO: Record<string, string> = {
  ddari: "따리", deposit_slot: "입금 슬롯", personal: "개인지갑", otc: "OTC",
  teacher: "선생", korean_pro: "한국 고수", stable_farming: "스테이블 파밍",
  buyer: "매수", dump: "덤핑", fresh: "신규", insider: "인사이더",
  bithumb: "빗썸", upbit: "업비트", gate: "게이트", binance: "바이낸스",
};
const TAG_KO: Record<string, string> = {
  unused_ammo: "미사용 탄약", relay_single_dst: "집결 릴레이", roundtrip: "왕복 릴레이",
  relay: "릴레이", vanity_cluster: "바니티 형제", test_ping: "테스트 핑",
  genesis: "제네시스", cex_funded: "CEX 원천", block_mover: "덩어리 이동",
  funnel: "깔때기", distributor: "분배기", eip7702_delegated: "7702 위임",
  watch_sell: "", cex_linked: "",
};
/* 라벨러가 매긴 등급 문자 — 그대로 내보내면 읽는 사람에게는 글자 하나일 뿐이다. */
/* /api/obs/opwallets 의 grade 는 proven·observed·inferred 다(A/B/C/D 아님) */
const GRADE_KO: Record<string, string> = { ...TIER_KO, book: "장부 등재(등급 없음)" };
const GRADE_WHY = "우리 지문 라벨러가 매긴 확신도 — 값이 아니라 '얼마나 확실히 운전 지갑인가'다";

/* 강한 지문만 칩으로. 나머지는 title 에. 다 보여주면 아무것도 안 보여준 것이다. */
const STRONG = ["unused_ammo", "roundtrip", "genesis", "vanity_cluster", "relay_single_dst",
  "test_ping", "cex_funded", "funnel", "distributor", "eip7702_delegated"];

function explorer(chain: string | null | undefined, addr: string): string {
  return chain === "bsc" ? `https://bscscan.com/address/${addr}`
    : `https://etherscan.io/address/${addr}`;
}
function ago(ts: number | null | undefined): string {
  if (!ts) return "모름";
  const s = Date.now() / 1000 - ts;
  if (s < 90) return `${Math.round(s)}초 전`;
  if (s < 5400) return `${Math.round(s / 60)}분 전`;
  if (s < 172800) return `${(s / 3600).toFixed(1)}시간 전`;
  return `${(s / 86400).toFixed(1)}일 전`;
}


/** ★레인 성적표 한 줄★ 자료는 하루 한 번 갱신이라 10분에 한 번만 읽는다. */
function LaneNote({ k }: { k: string }) {
  /* ★이 줄은 이제 공용 부품이 그린다★ (2026-09-21 디자인계 통합)
     같은 한 줄을 화면 20개가 각자 짜고 있었다 — 이름도 넷(LaneNote·LaneLine·
     LaneVerdict·Links)이고 색도 말투도 조금씩 달랐다. 알맹이는
     components/obs/ui 로 올렸다. ★부수 효과★ 공용 부품은 `?keys=` 로
     필요한 줄만 받는다 — 전에는 화면마다 레인 49개(47KB)를 통째로 떴다.
     겉이름을 남긴 이유: 이 화면의 호출부를 안 건드리려고. */
  return <LaneVerdictUI keys={[k]} />;
}

export default function OpWalletsNative() {
  const { data, err, age, tries } = useFeedAt<Feed>("/api/obs/opwallets", 60_000);
  const [tok, setTok0] = useState<string>("전체");
  const [only, setOnly0] = useState<string>("전체");
  const setOnly = (v: string) => { setOnly0(v); setCap(30); };
  /* ★출처를 가른다★ 운전주체는 '무엇을 던지나', KOL 은 '무엇을 사나'. 질문이 달라
     같은 표에 두되 눈으로는 갈려야 한다. */
  const [src, setSrc0] = useState<string>("전체");
  const setTok = (v: string) => { setTok0(v); setCap(30); };
  const setSrc = (v: string) => { setSrc0(v); setCap(30); };

  const tokens = useMemo(() => {
    const c = (data?.counts?.byToken || {}) as Record<string, number>;
    return Object.entries(c).sort((a, b) => b[1] - a[1]);
  }, [data]);

  const filtered = useMemo(() => {
    let r = data?.rows ?? [];
    if (src === "위생 대상") r = r.filter((x) => !!x.hygiene);
    else if (src !== "전체") r = r.filter((x) => x.source === src);
    if (tok !== "전체") r = r.filter((x) => (x.tokens || []).includes(tok) || x.token === tok);
    if (only === "탄약") r = r.filter((x) => x.tags?.includes("unused_ammo"));
    else if (only === "릴레이") r = r.filter((x) => x.tags?.includes("relay"));
    else if (only === "형제") r = r.filter((x) => (x.siblings?.length ?? 0) > 0);
    else if (only === "움직임") r = r.filter((x) => x.nMoves > 0);
    return r;
  }, [data, tok, only, src]);

  /* ★정렬되는 머리★ (2026-10-01 A) 기본은 서버 순서(풀행 → 사건 순) — 'srv' 는 꺼낼 값이 없어 그대로 둔다.
     머리를 누르면 그 칸으로. 모름(null)은 늘 맨 뒤. */
  const { rows, th } = useSort<Row>(filtered, {
    tok: (r) => (r.source === "KOL" || r.source === "장부" ? null : r.token ?? null),
    addr: (r) => r.addr,
    role: (r) => r.source,
    grade: (r) => r.grade,
    share: (r) => (r.sharePct == null ? null : r.sharePct),
    score: (r) => (r.score == null ? null : r.score),
    mv: (r) => (r.nMoves > 0 ? r.nMoves : null),
    pool: (r) => (r.nPool == null ? null : r.nPool),
    last: (r) => r.lastMoveTs ?? null,
  }, { k: "srv", dir: "desc" });

  /* ★기본 30줄 + 더 보기★ (2026-09-23 v4) 300줄을 한 번에 깔면 첫 화면이 문단 벽이었다.
     30줄로 시작해 50줄씩 늘리고, 전부 보기도 남긴다 — 걸러 낸 행은 하나도 없다(필터·더 보기로 다 닿는다). */
  const [cap, setCap] = useState(30);
  /* 줄을 누르면 펼치는 상세(한 번에 한 줄). */
  const [open, setOpen] = useState<string | null>(null);
  const shown = rows.slice(0, cap);
  /* ★지금 보이는 줄이 전부 빈 열은 접고 머리 칩 하나로★ (10-04) 장부·KOL·코호트 줄은 보유·점수를 안 매긴다 —
     '안 매김' 이 열 가득 반복되던 것. 출처를 운전주체로 거르면 열이 다시 선다. */
  const noShare = shown.every((r) => r.sharePct == null);
  const noScore = shown.every((r) => r.score == null);
  const noPool = shown.every((r) => r.nPool == null);
  const hiddenCols = [noShare && "보유", noScore && "점수", noPool && "풀행"].filter(Boolean) as string[];

  const c = data?.counts;
  /* 사건 원장이 실제로 덮는 범위. 여기 밖은 "조용함"이 아니라 "못 봤다"이다. */
  const cov = data?.coverage;
  const covDays = cov && cov.t0 && cov.t1 ? (cov.t1 - cov.t0) / 86400 : null;
  const poolSrc = c ? c.poolSource !== false : false;
  const patAgeDays = c?.patternsMtime ? (Date.now() / 1000 - c.patternsMtime) / 86400 : null;
  /* ★출처 몫★ 누구인지 — 여섯 갈래. 운전주체만 색, 나머지는 회색 계열(정상은 조용히). */
  const SRC_T: Record<string, string> = { "운전주체": "down", "KOL": "warn", "코호트": "info", "아비봇": "", "거래소·인프라": "", "장부": "" };
  const srcN = SOURCES.map((v) => ({ v, n: (data?.rows || []).filter((x: Row) => x.source === v).length }));
  const srcTot = srcN.reduce((a, b) => a + b.n, 0);
  const scoreMax = Math.max(1, ...(data?.rows || []).map((r) => r.score ?? 0));
  const covWhy = cov
    ? `사건 기록 ${cov.n}건 · ${covDays !== null ? covDays.toFixed(1) : "?"}일치 · `
      + `종목 ${cov.syms.join("/") || "없음"} — 이 범위 밖은 관측되지 않았다`
    : "사건 기록을 못 읽었다";

  return (
    <div className="obs aw">
      <Tabs on="/opwallets" />
      <Head
        name="운전 지갑" kicker="OP WALLETS"
        question={<><b>라벨한 운전 지갑이 지금 무엇을 하고 있나</b> — 7일 사건 기록에 이름이 찍힌 것부터. DEX 행(풀행) 판정은 원천이 없어 미측정이다. 라벨 ≠ 소유 확인.</>}
        age={<Age sec={age} warn={90} bad={300} />}
      />

      <Grid>
        <div className="aw-lane"><LaneNote k="wallet_move" /></div>

        {data && data.errors.length > 0 && (
          <div className="aw-lane"><div className="obs-fail"><b>일부 못 읽음</b> {data.errors.join(" · ")}</div></div>
        )}
        {!data && <div className="aw-lane"><Waiting what="라벨 지갑(/api/obs/opwallets)" tries={tries} err={err} /></div>}

        {data && c && (
          <>
            {/* ★초점 하나★ 움직인 지갑(44) — 나머지는 28. 뜻 풀이는 title 로. */}
            <Panel span={8} title="지금" count={num(c.total)} age={age}
              chip={<span className="chip neu" title="라벨은 소유 확인이 아니다">라벨 ≠ 소유</span>}>
              <div className="aw-kpis" style={{ ["--n" as string]: 5 } as React.CSSProperties}>
                <div className="a-kpi focal" title="최근 7일 안에 온체인 사건에 이름이 찍힌 지갑">
                  <span className="a-lbl">움직인 지갑 · 7일</span>
                  <span className={`a-kv num l${c.moving > 0 ? " warn" : " zero"}`}>{num(c.moving)}<span className="of"> / {num(c.total)}</span></span>
                </div>
                <Kpi k="풀행(DEX 행)" v={poolSrc ? num(c.pool) : "NA"} tone="zero"
                  title={poolSrc ? "DEX 풀로 보낸 라벨 지갑(가설: 엑싯 시작 — 측정된 적 없음)" : "7일 사건 기록에 풀행 판정 문자열이 0건 — 원천 없음, 0 이 아니라 NA"} />
                <Kpi k="움직인 KOL" v={<>{num(c.kolMoving)}<span className="of"> / {num(c.kol)}</span></>} tone={c.kolMoving > 0 ? "warn" : "zero"}
                  title="한국 KOL·따리 고수 지갑 — 스마트머니 장부에서 '선생'·'한국 고수'로 라벨된 것" />
                <Kpi k="미사용 탄약" v={num(c.ammo)} title="유출 0 — 아직 안 던진 물량" />
                <Kpi k="릴레이 · 바니티" v={<>{num(c.relay)}<span className="of"> · {num(c.vanity)}</span></>}
                  title="릴레이: 집결·왕복·통과 — 운전 인프라 / 바니티: 앞4+뒤4 동시일치 형제가 있는 지갑" />
                <Kpi k="관측 범위" v={cov ? `${covDays !== null ? covDays.toFixed(1) : "?"}일` : "NA"}
                  tone={cov && covDays !== null && covDays >= 3 ? null : "warn"}
                  sub={cov ? <>{num(cov.n)}건 · {cov.syms.length}종 · 지문 {patAgeDays == null ? "NA" : `${patAgeDays.toFixed(0)}일`}</> : undefined}
                  title={cov ? `사건 기록 ${num(cov.n)}건(rail_watch ${cov.n_rail_excluded == null ? "NA" : num(cov.n_rail_excluded)}행 제외 · 핵심 지갑 감시는 감시 주소에 걸린 ${cov.n_keywallet_used == null ? "NA" : num(cov.n_keywallet_used)}건만 집계, 무관한 ${cov.n_keywallet_excluded == null ? "NA" : num(cov.n_keywallet_excluded)}건 제외${cov.capped ? " · 주소 상한 도달(일부 주소 누락)" : ""}) · 지문 파일(operator_patterns) 동결 · 라벨 위생 대상 ${num(c.hygiene)}개. 이 밖의 움직임은 조용한 게 아니라 못 본 것이다 — 표의 '관측 밖'은 0 이 아니라 모름이다.` : "사건 기록을 못 읽었다"} />
              </div>
              {/* 종목별 라벨 수 — 누르면 표가 그 종목만. 많이 나온 10종. */}
              <div className="aw-cols2" style={{ marginTop: 12 }}>
                <span className="a-lbl" style={{ gridColumn: "1/-1" }}>종목별 라벨 · 상위 10</span>
                {tokens.slice(0, 10).map(([t, n]) => (
                  <button key={t} type="button" className="aw-bar aw-barb" onClick={() => setTok(tok === t ? "전체" : t)} aria-pressed={tok === t} title={`${t}만 보기`}>
                    <span className="nm sym" style={tok === t ? { color: "var(--tx)" } : undefined}>{t}</span>
                    <span className="aw-trk"><i style={{ width: `${(n / (tokens[0]?.[1] || 1)) * 100}%` }} /></span>
                    <span className="v">{num(n)}</span>
                  </button>
                ))}
              </div>
            </Panel>

            <Panel span={4} title="누구인가" count={num(c.total)} fresh={<span title="운전주체는 주체 미확인">출처별</span>}>
              <div className="aw-stack" role="img" aria-label={srcN.map((x) => `${x.v} ${x.n}`).join(", ")}
                title={`role 별: ${Object.entries(c.byRole || {}).map(([k, v]) => `${k} ${v}`).join(" · ")}\nKOL 주소 중복 제거 ${c.kolDupRemoved ?? 0}개`}>
                {srcN.filter((x) => x.n > 0).map((x) => (
                  <i key={x.v} className={SRC_T[x.v]} style={{ width: `${(x.n / (srcTot || 1)) * 100}%` }} title={`${x.v} ${x.n}`} />
                ))}
              </div>
              <div className="aw-bars">
                {srcN.map((x) => (
                  <button key={x.v} type="button" className="aw-bar aw-barb" onClick={() => setSrc(src === x.v ? "전체" : x.v)}
                    aria-pressed={src === x.v} title={`${x.v}만 보기`}>
                    <span className="nm" style={src === x.v ? { color: "var(--tx)", fontWeight: 700 } : undefined}>{x.v}</span>
                    <span className="aw-trk"><i className={SRC_T[x.v]} style={{ width: `${(x.n / (srcTot || 1)) * 100}%` }} /></span>
                    <span className="v">{num(x.n)}</span>
                  </button>
                ))}
                <div className="aw-bar" title="지문 라벨러가 점수를 매긴 지갑"><span className="nm">지문 있음</span><span /><span className="v">{num(c.withPattern)}</span></div>
                <div className="aw-bar" title="라벨 위생 대상"><span className="nm">위생 대상</span><span /><span className="v">{num(c.hygiene)}</span></div>
              </div>
            </Panel>

            {/* ★지갑 표★ 정렬되는 머리 · 머리 고정 · 줄 36px. 라벨 원문·지문 전문·형제 주소는 줄/칩 title 에 그대로. */}
            <Panel span={12} title="지갑" count={`${num(shown.length)} / ${num(rows.length)}`} age={age}
              href="/newwallets" hrefLabel="새로 잡힌 지갑" bodyClass="a-pb flush"
              chip={hiddenCols.length ? <span className="chip neu" title="보이는 줄 전부가 미측정·안 매김이라 열을 접었다 — 0 이 아니라 모름">{hiddenCols.join("·")} 미수집</span> : undefined}>
              <div className="aw-flt">
                <select className="aw-sel" value={tok} onChange={(e) => setTok(e.target.value)} aria-label="종목">
                  <option value="전체">종목 전체</option>
                  {tokens.map(([t, n]) => <option key={t} value={t}>{t} · {n}</option>)}
                </select>
                <div className="aw-seg" role="group" aria-label="출처">
                  {["전체", ...SOURCES, "위생 대상"].map((v) => (
                    <button key={v} type="button" className={v === src ? "on" : ""} onClick={() => setSrc(v)}>
                      {v}{v !== "전체" && <em>{v === "위생 대상" ? c.hygiene : srcN.find((x) => x.v === v)?.n ?? 0}</em>}
                    </button>
                  ))}
                </div>
                <div className="aw-seg" role="group" aria-label="거르기">
                  {["전체", "움직임", "탄약", "릴레이", "형제"].map((f) => (
                    <button key={f} type="button" className={f === only ? "on" : ""} onClick={() => setOnly(f)}>{f}</button>
                  ))}
                </div>
              </div>
              <div className="aw-tbw">
                <Tb max={720}>
                  <table className="obs-tb nxw-tb">
                    <thead>
                      <tr>
                        {th("tok", "종목", { first: "asc" })}
                        {th("role", "지갑", { first: "asc" })}
                        {th("grade", "확신", { first: "asc", title: GRADE_WHY })}
                        {!noShare && th("share", "보유", { className: "r" })}
                        {!noScore && th("score", "점수", { className: "r", title: "지문 점수 — 막대 길이(가장 높은 지갑 = 끝)" })}
                        {th("last", "최근", { className: "r" })}
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((r) => {
                        const strong = (r.tags || []).filter((t) => STRONG.includes(t));
                        const kolTags = (r.tags || []).filter((t) => KOL_TAG_KO[t]);
                        const chips = (r.source === "KOL" || r.source === "장부" ? kolTags.map((t) => KOL_TAG_KO[t]) : strong.map((t) => TAG_KO[t] ?? t)).filter(Boolean);
                        const nm = walletName(r, ROLE_KO, VENUE_KO);
                        const ev = walletEvidence(r);
                        const isOpen = open === r.addr;
                        const toggle = () => setOpen(isOpen ? null : r.addr);
                        return (
                          <Fragment key={r.addr}>
                          <tr className={`nxw-row${r.nMoves > 0 ? "" : " calm"}${isOpen ? " open" : ""}`} tabIndex={0} aria-expanded={isOpen}
                            onClick={toggle} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } }}>
                            <td>
                              {r.source === "KOL" ? <b className="nxw-k">KOL</b>
                                : r.source === "장부" ? <b className="nxw-k" title="스마트머니 장부(옛 /wallets) — 명부일 뿐 활동 원천이 아니다">장부</b>
                                : r.token ? <b className="sym">{r.token}</b> : <span className="muted" title="종목 없이 라벨된 지갑 — 거래소·인프라·봇처럼 여러 종목을 오가는 주소">공통</span>}
                              {r.tokens.length > 1 ? <span className="muted num" title={`교차보유 ${r.tokens.join(" · ")}`}> +{r.tokens.length - 1}</span> : null}
                            </td>
                            <td className="nxw-who">
                              <b className={`nxw-name ${nm.tone}`}>{nm.name}</b>
                              <span className="nxw-sub" title={nm.sub}>{nm.sub}</span>
                            </td>
                            <td title={`${GRADE_WHY} (라벨러 등급: ${GRADE_KO[r.grade] ?? r.grade})`}><Ev e={ev} /></td>
                            {!noShare && <td className="r">{r.sharePct != null
                              ? <span className="nxw-bar"><span className="aw-trk"><i className={r.sharePct >= 10 ? "down" : r.sharePct >= 1 ? "warn" : ""} style={{ width: `${Math.min(100, Math.max(0, r.sharePct))}%` }} /></span><span className="num">{pct1(r.sharePct)}</span></span>
                              : <span className="muted" title="지문 라벨러가 보유 몫을 안 매겼다 — 0% 가 아니다">안 매김</span>}</td>}
                            {!noScore && <td className="r">{r.score != null
                              ? <span className="nxw-score" role="img" aria-label={`점수 ${r.score} / 최고 ${scoreMax}`} title={`지문 점수 ${r.score} (가장 높은 지갑 ${scoreMax})`}><i style={{ width: `${(r.score / scoreMax) * 100}%` }} /></span>
                              : <span className="muted" title="지문 점수를 매기지 않은 지갑(장부·KOL·인프라) — 0점이 아니다">안 매김</span>}</td>}
                            <td className="r">{r.nMoves > 0
                              ? <span className="nxw-mv" title={r.lastMove || undefined}><b className="num">{num(r.nMoves)}건</b><span className="nxw-sub">{ago(r.lastMoveTs)}</span></span>
                              /* ★"없음" 이라고 쓰지 않는다★ 원장이 짧은데 "7일 내 없음" 이라 적으면 못 본 것을 조용한 것으로 위장한다. */
                              : <span className="muted" title={covWhy}>관측 밖</span>}</td>
                          </tr>
                          {isOpen && (
                            <tr className="nxw-detail"><td colSpan={4 + Number(!noShare) + Number(!noScore)}>
                              <dl>
                                <dt>주소</dt>
                                <dd><span className="cs">
                                  <a className="addr" target="_blank" rel="noreferrer" href={explorer(r.chain, r.addr)} onClick={(e) => e.stopPropagation()}>{r.addr}</a>
                                  <button type="button" className="chip neu" aria-label={`주소 복사 ${r.addr}`} title="전체 주소 복사"
                                    onClick={(e) => { e.stopPropagation(); void navigator.clipboard?.writeText(r.addr); }}>복사</button>
                                  {r.chain ? <span className="muted">{r.chain}</span> : null}
                                </span></dd>
                                <dt>라벨</dt>
                                <dd>{r.label || "라벨 없음"} <span className="muted">· 라벨 id {r.role}{r.hygiene ? ` · ${r.hygiene}` : ""} · 라벨러 등급 {GRADE_KO[r.grade] ?? r.grade} · 출처 {r.source}</span></dd>
                                <dt>지문</dt>
                                <dd>{chips.length ? <span className="cs">{chips.map((t) => <span key={t} className="chip neu">{t}</span>)}</span> : <span className="muted">강한 지문 없음</span>}
                                  {r.patterns?.length ? <div className="muted nxw-pat">{r.patterns.join(" · ")}</div> : null}</dd>
                                <dt>형제 · 접촉</dt>
                                <dd>{r.siblings.length || r.links.length ? <>
                                  {r.siblings.length ? <div>형제 {r.siblings.length}: <span className="muted num">{r.siblings.map((x) => `${x.slice(0, 6)}…${x.slice(-4)}`).join(" · ")}</span></div> : null}
                                  {r.links.length ? <div>접촉 {r.links.length}: <span className="muted">{r.links.map((l) => `${l.dir} ${l.label}`).join(" · ")}</span></div> : null}
                                </> : <span className="muted">없음</span>}</dd>
                                <dt>사건 · 풀행</dt>
                                <dd>{r.nMoves > 0 ? <>7일 {num(r.nMoves)}건 · 최근 {ago(r.lastMoveTs)}{r.lastMove ? <span className="muted"> · {r.lastMove}</span> : null}</> : <span className="muted" title={covWhy}>관측 밖(조용함이 아니라 모름)</span>}
                                  {" · "}{(r.nPool ?? 0) > 0 ? <b>풀행 {r.nPool}</b> : r.nPool == null ? <span className="muted">풀행 미측정</span> : <span className="muted">풀행 0</span>}</dd>
                                {r.sharePct != null || r.score != null ? <><dt>보유 · 점수</dt><dd className="num">{r.sharePct != null ? `${Math.max(0, r.sharePct).toFixed(2)}%` : "보유 안 매김"} · {r.score != null ? `지문 점수 ${r.score}` : "점수 안 매김"}</dd></> : null}
                              </dl>
                            </td></tr>
                          )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </Tb>
              </div>
              {rows.length > 30 && (
                <div className="aw-more">
                  {rows.length > cap ? <button type="button" onClick={() => setCap((n) => n + 50)}>더 보기<span className="num">+{Math.min(50, rows.length - cap)}</span></button> : null}
                  {rows.length - cap > 50 ? <button type="button" onClick={() => setCap(rows.length)}>전부<span className="num">{num(rows.length)}</span></button> : null}
                  {cap > 30 ? <button type="button" onClick={() => setCap(30)}>30줄로</button> : null}
                </div>
              )}
              {/* 접기 ≠ 지우기 — 네 항목을 그대로 두고 첫 화면에서만 접는다. */}
              <details className="aw-fold">
                <summary>못 보는 것 · 4</summary>
                <div>
                  ① <b>컨트랙트는 빠져 있다</b> — 프록시·배포컨트랙트·Safe 같은 운전 인프라는 지문
                  탐지에서 제외했다(63개). 지갑이 아니라서 맞지만 감시 가치는 있다.
                  ② <b>사건은 기록에 이름이 찍힌 것만</b> 본다(7일, rail_watch 제외). 풀행(DEX 행) 판정 문자열은
                  09-15 기준 7일 기록에 0건이라 풀행은 미측정이다. &lsquo;DEX 로 보내면 엑싯 시작&rsquo;은 가설이며 측정된 적 없다.
                  &lsquo;관측 밖&rsquo;은 <b>조용함이 아니라 모름</b>이다. 운전 지문은 09-15 정답지 검정에서 DWF 를 못 갈랐다.
                  ③ 주소 매칭은 사건 본문의 <b>앞 12자리</b>로 한다(기록이 주소를 잘라 싣는다).
                  ④ <b>KOL 활동은 우리 15종 토큰 안에서만 보인다</b> — 입금감시가 그 토큰들만
                  훑기 때문이다. KOL 이 다른 코인을 사는 것은 여기 안 뜬다. 다만 이제
                  <b>이름은 붙는다</b>(2026-08-27 이전에는 248개 전부 &lsquo;미상출발&rsquo;로 찍혔다).
                </div>
              </details>
            </Panel>

            <Panel span={12} title="이어 보기">
              <div className="aw-links">
                <a href="/ops">운전 종목판</a><a href="/tierboard">보유구조·행동 관측판</a>
                <a href="/newwallets">새로 잡힌 지갑</a><a href="/lanes">전략 성적표</a>
              </div>
            </Panel>
          </>
        )}
      </Grid>
    </div>
  );
}
