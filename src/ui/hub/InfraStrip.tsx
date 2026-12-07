import type { InfraDevice, InfraDisk, InfraGroup, InfraTailDevice, InfraView } from '../../shared/infra-health';
import { INFRA_DISK_WARN_PCT, INFRA_LINUX_MEM_WARN_GB } from '../../shared/infra-health';
import { relTime } from './time';
import './infra.css';

/*
 * 개요 맨 위 「서버·기기 상태」. Presentation only: the view (devices, tailnet, warnings) comes from /api/hub/infra as before.
 * Order: one tailnet line → two sections, 「내 인프라」 (the owner's own machines: group main) and 「AWS」 (every cloud server:
 * the collector's groups watch + collector; the Quant feed's roles for all of them read "AWS …"). Inside a section: devices
 * that need a look first (full width, the number that matters first) → devices we could not read (visible, never folded)
 * → healthy devices: the owner's own machines (내 인프라) stay as the same full cards, only the state word changes;
 *   AWS healthy devices stay one aligned row. Backup HDDs (/mnt/qbkN) are a quieter sub-block with their own 90% line.
 * One severity scale everywhere: ok · warn · bad, plus a dashed "none" for 확인 불가. Nothing else carries colour.
 */

const KST_STAMP = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
/** CPU is busy when the 1-minute load passes 1.5× the cores (a queue, not a blip); without a load figure, CPU ≥ 95%. */
export const INFRA_LOAD_WARN_PER_CORE = 1.5;
export const INFRA_CPU_HOT_PCT = 90;
/** A backup HDD is cold storage: it only becomes a (quiet) warning past this, not at the live-disk 85%. */
export const INFRA_BACKUP_WARN_PCT = 90;
/** A disk whose file-count (inode) fill passes this cannot take new files even with space left (qbk4, 2026-12-07). */
export const INFRA_INODE_WARN_PCT = 90;
export const isBackupMount = (mount: string): boolean => /^\/mnt\/qbk\d*$/.test(mount);
const liveDiskHot = (d: InfraDevice): boolean => d.disks.some((k) => !isBackupMount(k.mount) && k.usedPct !== null && k.usedPct > INFRA_DISK_WARN_PCT);
const backupHot = (d: InfraDevice): InfraDisk[] => d.disks.filter((k) => isBackupMount(k.mount) && k.usedPct !== null && k.usedPct > INFRA_BACKUP_WARN_PCT);
const pct = (n: number | null): string => (n === null ? '—' : `${Math.round(n)}%`);
const gb = (n: number | null): string => (n === null ? '—' : n >= 1000 ? `${(n / 1000).toFixed(1)}TB` : n < 10 ? `${n.toFixed(1)}GB` : `${Math.round(n)}GB`);
type Tone = 'ok' | 'warn' | 'bad' | 'none';
const diskTone = (n: number | null): Tone => (n === null ? 'none' : n > 95 ? 'bad' : n > INFRA_DISK_WARN_PCT ? 'warn' : 'ok');

/** Load per core, when both are known. */
const perCore = (d: InfraDevice): number | null => (d.load1 !== null && d.cores ? d.load1 / d.cores : null);
/** The CPU is the problem (the server's rules have no CPU line; this one is shown, not stored). */
export function cpuBusy(d: InfraDevice): boolean {
  if (d.online === false) return false;
  const pc = perCore(d);
  return pc !== null ? pc >= INFRA_LOAD_WARN_PER_CORE : d.cpuPct !== null && d.cpuPct >= 95;
}

/** The state of one device in a word: the word is always there, colour only marks the dot. */
export function deviceState(d: InfraDevice): { lamp: 'bad' | 'warn' | 'ok' | 'none'; word: string } {
  if (d.online === false) return { lamp: 'bad', word: '꺼짐' };
  if (d.warnings.some((w) => w.kind !== 'stale' && (w.kind !== 'disk' || liveDiskHot(d))) || cpuBusy(d) || backupHot(d).length) return { lamp: 'warn', word: '확인' };
  if (d.measuredAt === null) return { lamp: 'none', word: '확인 불가' };
  if (d.warnings.some((w) => w.kind === 'stale')) return { lamp: 'warn', word: '오래됨' };
  return { lamp: 'ok', word: '정상' };
}
const worstDisk = (d: InfraDevice): InfraDisk | null => (d.disks.some((k) => !isBackupMount(k.mount)) ? d.disks.filter((k) => !isBackupMount(k.mount)) : d.disks).reduce<InfraDisk | null>((m, k) => (k.usedPct !== null && (m === null || k.usedPct > (m.usedPct ?? -1)) ? k : m), null);

