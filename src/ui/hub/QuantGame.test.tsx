// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { researchView, qrGameOf } from "../../server/hub/quantResearchCards";
import { countdownParts } from "./QuantGame";
import { QuantResearchCards } from "./QuantResearch";

const NOW = Date.parse("2026-12-08T00:30:00+09:00");
const live = {
  id: "cheon-ioc-live", title: "천억 IOC 라이브", status: "LIVE · 정상", conclusion: "실현 +10,200원", at: "2026-12-08T00:30:00+09:00",
  metrics: [{ label: "실현 손익", value: "+10,200원" }],
  game: { kind: "live", pnl: { value: 10200.1, delta: 1230, unit: "원" }, winrate: { wins: 20, losses: 18 }, streak: { cur: 3, best: 7 },
    gauges: [{ label: "매수 시간", value: 23, max: 100, text: "23%" }], countdown: { label: "천억 매수 마감", at: "2026-12-08T18:59:00+09:00" } },
};
const road = {
  id: "roadmap", title: "로드맵 · 레벨 2", status: "진행 중", conclusion: "같이 하는 중", at: "2026-12-08T00:29:59+09:00",
  metrics: [{ label: "1. 넓은 트리거", value: "▶ 진행 중" }],
  game: { kind: "roadmap", level: 2, stages: [{ n: 1, label: "넓은 트리거", state: "now" }, { n: 2, label: "지연 줄이기", state: "done" }, { n: 6, label: "메인 계정", state: "bogus" }],
    missions: [{ label: "지연 실험", done: true }, { label: "천억 24시간", done: false }] },
};
const lights = { id: "aws", title: "AWS 수집 신호등", status: "정상", conclusion: "24곳 중 24곳 정상", at: "2026-12-08T00:29:58+09:00",
  game: { kind: "lights", lights: [{ label: "빗썸", state: "green", main: true }, { label: "KuCoin 선물", state: "yellow", note: "17%" }, { label: "x", state: "purple" }] } };

describe("QUANT 게임판", () => {
  it("parses only well-formed game fields", () => {
    expect(qrGameOf(null)).toBeNull();
    const g = qrGameOf(road.game)!;
    expect(g.level).toBe(2);
    expect(g.stages.map((s) => s.state)).toEqual(["now", "done", "next"]);
    expect(qrGameOf(lights.game)!.lights[2]!.state).toBe("off");
    expect(qrGameOf({ kind: "zzz", pnl: { value: "1" } })).toMatchObject({ kind: "none", pnl: null });
  });
  it("renders live board, roadmap, missions and lights", () => {
    const v = researchView({ cards: [lights, road, live] });
    const { container } = render(<QuantResearchCards v={v} now={NOW} />);
    expect(screen.getByText("LIVE")).toBeTruthy();
    expect(container.querySelector("[data-card=\"cheon-ioc-live\"]")?.className).toContain("qg-live");
    expect(screen.getByTestId("qg-roadmap").textContent).toContain("LEVEL");
    expect(container.querySelectorAll(".qg-missions li.done").length).toBe(1);
    expect(screen.getByTestId("qg-lights").querySelector("li[data-state=\"yellow\"]")).toBeTruthy();
    // 로드맵 카드는 같은 숫자를 칸으로 두 번 그리지 않는다
    expect(container.querySelector("[data-card=\"roadmap\"] .qr-metrics")).toBeNull();
    const cards = [...container.querySelectorAll("[data-testid=\"quant-research-card\"]")].map((e) => e.getAttribute("data-card"));
    expect(cards).toEqual(["cheon-ioc-live", "roadmap", "aws"]);
  });
  it("counts down to the next judgement", () => {
    expect(countdownParts("2026-12-08T18:59:00+09:00", NOW)).toMatchObject({ d: 0, h: 18, m: 29, s: 0, done: false });
    expect(countdownParts("2026-12-07T18:59:00+09:00", NOW).done).toBe(true);
  });
});

