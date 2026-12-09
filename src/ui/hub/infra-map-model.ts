import type { InfraDevice, InfraDisk, InfraJob, InfraLlmServer, InfraNasMount, InfraTailDevice, InfraView } from '../../shared/infra-health';
import { INFRA_DISK_WARN_PCT, INFRA_STALE_S } from '../../shared/infra-health';
import { INFRA_BACKUP_WARN_PCT, INFRA_INODE_WARN_PCT, deviceState, isBackupMount, issuesOf } from './InfraStrip';

/*
 * 개요 맨 위 「인프라 구조도」: which machine runs what, how each one is doing, where data and backups go.
 * Two kinds of fact, never mixed up on screen:
 *  - 실측 (live): everything from GET /api/hub/infra — the collector's ssh/proc reads, the tailnet, the backup jobs' systemd record.
 *    Shown with its measuring time.
 *  - 구성 (static): what runs where, roles, owners, specs and the flows themselves, copied from the 2026-12-07 survey documents.
 *    Shown with the document and its time. Nothing here is a number pretending to be measured.
 * A machine nobody measures says so (「측정 안 됨」 + why); it is never drawn as healthy.
 */

export type Zone = 'home' | 'aws' | 'vercel';
export interface DocRef { doc: string; at: string }
/** The 2026-12-07 survey documents (QUANT/MSG, read only) the static facts come from. */
export const DOCS = {
  cleanup: { doc: '인프라 정리안', at: '12/7 08:45' },
  plan: { doc: 'AWS 이전 계획', at: '12/7 08:20' },
  setup: { doc: '새 서버 세팅 기록', at: '12/7 08:40' },
  msg: { doc: 'MSG 인프라 조사', at: '12/7 07:50' },
  units: { doc: '백업 작업 설정 파일', at: '12/7' },
  owner: { doc: '오너 메모', at: '12/7 14:56' },
  /** the NAS was checked on its own, later than the other boxes */
  nas: { doc: 'NAS 사양 확인', at: '12/7 15:04' },
  /** 「이거 5번 HDD 쓰지 말고 나스로 가는게 맞는거 같은데」 */
  archive: { doc: '오너 결정', at: '12/7 15:40경' },
} as const satisfies Record<string, DocRef>;

/*
 * 사양 (spec): what the box is, from the documents or the owner — never measured, always labelled 사양 on screen and drawn
 * apart from the live figures. A part nobody has written down yet is null and reads 「확인 중」; nothing is guessed.
 */
export interface SpecPart { k: string; v: string | null }
export interface Spec { model: string | null; parts: SpecPart[]; src: DocRef }
/** UGREEN NAS: the owner's model, bays and RAID level. CPU, memory, drives and pool size come from a separate check — fill
 *  them in here (null = 「확인 중」 on screen). */
export interface NasSpec { model: string; bays: string; raid: string; cpu: string | null; ram: string | null; drives: string | null; pool: string | null }
/** Confirmed 2026-12-07 15:04 KST (UGOS 1.19; shares quant·docker·archive·backup). */
export const NAS_SPEC: NasSpec = {
  model: 'UGREEN DXP4800 Pro', bays: '4베이', raid: 'RAID 5',
  cpu: 'i3-1315U 6코어/8스레드', ram: '8GB DDR5-5600', drives: '16TB HDD ×4 · M.2 비어 있음', pool: 'Btrfs · 43.6TB 사용 가능',
};
const nasSpec = (n: NasSpec): Spec => ({
  model: n.model, src: DOCS.nas,
  parts: [{ k: '베이', v: n.bays }, { k: 'RAID', v: n.raid }, { k: 'CPU', v: n.cpu }, { k: '메모리', v: n.ram }, { k: '드라이브', v: n.drives }, { k: '풀', v: n.pool }],
});
const box = (model: string | null, cpu: string | null, ram: string | null, disk: string | null, src: DocRef): Spec => ({
  model, src, parts: [{ k: 'CPU', v: cpu }, { k: '메모리', v: ram }, { k: '저장', v: disk }],
});
/** Short form for a faceplate: the written parts, then everything still unknown folded into one 「… 확인 중」. */
export function specShort(s: Spec): { known: string[]; pending: string | null } {
  const known = [...(s.model ? [s.model] : []), ...s.parts.filter((p) => p.v !== null).map((p) => p.v!)];
  const miss = s.parts.filter((p) => p.v === null).map((p) => p.k);
  return { known, pending: miss.length ? `${miss.join('·')} 확인 중` : null };
}

export interface MapRun { bot: string; what: string; /** a trading bot: always paper here */ paper?: boolean }
export type LiveHow =
  | { kind: 'device'; slot: string }
  | { kind: 'tail'; match: RegExp; why: string }
  /** EVO: on/off from the tailnet, the model servers from the collector's GETs */
  | { kind: 'llm'; match: RegExp; why: string }
  /** UGREEN NAS: on/off from the tailnet, the shares mounted under /mnt/nas */
  | { kind: 'nas'; match: RegExp; why: string }
  | { kind: 'disks' }
  | { kind: 'rack'; slots: string[] }
  | { kind: 'none'; why: string };
/** How a machine is drawn on the map: one silhouette per kind of box, so the map reads without the names. */
export type NodeShape = 'core' | 'laptop' | 'mini' | 'nas' | 'ai' | 'shelf' | 'vm' | 'bucket' | 'rack' | 'web';
export interface MapNodeDef {
  id: string; zone: Zone; name: string; role: string; shape: NodeShape; spec?: Spec;
  owner: string[]; runs: MapRun[]; note?: string;
  live: LiveHow; src: DocRef;
}

