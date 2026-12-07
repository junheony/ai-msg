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
