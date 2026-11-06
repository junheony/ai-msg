# DESIGN_DIRECTION: BRIEF20, 칠과 자개 (Lacquer and Nacre)

Written **before** any BRIEF20 product code, following the `frontend-design` skill
(`~/.claude-c/skills/frontend-design/SKILL.md`, sha256 `d9197063…d1c3`, the same file as the copy the harness loaded from
`~/.claude-b/skills/frontend-design`). The skill's process is: ground the design in the subject, plan tokens (colour as
4–6 named hex, type roles, layout as ASCII wireframes compared, principles), review the plan against the generic
defaults and revise, then build and critique from screenshots. Each step is below, in that order.

Evidence that this file came first: it is the first BRIEF20 file written. The type and colour specimen
`shots-polish/brief20/direction/specimen-v1.png` was rendered from a scratch HTML file before any `src/` file was touched.

## 0. Subject, audience, job (the skill's grounding step)

- **Subject.** MSG is one owner's private command room. It holds agent terminals, NEXUS (arbitrage, simulated), a paper
  trading room, video and game studios, a farm of market-maker printers (OPS), UPDOWN and QUANT bots (paper), a
  posting bot and a research desk. It is not a SaaS for teams. It is a personal instrument that is opened many times a
  day, mostly on a phone, sometimes on a Fold, and at a desk at night.
- **Audience.** One owner. They are Korean, fluent in markets, impatient with developer chrome, and want it to feel
  like a product they would pay for.
- **Primary job.** Say in one glance whether anything needs the owner. Make the one decision easy. Keep everything else
  one tap away.
- **Why the last three passes read as "the same".** BRIEF16, 18 and 19 all sat on a neutral near-black graphite with one
  saturated accent (pine, then cobalt), a flat full-bleed page, Pretendard everywhere, and borders as the only depth.
  That is trait 2 of the skill's calibration list: a near-black ground with one bright accent. Changing the accent hue
  or the order of blocks does not change that read. BRIEF20 therefore changes the **material, the frame, the type
  family and the depth model** together.

## 1. Direction in one paragraph

**칠과 자개, lacquerware with mother-of-pearl inlay.** The product is a lacquer case. The shell (rail, top bar, phone tab
bar) is the black-brown lacquer frame. Every page is a raised **sheet** set into that frame with a large radius and real
depth, so the content area reads as an object, not a window background. Healthy things are inlaid **nacre**: pale,
cool and faintly iridescent. Trouble is **amber glaze** or **cinnabar**. Headlines and the sentences that say what is
happening are set in **Hahmlet**, a contemporary Korean serif with sharp wedges, so the product's voice is a person's
voice, not a log line. Data and controls stay in Pretendard, tight and tabular. The material comes from the subject:
a Korean owner's personal object, kept on the desk and handled daily, closer to a 나전 card case than to a
monitoring wall.

## 2. Tokens

### Colour (named, dark)

| Token | Hex | Role |
|---|---|---|
| `칠흑 lacquer` | `#140e0c` | The frame: rail, top bar, phone tab bar, the inlay tray recess |
| `옻 umber` | `#1d1614` | The sheet (`--bg`). Every page ground |
| `옻 raised` | `#28201d` | Panels on the sheet (`--panel`), the open queue item |
| `한지 hanji` | `#f3ece4` | Ink (`--fg-strong`); `--fg` `#e7ded5`; muted `#bcaea3`; faint `#a39286` |
| `자개 nacre` | `#a8d2ee` | The one interactive colour: links, focus, the current place, the filled button (dark ink on it) |
| `호박 amber` | `#f0b04a` | 주의 |
| `주 cinnabar` | `#ff7a5c` | 장애, losses |

The nacre sheen, used only in the inlay (section 5): a 118° gradient `#cfe5f5 → #f6efe9 → #f0d4cc → #bfdcf1`. Ice,
pearl, blush, ice. There is no lilac or violet stop, so it can never read as the banned purple gradient. There is no
green anywhere, so the hue band 75–175° stays empty.

### Colour (named, light: 한지 sheet in a lacquer case)

| Token | Hex | Role |
|---|---|---|
| `칠 frame` | `#1e1613` | The frame stays lacquer in daylight: a dark case around a paper sheet. This is the most visible "new product" cue |
| `한지 sheet` | `#fbfaf8` | `--bg`; panels `#ffffff`; raised `#f3f0ec`. A cool off-white, not the cream `#f4f1ea` the skill flags |
| `먹 ink` | `#1a1311` | `--fg-strong`; `--fg` `#2a211d`; muted `#5b4f48`; faint `#6b5e56` |
| `자개 deep` | `#1d5f8f` | Interactive and current place on paper. The filled button is `#1d5f8f` with white ink |
| amber / cinnabar | `#a35400` / `#c0391f` | 주의 / 장애 on paper |

### Type

