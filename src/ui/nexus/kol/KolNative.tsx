/* 허브판 KOL 레이더 (오너 2026-11-17 "오른쪽 코인별 표가 잘림 · auto 같은 영어 열 이름"). 원본 components/v2/KolPage.tsx 의
   자료(/api/v2/kol)·칩·피드는 그대로 옮기고, 화면만 바꿨다 — 오른쪽 칸을 넓혀 코인별 표가 칸 안에 들어오게(글자 축소 아님),
   열 이름 한국어(auto → 자동), 거래소 이름은 코인 아래 둘째 줄, 건수는 툴팁, 긴 배너·원장 파일 이름은 줄였다.
   nexus-native.vite.ts OVERRIDES 가 원본 대신 이 파일을 연다. */
import { useState } from "react";
import Shell from "@nexus-dash/components/v2/Shell";
import { Ago, Box, Chip, Failed, Loading, Num, Tile, Unk, Usd, isNum, kst, useJson, vko } from "@nexus-dash/components/v2/ui";
import Link from "../shims/link";
import "./kol.css";

const TIER_KO: Record<string, string> = { curated: "큐레이션", auto: "자동", excluded: "제외" };
const CHAIN_KO: Record<string, string> = { ethereum: "이더리움", eth: "이더리움", bsc: "BSC", base: "Base", solana: "솔라나", sol: "솔라나", arbitrum: "아비트럼", polygon: "폴리곤", tron: "트론" };
const chainKo = (c: string | null | undefined) => (c ? CHAIN_KO[c.toLowerCase()] || c : "체인 미상");

/** 사람 이름 읽기 좋게 — 'xlsx-kol-likely 0x5300…b1f8' 같은 내부 라벨은 '미확인 KOL 0x…b1f8'. 원문은 칸에 올리면(title). */
export function personKo(p: string | null | undefined): string {
  const raw = String(p ?? "").trim();
  if (!raw) return "이름 없음";
  const m = /^[a-z0-9]+(?:-[a-z0-9]+)+\s+0x[0-9a-f]*…?([0-9a-f]{3,6})$/i.exec(raw);
  return m ? `미확인 KOL 0x…${m[1]}` : raw;
}
const usdFull = (v: number) => `$${Math.round(v).toLocaleString("en-US")}`;
const usdShort = (v: number) => (v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : usdFull(v));
type FeedRow = { f: any; n: number; sum: number | null; hhmm: string };
/** 같은 분(分)에 같은 사람·방향·곳·코인·체인·건당 금액이 되풀이되면 한 줄로 — 'x4 · 합계 $19.0K'. 건수는 늘려도 줄 수는 안 는다. */
export function groupFeed(feed: any[]): FeedRow[] {
  const out: FeedRow[] = [];
  const idx = new Map<string, FeedRow>();
  for (const f of feed) {
    const hhmm = kst(f.ts).slice(-5);
    const key = [f.person, f.dir, f.venue || "", f.kr ? 1 : 0, f.token, f.chain || "", f.tier, isNum(f.usd) ? Math.round(f.usd) : "n", hhmm].join("|");
    const g = idx.get(key);
    if (g) { g.n += 1; if (g.sum != null && isNum(f.usd)) g.sum += f.usd; continue; }
    const row: FeedRow = { f, n: 1, sum: isNum(f.usd) ? f.usd : null, hhmm };
    idx.set(key, row); out.push(row);
  }
  return out;
}

