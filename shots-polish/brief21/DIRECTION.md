# BRIEF21 direction: the 개요 answers three questions

## Subject, audience, job
- **Subject.** MSG, an owner's console over a set of agents that learn, fix and check work in a loop (학습·보완·검증).
- **Audience.** One owner, on a phone over Tailscale or on a desktop, who checks in a few times a day.
- **Job of the 개요.** In one look, answer:
  1. what the agents did on their own since the last look;
  2. where time is leaking;
  3. what only the owner can decide.
- Everything else is reached on request.

## Why BRIEF19/20 failed the owner
- **A list to read, not answers.** The 개요 put several lists in front of the owner: 먼저 볼 것, the whole 추천 queue, the 승인함, nine mode rows and 리서치. Each one was honest, but the owner still had to work out what to look at.
- **Raw text on screen.** Alert text went to the screen as written: unit names, slugs, `(exit-code)` and raw error JSON.
- **The 980px split.** `@container page (min-width: 980px)` gave a 1.65fr / 1fr split. Just above 980 this left a narrow text column next to a tall, mostly empty side panel.

## Plan

### Kept from BRIEF20
- **Tokens.** Lacquer frame, inset sheet, Hahmlet as the voice face, and nacre/amber/cinnabar for 정상/주의/장애. No new colours.

### Type
- One display-size sentence. Its words come from the priority:
  - 정하실 일 N건만 보시면 돼요, when there are decisions;
  - otherwise X에서 시간이 가장 많이 새고 있어요;
  - otherwise 정하실 일도, 막힌 곳도 없어요.
- Three section titles at 20px, in Pretendard.
- The 에이전트가 한 일 tallies use the Hahmlet figure.

### Layout
The layout follows the page container, not the viewport.

```
≥1080                         640–1079                         <640
sentence                      sentence                         sentence
[ inlay: 9 across ]           [ inlay 5+4 ]                    [ inlay 3×3, no figures ]
did | leaks | decide(raised)  [ decide: one row per request ]   decide (when it has any)
                              leaks | did                      did
                                                               leaks
folds: 추천 · 승인함 · 한도 · 기록 · 서버  (one ruled line each, closed)
```

### Principles
- **No column narrower than its text needs.** No layout puts a narrow text column next to an empty one. Korean wraps at word boundaries (`word-break: keep-all`).
- **One raised surface below the inlay.** Only 정하실 일 gets one, and only when it holds something.
- **Human Korean on the 개요.** Text goes through `humanize()`. When a line can't be made human, the row says `확인이 필요한 알림` rather than showing machine output.
- **Missing data is named, not filled.** For example: 아직 없음, 시작 기록 없음, 작업 기록을 읽지 못했어요.

## Second pass: the plan against the defaults
- **Tally above the done list.** The first draft used three big-number KPI cards for 배움/보완/검증, which is the SaaS-card default. Now it's a hairline-ruled `dl` sitting above the list it counts, with 아직 없음 in place of a zero.
- **No numbered markers on the leak list.** The first draft numbered the leaks 01/02/03. The list is a ranking, not a sequence, so the numbers came out. The order is stated once instead: 급하고 오래된 순.
- **No accent colour on the decide card.** The decide card was going to get a cobalt edge. It uses the existing raised-panel depth instead, so the only accents left on the page are status colours.