/** One problem: the figure that matters, then one plain sentence. */
export interface Issue { key: string; fig: string; say: string; tone: 'warn' | 'bad'; /** a backup-disk line: smaller, after the live ones */ quiet?: boolean }
export function issuesOf(d: InfraDevice, now: number): Issue[] {
  const out: Issue[] = [];
  for (const w of d.warnings) {
    if (w.kind === 'offline') out.push({ key: 'off', fig: '꺼짐', say: w.say, tone: 'bad' });
    else if (w.kind === 'swap') out.push({ key: 'swap', fig: pct(d.swapPct), say: `스왑(임시 메모리)이 찼어요 — 남은 메모리 ${gb(d.memAvailGb)}${d.memTotalGb !== null ? ` / ${gb(d.memTotalGb)}` : ''}`, tone: 'warn' });
    else if (w.kind === 'memory') out.push({ key: 'mem', fig: gb(d.memAvailGb), say: d.id === 'linux' ? `남은 메모리가 ${INFRA_LINUX_MEM_WARN_GB}GB 아래예요` : `남은 메모리가 빠듯해요${d.memTotalGb !== null ? ` (전체 ${gb(d.memTotalGb)}` : ''}${d.swapPct !== null ? `, 스왑 ${pct(d.swapPct)})` : d.memTotalGb !== null ? ')' : ''}`, tone: 'warn' });
    else if (w.kind === 'stale') out.push({ key: 'stale', fig: relTime(d.measuredAt, now), say: '측정값이 15분 넘게 안 바뀌었어요', tone: 'warn' });
  }
  for (const k of d.disks) {
    if (!isBackupMount(k.mount) && k.usedPct !== null && k.usedPct > INFRA_DISK_WARN_PCT) out.push({ key: `disk:${k.mount}`, fig: pct(k.usedPct), say: `${k.mount} 디스크가 거의 찼어요${k.availGb !== null ? ` — 남은 ${gb(k.availGb)}` : ''}`, tone: diskTone(k.usedPct) === 'bad' ? 'bad' : 'warn' });
  }
  if (cpuBusy(d)) {
    const pc = perCore(d);
    out.push({ key: 'cpu', fig: pct(d.cpuPct), say: pc !== null ? `CPU가 꽉 찼어요 — 부하 ${d.load1!.toFixed(1)}, 코어 ${d.cores}개의 ${pc.toFixed(1)}배` : 'CPU가 꽉 찼어요', tone: 'warn' });
  }
  for (const k of backupHot(d)) out.push({ key: `bk:${k.mount}`, fig: pct(k.usedPct), say: `백업 HDD ${k.mount}가 ${INFRA_BACKUP_WARN_PCT}%를 넘었어요${k.availGb !== null ? ` — 남은 ${gb(k.availGb)}` : ''}`, tone: 'warn', quiet: true });
  const order = (i: Issue) => (i.tone === 'bad' ? 0 : i.quiet ? 2 : 1);
  return out.sort((a, b) => order(a) - order(b));
}
/** Back-compat: the reasons as plain lines. */
export function whyLines(d: InfraDevice, now = Date.now()): string[] { return issuesOf(d, now).map((i) => `${i.fig} ${i.say}`); }

type DiskRole = 'sys' | 'data';
const roleOf = (mount: string): DiskRole => (mount === '/' || mount.startsWith('/ ') ? 'sys' : 'data');
const ROLE_NAME: Record<DiskRole, string> = { sys: '시스템', data: '데이터' };

