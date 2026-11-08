/**
 * 팀 물량 화면용 라벨 근거 **스냅샷**(읽기 전용 사본). 원본 파일·라벨 DB는 바꾸지 않는다.
 *  - registry: ~/arbitrage-nexus/config/label_evidence_20261105.json (오너 승인 11-05) — 여기 있는 (체인·주소)만 '확정'.
 *  - audit: ~/jobs/kol-bitpanda-20261109/REPORT_TEAM.md §4 (2026-11-09 05:55 KST, 읽기 전용 감사) — 외부 태그/추정 분류.
 *  여기 없는 주소는 전부 '미확정' 이다. 이 스냅샷은 화면 표기용이며 소유를 새로 판정하지 않는다.
 */
export type RegistryEntry = { chain: string; addr: string; coin: string; cat: 'team' | 'insider' | 'lock'; type: string; ref: string; note: string };
export type AuditSource = { file: string; line?: string | number; prio?: number; cat?: string; conf?: string; date?: string; first_commit?: string; relabel?: string; relabeled?: string; git?: string; note?: string; src?: string; label_ts?: string; prev_label?: string; basis?: string; role?: string; ui_label?: string };
export type AuditEntry = {
  ui_label: string | string[];
  class: 'external-claimed' | 'inferred' | 'unverified';
  actor: string;
  team_assumption: 'valid' | 'invalid' | 'unverified';
  external: Record<string, string | boolean | null>;
  sources: AuditSource[];
  events_7d: Record<string, unknown>;
  caveat: string;
};

export const REGISTRY = {
  file: 'config/label_evidence_20261105.json',
  date: '2026-11-05',
  approved: '오너 승인 11-05 labelfix',
  entries: [
    { chain: 'base', addr: '0x4ef72e67e6a7c37ea1378fe2adf811d711422e5d', coin: 'AXIS', cat: 'insider', type: 'public_report', ref: 'https://t.me/s/investigations/370', note: 'ZachXBT 원문 주소 명시 + receipt 0x7fe89d00…6e53' },
    { chain: 'base', addr: '0x66612012c5ad9b2fed81d09a9ab429b5285b2c62', coin: 'AXIS', cat: 'insider', type: 'public_report', ref: 'https://t.me/s/investigations/370', note: '팀 멀티시그 배분 직접 수령·DEX 매도' },
    { chain: 'base', addr: '0xcc279c2499bcf4bd0f169c2d3f333243473242f7', coin: 'AXIS', cat: 'insider', type: 'public_report', ref: 'https://t.me/s/investigations/370', note: 'receipt 0x686962f9…ad70 5d3b→cc27 10M' },
    { chain: 'base', addr: '0xe69d8d6b9b7f9056eda455b76384e9748749f4d1', coin: 'AXIS', cat: 'insider', type: 'public_report', ref: 'https://t.me/s/investigations/370', note: '매도대금 USDC 보유 클러스터로 지목' },
    { chain: 'ethereum', addr: '0x674d418d98c41a7126a8382a62fb2ee64a445cbf', coin: 'ENSO', cat: 'lock', type: 'vesting', ref: 'https://eth.blockscout.com/api/v2/smart-contracts/0x674d418d98c41a7126a8382a62fb2ee64a445cbf', note: '선형 베스팅 계약(730일), 수혜자 신원 미확정' },
    { chain: 'ethereum', addr: '0x8e8d8015a7ffa49c83ee7a8773b0f69380cc6552', coin: 'YGG', cat: 'team', type: 'official', ref: 'https://yieldguild.io/news/', note: "YGG 공식 2026-01-15 발표 Ethereum Treasury Wallet + Etherscan 'Yield Guild Games: Safe Multisig'" },
    { chain: 'ethereum', addr: '0x99557e10c75b079ec5ba0f1e5fc081dd12b4f3e5', coin: 'BREV', cat: 'team', type: 'official', ref: 'https://www.binance.com/en-ZA/research/projects/brevis', note: 'Binance Research TGE 표 Ecosystem Development' },
    { chain: 'base', addr: '0xe261b366f231b12fcb58d6bbd71e57faee82431d', coin: 'ELSA', cat: 'lock', type: 'sablier', ref: 'https://basescan.org/tx/0x9fc08495cb01d04fa55744168e45b5be169cebfcd06dfddea5b9b298aa20c673', note: 'Sablier v3 Lockup(ELSA 스트림 2409)' },
  ] as RegistryEntry[],
};