const ttariRuns: MapRun[] = [{ bot: '따리', what: '엔진·감시 수백 개, 도커 DB(Postgres 155GB)' }];
export const MAP_NODES: readonly MapNodeDef[] = [
  {
    id: 'linux', shape: 'core', zone: 'home', name: '리눅스 서버', role: '허브·대시보드·페이퍼 거래, 봇 상주 — 빌드·테스트는 맥으로 옮기는 중', spec: box('AMD Ryzen 7 7800X3D', '16스레드', '187GiB', 'NVMe 1.8TB × 3', DOCS.cleanup),
    owner: ['MSG', '퀀트', '따리', '트레이딩룸'],
    runs: [
      { bot: 'MSG', what: '허브·사용량 덱·Hermes·야핑·게임 큐·워커' },
      { bot: '트레이딩룸', what: '페이퍼 거래·원장(보호 포트, 재시작 금지)', paper: true },
      ...ttariRuns,
      { bot: '퀀트', what: '시세 미러·IOC 채점·연구 배치' },
      { bot: '연구 봇들', what: '반도체·BBai lab·온체인 레이더' },
    ],
    note: '실행 중 서비스 166개 · 타이머 약 430개 · 실패 12개 (07:47 조사)',
    live: { kind: 'device', slot: 'linux' }, src: DOCS.cleanup,
  },
  {
    id: 'macbook', shape: 'laptop', zone: 'home', name: '맥북 M4 Max', role: '집의 계산 장비 — 빌드·테스트·워커, 서명 빌드, 따리 백업을 매일 당겨 옴', spec: box('M4 Max', '16코어', '128GB', '1TB', DOCS.cleanup),
    owner: ['MSG', '따리'],
    runs: [{ bot: 'MSG', what: '빌드·테스트·워커·GitHub 올리기·서명 빌드' }, { bot: '따리', what: '서버 밖 백업 당김 07:30' }, { bot: '트레이딩룸', what: 'RiseX 프린터 2개', paper: true }],
    note: '전원 연결해도 1분 뒤 잠자기 (끄려면 오너 승인)',
    live: { kind: 'device', slot: 'macbook' }, src: DOCS.cleanup,
  },
  {
    id: 'macmini', shape: 'mini', zone: 'home', name: '맥미니', role: '집의 계산 장비 — 오너 데스크톱, 위키와 가벼운 상주 작업', spec: box('M4', '10코어', '16GB', '245GB', DOCS.cleanup),
    owner: ['오너', 'MSG'],
    runs: [{ bot: '오너', what: '데스크톱·TradingView·Chrome' }, { bot: 'MSG', what: '위키·일요일 교훈 점검' }],
    note: '실패한 우회 에이전트 1개, 42일째 도는 옛 프록시 3개 — 정리 후보',
    live: { kind: 'device', slot: 'macmini' }, src: DOCS.cleanup,
  },
  {
    id: 'nas', shape: 'nas', zone: 'home', name: 'UGREEN NAS', role: '집의 두 번째 사본 — 아카이브·백업 공유가 리눅스에 붙어 있고, S3 오더북 사본도 백업 공유로 와요', spec: nasSpec(NAS_SPEC),
    owner: ['오너', 'MSG'], runs: [],
    note: '리눅스가 rclone으로 아카이브·백업 공유를 마운트해 두었어요',
    live: { kind: 'nas', match: /ugreen|^nas$/i, why: 'CPU·메모리는 측정 안 됨 — NAS 관리 화면에 로그인하지 않아요' }, src: DOCS.cleanup,
  },
  {
    id: 'hdd', shape: 'shelf', zone: 'home', name: '백업 HDD', role: '리눅스에 꽂힌 1차 콜드백업 (같은 장소)', spec: { model: null, src: DOCS.cleanup, parts: [{ k: '구성', v: '8TB HDD × 5 + T7 SSD 1TB' }] },
    owner: ['퀀트', '따리', 'MSG'], runs: [],
    live: { kind: 'disks' }, src: DOCS.cleanup,
  },
  {
    id: 'obcollector', shape: 'vm', zone: 'aws', name: '오더북 수집', role: '빗썸·업비트·바이낸스·OKX·바이비트 호가를 받아 S3에 보관', spec: box(null, '4코어', '16GB', '40GB + 2TB', DOCS.plan),
    owner: ['퀀트'], runs: [{ bot: '퀀트', what: '오더북 수집기 (재시작 금지)' }], note: '여유 없음 — 새 일 올리지 않음',
    live: { kind: 'device', slot: 'obcollector' }, src: DOCS.plan,
  },
  {
    id: 'obxcollector', shape: 'vm', zone: 'aws', name: '새 수집 서버', role: '게이트·비트겟 전체 호가 (12/4부터)', spec: box(null, '16코어', '32GB', '30GB + 2TB', DOCS.plan),
    owner: ['퀀트'], runs: [{ bot: '퀀트', what: '수집기 (재시작 금지)' }],
    live: { kind: 'device', slot: 'obxcollector' }, src: DOCS.plan,
  },
  {
    id: 'quanthub', shape: 'vm', zone: 'aws', name: '새 시세 허브', role: '빗썸·업비트·바이낸스 시세를 한 번 받아 나눠 줌 — 리눅스와 병행 시험', spec: box(null, '8코어', '16GB', '250GB', DOCS.setup),
    owner: ['퀀트'], runs: [{ bot: '퀀트', what: '시세 수신·내부 시세 캐시 (주문·키 없음)' }],
    live: { kind: 'device', slot: 'quanthub' }, src: DOCS.setup,
  },
  {
    id: 'ttari', shape: 'vm', zone: 'aws', name: '새 따리 서버', role: '따리 감시를 옮겨 올 자리 — 지금은 시험 1개', spec: box(null, '8코어', '32GB', '600GB', DOCS.setup),
    owner: ['따리'], runs: [{ bot: '따리', what: '스테이블 페그 감시 1개 (공개 시세만, 알림 없음)' }],
    live: { kind: 'device', slot: 'ttari' }, src: DOCS.setup,
  },
  {
    id: 'han', shape: 'vm', zone: 'aws', name: '빗썸 한 서버', role: '실거래 엔진 — 허브는 읽기만', owner: ['퀀트'], runs: [],
    live: { kind: 'device', slot: 'han' }, src: DOCS.plan,
  },
  {
    id: 'bswife', shape: 'vm', zone: 'aws', name: '빗썸 천억 서버', role: '실거래 엔진 — 허브는 읽기만', owner: ['퀀트'], runs: [],
    live: { kind: 'device', slot: 'bswife' }, src: DOCS.plan,
  },
  {
    id: 'watch', shape: 'rack', zone: 'aws', name: '계정 감시 상자', role: '거래소 계정별 작은 감시 서버', owner: ['퀀트'], runs: [],
    live: { kind: 'rack', slots: ['bithumb1', 'bithumb2', 'will', 'bs3', 'upbit'] }, src: DOCS.plan,
  },
  {
    id: 's3', shape: 'bucket', zone: 'aws', name: 'S3 오더북 보관함', role: '수집 원본 보관 — 집 사본은 NAS 백업 공유', owner: ['퀀트'], runs: [],
    live: { kind: 'none', why: 'AWS 권한을 쓰지 않아서 측정 안 함' }, src: DOCS.cleanup,
  },
];

