import { describe, expect, it } from 'vitest';
import { haeyo } from './haeyo';

describe('해라체 → 해요체', () => {
  it('turns the common endings, sentence by sentence', () => {
    expect(haeyo('G1은 7번 기준에서 17.0%로 불통과했다. 어디서 생기는지 알아야 다음 방향을 정할 수 있다.')).toBe('G1은 7번 기준에서 17.0%로 불통과했어요. 어디서 생기는지 알아야 다음 방향을 정할 수 있어요.');
    expect(haeyo('소액 시험 여부를 오너가 정해야 한다')).toBe('소액 시험 여부를 오너가 정해야 해요');
    expect(haeyo('재연이 실제로 같은 조건인지 확인해야 한다.')).toBe('재연이 실제로 같은 조건인지 확인해야 해요.');
    expect(haeyo('주문은 나가지 않는다. 기록만 된다.')).toBe('주문은 나가지 않아요. 기록만 돼요.');
    expect(haeyo('근거가 없다 · 판정 전이다')).toBe('근거가 없어요 · 판정 전이에요');
  });
  it('leaves 해요체, nouns and mid-sentence 다 alone', () => {
    for (const s of ['이미 해요체예요.', '다음 할 일', '바다', '다시 보기', '찾았다고 적혀 있어요']) expect(haeyo(s)).toBe(s);
  });
});