export const AUDIT = {
  file: '~/jobs/kol-bitpanda-20261109/REPORT_TEAM.md §4',
  asof: '2026-11-09 05:55 KST',
  label_snapshot: 'L20261109-0544-0abddbf5a6',
  entries: {
    'ethereum:0xf8191d98ae98d2f7abdfb63a9b0b812b93c873aa': {
      ui_label: 'Wintermute 4', class: 'external-claimed', actor: 'mm', team_assumption: 'invalid',
      external: { etherscan_tag: 'Wintermute 4', checked: '2026-11-09', owner_verified: false, url: 'https://etherscan.io/address/0xf8191d98ae98d2f7abdfb63a9b0b812b93c873aa' },
      sources: [
        { file: 'config/label_overrides_20261020_forensic.json', prio: 1, cat: 'mm', conf: 'med', date: '2026-10-20' },
        { file: 'config/key_wallets.json', line: '41-48', prio: 3, cat: 'cex(문장 분류)', first_commit: '1bfa906 2026-09-22 17:47', relabel: 'a1e1def 2026-09-23 05:29 / fea6310 2026-09-25 16:23' },
        { file: '~/.local/state/manual_wallets.json', prio: 7, cat: 'bot', relabeled: '2026-09-15' },
      ],
      events_7d: { n: 45, coins: ['BILL', 'FET', 'MASK', 'NIL', 'SYN', 'YGG', 'ZAMA'], cex: 27, cex_med: 9, dex_swap_false: 6, move: 3 },
      caveat: '교차거래소 재고 회전. cex 도착≠매도, dex 6건 전부 스왑 아님. 팀 물량 상태 판정에서 제외 권고.',
    },
    'ethereum:0xa6e96a0be614f9bbb5efe7dbedf03a9ccc7535e4': {
      ui_label: 'MM-A 본체 1.17M infer…', class: 'inferred', actor: 'mm_candidate', team_assumption: 'invalid',
      external: { etherscan_tag: null, blockscout_tag: null, checked: '2026-11-09', url: 'https://etherscan.io/address/0xa6e96a0be614f9bbb5efe7dbedf03a9ccc7535e4' },
      sources: [
        { file: 'config/key_wallets.json', line: '1941-1948', prio: 3, cat: 'mm', conf: 'inferred', git: 'uncommitted', relabeled: '2026-10-11 (manual_wallets.json key_wallets_brev_edu_20261011)' },
        { file: 'config/turning_points.json', line: '1080-1082,1179,1210', note: 'TGE 때 팀이 3.3M 공급한 계열 — 신원 추정' },
      ],
      events_7d: { n: 6, coins: ['BREV'], cex: 6, usd_total_db: 69933 },
      caveat: "라벨 잘림으로 '117M 분배' 로 오독됨. 1.17M 은 10-11 메모 잔고. cex 도착≠매도.",
    },
    'bsc:0x317b31c2458e4593ba32d2692a330efcc19c2935': {
      ui_label: ['운전 허브 #317b', 'AKE 운전 추정 #2935'], class: 'inferred', actor: 'driver_suspect', team_assumption: 'unverified',
      external: { bscscan_tag: 'unchecked(Cloudflare)', local_cache: null, url: 'https://bscscan.com/address/0x317b31c2458e4593ba32d2692a330efcc19c2935' },
      sources: [
        { file: 'config/key_wallets.json', line: '1177-1191', prio: 3, cat: 'mm', conf: 'memo', first_commit: '1bfa906 2026-09-22 17:47', basis: 'pump-drive/cases/AKE-20260920.md (리포에 없음)' },
        { file: '~/.local/state/manual_wallets.json', prio: 7, cat: 'unknown', conf: 'inferred', role: 'cohort/operator_suspect' },
        { file: '(none)', ui_label: 'AKE 운전 추정 #2935', note: '현재 라벨 표·설정에 없음. team_flow_event 2026-11-08 17:41 1행에만 박제 — 11-05 labelfix 생성기 라벨 드리프트' },
      ],
      events_7d: { n: 13, coins: ['AKE'], cex: 8, cex_med: 5 },
      caveat: "같은 주소 라벨 2개. 11-08 17:21 게이트 '추정' 입금주소 도착 1건이 AKE '매도 중' 을 만듦. 도착≠매도.",
    },
    'bsc:0x28aee52c2dfd391fb5028615c930a9a7b43ca19b': {
      ui_label: 'MM 봇 #9b19', class: 'inferred', actor: 'mm_bot(multi-token)', team_assumption: 'invalid',
      external: { bscscan_tag: 'unchecked(Cloudflare)', local_cache: null, code: 'EIP-7702 delegated → 0x63c0c19a282a1b52b07dd5a65b58948a07dae32b', url: 'https://bscscan.com/address/0x28aee52c2dfd391fb5028615c930a9a7b43ca19b' },
      sources: [
        { file: 'config/label_overrides_20261019.json', line: 207, prio: 1, cat: 'mm', conf: 'inferred', date: '2026-10-19', prev_label: 'AGT MM Bot 3 (ARIA 명단)' },
        { file: '~/.local/state/label_lookup_cache.json', prio: 7, cat: 'bot', src: 'neo4j:desk_watchlist', label_ts: '2026-08-24' },
      ],
      events_7d: { n: 20, coins: ['4', 'AIN', 'AKE', 'APR', 'ARIA', 'COLLECT', 'ESPORTS', 'RAVE', 'TAC'], dex_swap_true: 6, dex_swap_null: 14 },
      caveat: "라벨 해시 #9b19 ≠ 주소 끝 a19b. swap=null 14건 중 최소 1건(ARIA 11-06 23:10)은 영수증상 실제 스왑 — null 은 '미확인' 이지 '아님' 이 아님.",
    },
  } as Record<string, AuditEntry>,
};