/** Vercel: the 7 projects. Nothing reads their deploy state (no Vercel CLI here), so all of it is the document's. */
export interface VercelDef { id: string; name: string; what: string; owner: string; dep: 'linux' | 'aws' | 'none' | 'unknown'; depSay: string; broken?: boolean }
export const VERCEL: readonly VercelDef[] = [
  { id: 'cblabs-demo', name: '공개 사이트', what: 'cblabs 공개 사이트', owner: '페이백', dep: 'linux', depSay: '실시간 화면이 리눅스 원장 스냅샷을 씀' },
  { id: 'trading-research-desk', name: '리서치 데스크', what: '리서치 데스크', owner: '트레이딩룸', dep: 'linux', depSay: '리눅스 프록시' },
  { id: 'bbai-updown-lab', name: 'BBai 랩', what: 'BBai 랩', owner: 'BBai', dep: 'aws', depSay: 'AWS DB 사용' },
  { id: 'seoulbox-cloud', name: '컴퓨팅 임대', what: '컴퓨팅 임대', owner: '임대 봇', dep: 'none', depSay: '독립' },
  { id: 'green-lin-forest', name: '그린린', what: '그린린', owner: '그린린 봇', dep: 'none', depSay: '독립' },
  { id: 'aipet-demo', name: 'Aipet', what: 'Aipet', owner: 'Aipet', dep: 'unknown', depSay: '의존 미확인' },
  { id: 'laptop-watch', name: '정적 페이지', what: '정적 페이지', owner: '미지정', dep: 'none', depSay: '배포 타이머만 리눅스 (꺼져 있음)' },
];

export type FlowKind = 'feed' | 'backup' | 'depends' | 'move' | 'plan';
export interface FlowDef {
  id: string; from: string; to: string; kind: FlowKind;
  /** a few words, drawn next to the line */ short: string;
  /** the full sentence for the list */ say: string;
  /** a backup's short name (tables) */ name?: string;
  /** the backup unit whose systemd record is this flow's live state */ job?: string;
  /** how often it should run; a job older than 1.5× this is late */ everyH?: number;
  /** the disk(s) on the HDD shelf this backup writes to */ disk?: string;
  broken?: boolean;
  /** this line is going away: the id of the planned flow that takes over, and the words drawn on it */
  movingTo?: string;
  src: DocRef;
}
export const MOVING_SAY = '옮겨 갈 예정';
export const FLOWS: readonly FlowDef[] = [
  { id: 'ob-mirror', from: 'obcollector', to: 'linux', kind: 'feed', short: '시세 피드', say: '오더북 수집 원본을 리눅스가 미러로 받아요 (따리 갭 감시가 씀)', src: DOCS.cleanup },
  { id: 'ob-s3', from: 'obcollector', to: 's3', kind: 'feed', short: 'S3 보관', say: '수집한 오더북을 S3 보관함에 쌓아요', src: DOCS.cleanup },
  { id: 'hub-par', from: 'quanthub', to: 'linux', kind: 'move', short: '병행 시험', say: '새 시세 허브가 리눅스와 같은 시세를 받아 지연을 비교 중 (리눅스 수신은 그대로)', src: DOCS.setup },
  { id: 'ttari-move', from: 'ttari', to: 'linux', kind: 'move', short: '따리 이전', say: '따리 감시 묶음을 옮길 준비 — 코드 전송·기동은 오너 승인 뒤', src: DOCS.setup },
  { id: 'vc-cblabs', from: 'vercel:cblabs-demo', to: 'linux', kind: 'depends', short: '실시간 원장', say: 'cblabs 공개 사이트의 실시간 화면이 리눅스 원장 스냅샷에 기대요', src: DOCS.cleanup },
  { id: 'vc-desk', from: 'vercel:trading-research-desk', to: 'linux', kind: 'depends', short: '리서치 데스크', say: 'trading-research-desk가 리눅스 프록시를 부릅니다', src: DOCS.cleanup },
  { id: 'bk-cold', from: 'linux', to: 'hdd', kind: 'backup', short: '콜드백업', name: '따리 콜드백업', say: '따리 콜드백업 (DB 207개) → qbk4', job: 'nexus-coldbackup', everyH: 24, disk: '/mnt/qbk4', src: DOCS.cleanup },
  { id: 'bk-off', from: 'linux', to: 'macbook', kind: 'backup', short: '따리 묶음', name: '따리 묶음 → 맥북', say: '따리 묶음 백업을 리눅스가 05:10에 만들고 맥북이 07:30에 당겨 가요 (7일 보관)', job: 'nexus-backup', everyH: 24, src: DOCS.cleanup },
  { id: 'bk-s3', from: 's3', to: 'nas', kind: 'backup', short: 'S3 받아오기', name: 'S3 오더북 주간', say: 'S3 오더북 보관함 → NAS 백업 공유 주간 사본 (리눅스가 수집 서버를 거쳐 당김)', job: 'aws-qbk-backup', everyH: 24 * 7, src: DOCS.cleanup },
  { id: 'bk-msg', from: 'linux', to: 'hdd', kind: 'backup', short: '매일 백업', name: '위키·MSG 매일', say: '위키·MSG 기록 → qbk1, NAS에도 2차 사본, 30일', job: 'msg-daily-backup', everyH: 24, disk: '/mnt/qbk1', src: DOCS.units },
  { id: 'bk-ledger', from: 'linux', to: 'hdd', kind: 'backup', short: '원장 복사', name: '원장 매일', say: '거래 원장 읽기 전용 사본 → qbk1, 30일 (원장은 건드리지 않음)', job: 'trading-ledger-backup', disk: '/mnt/qbk1', src: DOCS.units },
  { id: 'bk-nas', from: 'linux', to: 'nas', kind: 'backup', short: '2차 백업', say: '2차 백업·옛 아카이브 — 아카이브·백업 공유가 리눅스에 붙어 있어요', src: DOCS.cleanup },
];

/** What each backup HDD holds (document), keyed by mount. */
export const DISK_ROLES: Readonly<Record<string, string>> = {
  '/mnt/qbk1': '유일 데이터, 위키·원장',
  '/mnt/qbk2': '옛 작업',
  '/mnt/qbk3': '압축 아카이브',
  '/mnt/qbk4': '따리 콜드백업',
  '/mnt/qbk5': '옛 S3 오더북 사본 (주간 사본은 NAS로 옮겨짐)',
  '/mnt/t7': '따리 라이브 DB',
};
const SHELF = ['/mnt/qbk1', '/mnt/qbk2', '/mnt/qbk3', '/mnt/qbk4', '/mnt/qbk5', '/mnt/t7'];

/* ───────── the live join ───────── */

