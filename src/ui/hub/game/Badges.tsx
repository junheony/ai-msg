import { useEffect, useRef, useState } from 'react';
import type { HubAchievement, HubGame } from '../../../shared/hub-types';
import { achievementVisible } from '../../../shared/hub-game';
import { GameIcon } from '../HubIcons';
import { useCtl } from '../controls/context';
import { reducedMotion } from './motion';

const md = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;

/** 업적 12개: 얻음은 초록 칸 + 날짜, 못 얻음은 자물쇠 + 규칙 + 진행 글자, 준비 중(P2)은 규칙만. 탭을 열어서 얻는 업적은 없다. */
export function BadgeGrid({ items, earnedAt }: { items: readonly HubAchievement[]; earnedAt?: Readonly<Record<string, string>> }) {
  const shown = items.filter(achievementVisible);
  const hero = shown.filter((a) => a.id === 'streak7' && a.earned);
  const rest = shown.filter((a) => !(a.id === 'streak7' && a.earned));
  if (!shown.length) return <p className="gm-empty" data-testid="gm-badges-empty">표시할 업적이 아직 없어요.</p>;
  const card = (a: HubAchievement, heroCard = false) => (
    <li key={a.id} className={`${a.earned ? 'earned' : 'locked'}${heroCard ? ' hero' : ''}`} data-ach={a.id}>
      <span className="gm-medal" aria-hidden="true"><GameIcon name={a.earned ? 'medal' : 'lock'} size={22} /></span>
      <span className="gm-badge-l">{a.label}</span>
      <span className="gm-badge-r">{a.rule}</span>
      <span className="gm-badge-d">{a.earned ? `획득${earnedAt?.[a.id] ? ` · ${md(earnedAt[a.id]!)}` : ''}${a.detail ? ` · ${a.detail}` : ''}` : a.detail}</span>
      {!a.earned && (
        <span className="gm-badge-bar" role="progressbar" aria-label={`${a.label} 진행`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((a.progress ?? 0.3) * 100)}>
          <i style={{ width: `${Math.round((a.progress ?? 0.3) * 100)}%` }} />
        </span>
      )}
    </li>
  );
  return (
    <ul className="gm-badges gm-bd" aria-label="업적">
      {hero.map((a) => card(a, true))}
      {rest.map((a) => card(a))}
    </ul>
  );
}

/**
 * 업적 토스트 (M5): an 업적 earned and not yet in the server's `badgeSeen` shows one 4 s toast (no sound), then is reported
 * seen so it never shows again, on any device. Several at once: the first name and "외 N개".
 */
export function BadgeToast({ game }: { game: HubGame | undefined }) {
  const ctl = useCtl();
  const seenApi = ctl?.feed.api.seenBadges;
  const done = useRef(new Set<string>());
  const [shown, setShown] = useState<HubAchievement[] | null>(null);
  const timer = useRef<number | null>(null);
  const hideAt = useRef(0);
  const left = useRef(4000);
  const arm = () => {
    hideAt.current = Date.now() + left.current;
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setShown(null), left.current);
  };
  const pause = () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    left.current = Math.max(0, hideAt.current - Date.now());
  };
  const fresh = game && game.badgeSeen ? game.achievements.filter((a) => a.earned && !game.badgeSeen!.includes(a.id) && !done.current.has(a.id)) : [];
  const key = fresh.map((a) => a.id).join(',');
  useEffect(() => {
    if (!fresh.length) return;
    // without a way to save "seen" a toast would repeat on every poll: show nothing rather than nag
    if (!seenApi) return;
    for (const a of fresh) done.current.add(a.id);
    setShown(fresh);
    void seenApi(fresh.map((a) => a.id)).catch(() => undefined);
    left.current = 4000;
    arm();
    return () => { if (timer.current) window.clearTimeout(timer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by the ids
  }, [key, seenApi]);
  if (!shown) return null;
  return (
    <p className={`gm-toast${reducedMotion() ? ' still' : ''}`} role="status" data-testid="badge-toast" onMouseEnter={pause} onMouseLeave={arm} onFocus={pause} onBlur={arm}>
      <span className="gm-toast-i" aria-hidden="true"><GameIcon name="medal" size={22} /></span>
      <span><b>업적 얻음</b> {shown[0]!.label}{shown.length > 1 ? ` 외 ${shown.length - 1}개` : ''}</span>
    </p>
  );
}
