/**
 * 작업 전 검사 (loop.ts launchStep): a brief that compares a value before and after the work (`systemctl --user is-failed X`)
 * gets that value written to `evidence/before.txt` by the loop, right before the worker starts, so the worker cannot miss
 * it and the grader finds the time next to the output (the dex-sell-watch chain lost three grades on "전 값 미기록").
 *
 * A brief is text from the model or the owner, so nothing in it is run as written:
 *   - only `code spans` in the lines that talk about 작업 전 / 전·후 / before (and the list under them) are candidates;
 *   - a candidate runs only when it matches the allowlist below as an argv without a shell (no pipes, redirects, globs, quotes),
 *     with an absolute executable and a fixed PATH: systemctl --user is-failed/is-active/is-enabled and `show` of state
 *     properties; git in four fixed read forms (status --short, rev-parse HEAD, branch --show-current, log --oneline -n N);
 *     wc, ls, stat, df, date, uptime on `~/` or absolute paths;
 *   - paths stay inside the home folder and out of guard.ts's protected and trading folders;
 *   - at most MAX_CMDS commands, TIMEOUT_MS each, OUT_CHARS of output each, DEADLINE_MS for all; a secret-shaped string in
 *     the output (or the command) is masked.
 * A command that is refused, fails, times out or is cut short is written down as such: a missing value stays visible.
 * `capture` never throws; the launch goes on whatever it finds.
 */
import { execFile } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { forbiddenDir, forbiddenReason, redact } from './guard';

export const MAX_CMDS = 6;
export const TIMEOUT_MS = 8_000;
export const DEADLINE_MS = 30_000;
export const OUT_CHARS = 4_000;
export const BEFORE_FILE = 'evidence/before.txt';

export interface ExecOut { code: number | null; stdout: string; stderr: string; timedOut: boolean; ms: number }
export type ExecFn = (argv: string[], o: { cwd: string; timeoutMs: number; env: NodeJS.ProcessEnv }) => Promise<ExecOut>;

/** A candidate from the brief: the command as written, and argv when it is allowed or `refused` when it is not. */
export type Planned = { text: string; argv: string[] } | { text: string; refused: string };

export interface PrecheckResult {
  /** before.txt is on disk. */
  saved: boolean;
  /** Commands run (not refused). */
  ran: number;
  refused: number;
  /** One line for the decision log. */
  note: string;
}

const MARKER = /작업\s*전|시작\s*(?:직)?전|전\s*\/\s*후|전후|\bbefore\b|\bis-failed\b/i;
const SAFE_ARG = /^[A-Za-z0-9@._:=,+%/~-]+$/;
/** Absolute executables and a fixed PATH: a brief (or a repo's own PATH entry) cannot swap the program. */
const BIN: Record<string, string> = { systemctl: '/usr/bin/systemctl', git: '/usr/bin/git', wc: '/usr/bin/wc', ls: '/usr/bin/ls', stat: '/usr/bin/stat', df: '/usr/bin/df', date: '/usr/bin/date', uptime: '/usr/bin/uptime' };
const SAFE_PATH = '/usr/bin:/bin';
const UNIT = /^[A-Za-z0-9@_][A-Za-z0-9@_.:-]{0,99}$/;
/** `systemctl show -p X`: state words only (no Environment, Exec*, credentials, ...). */
const SHOW_PROPS = new Set(['ActiveState', 'SubState', 'LoadState', 'Result', 'UnitFileState', 'MainPID', 'NRestarts', 'ExecMainStatus', 'ExecMainCode', 'ActiveEnterTimestamp', 'InactiveEnterTimestamp']);
/** The only git forms: fixed words, no value the brief picks except HEAD-less counts. Anything else is refused. */
const GIT_FORMS: RegExp[] = [/^status --short(?: --branch)?$/, /^status --porcelain$/, /^rev-parse (?:--short |--abbrev-ref )?HEAD$/, /^branch --show-current$/, /^log (?:--oneline -n [1-9]\d?|-n [1-9]\d? --oneline)$/];