/** ok · warn · bad, `none` = nobody measured it, `on` = only known to be switched on (no figures). */
export type Lamp = 'ok' | 'warn' | 'bad' | 'none' | 'on';
export interface Figure { k: string; v: string; hot: boolean }
/** A live figure drawn as a segment meter: how full (0–100), the words beside it, and whether it is the trouble. */
export interface Meter { k: string; pct: number; v: string; hot: boolean }
export interface LoadBar { load: number; cores: number }
export interface ShelfDisk { mount: string; label: string; role: string; usedPct: number | null; inodePct: number | null; availGb: number | null; lamp: Lamp; say: string | null; jobs: FlowLive[]; /** the disk itself: mounted and read, not mounted, mounted but not read, or not in the collector */ disk?: DiskState; /** the backup into this disk failed: what happened, in a sentence */ jobSay?: string | null; jobTone?: 'warn' | 'bad' | null }
export interface RackBox { id: string; name: string; lamp: Lamp; cpuPct: number | null; /** a data-only slot: 수신 중 / 끊김 and the last write */ data?: { live: boolean; lastAt: string | null } }
/** A backup run in one word: what the tables and the shelf show (the long sentence stays in FlowLive.say). */
export type RunResult = 'ok' | 'code' | 'fail' | 'timeout' | 'running' | 'never' | 'late' | 'unread' | 'missing';
export interface RunState { result: RunResult; code: number | null; last: string | null; next: string | null }
export const runWord = (r: RunState): string => ({ ok: '정상', code: `코드 ${r.code ?? '?'}`, fail: r.code ? `실패 (코드 ${r.code})` : '실패', timeout: '시간 초과', running: '도는 중', never: '첫 실행 전', late: '늦음', unread: '기록 없음', missing: '작업 없음' })[r.result];
export interface LlmRow { name: string; lamp: Lamp; up: boolean; busy: number | null; slots: number | null; ctx: number | null; nowPerS: number | null; avgPerS: number | null; outTotal: number | null; deferred: number | null; error: string | null }
export interface NasRow { name: string; label: string; lamp: Lamp; mounted: boolean; usedPct: number | null; sizeGb: number | null; availGb: number | null; inodePct: number | null; say: string | null }
export interface NodeLive {
  def: MapNodeDef;
  lamp: Lamp; word: string;
  /** the measuring time (ISO) of the figures, or null */
  at: string | null;
  figures: Figure[]; meters: Meter[]; load: LoadBar | null;
  /** the problems, most serious first, in one line each */
  issues: { say: string; tone: 'warn' | 'bad'; lead?: string }[];
  /** why there are no figures (none/on) */ why: string | null;
  device: InfraDevice | null;
  shelf?: ShelfDisk[]; rack?: RackBox[];
  /** EVO: one row per model server; null = the collector has no model block yet */ llm?: LlmRow[] | null;
  /** NAS: one row per share mounted under /mnt/nas; [] = not connected yet; null = not read */ nas?: NasRow[] | null;
  /** what cannot be measured on this machine, and why (shown as 측정 안 됨) */ blind?: string;
}
export interface FlowLive {
  def: FlowDef;
  /** live: from the job record or the two ends; doc: the document's word only */
  lamp: Lamp; say: string; basis: 'live' | 'doc'; at: string | null;
  /** a backup's run in short form (null for the other kinds) */ run: RunState | null;
  /** how the line is drawn: see flowMotion */ motion: FlowMotion;
}

/**
 * A line's motion on the map, from what the data says — nothing moves for show:
 *  run  — a backup running right now (fast)
 *  live — data that is flowing: a feed whose sending end is measured on, a backup that finished well within FLOW_RECENT_H
 *  idle — fine but not moving now: a backup that ran on time hours ago, a documented dependency or move
 *  warn / bad — the run or the far end is in trouble: coloured, still
 *  off  — nothing to show: a plan, a job not run yet, a sender nobody measures
 */
export type FlowMotion = 'run' | 'live' | 'idle' | 'warn' | 'bad' | 'off';
export const FLOW_RECENT_H = 6;
export function flowMotion(f: Omit<FlowLive, 'motion'>, now: number): FlowMotion {
  if (f.lamp === 'bad') return 'bad';
  if (f.lamp === 'warn') return 'warn';
  if (f.run?.result === 'running') return 'run';
  if (f.def.kind === 'feed') return f.lamp === 'on' && f.basis === 'live' ? 'live' : 'off';
  if (f.def.kind === 'backup') {
    if (f.lamp !== 'ok') return 'off';
    return f.at && now - Date.parse(f.at) <= FLOW_RECENT_H * 3600_000 ? 'live' : 'idle';
  }
  return f.def.kind === 'plan' ? 'off' : 'idle';
}
export const MOTION_SAY: Record<FlowMotion, string> = { run: '지금 도는 중', live: '흐르는 중', idle: '조용', warn: '확인', bad: '문제', off: '아직 없음' };
export interface InfraMapModel {
  nodes: NodeLive[]; flows: FlowLive[]; vercel: readonly VercelDef[];
  /** the one sentence: the worst thing now, then how many more */
  head: { tone: 'ok' | 'warn' | 'bad' | 'none'; lead: string; leadId: string | null; rest: { id: string; name: string; say: string; tone: 'warn' | 'bad' }[] };
  /** collector freshness: null = never read */
  liveAt: string | null; stale: boolean; read: 'loading' | 'error' | 'ok';
}

/** 이/가 for a Korean name (a final consonant takes 이); non-Hangul ends read as 가. */
export function josaGa(w: string): string {
  const c = w.charCodeAt(w.length - 1) - 0xac00;
  return c >= 0 && c < 11172 && c % 28 !== 0 ? '이' : '가';
}
const pct = (n: number | null): string => (n === null ? '—' : `${Math.round(n)}%`);
const gb = (n: number | null): string => (n === null ? '—' : n >= 1000 ? `${(n / 1000).toFixed(1)}TB` : n < 10 ? `${n.toFixed(1)}GB` : `${Math.round(n)}GB`);
const KST_HM = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
export const stamp = (iso: string): string => KST_HM.format(new Date(iso));

function deviceFigures(d: InfraDevice): Figure[] {
  const out: Figure[] = [];
  const busy = d.load1 !== null && d.cores ? d.load1 / d.cores >= 1.5 : (d.cpuPct ?? 0) >= 95;
  if (d.cpuPct !== null) out.push({ k: 'CPU', v: pct(d.cpuPct), hot: busy });
  if (d.memAvailGb !== null) out.push({ k: '메모리', v: d.memTotalGb !== null ? `${gb(d.memAvailGb)} / ${gb(d.memTotalGb)}` : gb(d.memAvailGb), hot: d.warnings.some((w) => w.kind === 'memory') });
  if (d.swapPct !== null) out.push({ k: '스왑', v: pct(d.swapPct), hot: d.swapPct >= 80 });
  const live = d.disks.filter((k) => !isBackupMount(k.mount) && k.mount !== '/mnt/t7' && k.usedPct !== null);
  for (const k of live.slice(0, 3)) out.push({ k: k.mount === '/' || k.mount.startsWith('/ ') ? '시스템' : k.mount.replace('/mnt/', ''), v: pct(k.usedPct), hot: (k.usedPct ?? 0) > INFRA_DISK_WARN_PCT });
  return out;
}