describe("QUANT 컴팩트 화면 (12/8)", () => {
  const strip = { id: "live-strip", title: "라이브 계정 요약", status: "정상", conclusion: "요약 글", at: "2026-12-08T00:30:05+09:00",
    metrics: [{ label: "Han 메이커 오늘", value: "+5,399원" }],
    game: { kind: "strip", chips: [
      { label: "Han 메이커", badge: "LIVE", tone: "ok", today: 5399, total: 113673.9, unit: "원", sub: "XRP · IOC 따로" },
      { label: "천억 IOC", badge: "끝남", tone: "off", today: -6353, total: null, unit: "원", sub: "" }] } };
  const acc = { id: "dwf-accounts", title: "디떱 5계정 · 12/1부터 거래량", status: "정상", conclusion: "합계 글", at: "2026-12-08T00:30:04+09:00",
    metrics: [{ label: "빗썸1", value: "174억" }], findings: ["빗썸1: 12/01 03:00쯤 수신 29분 끊김"],
    game: { kind: "accounts", table: { head: ["계정", "12/1부터", "매수", "매도", "체결(건)", "오늘"], foot: "출처: AWS 계정 주문 기록",
      rows: [{ label: "빗썸1", cells: ["174억", "87.0억", "87.1억", "74,842", "22.8억"], bar: 51.2, spark: [1, 5, 3], note: "마지막 체결 12/08 17:55" },
        { label: "합계", cells: ["853억", "426억", "427억", "367,199", "77.1억"], bar: null, spark: [], note: "" }] } } };
  const green = { id: "aws", title: "AWS 수집", status: "정상", conclusion: "ok", at: "2026-12-08T00:30:00+09:00",
    game: { kind: "lights", lights: [{ label: "빗썸", state: "green", main: true }, { label: "업비트", state: "green", main: true }] } };
  const events = { id: "ev", title: "일정 카드", status: "진행 중", conclusion: "c", at: "2026-12-08T00:29:00+09:00",
    events: [{ label: "점검", at: "2026-12-09T09:30:00+09:00" }, { label: "수집", at: "2026-12-09T03:30:00+09:00" }] };

  it("parses chips and table, drops malformed rows", () => {
    const g = qrGameOf(strip.game)!;
    expect(g.chips).toHaveLength(2);
    expect(g.chips![1]).toMatchObject({ tone: "off", total: null });
    expect(qrGameOf({ kind: "accounts", table: { head: [], rows: [] } })!.table).toBeNull();
    const t = qrGameOf(acc.game)!.table!;
    expect(t.rows.map((r) => r.label)).toEqual(["빗썸1", "합계"]);
    expect(t.rows[1]!.bar).toBeNull();
  });

  it("puts the live strip and Diteop accounts first, no metric boxes or conclusion for them", () => {
    const v = researchView({ cards: [green, acc, strip] });
    const { container } = render(<QuantResearchCards v={v} now={NOW} />);
    const ids = [...container.querySelectorAll("[data-testid=\"quant-research-card\"]")].map((e) => e.getAttribute("data-card"));
    expect(ids).toEqual(["live-strip", "dwf-accounts", "aws"]);
    expect(container.querySelectorAll(".qg-chip")).toHaveLength(2);
    expect(container.querySelector(".qg-chip b.up")?.textContent).toBe("+5,399");
    expect(container.querySelector(".qg-chip b.down")?.textContent).toBe("−6,353");
    expect(container.querySelector(".qg-chip[data-tone=\"off\"] .qg-chip-badge")?.textContent).toBe("끝남");
    expect(container.querySelectorAll(".qg-acc-row:not(.head)")).toHaveLength(2);
    expect(container.querySelector(".qg-acc-row.sum")?.textContent).toContain("853억");
    expect(container.querySelector("[data-card=\"live-strip\"] .qr-metrics")).toBeNull();
    expect(container.querySelector("[data-card=\"dwf-accounts\"] .qr-metrics")).toBeNull();
    expect(container.querySelector("[data-card=\"dwf-accounts\"] .qr-conclusion")).toBeNull();
    // 수신 끊김 안내는 자세히 안에
    expect(container.querySelector("[data-card=\"dwf-accounts\"] .qr-findings")?.textContent).toContain("29분");
  });

  it("collapses healthy collection lights to one line and opens when something is wrong", () => {
    const bad = { ...green, id: "aws2", game: { kind: "lights", lights: [{ label: "빗썸", state: "green", main: true }, { label: "KuCoin 선물", state: "yellow" }] } };
    const { container } = render(<QuantResearchCards v={researchView({ cards: [green, bad] })} now={NOW} />);
    const [a, b] = [...container.querySelectorAll("details.qg-lights")] as HTMLDetailsElement[];
    expect(a!.open).toBe(false);
    expect(a!.querySelector("summary")?.textContent).toContain("2곳 모두 정상");
    expect(b!.open).toBe(true);
    expect(b!.querySelector(".qg-lights-bad")?.textContent).toContain("KuCoin 선물");
  });

  it("folds the schedule and shows only the next item on the summary line", () => {
    const { container } = render(<QuantResearchCards v={researchView({ cards: [events] })} now={NOW} />);
    const d = container.querySelector("details.qr-fold") as HTMLDetailsElement;
    expect(d.open).toBe(false);
    expect(d.querySelector("summary")?.textContent).toContain("일정 2개");
    expect(d.querySelector("summary")?.textContent).toContain("수집");
  });
});
