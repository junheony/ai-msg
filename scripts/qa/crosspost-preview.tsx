/**
 * BRIEF_CROSSPOST preview page: the 영상 › Shorts 공장 view built from the test fixture (CROSSPOST + XP_BLOCKERS), mounted in the
 * real app frame and stylesheets, dark theme. The crosspost API is a stub: it waits, answers like the route, and never runs the
 * script (no network call at all). Bundled and served by crosspost-preview.mjs.
 */
import { createRoot } from 'react-dom/client';
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
import '@fontsource-variable/hahmlet/wght.css';
import '../../src/ui/styles.css';
import '../../src/ui/hub/hub-sections.css';
import '../../src/ui/hub/controls/controls.css';
import '../../src/ui/hub/hub-themes.css';
import '../../src/ui/hub/hub-shell.css';
import '../../src/ui/hub/hub-responsive.css';
import '../../src/ui/terminal.css';
import '../../src/ui/hub/hub-brand.css';
import '../../src/ui/hub/hub-nav.css';
import '../../src/ui/hub/overview.css';
import '../../src/ui/hub/lacquer.css';
import { applyPrefs, DEFAULT_PREFS } from '../../src/ui/prefs';
import { ShortsFactoryHome } from '../../src/ui/hub/ShortsFactoryHome';
import type { CrosspostApi } from '../../src/ui/hub/CrosspostTodo';
import { buildShortsView } from '../../src/server/hub/shorts';
import { CHANNELS, CROSSPOST, HISTORY, LEDGER, NOW, PROBES_OK, STATUS, XP_BLOCKERS } from '../../src/server/hub/__fixtures__/shorts';

applyPrefs({ ...DEFAULT_PREFS, theme: 'dark' });
const j = (v: unknown) => JSON.stringify(v);
const sf = buildShortsView({ status: j({ ...STATUS, blockers: XP_BLOCKERS, crosspost_todo: CROSSPOST }), channels: j(CHANNELS), history: HISTORY, ledger: j(LEDGER), probes: PROBES_OK, probeNote: null }, NOW);
const stub: CrosspostApi = {
  crosspost: (b) => new Promise((r) => setTimeout(() => r({ ok: true, id: b.id, op: b.op, result: 'ok', ...(b.op === 'decide' ? { choice: b.choice } : {}) }), 300)),
};
createRoot(document.getElementById('root')!).render(
  <div className="hub-main" data-mode="video">
    <div className="hub-page" data-testid="hub-mode-video" data-mode="video">
      <ShortsFactoryHome sf={sf} now={NOW} crosspostApi={stub} />
    </div>
  </div>,
);