/** The code spans of the lines that mention a before/after check, plus the list lines and fenced code right under them. */
export function candidates(brief: string): string[] {
  const lines = brief.replace(/\r/g, '').split('\n');
  const fenced: boolean[] = [];
  let open = false;
  for (const l of lines) { const fence = /^\s*(?:```|~~~)/.test(l); fenced.push(open || fence); if (fence) open = !open; }
  const out: string[] = [];
  const add = (c: string) => { const t = c.trim(); if (t && !out.includes(t)) out.push(t); };
  for (let i = 0; i < lines.length; i++) {
    if (!MARKER.test(lines[i]!) || /^\s*(?:```|~~~)/.test(lines[i]!)) continue;
    for (let j = i; j < lines.length && j < i + 8; j++) {
      const l = lines[j]!;
      if (j > i && !fenced[j] && !l.trim()) {
        // a blank line right under the marker line, then a fence, is still its fence (`## 작업 전` ⏎ ⏎ ```sh); any other blank ends it
        const k = lines.findIndex((x, n) => n > j && x.trim());
        if (j - i < 3 && lines.slice(i + 1, j).every((x) => !x.trim()) && k > 0 && /^\s*(?:```|~~~)/.test(lines[k]!)) continue;
        break;
      }
      if (j > i && !fenced[j] && /^#{1,6}\s/.test(l)) break;
      if (fenced[j]) { if (!/^\s*(?:```|~~~)/.test(l) && !/^\s*#/.test(l)) add(l.replace(/^\s*\$\s+/, '')); continue; }
      for (const m of l.matchAll(/`([^`\n]{2,200})`/g)) add(m[1]!);
    }
  }
  return out;
}

/** One candidate → argv when the allowlist takes it, else the reason it does not. */
export function vet(text: string, home: string): Planned {
  const no = (refused: string): Planned => ({ text, refused });
  if (/[;|&$<>(){}*?\\"'`!#\n]/.test(text)) return no('셸 문법(파이프·치환·따옴표 등)은 실행하지 않음');
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length < 1 || words.length > 12) return no('명령 길이');
  if (!words.every((w) => SAFE_ARG.test(w))) return no('허용하지 않는 문자');
  if (forbiddenReason(text)) return no('트레이딩 관련 명령');
  // only `~/x` or `/abs`: a relative path would mean the hub's cwd, the job's or home depending on who asks.
  // A symlink is followed before the check (a link inside home to /etc is outside home).
  const realHome = (() => { try { return fsSync.realpathSync(home); } catch { return path.resolve(home); } })();
  const pathOf = (a: string): { abs: string } | { why: string } => {
    if (a !== '~' && !a.startsWith('~/') && !a.startsWith('/')) return { why: '경로는 ~/ 또는 절대 경로만' };
    const lex = path.resolve(a === '~' ? home : a.startsWith('~/') ? path.join(home, a.slice(2)) : a);
    const w = forbiddenDir(home, lex);
    if (w) return { why: w };
    let real = lex;
    try { real = fsSync.realpathSync(lex); } catch { /* missing: the command will say so */ }
    const w2 = forbiddenDir(realHome, real);
    return w2 ? { why: `${w2}(링크 따라가면)` } : { abs: lex };
  };
  const [cmd, ...args] = words as [string, ...string[]];
  const bin = BIN[cmd];
  if (!bin) return no('허용 목록에 없는 명령');
  let argv: string[] | null = null;
  switch (cmd) {
    case 'systemctl': {
      const rest = args.filter((a) => a !== '--user' && a !== '--no-pager');
      if (args.includes('--system')) return no('systemctl: --user 만 허용');
      const [verb, ...more] = rest;
      if (verb === 'is-failed' || verb === 'is-active' || verb === 'is-enabled') {
        if (more.length !== 1 || !UNIT.test(more[0]!)) return no('systemctl: 유닛 이름 하나만');
        argv = [bin, '--user', '--no-pager', verb, more[0]!];
      } else if (verb === 'show') {
        const units = more.filter((a) => !a.startsWith('-') && more[more.indexOf(a) - 1] !== '-p');
        const opts = more.flatMap((a, i) => (a === '-p' ? [more[i + 1] ?? ''] : a.startsWith('--property=') ? [a.slice(11)] : []));
        const flags = more.filter((a, i) => a.startsWith('-') && a !== '-p' && !a.startsWith('--property=') && more[i - 1] !== '-p');
        if (flags.length || opts.length !== 1 || units.length !== 1 || !UNIT.test(units[0]!)) return no('systemctl show: 유닛 하나와 -p 속성 하나만');
        const props = opts[0]!.split(',');
        if (!props.length || props.some((x) => !SHOW_PROPS.has(x))) return no('systemctl show: 허용한 상태 속성만(ActiveState·SubState·Result 등)');
        argv = [bin, '--user', '--no-pager', 'show', `--property=${props.join(',')}`, units[0]!];
      } else return no('systemctl: is-failed/is-active/is-enabled/show 만 허용');
      break;
    }
    case 'git': {
      let dir: string | null = null;
      let rest = args;
      if (args[0] === '-C') { dir = args[1] ?? null; rest = args.slice(2); if (!dir) return no('git -C 경로 없음'); }
      if (!GIT_FORMS.some((re) => re.test(rest.join(' ')))) return no('git: 고정 조회 형식만(status --short, rev-parse HEAD, branch --show-current, log --oneline -n N)');
      let abs: string | null = null;
      if (dir) { const r = pathOf(dir); if ('why' in r) return no(`git -C 거절 (${r.why})`); abs = r.abs; }
      argv = [bin, '--no-pager', '--no-optional-locks', '-c', 'core.fsmonitor=false', ...(abs ? ['-C', abs] : []), ...rest];
      break;
    }
    case 'wc': case 'ls': case 'stat': {
      const flags = args.filter((a) => a.startsWith('-'));
      const files = args.filter((a) => !a.startsWith('-'));
      if (flags.some((f) => !/^-[lacdhL1]+$/.test(f))) return no(`${cmd}: 허용하지 않는 옵션`);
      if (files.length === 0) return no(`${cmd}: 경로 필요`);
      if (files.length > 5) return no('경로가 너무 많음');
      const abs: string[] = [];
      for (const f of files) { const r = pathOf(f); if ('why' in r) return no(`경로 거절 (${r.why})`); abs.push(r.abs); }
      argv = [bin, ...flags, ...abs];
      break;
    }
    case 'df': case 'date': case 'uptime': {
      if (cmd === 'df' && args.some((a) => !/^-[hT]+$/.test(a) && !a.startsWith('/') && !a.startsWith('~'))) return no('df: 옵션');
      if (cmd === 'date' && args.some((a) => !/^(?:-u|-Is|-Iseconds|\+[%A-Za-z:._-]+)$/.test(a))) return no('date: 옵션');
      if (cmd === 'uptime' && args.length) return no('uptime: 옵션 없음');
      const out: string[] = [];
      for (const a of args) {
        if (cmd === 'df' && !a.startsWith('-')) { const r = pathOf(a); if ('why' in r) return no(`경로 거절 (${r.why})`); out.push(r.abs); } else out.push(a);
      }
      argv = [bin, ...out];
      break;
    }
    default: return no('허용 목록에 없는 명령');
  }
  return { text, argv };
}

/** The job's folder when it is inside home after links are followed (and not protected); else home. */
function safeCwd(home: string, cwd: string | null): string {
  if (!cwd || forbiddenDir(home, cwd)) return home;
  try {
    const real = fsSync.realpathSync(cwd);
    return forbiddenDir(fsSync.realpathSync(home), real) ? home : real;
  } catch { return home; }
}

export const plan = (brief: string, home: string): Planned[] => candidates(brief).map((c) => vet(c, home));

/** What a run sees: the PATH, HOME and the user bus for `systemctl --user`; nothing else from the hub's environment. */
export const cleanEnv = (home: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv => ({
  PATH: SAFE_PATH, HOME: home, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  ...(base.XDG_RUNTIME_DIR ? { XDG_RUNTIME_DIR: base.XDG_RUNTIME_DIR } : {}),
  ...(base.DBUS_SESSION_BUS_ADDRESS ? { DBUS_SESSION_BUS_ADDRESS: base.DBUS_SESSION_BUS_ADDRESS } : {}),
});

const liveExec: ExecFn = (argv, o) => new Promise((resolve) => {
  const t0 = Date.now();
  execFile(argv[0]!, argv.slice(1), { cwd: o.cwd, env: o.env, timeout: o.timeoutMs, maxBuffer: 256 * 1024, killSignal: 'SIGKILL' }, (err, stdout, stderr) => {
    const e = err as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
    resolve({
      code: !e ? 0 : typeof e.code === 'number' ? e.code : null,
      stdout: String(stdout ?? ''), stderr: String(stderr ?? '') || (e && typeof e.code !== 'number' ? e.message : ''),
      timedOut: !!e?.killed, ms: Date.now() - t0,
    });
  });
});

const kst = (ms: number) => new Date(ms + 9 * 3600_000).toISOString().replace('T', ' ').slice(0, 19) + ' KST';
const clipOut = (t: string, secrets: string[]) => {
  const s = redact(t, secrets).replace(/\u0000/g, '').trimEnd();
  return s.length > OUT_CHARS ? `${s.slice(0, OUT_CHARS)}\n… (${s.length - OUT_CHARS}자 더 있음, 잘림)` : s;
};

export function createPrecheck(d: { home: string; secrets?: string[]; now?: () => number; exec?: ExecFn; env?: NodeJS.ProcessEnv }) {
  const now = d.now ?? Date.now;
  const exec = d.exec ?? liveExec;
  const secrets = d.secrets ?? [];
  return {
    plan: (brief: string): Planned[] => plan(brief, d.home),
    /**
     * Runs the brief's before-checks and writes `<jobDir>/evidence/before.txt` (and one line in BRIEF.md telling the worker
     * it is there). Returns null when the brief has no such check. Never throws: a failure is written into the file, and if
     * the file cannot be written either, `saved` is false and the note says so.
     */
    async capture(o: { brief: string; cwd: string | null; jobDir: string; fix?: boolean }): Promise<PrecheckResult | null> {
      let cands: Planned[];
      try { cands = plan(o.brief.slice(0, 20_000), d.home).slice(0, MAX_CMDS + 4); } catch { return null; }
      if (!cands.length) return null;
      const startedAt = now();
      const cwd = safeCwd(d.home, o.cwd);
      const head = [
        '# 작업 전 검사 (루프가 작업자 시작 전에 자동 저장)',
        `저장 시작: ${new Date(startedAt).toISOString()} (${kst(startedAt)})`,
        `기준 폴더: ${cwd.startsWith(d.home) ? `~${cwd.slice(d.home.length)}` : cwd}`,
        ...(o.fix ? ['주의: 수정 실행이다. 첫 실행이 이미 바꾼 뒤의 값일 수 있다.'] : []),
        '브리프의 "작업 전/후" 문장에서 뽑은 조회 명령만 허용 목록 안에서 실행했다(셸 없음, 명령당 8초·4000자). 종료코드가 0 이 아닌 것도 값이다(예: is-failed 는 정상일 때 1).',
        '',
      ];
      const body: string[] = [];
      let ran = 0, refused = 0, n = 0;
      try {
        for (const c of cands) {
          n++;
          const label = `## ${n}. ${redact(c.text, secrets)}`;
          if ('refused' in c) { refused++; body.push(label, `실행하지 않음: ${c.refused}`, ''); continue; }
          if (ran >= MAX_CMDS) { refused++; body.push(label, `실행하지 않음: 한 번에 ${MAX_CMDS}개까지`, ''); continue; }
          if (now() - startedAt > DEADLINE_MS) { refused++; body.push(label, `실행하지 않음: 전체 ${DEADLINE_MS / 1000}초 한도`, ''); continue; }
          ran++;
          const at = now();
          const r = await exec(c.argv, { cwd, timeoutMs: Math.max(1, Math.min(TIMEOUT_MS, DEADLINE_MS - (now() - startedAt))), env: cleanEnv(d.home, d.env) }).catch((e: unknown): ExecOut => ({ code: null, stdout: '', stderr: String((e as Error)?.message ?? e).slice(0, 300), timedOut: false, ms: 0 }));
          body.push(label, `실행: ${new Date(at).toISOString()} (${kst(at)})`, `종료코드: ${r.timedOut ? '시간 초과(강제 종료)' : r.code === null ? '실행 못 함' : r.code} · ${r.ms}ms`, '--- stdout', clipOut(r.stdout, secrets) || '(비어 있음)');
          if (r.stderr.trim()) body.push('--- stderr', clipOut(r.stderr, secrets));
          body.push('');
        }
      } catch (e) {
        body.push(`## 검사 중단`, `예기치 못한 오류: ${redact(String((e as Error)?.message ?? e), secrets).slice(0, 200)}`, '');
      }
      const endedAt = now();
      const text = [...head, ...body, `저장 끝: ${new Date(endedAt).toISOString()} (${kst(endedAt)})`, ''].join('\n');
      try {
        const dir = path.join(o.jobDir, 'evidence');
        await fs.mkdir(dir, { recursive: true });
        const file = path.join(dir, 'before.txt');
        const tmp = `${file}.${process.pid}.tmp`;
        await fs.writeFile(tmp, text, { mode: 0o644 });
        await fs.rename(tmp, file);
        await fs.appendFile(path.join(o.jobDir, 'BRIEF.md'), `\n<!-- msg:before -->\n작업 전 검사 값은 루프가 ${kst(startedAt)} 에 \`evidence/before.txt\` 로 저장해 두었다. 다시 재지 말고 그 파일을 읽어 REPORT 에 작업 전/후를 나란히 적는다.\n`).catch(() => {});
        return { saved: true, ran, refused, note: `작업 전 검사 ${ran}개 저장(evidence/before.txt)${refused ? ` · 거절 ${refused}개` : ''}` };
      } catch (e) {
        return { saved: false, ran, refused, note: `작업 전 검사 저장 실패: ${redact(String((e as Error)?.message ?? e), secrets).slice(0, 100)}` };
      }
    },
  };
}

export type PrecheckService = ReturnType<typeof createPrecheck>;
