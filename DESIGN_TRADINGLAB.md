# DESIGN — 트레이딩 + 연구소 한 흐름 (BRIEF: trading-lab-merge)

Written before any product code for this brief, following the `frontend-design` skill
(`~/.claude-c/skills/frontend-design`). It extends BRIEF20's 칠과 자개 (`DESIGN_DIRECTION.md`). It does not replace it:
the frame, sheet, Hahmlet voice, nacre/amber/cinnabar and the "no green, no purple, no Inter" rules all stay.

## 0. Subject, audience, job

- **Subject.** A paper-only research desk. Four pre-registered hypotheses (H1, H1b, H2, H3) are trying to earn their way
  from a backtest to a paper book. Eleven older paper books keep running. A feed proposes short-lived entry zones
  ("좋은자리") from H1's shadow run and the SR v5 study.
- **Audience.** One owner, who reads in Korean on a phone or a Fold most of the time. They know R multiples, CI bounds
  and stops. They do not want to see port numbers or file names.
- **Job.** In one pass down the Trading tab, the owner answers three questions:
  1. Has any hypothesis passed its gate? Today the answer is no, 0 PASS.
  2. Which paper books are doing what, and with how much risk?
  3. Which zones are live right now, and when do they expire?

  The 연구소 tab stays as the deep tool, and its header says that the summary lives in 트레이딩.

## 1. What the data actually is (this decides the forms)

| Thing | Shape | Form chosen |
|---|---|---|
| Hypothesis gate | A real sequence: 사전등록 → 백테스트 → 통과 → 섀도우 → 페이퍼 북 | A **step ladder** per family. Numbering is honest here because it is an ordered gate |
| Backtest result | n, mean R, 95% CI for the base variant, plus the PASS count | A **CI whisker against 0**. "Does the interval clear zero" is the whole verdict, so draw exactly that |
| Paper books | 11 books, all started at the same cash | **Return-first rows**, sorted by return. The equal $60k start is noise, so it moves to small print. MDD is drawn as a bar, because risk should be seen and not just read |
| Entry zones | Entry band, stop, TP1, TP2 and an expiry | A **price ruler** (자) on every card: stop, the entry band and the TPs on one vertical scale. This is the one bold place |

## 2. Tokens (inherited; nothing new in the palette)

| Name | Hex (dark) | Use here |
|---|---|---|
| 옻 umber sheet | `#1d1614` | page |
| 옻 raised | `#28201d` | board panels |
| 한지 ink | `#e7ded5` / muted `#bcaea3` / faint `#a39286` | text |
| 자개 nacre | `#a8d2ee` | entry band on the ruler, a step that is done, positive return |
| 호박 amber | `#f0b04a` | 후보·섀도우 badge, a step that is pending or blocked by a stub, expiry under 1 h |
| 주 cinnabar | `#ff7a5c` | stop tick, negative return, MDD bar fill |

Light theme uses the existing light tokens through `var(--…)`. No hex is hard-coded in the new CSS, except as
`color-mix` inputs of those vars.

**Type.** Section heads and the gate sentence are Hahmlet: `--voice`, 620 at 22px. Figures and rows are Pretendard with
tabular numerals. Symbols are set in Pretendard 600, never in monospace.

## 3. Layout: wireframes compared

### A. Three equal card grids, one per question (rejected)

```
[gate][gate][gate][gate]
[book][book][book][book][book][book]…
[zone][zone][zone][zone]…
```

This is the SaaS-card kit (trait 4) three times, which is the "$60k 나열" the owner already dislikes.

### B. Tabs inside the Trading tab (rejected)

```
( 게이트 | 북 | 자리 )
```

This hides two of the three answers behind a click. It is the opposite of "한눈에".

### C. One column, three differently shaped answers (chosen)