const clamp = (n: number) => Math.max(0, Math.min(100, n));
/** The meters a faceplate draws: CPU and memory in use for every machine; swap and the working disks for the big one. */
function deviceMeters(d: InfraDevice, all: boolean): Meter[] {
  const out: Meter[] = [];
  const busy = d.load1 !== null && d.cores ? d.load1 / d.cores >= 1.5 : (d.cpuPct ?? 0) >= 95;
  if (d.cpuPct !== null) out.push({ k: 'CPU', pct: clamp(d.cpuPct), v: pct(d.cpuPct), hot: busy });
  if (d.memAvailGb !== null && d.memTotalGb) {
    out.push({ k: '메모리', pct: clamp(100 - (d.memAvailGb / d.memTotalGb) * 100), v: gb(d.memAvailGb), hot: d.warnings.some((w) => w.kind === 'memory') });
  }
  if (d.swapPct !== null && (all || d.swapPct >= 80)) out.push({ k: '스왑', pct: clamp(d.swapPct), v: pct(d.swapPct), hot: d.swapPct >= 80 });
  const disks = d.disks.filter((k) => !isBackupMount(k.mount) && k.mount !== '/mnt/t7' && k.usedPct !== null);
  for (const k of disks.slice(0, all ? 3 : 1)) {
    out.push({ k: k.mount === '/' || k.mount.startsWith('/ ') ? '시스템' : k.mount.replace('/mnt/', ''), pct: clamp(k.usedPct!), v: pct(k.usedPct), hot: (k.usedPct ?? 0) > INFRA_DISK_WARN_PCT });
  }
  return out;
}

function jobOf(view: InfraView | null | undefined, unit: string | undefined): InfraJob | null {
  return unit ? view?.jobs?.items.find((j) => j.unit === unit) ?? null : null;
}

/** A flow's state: a backup from its systemd record, a feed from its two ends, a dependency or a plan from the document. */
export function flowLive(def: FlowDef, view: InfraView | null | undefined, ends: Map<string, NodeLive>, now: number): FlowLive {
  const f = flowState(def, view, ends, now);
  return { ...f, motion: flowMotion(f, now) };
}
function flowState(def: FlowDef, view: InfraView | null | undefined, ends: Map<string, NodeLive>, now: number): Omit<FlowLive, 'motion'> {
  if (def.kind === 'backup' && def.job) {
    const R = (result: RunResult, j: InfraJob | null): RunState => ({ result, code: j?.exitStatus ?? null, last: j?.lastRunAt ?? null, next: j?.nextAt ?? null });
    if (!view?.jobs) return { def, lamp: 'none', say: view ? '실행 기록은 수집기 갱신(이 변경) 배포 후 보여요' : '실행 기록을 아직 못 읽었어요', basis: 'doc', at: null, run: R('unread', null) };
    const j = jobOf(view, def.job);
    if (!j) return { def, lamp: 'none', say: '이 백업 작업을 찾지 못했어요', basis: 'live', at: null, run: R('missing', null) };
    if (j.active === 'active' || j.active === 'activating') return { def, lamp: 'on', say: `지금 도는 중${j.lastRunAt ? ` · ${stamp(j.lastRunAt)} 시작` : ''}`, basis: 'live', at: j.lastRunAt, run: R('running', j) };
    if (!j.lastRunAt) return { def, lamp: 'none', say: `아직 한 번도 안 돌았어요${j.nextAt ? ` · 첫 실행 ${stamp(j.nextAt)}` : ''}`, basis: 'live', at: null, run: R('never', j) };
    const late = def.everyH !== undefined && now - Date.parse(j.lastRunAt) > def.everyH * 1.5 * 3600_000;
    const next = j.nextAt ? ` · 다음 ${stamp(j.nextAt)}` : '';
    const at = j.finishedAt ?? j.lastRunAt;
    if (j.result && j.result !== 'success') return { def, lamp: 'bad', say: `${stamp(j.lastRunAt)} 실행이 실패했어요 (${j.result === 'timeout' ? '시간 초과' : j.exitStatus ? `종료 코드 ${j.exitStatus}` : '실패'})${next}`, basis: 'live', at, run: R(j.result === 'timeout' ? 'timeout' : 'fail', j) };
    if (j.exitStatus !== null && j.exitStatus !== 0 && j.result === 'success') return { def, lamp: 'warn', say: `${stamp(j.lastRunAt)} 실행이 종료 코드 ${j.exitStatus}로 끝났어요 — 시스템은 성공으로 넘겼지만 일부가 빠졌을 수 있어요${next}`, basis: 'live', at, run: R('code', j) };
    if (j.exitStatus !== null && j.exitStatus !== 0) return { def, lamp: 'warn', say: `${stamp(j.lastRunAt)} 실행이 오류로 끝났어요 (종료 코드 ${j.exitStatus})${next}`, basis: 'live', at, run: R('code', j) };
    if (late) return { def, lamp: 'warn', say: `마지막 실행 ${stamp(j.lastRunAt)} — 예정보다 늦어요`, basis: 'live', at: j.lastRunAt, run: R('late', j) };
    return { def, lamp: 'ok', say: `${stamp(j.lastRunAt)} 실행${j.exitStatus === 0 ? ' · 정상 종료' : ''}${next}`, basis: 'live', at, run: R('ok', j) };
  }
  if (def.id === 'vc-desk') {
    const d = view?.desk;
    if (!d) return { def, lamp: 'none', say: view ? '프록시 상태는 수집기 갱신 배포 후 보여요' : '프록시 상태를 아직 못 읽었어요', basis: 'doc', at: null, run: null };
    if (d.up) return { def, lamp: 'on', say: d.mode === 'PAPER_ONLY' ? '리눅스 프록시 정상 · PAPER ONLY' : '리눅스 프록시 정상', basis: 'live', at: d.asOf, run: null };
    return { def, lamp: 'warn', say: d.reason ? `리눅스 프록시 응답 없음 — ${d.reason}` : '리눅스 프록시 응답 없음', basis: 'live', at: d.asOf, run: null };
  }
  if (def.kind === 'backup' && !def.job && def.to === 'nas') {
    const nas = view?.nas;
    if (!nas) return { def, lamp: 'none', say: view ? 'NAS 연결은 수집기 갱신 배포 후 보여요' : 'NAS 연결을 아직 못 읽었어요', basis: 'doc', at: null, run: null };
    const up = nas.mounts.filter((m) => m.mounted && m.usedPct !== null);
    if (up.length === 0) return { def, lamp: 'none', say: '리눅스에 마운트된 NAS 공유가 없어요', basis: 'live', at: nas.asOf, run: null };
    const n = up.length;
    return { def, lamp: 'on', say: `NAS 공유 ${n}곳이 붙어 있어요`, basis: 'live', at: nas.asOf, run: null };
  }
  if (def.kind === 'depends' || def.kind === 'plan' || def.kind === 'move') {
    return { def, lamp: def.broken ? 'warn' : def.kind === 'plan' ? 'none' : 'on', say: def.broken ? '끊긴 것으로 보여요 (문서 기준)' : def.kind === 'plan' ? '아직 없음 (계획)' : '문서 기준', basis: 'doc', at: null, run: null };
  }
  // a feed: as alive as its sending end, as far as anyone measured
  const a = ends.get(def.from);
  if (!a || a.lamp === 'none') return { def, lamp: 'none', say: '보내는 쪽을 측정하지 않아요 (문서 기준)', basis: 'doc', at: null, run: null };
  if (a.lamp === 'bad') return { def, lamp: 'bad', say: `${a.def.name}${josaGa(a.def.name)} 꺼져 있어요`, basis: 'live', at: a.at, run: null };
  return { def, lamp: 'on', say: `${a.def.name} 켜짐 · 흐름 자체는 측정 안 함`, basis: 'live', at: a.at, run: null };
}

