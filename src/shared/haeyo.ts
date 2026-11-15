/**
 * 해라체 → 해요체 (HUD 02:31 「QUANT 글은 해요체로」): the sentence endings a model's one-line reason ends in most —
 * 했다·왔다 (past), 한다·된다, 있다·없다, 않는다, 이다. A line already in 해요체, or ending another way, is left as it is.
 */
const PAST = 20; // the ㅆ final consonant
const ENDINGS: readonly [RegExp, string][] = [
  [/않는다(?=[.!]?(?:\s|$))/g, '않아요'],
  [/한다(?=[.!]?(?:\s|$))/g, '해요'],
  [/된다(?=[.!]?(?:\s|$))/g, '돼요'],
  [/있다(?=[.!]?(?:\s|$))/g, '있어요'],
  [/없다(?=[.!]?(?:\s|$))/g, '없어요'],
  [/이다(?=[.!]?(?:\s|$))/g, '이에요'],
];

export function haeyo(s: string): string {
  let out = s.replace(/([가-힣])다(?=[.!]?(?:\s|$))/g, (m, c: string) => ((c.charCodeAt(0) - 0xac00) % 28 === PAST ? `${c}어요` : m));
  for (const [re, to] of ENDINGS) out = out.replace(re, to);
  return out;
}