```
 ╭ sheet ─────────────────────────────────────────────────────────────╮
 │ Trading Room · PAPER ONLY · 읽기 전용                                │
 │ lead sentence (Hahmlet)                                             │
 │                                                                     │
 │ 가설 게이트 — "통과 0 · 네 가설 모두 페이퍼 북 전" (Hahmlet sentence) │
 │  H1   ①사전등록●─②백테스트●─③통과○─④섀도우●─⑤페이퍼북○   ├──|──┤ 0   │
 │  H1b  ●─●─○─○─○                                       ├─|──┤      │
 │  H2   ●─●─○─○─○                                                    │
 │  H3   ◐ stub ─ (proxy row, 판정 제외)                               │
 │                                                                     │
 │ 페이퍼 북 — 가설 북 0 · 레거시 11                                     │
 │  name         badges        수익률   spark    MDD ▇▇▁   체결·승·R  원장 │
 │  …rows sorted by return…                                            │
 │                                                                     │
 │ 좋은자리 후보 — 지금 유효 N · 후보 · 섀도우                              │
 │  ┌card┐ ┌card┐ ┌card┐   each: SYMBOL 숏  | ruler | 진입·손절·TP·만료   │
 │                                                                     │
 │ (existing: 봇별 성적, 출처, KPI, 주의, SR, 트레이딩룸, 엔진, 원장…)      │
 │ 연구 증빙 · 원장과 검증 (static foot; no books, no positions)         │
 ╰─────────────────────────────────────────────────────────────────────╯
```

- **Mid width (980).** The gate rows keep the ladder and drop the whisker under it. Book rows become two-line rows:
  name and badges on line 1, figures on line 2. Zones go two-up.
- **Phone (390).** One column. The ladder shrinks to five dots with the current step named in words. Zone cards are
  full width with the ruler on the left.
- **Alignment.** Everything is left-aligned on the sheet's text edge. Numerals are right-aligned inside their own
  columns only.

## 4. Principles for this brief

1. **Say the verdict in words first, then show it.** Each block opens with one Hahmlet sentence built from the data,
   for example "통과한 가설 없음 · 0/38 변형". The visual repeats that sentence; it never replaces it.
2. **Never upgrade a claim.** The badge is "후보 · 섀도우", never "검증됨". A field that does not exist renders as
   "없음". Proxy results are labelled "프록시 · 판정 제외" and are kept out of the PASS count.
3. **Plain words only.** No `:8771`, no unit names, no `~/…`, no raw error JSON. An upstream error becomes "응답 없음"
   or "시간 초과".
4. **Boldness in one place: the price ruler.** The ladder, the whisker and the MDD bar are hairline-quiet: nacre for
   done and cinnabar for loss, with no sheen. Only the ruler's entry band carries the nacre sheen at low opacity, so the
   eye lands on "where".
5. **No motion added, and nothing folds.** The Trading room has a standing invariant, enforced by
   `TradingRoom.test.tsx`: no controls on the page (no button, input, `details` or `summary`). The links allowed are
   hash links to its own sections and new-tab `https` links. So the 연구 증빙 block is a static section at the foot of
   the page, not a fold. Zones beyond the first nine become a compact static list (symbol, side, entry band, time
   left, source), not a "더 보기".
   *Exception (owner card, pre-deploy):* on the phone (≤720px) each 좋은자리 card folds behind one closed `details`.
   Symbol, side, badge, entry band and time left stay in view. The ruler, the four prices, 무효 조건, rationale and
   source sit inside the fold. On wider screens the card is unchanged and has no fold. The rest of the page still has
   no controls.

## 5. Self-review against the calibration list

- Cream and terracotta: no. This is the inherited lacquer.
- Near-black with one acid accent: the base is the BRIEF20 umber with three state colours, not one accent.
- Broadsheet hairlines everywhere: no. The rows sit in raised panels with tiered radii.
- Identical card grid: rejected explicitly (A). Only the zones are cards, because each zone is a separate object with
  an expiry.
- Eyebrow labels, all-caps and `A · B · C` meta strings: the existing hub uses `·` joins in notes. I keep them where
  the hub already does, and I do not add uppercase eyebrows. "PAPER" stays because it is the engine's own mode word,
  and it appears as a badge, not as an eyebrow.
- Revision made after this review: my first plan drew the books as a 4-up card grid with sparklines. That is trait 4,
  and it is exactly what the owner calls "$60k 나열". I changed it to return-sorted rows with a drawn MDD bar.