- **Hahmlet Variable** (shipped with the app; already used by 리서치) is the **display and voice** face, for:
  - the 개요 sentence and every mode page's lead sentence
  - page titles and section heads
  - the big figures in the KPI strips

  Weights are 560 for the sentence, 620 for section heads and 520 for figures. Tracking is −.035em at display size and
  −.015em at section size.
- **Pretendard Variable** is the **working** face, for body, rows, chips, buttons and tables. It uses tabular figures
  in data, weight 450 for body and 600 for names.
- **Scale.** The ratio is about 1.25, from the Elements of Typographic Style progression, at the reading size of 16:
  13 / 14 / 16 / 20 / 25 / 32 / 44 / 64.
  - The 개요 sentence is 44 to 64 (clamp).
  - A mode lead is 28 to 40.
  - Section heads are 22.
  - KPI figures are 32.
- **Line length** stays at or under about 70 characters for reading text (`max-width: 68ch` on lead details and notes).
  The serif display gets line-height 1.12. Body is 1.55.
- **No all-caps labels and no eyebrows.** Labels are sentence case Pretendard 13 muted, placed under or beside what
  they label, never above a heading as decoration.

### Radius and depth (tiered by role, not one radius on everything)

| Thing | Radius | Depth |
|---|---|---|
| Sheet | 24 (desktop), 20 top-only (phone) | One cast shadow onto the frame, plus a 1px lit top edge |
| Panel and inlay tray | 16 | No border. A fill one step up, plus an inset 1px top highlight |
| Row, input and inlay tile | 8 | None; hairline separators |
| Chip and button | full | None; the filled button is solid nacre |

### Motion

**One** orchestrated moment: when the 개요 mounts, a single light sweep crosses the nacre tiles of the inlay (about 1.4s,
once). Everything else is still, apart from motion that answers an action (opening a queue item, the existing
details chevrons). All of it is off under `prefers-reduced-motion: reduce`. The BRIEF19 sentence rise is removed, so
the sweep is the only entrance.

## 3. Composition: three wireframes compared (the skill's ASCII ideation step)

### A. Status wall (rejected)

```
┌rail┐┌──────────────────────────────────────────────┐
│    ││ [KPI][KPI][KPI][KPI][KPI][KPI]                │
│    ││ [card][card][card]                            │
│    ││ [card][card][card]                            │
│    ││ [card][card][card]                            │
└────┘└──────────────────────────────────────────────┘
```

This is the default AI dashboard: a big-number strip and the identical card grid the brief forbids. It is what
BRIEF16 was. Rejected.

### B. Editorial column (rejected)

```
┌rail┐  sentence ───────────────────────────────
│    │  one figure strip, hairlines
│    │  ── queue ──────────────── │ inbox
│    │  ── rows ───────────────────────────────
└────┘  (flat page, borders only, full-bleed)
```

This is roughly BRIEF19. It has a good order but no depth and no object. It reads as the same product in a new colour,
which is exactly the owner's complaint. Its order (sentence, figures, one queue, rows) is kept; its flatness is not.

### C. Lacquer case and inlaid sheet (chosen)

```
 lacquer frame (rail + top bar on the same dark ground, no borders)
 ┌───────┐ ╭──────────────────────────────────────────────────────╮
 │ MSG   │ │ 11월 1일 (일) 20:00                       새로고침    │
 │ 개요 ● │ │                                                      │
 │ 터미널 │ │ 결정할 일 1건이                                       │  ← Hahmlet 64
 │ NEXUS │ │ 기다려요                                             │
 │ ...   │ │ ┌──────── inlay tray (recessed lacquer) ────────────┐│
 │       │ │ │▓nacre▓│▒amber▒│▒amber▒│▓nacre▓│▒amber▒│ … 9 tiles   ││ ← the bold place
 │       │ │ │터미널 주의│NEXUS 주의│…  each tile opens its mode  ││
 │       │ │ └───────────────────────────────────────────────────┘│
 │       │ │ 결정 대기 1 · 자료 40/43 · 한도 71% (plain figures)   │
 │       │ │                                                      │
 │       │ │ 먼저 볼 것                 │ 승인함 (raised panel)    │
 │       │ │ ─ rows ─                   │ 계정 한도                │
 │       │ │ 추천 다음 작업 (queue)      │                          │
 │       │ │ 모드별 상태 (rows)                                    │
 │       │ ╰──────────────────────────────────────────────────────╯
 └───────┘        ↑ sheet: radius 24, cast shadow onto the frame
```

On a phone, the sheet runs edge to edge with its top corners rounded. The frame shows as the top bar and the bottom tab
bar. The inlay becomes a 3×3 grid of tiles.

On a mode page, the same sheet carries a masthead:
- mode name with its state chip, in Pretendard 15/600
- the mode's own sentence in Hahmlet 28–40, about 2 lines at most
- the KPI strip as one raised panel with Hahmlet figures

Below the masthead come 주의, panels and folds.

