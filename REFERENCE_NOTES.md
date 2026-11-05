# REFERENCE_NOTES — BRIEF19

All references were opened for real in headless Chromium (Playwright, 1440×900 viewport, one shot at load and one after scrolling), on 2026-11-06 (KST). Times below are KST, taken from the screenshot files.

Downscaled copies of the first shots are in `shots-polish/brief19/references/`. Only the URLs listed here were opened. Nothing was filled in from memory.

The goal was to apply their principles to MSG, not to copy their screens.

## Opened

### 1. The Seeker: dashboard category

- (a) Final URL: `https://ref.theseeker.io/?category=dashboard`. The URL from the brief was valid: it returned 200 with the Dashboard filter active and 10,356 references.
- (b) Opened 2026-11-06 05:36:50 KST. Evidence: `references/ref_theseeker_io_category_dashboard.jpg`.
- (c) Observed:
  - The index is a grid of real product dashboards.
  - Almost every strong one opens with a sentence, not a chart.
  - Colour is reserved; most boards are neutral ink on one ground.
- (d) Applied: this set the frame for the redesign. The 개요 is a briefing that opens with a sentence, not a status board.

### 2. The Seeker r/13285: AI advisor escalation (the key pattern)

- (a) `https://ref.theseeker.io/r/13285`
- (b) 05:38:28 KST. Evidence: `references/ref_theseeker_io_r_13285.jpg`.
- (c) Observed:
  - A greeting plus one sentence that says what was handled and what is left ("answered 39 of 47 without you").
  - A thin 5-cell KPI strip under it.
  - A "Needs you 8" list where only the first item is open: what is known, why it needs you, then the actions.
  - The other items are one-line rows with a badge.
  - The secondary context sits in a narrower right column.
- (d) Applied:
  - The 개요 h1 is now one sentence ("결정할 일 1건이 기다려요"), with the figure band right under it.
  - 추천 다음 작업 became one numbered queue: the first item is open with 근거, 결정하면 and 보류 / 진행; the rest are one line each and open in place.
  - The 승인함 and limits sit in the right column.

### 3. The Seeker r/13309: student-aid dashboard

- (a) `https://ref.theseeker.io/r/13309`
- (b) 05:37:51 KST. Evidence: `references/ref_theseeker_io_r_13309.jpg`.
- (c) Observed:
  - A greeting plus a one-line summary, then a 4-stat strip.
  - A ranked table with a "Why ranked" column that keeps the reason next to the rank.
  - A right-hand explain panel.
  - The sidebar is grouped under small headings.
- (d) Applied:
  - Each queue row shows its first piece of evidence (`rec-peek`) next to the number, so the reason sits with the rank.
  - The sidebar has three group headings (작업 공간, 운영과 제작, 읽을거리).

### 4. The Seeker r/13299: payment compliance

- (a) `https://ref.theseeker.io/r/13299`
- (b) 05:38:00 KST. Evidence: `references/ref_theseeker_io_r_13299.jpg`.
- (c) Observed:
  - A KPI strip at the top.
  - Approval steps as a checklist in a separate right column, kept apart from the main content.
- (d) Applied: the 승인함 moved out of the page flow into the right column of the work area, beside the queue that points into it.

### 5. The Seeker r/13312: AI invoice review queue

- (a) `https://ref.theseeker.io/r/13312`
- (b) 05:38:10 KST. Evidence: `references/ref_theseeker_io_r_13312.jpg`.
- (c) Observed:
  - A three-pane review layout: a priority list, the document, and the extracted fields.
  - The list is ordered by urgency.
  - The selected item is the only one that is raised.
- (d) Applied:
  - Only the open queue item gets a raised surface.
  - Every other row is a hairline row, with no card for each item.

### 6. The Seeker r/13322: mortgage refinance

- (a) `https://ref.theseeker.io/r/13322`
- (b) 05:38:19 KST. Evidence: `references/ref_theseeker_io_r_13322.jpg`.
- (c) Observed:
  - Near-black ink on a light ground; colour appears only where something changed.
  - The greeting and summary sentence carry the page.
  - A "First on today's list" block sits right under the KPIs.