/** EVO's model servers → rows. A server that did not answer is red; the speed is live only while it generates. */
export function llmRows(servers: InfraLlmServer[]): LlmRow[] {
  return servers.map((x, i) => ({
    name: x.model ?? `${i + 1}번 모델 서버`, lamp: x.up ? 'ok' : 'bad', up: x.up, busy: x.slotsBusy, slots: x.slotsTotal, ctx: x.ctx,
    nowPerS: x.nowPerS, avgPerS: x.avgPerS, outTotal: x.outTotal, deferred: x.deferred, error: x.up ? null : x.error ?? '응답 없음',
  }));
}

const NAS_SHARE: Record<string, string> = { archive: '아카이브', backup: '백업' };
/** NAS shares → rows: full (> 85 %), a full file count, a share that stopped answering or fell off are warnings. */
export function nasRows(mounts: InfraNasMount[]): NasRow[] {
  return mounts.map((m) => {
    let lamp: Lamp = 'ok'; let say: string | null = null;
    if (!m.mounted) { lamp = 'warn'; say = '연결 끊김 (마운트 안 됨)'; }
    else if (m.usedPct === null) { lamp = 'warn'; say = m.note ?? '읽지 못함'; }
    else if (m.usedPct > INFRA_DISK_WARN_PCT) { lamp = 'warn'; say = `${pct(m.usedPct)} 찼어요`; }
    else if (m.inodePct !== null && m.inodePct >= INFRA_INODE_WARN_PCT) { lamp = 'warn'; say = `파일 수 한도 ${pct(m.inodePct)}`; }
    return { name: m.name, label: NAS_SHARE[m.name] ?? m.name, lamp, mounted: m.mounted, usedPct: m.usedPct, sizeGb: m.sizeGb, availGb: m.availGb, inodePct: m.inodePct, say };
  });
}

function tailFind(view: InfraView, re: RegExp): InfraTailDevice | null {
  return view.tailnet.devices.find((t) => re.test(t.name)) ?? null;
}

export type DiskState = 'ok' | 'off' | 'unread' | 'unknown';

/** 백업 작업이 실패한 디스크: 디스크는 어떤지 + 백업이 어떤지 + 무엇을 하면 되는지, 한 문장. */
function backupSay(f: FlowLive, label: string, disk: DiskState): string {
  const name = f.def.name ?? '백업';
  const when = f.run?.last ? `${stamp(f.run.last)} ` : '';
  const how = f.run?.result === 'timeout' ? '시간 초과로 실패했어요' : '실패했어요';
  const diskPart = disk === 'ok' ? `${label} 디스크는 붙어 있고 정상이에요.` : disk === 'off' ? `${label} 디스크가 붙어 있지 않아요.` : '';
  return `${diskPart ? `${diskPart} ` : ''}다만 ${when}시작한 「${name}」 작업이 ${how}. 디스크가 아니라 백업 작업 기록을 확인해 주세요.`;
}

function shelfOf(linux: InfraDevice | null, flows: FlowLive[]): ShelfDisk[] {
  return SHELF.map((mount) => {
    const k: InfraDisk | undefined = linux?.disks.find((x) => x.mount === mount);
    const jobs = flows.filter((f) => f.def.disk === mount);
    const used = k?.usedPct ?? null;
    const ino = k?.inodePct ?? null;
    let lamp: Lamp = k ? (used === null ? (k.note ? 'bad' : 'none') : 'ok') : 'none';
    let say: string | null = k ? (used === null ? k.note : null) : null;
    if (used !== null && used > INFRA_BACKUP_WARN_PCT) { lamp = 'warn'; say = `${pct(used)} 찼어요`; }
    if (ino !== null && ino >= INFRA_INODE_WARN_PCT) { lamp = 'warn'; say = `파일 수 한도 ${pct(ino)}`; }
    const label = mount.replace('/mnt/', '').toUpperCase().replace('QBK', 'qbk');
    // 디스크 자체의 상태만 본다 (오너 12/9 "백업 하드 4번은 왜 연결안됨"): 붙어 있고 읽히면 정상.
    const disk: DiskState = !k ? 'unknown' : used !== null ? 'ok' : k.note === '연결 안 됨' ? 'off' : 'unread';
    if (disk === 'off') say = `${label} 디스크가 리눅스에 붙어 있지 않아요. 케이블과 마운트를 확인해 주세요.`;
    else if (disk === 'unread') say = `${label} 디스크는 붙어 있는데 용량을 읽지 못했어요${k?.note?.includes('시간 초과') ? ' (시간 초과)' : ''}. 다음 실측에서 다시 읽어요.`;
    // 이 디스크로 가는 백업 작업이 실패하면 디스크를 빨갛게 칠하지 않고, 무슨 일인지 문장으로 말한다.
    const failing = jobs.find((j) => j.lamp === 'bad') ?? jobs.find((j) => j.lamp === 'warn');
    let jobSay: string | null = null;
    if (failing) {
      jobSay = backupSay(failing, label, disk);
    }
    return { mount, label, role: DISK_ROLES[mount] ?? '', usedPct: used, inodePct: ino, availGb: k?.availGb ?? null, lamp, say, jobs, disk, jobSay, jobTone: failing ? (failing.lamp === 'bad' ? 'bad' as const : 'warn' as const) : null };
  });
}

