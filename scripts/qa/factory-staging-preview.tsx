/**
 * Factory staging preview: REAL ~/shorts_status copy + real Date.now(). Every action is a stub (no request leaves the page).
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
import type { FactoryApi } from '../../src/ui/hub/FactoryBlockers';
import { buildShortsView } from '../../src/server/hub/shorts';
import { PROBES_OK } from '../../src/server/hub/__fixtures__/shorts';

declare const __XP_STATUS__: string;
declare const __XP_CHANNELS__: string;
declare const __XP_HISTORY__: string;
declare const __XP_LEDGER__: string;
declare const __XP_NOW__: number;

applyPrefs({ ...DEFAULT_PREFS, theme: 'dark' });

const sf = buildShortsView({
  status: __XP_STATUS__,
  channels: __XP_CHANNELS__,
  history: __XP_HISTORY__,
  ledger: __XP_LEDGER__,
  probes: PROBES_OK,
  probeNote: null,
}, __XP_NOW__);

const stub: CrosspostApi = {
  crosspost: (b) => new Promise((r) => setTimeout(() => r({
    ok: true as const,
    id: b.id,
    op: b.op,
    result: 'ok' as const,
    ...(b.op === 'decide' ? { choice: b.choice } : {}),
  }), 200)),
};

const fbStub: FactoryApi = {
  factory: (b) => new Promise((r) => setTimeout(() => r({ ok: true as const, id: b.id, op: b.op, result: 'ok' as const, ...(b.op === 'decide' ? { choice: b.choice } : {}) }), 200)),
};

createRoot(document.getElementById('root')!).render(
  <div className="hub-main" data-mode="video">
    <div className="hub-page" data-testid="hub-mode-video" data-mode="video">
      <ShortsFactoryHome sf={sf} now={__XP_NOW__} crosspostApi={stub} factoryApi={fbStub} />
    </div>
  </div>,
);
