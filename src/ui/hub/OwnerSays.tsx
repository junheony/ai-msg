import { ownerText } from '../../shared/devtext';

/** An English log line the converter cannot say in Korean (no Hangul left, several English words). */
const isEnglishLog = (t: string): boolean => !/[가-힯]/.test(t) && (t.match(/[A-Za-z]{2,}/g) ?? []).length >= 4;

/**
 * A data line on a card in the owner's words (ownerText). An English log line becomes one short Korean line, its raw text
 * kept in a closed 개발자 보기 fold (.agent-detail, left out of the screen-text check).
 */
export function OwnerSays({ text, className }: { text: string; className?: string }) {
  const said = ownerText(text);
  if (!isEnglishLog(said)) return <span className={className}>{said}</span>;
  return (
    <span className={className}>
      영문 기록만 있어요
      <details className="agent-detail"><summary>개발자 보기</summary><span>{text}</span></details>
    </span>
  );
}