/** The NAS: the tailnet can say on/off; the collector's mounts under ~/nas or /mnt/nas say the rest. */
function boxLive(def: MapNodeDef, L: Extract<LiveHow, { kind: 'llm' | 'nas' }>, view: InfraView): NodeLive {
  const base: NodeLive = { def, lamp: 'none', word: '측정 안 됨', at: null, figures: [], meters: [], load: null, issues: [], why: null, device: null, blind: L.why };
  const t = tailFind(view, L.match);
  const off = view.tailnet.ok && t && !t.online;
  if (off) return { ...base, lamp: 'bad', word: '꺼짐', at: view.tailnet.asOf, issues: [{ say: `꺼져 있어요${t.lastSeen ? ` · 마지막 접속 ${stamp(t.lastSeen)}` : ''}`, tone: 'bad' }], why: '테일넷에서 꺼져 있어요' };
  const on = !!(view.tailnet.ok && t?.online);
  if (L.kind === 'llm') {
    const b = view.llm;
    if (!b) return { ...base, lamp: on ? 'on' : 'none', word: on ? '켜짐' : '측정 안 됨', at: on ? view.tailnet.asOf : null, why: '모델 상태는 새 수집기(이 변경)가 배포되면 3분마다 보여요', llm: null };
    if (!b.ok || b.servers.length === 0) return { ...base, lamp: on ? 'on' : 'none', word: on ? '켜짐' : '측정 안 됨', at: on ? view.tailnet.asOf : null, why: b.reason ?? '모델 서버를 읽지 못했어요', llm: [] };
    const rows = llmRows(b.servers);
    const down = rows.filter((r) => !r.up);
    const lamp: Lamp = down.length === rows.length ? 'bad' : down.length ? 'warn' : 'ok';
    const busy = rows.reduce((n, r) => n + (r.busy ?? 0), 0);
    return {
      ...base, lamp, word: lamp === 'ok' ? (busy ? `생성 중 ${busy}` : '정상') : lamp === 'bad' ? '모델 응답 없음' : '확인', at: b.asOf, llm: rows,
      issues: down.map((r) => ({ say: `${r.name} 응답 없음`, tone: lamp === 'bad' ? 'bad' as const : 'warn' as const })),
    };
  }
  const n = view.nas;
  if (!n) return { ...base, lamp: on ? 'on' : 'none', word: on ? '켜짐' : '측정 안 됨', at: on ? view.tailnet.asOf : null, why: '용량은 새 수집기(이 변경)가 배포되면 3분마다 보여요', nas: null };
  const rows = nasRows(n.mounts);
  if (rows.length === 0) return { ...base, lamp: on ? 'on' : 'none', word: on ? '켜짐' : '측정 안 됨', at: on ? view.tailnet.asOf : n.asOf, why: '리눅스에 마운트된 NAS 공유가 없어요', nas: [] };
  const hot = rows.filter((r) => r.lamp !== 'ok');
  return {
    ...base, lamp: hot.length ? 'warn' : 'ok', word: hot.length ? '확인' : '정상', at: n.asOf, nas: rows,
    issues: hot.map((r) => ({ say: `${r.label} · ${r.say ?? ''}`, tone: 'warn' as const })),
  };
}

const RANK: Record<Lamp, number> = { bad: 0, warn: 1, none: 2, on: 3, ok: 4 };

function nodeLive(def: MapNodeDef, view: InfraView | null | undefined, now: number): NodeLive {
  const base: NodeLive = { def, lamp: 'none', word: '측정 안 됨', at: null, figures: [], meters: [], load: null, issues: [], why: null, device: null };
  const L = def.live;
  if (L.kind === 'none') return { ...base, why: L.why };
  if (view === undefined || view === null) {
    const rack = L.kind === 'rack' ? L.slots.map((s) => ({ id: s, name: s, lamp: 'none' as const, cpuPct: null })) : undefined;
    // 못 읽음 is said once, in the one chip line over the map (InfraMap), not on every machine
    return { ...base, word: view === undefined ? '읽는 중' : '', why: null, rack };
  }
  if (L.kind === 'llm' || L.kind === 'nas') return boxLive(def, L, view);
  if (L.kind === 'tail') {
    const t = tailFind(view, L.match);
    if (!view.tailnet.ok || !t) return { ...base, why: L.why };
    if (!t.online) return { ...base, lamp: 'bad', word: '꺼짐', at: view.tailnet.asOf, issues: [{ say: `꺼져 있어요${t.lastSeen ? ` · 마지막 접속 ${stamp(t.lastSeen)}` : ''}`, tone: 'bad' }], why: L.why };
    return { ...base, lamp: 'on', word: '켜짐', at: view.tailnet.asOf, why: L.why };
  }
  if (L.kind === 'rack') {
    const rack = L.slots.map((s): RackBox => {
      const d = view.devices.find((x) => x.id === s);
      if (d?.data) return { id: s, name: d.name, lamp: d.data.live ? 'ok' : 'bad', cpuPct: null, data: d.data };
      const st = d ? deviceState(d) : { lamp: 'none' as const, word: '' };
      return { id: s, name: d?.name ?? s, lamp: st.lamp, cpuPct: d?.cpuPct ?? null };
    });
    const worst = rack.reduce<Lamp>((m, r) => (RANK[r.lamp] < RANK[m] ? r.lamp : m), 'ok');
    const n = rack.filter((r) => r.lamp !== 'none').length;
    const ats = L.slots.map((s) => view.devices.find((x) => x.id === s)?.measuredAt).filter((x): x is string => !!x).sort();
    return { ...base, lamp: n === 0 ? 'none' : worst, word: n === 0 ? '측정 안 됨' : worst === 'ok' ? '정상' : worst === 'none' ? `${n}/${rack.length}대 측정` : worst === 'bad' ? '꺼짐' : '확인', at: ats.at(-1) ?? null, rack, why: n === 0 ? '감시 상자 값을 아직 못 읽었어요' : null };
  }
  if (L.kind === 'disks') {
    const linux = view.devices.find((x) => x.id === 'linux') ?? null;
    return { ...base, at: linux?.measuredAt ?? null, device: linux };
  }
  const d = view.devices.find((x) => x.id === L.slot) ?? null;
  if (!d) return { ...base, why: '이 장비 값을 읽는 연결이 아직 없어요' };
  const st = deviceState(d);
  const figures = d.measuredAt ? deviceFigures(d) : [];
  let issues: NodeLive['issues'] = issuesOf(d, now).filter((i) => !i.quiet).map((i) => ({ say: `${i.fig} · ${i.say}`.replace(/\/mnt\/([\w.-]+)/g, '$1'), tone: i.tone }));
  // more work queued than the cores can take: say it in those words, first (the headline reads it)
  const x = d.measuredAt && d.load1 !== null && d.cores ? d.load1 / d.cores : 0;
  if (x >= 1.5) {
    const say = `코어 ${d.cores}개에 일 ${Math.round(d.load1!)}개, 감당할 양의 ${x.toFixed(1)}배`;
    issues = [{ say: `꽉 찼어요 · ${say}`, tone: st.lamp === 'bad' ? 'bad' : 'warn', lead: `${def.name}${josaGa(def.name)} 꽉 찼어요 — ${say}` }, ...issues.filter((i) => !i.say.includes('CPU'))];
  }
  const why = d.measuredAt ? null : (L.slot === 'quanthub' || L.slot === 'ttari') && !d.memo?.includes('ssh')
    ? '새 수집기(이 변경)가 배포되면 3분마다 측정돼요'
    : (d.memo ?? '값을 읽지 못했어요');
  return {
    ...base, lamp: st.lamp, word: st.word, at: d.measuredAt, figures, meters: d.measuredAt ? deviceMeters(d, L.slot === 'linux') : [], issues, why, device: d,
    load: d.measuredAt && d.load1 !== null && d.cores ? { load: d.load1, cores: d.cores } : null,
  };
}