**Alignment.** Everything is left-aligned on one text edge inside the sheet (48px desktop, 20px phone). Nothing is
centred except numerals inside tiles. There are no centred hero blocks.

## 4. Composition principles

1. **The frame is the brand.** The lacquer case and the inset sheet are on every tab, terminal included. Side by side
   with an older shot, the product is recognisable from the silhouette alone.
2. **Voice in serif, work in sans.** A sentence that says what is happening is Hahmlet. A thing you read off or press
   is Pretendard.
3. **Depth means "this is a separate object".** Only three levels exist: frame, sheet, raised panel. Borders are kept
   for separating rows, not for drawing boxes.
4. **Colour is a state, not a decoration.** Nacre means pressable, or here and well. Amber and cinnabar mean trouble.
   Everything else is hanji or umber ink.
5. **Generous, not loose.** Sheet padding is 48 on desktop, sections are 40 apart and rows 14 apart. The type scale,
   not boxes, makes the hierarchy.

## 5. The one bold place: the 자개 inlay on the 개요

Under the sentence, the nine modes are inlaid into a recessed lacquer tray as nine tiles, in rail order. Each tile
carries:
- the mode name
- the state in words
- one short figure

A healthy tile is nacre: the pearl sheen at low opacity over lacquer, with a bright nacre edge. A 주의 tile is amber
glaze. A 장애 tile is cinnabar. An idle or off tile is bare lacquer. Each tile is a button that opens its mode, and
the light sweep crosses the tiles once on mount.

This replaces BRIEF19's "모드 n/9" cell with nine ticks, and it is the thing the owner should remember.

Everything around it stays quiet: the figure line under it is plain text, the queue is rows, and the side panels are
flat.

## 6. Second pass: the plan reviewed against the generic defaults

Each line names the first idea, why it failed the review, and the revision.

- **Warm cream paper plus a serif.** The light theme's first idea was cream `#f4f1ea` with Hahmlet. That is trait 1
  exactly. Revised: the light sheet is a cool off-white `#fbfaf8` held inside the **dark lacquer frame**, and the
  accent is deep nacre blue, never terracotta.
- **Near-black plus one bright accent.** Lacquer black with nacre blue risked trait 2. Revised in three ways:
  - The ground is not one flat near-black. There are three visible material levels (frame `#140e0c`, sheet `#1d1614`,
    raised `#28201d`) with a real cast shadow between frame and sheet.
  - The accent is a pale pearl used as a fill with dark ink, not a neon line.
  - Healthy is pearl, which is a material, not a signal colour.
- **Inlay as solid colour blocks.** The first specimen (`specimen-v1.png`) filled warn tiles with solid amber. With 7 of
  9 modes in 주의, the tray became an amber wall, so the bold place shouted. Revised (`specimen-v2.png`): every tile is
  lacquer, with the state as a glaze at low opacity and a 3px inlaid edge. Nacre stays the brightest thing only when
  it is earned.
- **Hahmlet everywhere.** Setting chips and tables in the serif was considered and rejected: the numerals in dense
  tables lose rhythm. The serif is only for sentences, titles and hero figures.
- **Template chrome.** The plan keeps the BRIEF19 rules: no ALL-CAPS eyebrows, no `A · B · C` in new copy, no `→` on new
  buttons, no monospace for small labels, and numbering only on the real queue order. New copy stays plain Korean.
- **Card grid.** The OPS printers and other tabs use card grids. They are restyled as raised panels with no border,
  and the 개요 has no card grid at all.

## 7. References used (principles only; screens not copied)

From `REFERENCE_NOTES.md` and `shots-polish/brief19/references/`:
- **The Seeker r/13285 and r/13322.** A sentence carries the page, and only the first item of the queue is open.
  Kept from BRIEF19, now set in the voice face.
- **scrolltide.co.** One atmospheric hero moment with a single orchestrated light, and everything under it quiet.
  This became the single nacre sweep on the inlay, not glows scattered across the page.
- **styles.refero.design.** A serif display at moderate weight next to a plain sans UI reads premium without
  decoration. This set the Hahmlet/Pretendard split and the 560 weight, not 800.
- **navbar.gallery (side bar type).** Grouped labelled navigation with a filled active tile. The rail keeps its groups,
  now on the lacquer frame, and the active tile becomes a nacre-edged inlay piece.
- **The Seeker r/13312.** Only the selected item is raised. This is the depth rule: three levels, and the raised level
  is rare.

## 8. Kept as is (from the brief)

- BRIEF17 behaviour: 승인 필요 / 바로 진행, 근거, 진행·보류, and the 직접 입력 fold.
- The hub stays read-only: no trading control buttons, and bots are PAPER ONLY.
- No developer strings on screen.
- Dark and light; phone, Fold7 cover and Fold7 unfolded.
- The arcade and pastel hub themes are left alone; they are opt-in choices in 설정.
