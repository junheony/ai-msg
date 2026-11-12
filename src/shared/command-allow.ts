/**
 * 명령 허용 목록: shell commands the owner has pre-approved. A command that matches an entry runs without an approval card
 * (audited as `allowlist`); every other command still asks. An entry is the leading words of a command ("git status",
 * "npm test", "ls"): it covers that command and its further arguments, never a longer first word ("ls" ≠ "lsof").
 * A command that chains, pipes, redirects or substitutes (`;` `&&` `||` `|` `>` `<` `` ` `` `$(` newline) is never
 * covered, whatever the list says — it is more than the one command the owner approved. Entries that begin with a
 * destructive or privilege-raising word are refused when added.
 */
export const ALLOWLIST_MAX = 100;
const ENTRY_MAX = 120;
/** First words that never go on the list. */
const NEVER = new Set(['rm', 'rmdir', 'sudo', 'su', 'doas', 'dd', 'mkfs', 'shred', 'chmod', 'chown', 'kill', 'killall', 'pkill', 'shutdown', 'reboot', 'systemctl', 'curl', 'wget', 'ssh', 'scp', 'eval', 'exec', 'sh', 'bash', 'zsh', 'node', 'python', 'python3', 'npx', 'xargs', 'env', 'find', 'mv', 'cp', 'tee', 'crontab', 'docker', 'git-push']);
const NEVER_GIT = new Set(['push', 'reset', 'clean', 'checkout', 'rebase', 'branch', 'restore', 'config', 'remote', 'filter-branch', 'gc', 'prune', 'stash']);
const CHAIN = /[;&|<>`\n\r]|\$\(|\$\{/;

const words = (s: string): string[] => s.trim().split(/\s+/).filter(Boolean);

/** Why an entry cannot go on the list, or null when it can. */
export function allowEntryProblem(entry: string): string | null {
  const e = entry.trim();
  if (!e) return '비어 있습니다';
  if (e.length > ENTRY_MAX) return '너무 깁니다';
  if (CHAIN.test(e) || /[*?"'\\]/.test(e)) return '연결·치환·따옴표·와일드카드는 쓸 수 없습니다';
  const w = words(e);
  const first = w[0]!.replace(/^.*\//, '');
  if (NEVER.has(first)) return '위험하거나 권한을 올리는 명령이라 목록에 넣을 수 없습니다';
  if (first === 'git' && (w.length < 2 || NEVER_GIT.has(w[1]!))) return 'git 은 읽기 명령(status, diff, log 등)까지만 넣을 수 있습니다';
  if (/^(npm|pnpm|yarn)$/.test(first) && w.length < 2) return '하위 명령까지 적어 주세요(예: npm test)';
  if (/^(npm|pnpm|yarn)$/.test(first) && /^(publish|install|i|add|exec|x|dlx|link|unlink|login|adduser|owner|deploy)$/.test(w[1]!)) return '이 명령은 목록에 넣을 수 없습니다';
  return null;
}

/** The list from a stored value: strings only, trimmed, valid, each once, capped. */
export function cleanAllowlist(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    if (typeof x !== 'string') continue;
    const e = words(x).join(' ');
    if (!e || out.includes(e) || allowEntryProblem(e)) continue;
    out.push(e);
    if (out.length >= ALLOWLIST_MAX) break;
  }
  return out;
}

/** True when `command` is exactly one simple command that starts with a listed entry. */
export function commandAllowed(command: unknown, list: readonly string[]): boolean {
  if (typeof command !== 'string' || !command.trim() || CHAIN.test(command)) return false;
  const c = words(command);
  return list.some((entry) => {
    const e = words(entry);
    return e.length > 0 && e.length <= c.length && e.every((w, i) => w === c[i]);
  });
}

/** The command text of a shell tool call (Claude `Bash`, or another engine's command field); null for any other tool. */
export function shellCommandOf(toolName: string, input: unknown): string | null {
  if (!/^(Bash|shell|exec_command|run_shell_command|local_shell)$/i.test(toolName) || !input || typeof input !== 'object') return null;
  const o = input as { command?: unknown; cmd?: unknown };
  const c = o.command ?? o.cmd;
  return typeof c === 'string' ? c : Array.isArray(c) && c.every((x) => typeof x === 'string') ? (c as string[]).join(' ') : null;
}