function DiskRow({ k }: { k: InfraDisk }) {
  const t = diskTone(k.usedPct);
  if (k.usedPct === null) return <li className="ib-dk" data-tone="none"><span className="ib-dm">{k.mount}</span><span className="ib-dn">{k.note ?? '값 없음'}</span></li>;
  return (
    <li className="ib-dk" data-tone={t}>
      <span className="ib-dm">{k.mount}</span>
      <span className="ib-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, Math.max(0, k.usedPct))}%` }} /></span>
      <b className="ib-dp num">{pct(k.usedPct)}</b>
      <span className="ib-dl num">{k.availGb !== null ? `${gb(k.availGb)} 남음` : ''}</span>
    </li>
  );
}

/** Backup HDDs: cold storage, so a quieter block under the live disks, one summary line, own 90% line; open only when one is over. */
function Backups({ disks }: { disks: InfraDisk[] }) {
  const known = disks.filter((k) => k.usedPct !== null);
  const over = known.filter((k) => (k.usedPct ?? 0) > INFRA_BACKUP_WARN_PCT);
  const ps = known.map((k) => k.usedPct ?? 0);
  const free = known.reduce((n, k) => n + (k.availGb ?? 0), 0);
  const range = ps.length ? `${Math.round(Math.min(...ps))}–${Math.round(Math.max(...ps))}% 사용 · ${gb(free)} 남음` : '값을 못 읽었어요';
  return (
    <details className="ib-bk" data-testid="ib-backup" data-hot={over.length ? '1' : '0'} open={over.length > 0}>
      <summary><span className="ib-bkh">백업 HDD <span className="num">{disks.length}개</span></span><span className="ib-bks num">{over.length ? `${over.length}개가 ${INFRA_BACKUP_WARN_PCT}% 넘음 · ` : ''}{range}</span></summary>
      <ul className="ib-bkl">
        {disks.map((k) => (
          <li key={k.mount} data-hot={(k.usedPct ?? 0) > INFRA_BACKUP_WARN_PCT ? '1' : '0'}>
            <span className="ib-dm">{k.mount}</span>
            {k.usedPct === null ? <span className="ib-dn">{k.note ?? '값 없음'}</span> : <><span className="ib-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, Math.max(0, k.usedPct))}%` }} /></span><b className="num">{pct(k.usedPct)}</b><span className="ib-dl num">{k.availGb !== null ? `${gb(k.availGb)} 남음` : ''}{(k.inodePct ?? 0) >= INFRA_INODE_WARN_PCT ? ` · 파일 수 ${pct(k.inodePct ?? null)}` : ''}</span></>}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Live disks by role (system, data), fullest first; the backup HDDs below them as their own quiet block. */
function Disks({ disks }: { disks: InfraDisk[] }) {
  if (disks.length === 0) return <p className="ib-memo">디스크 값을 읽지 못했어요</p>;
  const live = disks.filter((k) => !isBackupMount(k.mount));
  const backup = disks.filter((k) => isBackupMount(k.mount));
  const groups = (['sys', 'data'] as DiskRole[]).map((r) => ({ r, ks: live.filter((k) => roleOf(k.mount) === r).sort((a, b) => (b.usedPct ?? -1) - (a.usedPct ?? -1)) })).filter((g) => g.ks.length);
  return (
    <div className="ib-disks">
      {groups.map(({ r, ks }) => (
        <div className="ib-dg" key={r}>
          {groups.length > 1 && <p className="ib-dgh">{ROLE_NAME[r]}</p>}
          <ul className="ib-dks">{ks.map((k) => <DiskRow key={k.mount} k={k} />)}</ul>
        </div>
      ))}
      {backup.length > 0 && <Backups disks={backup} />}
    </div>
  );
}

function Card({ d, now }: { d: InfraDevice; now: number }) {
  const s = deviceState(d);
  const issues = issuesOf(d, now);
  const busy = cpuBusy(d);
  const memLow = d.warnings.some((w) => w.kind === 'memory' || w.kind === 'swap');
  const wide = d.disks.length > 3;
  const nums = d.online === false ? null : (
    <dl className="ib-nums">
      <div data-hot={busy || (d.cpuPct ?? 0) >= INFRA_CPU_HOT_PCT ? '1' : '0'}><dt>CPU</dt><dd className="num">{pct(d.cpuPct)}</dd></div>
      <div data-hot={busy ? '1' : '0'}><dt>부하{d.cores ? ` · 코어 ${d.cores}` : ''}</dt><dd className="num">{d.load1 === null ? '—' : d.load1.toFixed(1)}</dd></div>
      <div data-hot={memLow ? '1' : '0'}><dt>남은 메모리</dt><dd className="num">{gb(d.memAvailGb)}{d.memTotalGb !== null && <small> / {gb(d.memTotalGb)}</small>}</dd></div>
      {d.swapPct !== null && <div data-hot={d.warnings.some((w) => w.kind === 'swap') ? '1' : '0'}><dt>스왑</dt><dd className="num">{pct(d.swapPct)}</dd></div>}
    </dl>
  );
  return (
    <li className="ib-card" data-lamp={s.lamp} data-testid={`ib-card-${d.id}`} data-wide={wide ? '1' : '0'}>
      <div className="ib-cl">
        <div className="ib-top">
          <span className="ib-name"><i className="ib-dot" aria-hidden="true" />{d.name}</span>
          <span className="ib-word">{s.word}</span>
          <span className="ib-at">{d.measuredAt ? `측정 ${relTime(d.measuredAt, now)}` : '측정값 없음'}{d.source === 'quant' ? ' · Quant 점검' : ''}</span>
        </div>
        {issues.length > 0 && (
          <ul className="ib-iss">
            {issues.map((i) => <li key={i.key} data-tone={i.tone} data-quiet={i.quiet ? '1' : '0'}><b className="ib-fig num">{i.fig}</b><span>{i.say}</span></li>)}
          </ul>
        )}
        {wide && nums}
      </div>
      {d.online !== false && (
        <div className="ib-cr">
          {!wide && nums}
          <Disks disks={d.disks} />
          {d.memo && <p className="ib-memo">{d.memo}</p>}
        </div>
      )}
      {d.online === false && d.memo && <p className="ib-memo">{d.memo}</p>}
    </li>
  );
}

const GROUP_NAME: Record<InfraGroup, string> = { main: '내 기기', watch: '감시 서버', collector: '수집 서버', compute: '새 서버 (병행)' };
/** The mount in plain words: a bare "/" is the system disk. */
const mountWord = (m: string): string => (m === '/' ? '시스템' : m.startsWith('/ ') ? `시스템 ${m.slice(2)}` : m);

function Row({ d, now }: { d: InfraDevice; now: number }) {
  const w = worstDisk(d);
  const cpuHot = (d.cpuPct ?? 0) >= INFRA_CPU_HOT_PCT;
  return (
    <li className="ib-row" data-testid={`ib-row-${d.id}`} data-lamp="ok">
      <span className="ib-rname"><i className="ib-dot" aria-hidden="true" />{d.name}</span>
      <span className="ib-rv" data-hot={cpuHot ? '1' : '0'}><em>CPU</em><b className="num">{pct(d.cpuPct)}</b></span>
      <span className="ib-rv"><em>메모리</em><b className="num">{d.memAvailGb === null ? '—' : `${gb(d.memAvailGb)} 남음`}</b></span>
      <span className="ib-rv" data-hot={w && diskTone(w.usedPct) !== 'ok' ? '1' : '0'}><em>디스크</em><b className="num">{w ? pct(w.usedPct) : '—'}</b>{w && <span className="ib-rm">{mountWord(w.mount)}</span>}</span>
      <span className="ib-rt num">{d.measuredAt ? relTime(d.measuredAt, now) : '—'}</span>
      <span className="ib-mob num" aria-hidden="true">
        <span data-hot={cpuHot ? '1' : '0'}>CPU <b>{pct(d.cpuPct)}</b></span>
        <span>메모리 <b>{d.memAvailGb === null ? '—' : `${gb(d.memAvailGb)} 남음`}</b></span>
        <span data-hot={w && diskTone(w.usedPct) !== 'ok' ? '1' : '0'}>디스크 <b>{w ? pct(w.usedPct) : '—'}</b></span>
      </span>
    </li>
  );
}

function seenText(t: InfraTailDevice, now: number): string {
  if (t.online) return '켜져 있어요';
  if (!t.lastSeen) return '꺼져 있어요';
  return `${relTime(t.lastSeen, now)} 마지막 접속 · ${KST_STAMP.format(new Date(t.lastSeen))}`;
}

function Chip({ t, now }: { t: InfraTailDevice; now: number }) {
  return (
    <li className="ib-chip" data-lamp={t.online ? 'ok' : t.pinned ? 'bad' : 'none'} title={seenText(t, now)}>
      <i className="ib-dot" aria-hidden="true" />
      <span className="ib-cn">{t.name}</span>
      <span className="ib-cs">{t.online ? '켜짐' : t.lastSeen ? `${relTime(t.lastSeen, now)} 접속` : '꺼짐'}</span>
    </li>
  );
}

const isAws = (d: InfraDevice): boolean => d.group !== 'main';
/** The offline-count of pinned own machines. A missing/non-finite value must not become NaN in the header. */
export function pinnedOffline(view: InfraView): number {
  const n = view.summary?.tailPinnedOffline;
  return typeof n === 'number' && Number.isFinite(n) ? n : 0;
}

/** One section of the panel: its problem devices as cards, then the ones we could not read, then the healthy ones.
 *  The owner's own machines (내 인프라) stay as full cards even when they are fine; AWS healthy devices stay rows. */
function Section({ id, title, devices, groups, now }: { id: 'own' | 'aws'; title: string; devices: InfraDevice[]; groups: InfraGroup[]; now: number }) {
  if (devices.length === 0) return null;
  const lamp = (d: InfraDevice) => deviceState(d).lamp;
  const attention = devices.filter((d) => lamp(d) === 'bad' || lamp(d) === 'warn').sort((a, b) => (lamp(a) === 'bad' ? 0 : 1) - (lamp(b) === 'bad' ? 0 : 1));
  const healthy = devices.filter((d) => lamp(d) === 'ok');
  const unread = devices.filter((d) => lamp(d) === 'none');
  const cards = id === 'own' ? [...attention, ...healthy] : attention;
  const rows = id === 'own' ? [] : healthy;
  const worst: Tone = attention.some((d) => lamp(d) === 'bad') ? 'bad' : attention.length ? 'warn' : unread.length ? 'none' : 'ok';
  const sub = groups.map((g) => ({ g, ds: rows.filter((d) => d.group === g) })).filter((x) => x.ds.length);
  const say = [`${devices.length}대`, attention.length ? `확인할 곳 ${attention.length}곳` : unread.length ? '' : '모두 정상', unread.length ? `확인 불가 ${unread.length}곳` : ''].filter(Boolean).join(' · ');
  return (
    <section className="ib-sec" data-testid={`ib-sec-${id}`} data-sev={worst} aria-label={title}>
      <header className="ib-sh"><h3 className="ib-sht">{title}</h3><p className="ib-ss num"><i className="ib-dot" aria-hidden="true" />{say}</p></header>
      {cards.length > 0 && <ul className="ib-cards" aria-label={`확인할 기기 · ${title}`}>{cards.map((d) => <Card key={d.id} d={d} now={now} />)}</ul>}
      {unread.length > 0 && (
        <div className="ib-unread" data-testid={id === 'own' ? 'ib-unread-own' : 'ib-unread'} data-lamp="none">
          <p className="ib-uh"><i className="ib-dot" aria-hidden="true" /><b>확인 불가 {unread.length}곳</b><span>값을 못 읽었어요 · 정상으로 보지 않아요</span></p>
          <ul>{unread.map((d) => <li key={d.id}><b>{d.name}</b><span>{d.memo ?? '값 없음'}</span></li>)}</ul>
        </div>
      )}
      {rows.length > 0 && (
        <div className="ib-list">
          <div className="ib-lh" aria-hidden="true"><span>정상 {rows.length}대</span><span>CPU</span><span>남은 메모리</span><span>가장 찬 디스크</span><span>측정</span></div>
          {sub.map(({ g, ds }) => (
            <div className="ib-lg" key={g}>
              {groups.length > 1 && <p className="ib-lgh">{GROUP_NAME[g]}</p>}
              <ul className="ib-rows" aria-label={`정상인 기기 · ${title} · ${GROUP_NAME[g]}`}>{ds.map((d) => <Row key={d.id} d={d} now={now} />)}</ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/** 개요 맨 위 인프라 상태판. */
export function InfraStrip({ view, now }: { view: InfraView | null | undefined; now: number }) {
  if (view === undefined) return null;
  if (view === null) return <section className="ib" data-testid="infra-board" aria-label="인프라 상태"><p className="ib-empty">인프라 상태를 읽지 못했어요 · 허브가 새 버전이 아니거나 수집기 파일이 아직 없어요</p></section>;
  const t = view.tailnet;
  const pinned = t.devices.filter((x) => x.pinned);
  const pinnedOff = pinned.filter((x) => !x.online);
  const rest = t.devices.filter((x) => !x.pinned);
  // the header counts what the cards show: the server's rules, minus a backup HDD under its own 90% line, plus the CPU line
  const lamps = view.devices.map((d) => deviceState(d).lamp);
  const off = pinnedOffline(view);
  const n = view.devices.reduce((s, d) => s + issuesOf(d, now).length, 0) + off;
  const places = lamps.filter((l) => l === 'bad' || l === 'warn').length + (off > 0 ? 1 : 0);
  const worst: Tone = lamps.includes('bad') || off > 0 ? 'bad' : n > 0 ? 'warn' : 'ok';
  const sayAll = n === 0 ? '모두 정상이에요' : `확인할 곳 ${places}곳 · 경고 ${n}건`;
  const src = view.sources.map((s) => `${s.id === 'msg' ? 'MSG 수집기' : 'Quant 점검'} ${s.asOf ? relTime(s.asOf, now) : (s.note ?? '값 없음')}`).join(' · ');
  return (
    <section className="ib" data-testid="infra-board" data-warn={n > 0 ? '1' : '0'} aria-label="인프라 상태">
      <header className="ib-head">
        <h2 className="ib-h">서버·기기 상태</h2>
        <p className="ib-say" data-lamp={worst}><i className="ib-dot" aria-hidden="true" /><b>{sayAll}</b></p>
      </header>
      <div className="ib-tail" data-testid="ib-tailnet">
        <p className="ib-tl">
          <b>테일넷</b>
          {t.ok ? <span className="num">켜진 기기 {view.summary.tailOnline} / {view.summary.tailTotal}대</span> : <span className="ib-tw">{t.error ?? '읽지 못했어요'}</span>}
          {t.ok && pinned.length > 0 && (off > 0 ? <span className="ib-tw">내 기기 {off}대 꺼짐</span> : <span>내 기기 {pinned.length}대 모두 켜짐</span>)}
        </p>
        {t.ok && pinnedOff.length > 0 && <ul className="ib-chips">{pinnedOff.map((x) => <Chip key={x.name} t={x} now={now} />)}</ul>}
        {t.ok && rest.length > 0 && (
          <details className="ib-fold ib-more"><summary><span>나머지 {rest.length}대 보기</span><span className="ib-quiet">꺼진 기기는 마지막 접속 시각</span></summary>
            <ul className="ib-chips ib-grid">{[...rest].sort((a, b) => Number(b.online) - Number(a.online)).map((x) => <Chip key={x.name} t={x} now={now} />)}</ul>
          </details>
        )}
      </div>
      <Section id="own" title="내 인프라" devices={view.devices.filter((d) => !isAws(d))} groups={['main']} now={now} />
      <Section id="aws" title="AWS" devices={view.devices.filter(isAws)} groups={['watch', 'collector', 'compute']} now={now} />
      <p className="ib-foot">{src} · 읽기만 해요 (끄거나 바꾸지 않아요) · 기준: 디스크 {INFRA_DISK_WARN_PCT}% 넘음(백업 HDD는 {INFRA_BACKUP_WARN_PCT}%), 부하가 코어의 {INFRA_LOAD_WARN_PER_CORE}배 넘음, 리눅스 서버 남은 메모리 {INFRA_LINUX_MEM_WARN_GB}GB 미만, 기기 꺼짐</p>
    </section>
  );
}