export default function KolNative() {
  const { data: d, err } = useJson("/api/v2/kol", 60_000) as { data: any; err: string | null };
  const [tiers, setTiers] = useState<Record<string, boolean>>({ curated: true, auto: false, excluded: false });
  const [krOnly, setKrOnly] = useState(false);
  const tog = (k: string) => setTiers((t) => ({ ...t, [k]: !t[k] }));
  const feed = (d?.feed || []).filter((f: any) => tiers[f.tier] && (!krOnly || f.kr));
  const groups = groupFeed(feed);
  const T = d?.tiers;
  const share = d?.auto_share;
  const ageMin = isNum(d?.source?.mtime_age_s) ? Math.round(d.source.mtime_age_s / 60) : null;
  return (
    <Shell active="coins" title="KOL 레이더" q="큐레이션 KOL이 지금 무엇을 옮기고 있나?">
      {!d && !err ? <Loading /> : null}
      {err && !d ? <Failed why={err} href="/kolflow" /> : null}
      {d ? (
        <div className="kn">
          <p className="kn-lead" title="자동 편입 주소에는 거래소 출금을 받은 주소가 허브로 잘못 들어간 경우가 섞여 있어 기본으로 숨깁니다.">
            최근 24시간 이동 중 <b>{isNum(share) ? `${Math.round(share * 100)}%` : <Unk />}</b>는 자동 편입 주소에서 나와 기본으로 숨겼어요.
          </p>

          <div className="v2-tiles">
            <Tile k="큐레이션 이동(24h)" v={<Num v={T?.curated?.n} />} sub={<>사람 {T?.curated?.persons ?? "—"} · 거래소로 {T?.curated?.to_ex ?? "—"} · 국내 {T?.curated?.to_kr ?? "—"}</>} />
            <Tile k="자동 편입 이동(24h)" v={<Num v={T?.auto?.n} />} sub={<>사람 {T?.auto?.persons ?? "—"} · 거래소로 {T?.auto?.to_ex ?? "—"} · 국내 {T?.auto?.to_kr ?? "—"}</>} tone="warn" />
            <Tile k="자동 편입 주소" v={<Num v={d.registry?.auto_addr} />} sub={<>확인 {d.registry?.auto_confirmed ?? "—"} · 거래소 주소라 제외 {d.registry?.relabeled_excluded ?? "—"}</>} />
            <Tile k="자료 나이" v={ageMin != null ? `${ageMin}분` : <Unk />} sub={d.source?.truncated ? "최근 24시간 중 일부만 읽음" : "최근 24시간 기록"} tone={ageMin != null && ageMin > 15 ? "bad" : null} />
          </div>

          <div className="v2-chips kn-chips">
            <Chip on={tiers.curated} onClick={() => tog("curated")} n={T?.curated?.n}>큐레이션</Chip>
            <Chip on={tiers.auto} onClick={() => tog("auto")} n={T?.auto?.n}>자동 편입</Chip>
            <Chip on={tiers.excluded} onClick={() => tog("excluded")} n={T?.excluded?.n}>제외(거래소 주소)</Chip>
            <span style={{ width: 8 }} />
            <Chip on={krOnly} onClick={() => setKrOnly((v) => !v)}>국내 거래소 입금만</Chip>
          </div>

          <div className="kn-grid">
            <div className="kn-main">
              <Box title="실시간 이동" right={<span>{feed.length}건{groups.length < feed.length ? ` · ${groups.length}줄` : ""}</span>}>
                {feed.length === 0 ? <div className="v2-mut">고른 조건에 맞는 이동 없음(최근 24시간).</div> : (
                  <ul className="kn-feed">
                    {groups.slice(0, 60).map(({ f, n, sum, hhmm }, i: number) => {
                      const out = f.dir === "out";
                      return (
                        <li key={f.tx + i} className={"kn-r" + (f.kr ? " kr" : "")}>
                          <span className="kn-t v2-mono">{hhmm}</span>
                          <span className={"kn-dir " + (out ? "out" : "in")}>{out ? "보냄" : "받음"}</span>
                          <span className="kn-who">
                            <b className="kn-p" title={f.person}>{personKo(f.person)}</b>
                            {f.tier !== "curated" ? <span className={"v2-tier " + f.tier}>{TIER_KO[f.tier] || "기타"}</span> : null}
                            <span className="kn-ar">{out ? "→" : "←"}</span>
                            {f.venue ? <b className={f.kr ? "kn-kr" : ""}>{vko(f.venue)}{f.kr ? " (국내)" : ""}</b> : <span className="v2-mut">모르는 주소</span>}
                            <span className="kn-dot">·</span>
                            <Link href={`/coins?sym=${encodeURIComponent(f.token)}`} carry={false} className="kn-coinlink" title={`${f.token} 코인 작업대로`}><b>{f.token}</b></Link>
                            <small className="kn-ch">{chainKo(f.chain)}</small>
                            {f.kr && out ? <span className="kn-badge" title="국내 거래소로 들어간 이동 — 팔 준비일 수 있다">국내 입금</span> : null}
                          </span>
                          <span className="kn-amt">{sum != null ? <b>{n > 1 ? usdShort(sum) : usdFull(sum)}</b> : <span className="kn-dash" title="금액 자료 없음">—</span>}</span>
                          {n > 1 ? <span className="kn-grp">x{n}{sum != null ? <> · 합계 {usdShort(sum)} · 건당 {usdFull(sum / n)}</> : null}</span> : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Box>
              <Box title="사람별 기록" right={<span>성과 기록은 아직 없음</span>}>
                {d.research?.ok === false ? <Failed why={d.research.why} href="/kolflow" /> : null}
                <div className="v2-tw"><table className="v2-t kn-t-ent"><thead><tr><th>사람</th><th className="r">지갑</th><th className="r">관측</th><th>상태</th><th className="r">매수/매도</th><th className="r">실현손익</th><th>마지막</th></tr></thead><tbody>
                  {(d.entities || []).slice(0, 45).map((e: any) => (
                    <tr key={e.person}><td className="kn-name" title={e.person}>{personKo(e.person)}</td><td className="r">{e.wallet_n ?? "—"}</td><td className="r">{e.observed_wallet_n ?? "—"}</td><td className="v2-mut">{e.status || "—"}</td><td className="r">{isNum(e.verified_buy_n) ? `${e.verified_buy_n}/${e.verified_sell_n ?? 0}` : "—"}</td><td className="r">{isNum(e.realized_pnl_usd) ? <Usd v={e.realized_pnl_usd} /> : "—"}</td><td className="nw"><Ago ts={e.last_event_ts} /></td></tr>
                  ))}
                </tbody></table></div>
              </Box>
            </div>
            <aside className="kn-side">
              <Box title="국내 거래소 입금 · 코인별(24h)">
                {(d.coins || []).length === 0 ? <div className="v2-mut">자료 없음</div> : (
                  <table className="v2-t kn-coins"><thead><tr><th>코인</th><th className="r" title="데스크가 직접 고른 KOL 주소가 국내 거래소로 넣은 건수">선별 건수</th><th className="r" title="감시기가 자동으로 넣은 주소의 건수(거래소 주소가 섞일 수 있어 참고용)">자동 건수</th><th className="r" title="그 코인을 옮긴 사람 수">사람 수</th><th className="r">금액</th></tr></thead><tbody>
                    {d.coins.slice(0, 20).map((c: any) => (
                      <tr key={c.sym}>
                        <td className="kn-coin"><b title={c.sym}><Link href={`/coins?sym=${encodeURIComponent(c.sym)}`} carry={false} className="kn-coinlink">{c.sym}</Link></b><span className="v2-dim">{(c.venues || []).map(vko).join("·")}</span></td>
                        <td className="r">{c.kr_dep_cur}</td><td className="r v2-mut">{c.kr_dep_auto}</td><td className="r">{c.persons}</td>
                        <td className="r" title={isNum(c.usd_known) ? `금액을 아는 ${c.usd_n}건의 합` : undefined}>{isNum(c.usd_known) ? <Usd v={c.usd_known} /> : <span className="v2-mut">—</span>}</td>
                      </tr>
                    ))}
                  </tbody></table>
                )}
              </Box>
              <Box title="사람별 이동(24h)">
                <table className="v2-t kn-persons"><thead><tr><th>사람</th><th className="r" title="데스크가 직접 고른 주소에서 움직인 건수">선별</th><th className="r" title="감시기가 자동으로 넣은 주소에서 움직인 건수">자동</th><th className="r" title="국내 거래소로 들어간 건수">국내로</th></tr></thead><tbody>
                  {(d.persons || []).slice(0, 20).map((p: any) => (
                    <tr key={p.person} title={p.top_tokens?.length ? `주요 토큰: ${p.top_tokens.join(", ")}` : undefined}><td className="kn-name" title={p.person}>{personKo(p.person)}<span className="v2-dim">{(p.top_tokens || []).slice(0, 3).join(" · ")}</span></td><td className="r">{p.n_cur}</td><td className="r v2-mut">{p.n_auto}</td><td className="r">{p.out_kr}</td></tr>
                  ))}
                </tbody></table>
              </Box>
              <p className="kn-legend">선별 = 데스크가 직접 고른 주소 · 자동 = 감시기가 스스로 넣은 주소 · 사람 수 = 그 코인을 옮긴 사람</p>
              <details className="kn-how"><summary>읽는 법</summary>
                <p>큐레이션은 데스크가 직접 고른 KOL 주소, 자동 편입은 감시기가 스스로 추가한 주소, 제외는 거래소 주소로 다시 분류된 주소예요. 금액은 기록에 달러 값이 있는 건만 더했어요.</p>
              </details>
            </aside>
          </div>
        </div>
      ) : null}
    </Shell>
  );
}
