export const CHECKOUT_STALE_MS = 10 * 60_000;
export const CHECKOUT_STALE_KEY = 'msg-autopilot:checkout-stale';

export type CheckoutGit = (dir: string, args: string[]) => Promise<{ code: number; out: string }>;

export interface CheckoutLook { main: string; files: string[] }

export interface CheckoutStaleState { since: string; main: string; card?: string }

export async function lookCheckout(git: CheckoutGit, dir: string): Promise<CheckoutLook | null> {
  const [main, diff] = await Promise.all([git(dir, ['rev-parse', '--verify', 'main']), git(dir, ['diff', '--cached', '--name-only', '--no-renames', 'main'])]);
  if (main.code !== 0 || diff.code !== 0 || !main.out.trim()) return null;
  return { main: main.out.trim(), files: diff.out.split('\n').map((l) => l.trim()).filter(Boolean) };
}

export type CheckoutStep =
  | { act: 'none'; next: CheckoutStaleState | undefined }
  | { act: 'file'; next: CheckoutStaleState }
  | { act: 'close'; card: string; next: undefined };

export function checkoutStep(prev: CheckoutStaleState | undefined, look: CheckoutLook | null, now: number): CheckoutStep {
  if (!look) return { act: 'none', next: prev };
  if (!look.files.length) return prev?.card ? { act: 'close', card: prev.card, next: undefined } : { act: 'none', next: undefined };
  const since = prev?.since ?? new Date(now).toISOString();
  const next = { ...prev, since, main: look.main };
  if (!prev?.card && now - Date.parse(since) >= CHECKOUT_STALE_MS) return { act: 'file', next };
  return { act: 'none', next };
}

export function checkoutCard(dir: string, look: CheckoutLook, since: string): { title: string; detail: string } {
  const n = look.files.length;
  return {
    title: `체크아웃 정체: ~/ai-msg 인덱스가 main 과 파일 ${n}개 다름`,
    detail: [
      `~/ai-msg(${dir}) 의 인덱스가 main ${look.main.slice(0, 8)} 과 다릅니다 (${since} 부터, 파일 ${n}개).`,
      'main 이 update-ref 로만 옮겨져 체크아웃이 따라오지 못한 상태입니다. 이대로 `git commit -a` 를 하면 그 뒤의 머지가 모두 되돌려지고, 빌드도 옛 파일로 됩니다.',
      '',
      '오너가 할 일:',
      '1. `git -C ~/ai-msg diff --name-only` 로 커밋 안 된 작업 파일과 그 주인을 확인합니다.',
      '2. `git -C ~/ai-msg reset --mixed main` 으로 인덱스만 main 에 맞춥니다 (작업 파일은 그대로).',
      '3. 주인이 없는 파일만 main 으로 되돌리고, 빌드한 뒤 배포 큐로 재시작합니다.',
      '',
      '다른 파일 (앞 20개):',
      ...look.files.slice(0, 20).map((f) => `- ${f}`),
      '',
      '인덱스가 main 과 같아지면 이 카드는 msg-autopilot 이 닫습니다.',
    ].join('\n'),
  };
}