- (d) Applied:
  - 정상 is ink, not colour: grey state chips and grey dots in the band.
  - Amber and red are the only interruptions.
  - 먼저 볼 것 sits directly under the band and is capped at four items, with a link to the rest.

### 7. scrolltide

- (a) `https://www.scrolltide.co/` (redirected from `https://scrolltide.co`)
- (b) 05:37:01 KST. Evidence: `references/scrolltide_co.jpg`.
- (c) Observed:
  - One huge, tight display headline as the single hero statement.
  - Everything around it is quiet.
  - One filled pill CTA plus a ghost one.
  - Library cards with name, category and a badge.
- (d) Applied:
  - The 개요 sentence is the one display-size element on the page (Pretendard, weight 760, tracking −.045em, 30→52px).
  - In the queue, the only filled button is the primary action; 보류 is ghost.

### 8. navbar.gallery

- (a) `https://www.navbar.gallery/` (redirected from `https://navbar.gallery`)
- (b) 05:37:12 KST. Evidence: `references/navbar_gallery.jpg`.
- (c) Observed:
  - A left sidebar of icon plus label rows.
  - The active item is a filled tile.
  - A collapse toggle, with group titles above the rows.
- (d) Applied: at 1280px and wider the 72px icon rail becomes a 212px labelled sidebar, with icon plus label rows, a filled active tile and group headings.

### 9. navbar.gallery: side-bar type

- (a) `https://www.navbar.gallery/type/side-bar`
- (b) 05:38:37 KST. Evidence: `references/www_navbar_gallery_type_side_bar.jpg`.
- (c) Observed:
  - Sidebars group links under small muted headings.
  - The width holds labels on one line.
  - Status marks stay small and on the icon.
- (d) Applied: group headings are small and muted, and the state dot stays on the icon.

### 10. navbar.gallery: Browserbase

- (a) `https://www.navbar.gallery/navbar/browserbase`
- (b) 05:38:46 KST. Evidence: `references/www_navbar_gallery_navbar_browserbase.jpg`.
- (c) Observed:
  - A mega dropdown grouped by title plus description.
  - On mobile it collapses to list rows with chevrons.
- (d) Applied: on a phone the mode list is rows, each with one chevron button (열기 ›), instead of a card grid.

### 11. cta.gallery

- (a) `https://www.cta.gallery/`
- (b) 05:39:04 KST. Evidence: `references/www_cta_gallery.jpg`.
- (c) Observed: one CTA per surface, with sidebar categories as icon tiles.
- (d) Applied:
  - Each queue item and each mode row has one action.
  - The 결정 대기 cell is itself the one way to the 승인함.

### 12. styles.refero.design

- (a) `https://styles.refero.design/`
- (b) 05:39:14 KST. Evidence: `references/styles_refero_design.jpg`.
- (c) Observed:
  - A centred hero with search.
  - Suggestion chips marked with ↳.
  - Very little chrome.
- (d) Applied: kept only the restraint. Section heads are a sentence-case title plus one muted note, with no eyebrows, panels or icons.

## Not opened

These were optional and were not opened: footer.design, supahero.io, 3dicons.co, glass.samasante.com, Mobbin, Godly and 21st.dev. Nothing above draws on them.

## frontend-design skill

- Loaded with the Skill tool (`frontend-design`), base directory `/home/max/.claude-c/skills/frontend-design` (a copy is also at `~/.claude/skills/frontend-design/SKILL.md`).
- It requires a two-pass plan (colour, type, layout and principles, reviewed against generic defaults), one bold element, and numbering only for real sequences.
- It also asks to avoid ALL-CAPS eyebrows, middle-dot meta strings, '→' on buttons and identical card kits.
- Finally it requires screenshot self-critique, visible focus and reduced motion.
- How each of these was met is in REPORT.md under BRIEF19.
