import { useEffect, useState } from 'react';
import { FREEZE_GAP_DAYS } from '../../../shared/hub-game';
import type { HubGame, HubStreakCell } from '../../../shared/hub-types';
import { firstTodayOnce } from './motion';

const WORD: Record<HubStreakCell, string> = { ok: '무장애', down: '장애', frozen: '얼림', none: '기록 없음' };
const md = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;

/** 무장애 연속 띠 S: 14칸 16×16, 간격 4. 얼림 칸은 파란 외곽선, 기록 없는 칸은 외곽선, 오늘은 흰 링. */
export function StreakStrip({ game }: { game: HubGame }) {
  const cells = game.last14 ?? game.last7;
  const today = cells.at(-1)?.day ?? game.since;
  const first = game.since === today;
  const frozen = game.freezeUsedAt && cells.some((c) => c.state === 'frozen') ? game.freezeUsedAt : null;
  // M4: a 장애 day seen for the first time today turns the cell red once; afterwards it simply is red
  const [breakNow, setBreakNow] = useState(false);
  const lastDown = [...cells].reverse().find((c) => c.state === 'down')?.day ?? null;
  useEffect(() => {
    if (lastDown && firstTodayOnce(`streak.break.${lastDown}`)) { setBreakNow(true); const t = setTimeout(() => setBreakNow(false), 360); return () => clearTimeout(t); }
    return undefined;
  }, [lastDown]);
  return (
    <section className="gm-streak" aria-label="무장애 연속" data-testid="streak-strip">
      <p className="gm-streak-n">
        {game.streak > 0 ? <><b className="num">{game.streak}</b><span>일째</span></> : <span className="gm-streak-zero">오늘부터 기록해요</span>}
        <span className="gm-streak-best">최장 {game.best}일</span>
      </p>
      <ol className="gm-strip" aria-label={`최근 ${cells.length}일`}>
        {cells.map((c, i) => (
          <li key={c.day} className={`${c.state}${c.day === today ? ' today' : ''}${breakNow && c.day === lastDown ? ' breaking' : ''}`} style={{ ['--i' as string]: Math.min(i, 14) }}
            title={`${md(c.day)} ${WORD[c.state]}`} aria-label={`${md(c.day)} ${WORD[c.state]}${c.day === today ? ', 오늘' : ''}`}><i /></li>
        ))}
      </ol>
      <p className="gm-streak-s">
        <span>
          {frozen ? `얼림 1회 사용 · ${md(frozen)}` : `${FREEZE_GAP_DAYS}일에 한 번 얼려요`}
          {first ? ' · 오늘부터 기록' : ` · ${md(game.since)}부터`}
        </span>
        <span className="gm-info" tabIndex={0} role="note" aria-label={frozen ? `얼림 1회 사용 · ${md(frozen)} 기록이 없어 얼렸어요, ${FREEZE_GAP_DAYS}일에 한 번만 돼요` : `기록이 없는 하루는 ${FREEZE_GAP_DAYS}일에 한 번 얼려요, 장애 난 날은 얼릴 수 없어요`}
          title={frozen ? `얼림 1회 사용 · ${md(frozen)} 기록이 없어 얼렸어요, ${FREEZE_GAP_DAYS}일에 한 번만 돼요` : `기록이 없는 하루는 ${FREEZE_GAP_DAYS}일에 한 번 얼려요, 장애 난 날은 얼릴 수 없어요`}>ⓘ</span>
      </p>
    </section>
  );
}