/** trading-research-desk: a live loopback probe when the collector has one, never a hardcoded break. */
export function vercelLive(def: VercelDef, view: InfraView | null | undefined): VercelDef {
  if (def.id !== 'trading-research-desk') return { ...def, broken: !!def.broken };
  const d = view?.desk;
  if (!d) {
    const depSay = view === undefined ? '리눅스 프록시 상태를 읽는 중' : view === null ? '리눅스 프록시 상태를 못 읽었어요' : '프록시 상태는 수집기 갱신 배포 후 보여요';
    return { ...def, broken: false, depSay };
  }
  if (d.up) return { ...def, broken: false, depSay: d.mode === 'PAPER_ONLY' ? '리눅스 프록시 정상 · PAPER ONLY' : '리눅스 프록시 정상' };
  return { ...def, broken: true, depSay: d.reason ? `리눅스 프록시 응답 없음 — ${d.reason}` : '리눅스 프록시 응답 없음' };
}

export function buildInfraMap(view: InfraView | null | undefined, now: number): InfraMapModel {
  const nodes = MAP_NODES.map((def) => nodeLive(def, view, now));
  const byId = new Map(nodes.map((n) => [n.def.id, n]));
  const flows = FLOWS.map((f) => flowLive(f, view, byId, now));
  // the HDD shelf needs the flows (a failing backup marks its disk)
  const hdd = byId.get('hdd');
  if (hdd && view) {
    const shelf = shelfOf(hdd.device, flows);
    const worst = shelf.reduce<Lamp>((m, k) => (RANK[k.lamp] < RANK[m] ? k.lamp : m), 'ok');
    const measured = shelf.some((k) => k.usedPct !== null);
    hdd.shelf = shelf;
    const off = shelf.filter((k) => k.disk === 'off');
    const jobBad = shelf.some((k) => k.jobTone === 'bad');
    const jobWarn = shelf.some((k) => k.jobTone);
    hdd.lamp = !measured ? 'none' : off.length ? 'bad' : worst === 'bad' || worst === 'warn' || jobWarn ? 'warn' : 'ok';
    // 맨 「연결 안 됨」 대신 무슨 일인지: 디스크가 빠진 것만 「디스크 빠짐」, 백업 작업 실패는 「백업 실패」.
    hdd.word = !measured ? '측정 안 됨' : off.length ? '디스크 빠짐' : jobBad || jobWarn ? '백업 실패' : hdd.lamp === 'ok' ? '정상' : '확인';
    hdd.issues = [
      ...shelf.filter((k) => k.jobSay).map((k) => ({ say: k.jobSay!, tone: k.jobTone ?? 'warn' as const })),
      ...shelf.filter((k) => !k.jobSay && (k.lamp === 'warn' || k.lamp === 'bad')).map((k) => ({ say: k.say && k.disk && k.disk !== 'ok' ? k.say : `${k.label} · ${k.say ?? ''}`, tone: k.lamp === 'bad' ? 'bad' as const : 'warn' as const })),
    ];
    if (!measured) hdd.why = '리눅스 서버 값을 아직 못 읽었어요';
  } else if (hdd) hdd.shelf = shelfOf(null, flows);
  // the head: devices first (a machine in trouble), then a failing backup that its disk did not already say
  const rest: (InfraMapModel['head']['rest'][number] & { lead?: string })[] = [];
  for (const n of [...nodes].sort((a, b) => RANK[a.lamp] - RANK[b.lamp])) {
    if ((n.lamp === 'bad' || n.lamp === 'warn') && n.issues[0]) rest.push({ id: n.def.id, name: n.def.name, say: n.issues[0].say, tone: n.lamp === 'bad' ? 'bad' : 'warn', ...(n.issues[0].lead ? { lead: n.issues[0].lead } : {}) });
  }
  for (const f of flows) if ((f.lamp === 'warn' || f.lamp === 'bad') && f.basis === 'live' && !(f.def.disk && rest.some((r) => r.id === 'hdd'))) rest.push({ id: `flow:${f.def.id}`, name: '백업', say: `${f.def.say.split(' (')[0]} — ${f.say}`, tone: f.lamp });
  rest.sort((a, b) => (a.tone === 'bad' ? 0 : 1) - (b.tone === 'bad' ? 0 : 1));
  const liveAt = view?.sources.find((s) => s.id === 'msg')?.asOf ?? null;
  const stale = !!liveAt && now - Date.parse(liveAt) > INFRA_STALE_S * 1000;
  const read: InfraMapModel['read'] = view === undefined ? 'loading' : view === null ? 'error' : 'ok';
  const top = rest[0];
  const measuredN = nodes.filter((n) => n.lamp !== 'none').length;
  const head: InfraMapModel['head'] = read !== 'ok'
    ? { tone: 'none', lead: read === 'loading' ? '실측을 읽는 중이에요' : '실측을 읽지 못했어요 — 구성은 문서 기준으로만 보여요', leadId: null, rest: [] }
    : top
      ? { tone: top.tone, lead: top.lead ?? `${top.name} — ${top.say}`, leadId: top.id, rest: rest.slice(1).map(({ lead: _l, ...r }) => r) }
      : { tone: 'ok', lead: `측정한 장비 ${measuredN}곳 모두 괜찮아요`, leadId: null, rest: [] };
  return { nodes, flows, vercel: VERCEL.map((v) => vercelLive(v, view)), head, liveAt, stale, read };
}
