import type { SnsPost } from '../../shared/hub-types';
import { relTime } from './time';
import './tabhero.css';

/** 최근 게시 5개: 첫 줄 · 시각 · 반응 수. 반응을 채널이 안 주면(null) 숫자 칸을 비운다 — 0 으로 쓰지 않는다. */
export function RecentPosts({ posts, now, title = '최근 게시', channelName }: { posts: SnsPost[]; now: number; title?: string; channelName?: (id: string) => string }) {
  if (!posts.length) return null;
  return <section className="rp" aria-label={title} data-testid="recent-posts">
    <h3 className="rp-h">{title}<span>{posts.length}개</span></h3>
    <ol className="rp-list">{posts.map((p) => <li key={p.id}>
      <p className="rp-t"><a href={p.href} target="_blank" rel="noopener noreferrer">{p.title || '제목 없는 글'}</a></p>
      <p className="rp-m">{channelName && <span>{channelName(p.channel)}</span>}<time dateTime={p.at}>{relTime(p.at, now)}</time></p>
      {p.reactions !== null && <span className="rp-n">{p.reactions.toLocaleString('ko-KR')}<small>반응</small></span>}
    </li>)}</ol>
  </section>;
}
