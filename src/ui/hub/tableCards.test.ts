// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { CARD_COLUMNS, labelTable, labelTables } from './tableCards';

const html = (s: string) => { const d = document.createElement('div'); d.innerHTML = s; return d; };
const labels = (t: Element) => [...t.querySelectorAll('tbody tr')].map((r) => [...r.children].map((c) => (c as HTMLElement).dataset.label));

describe('tableCards', () => {
  it('labels each cell with its header and marks a table of four or more columns for cards', () => {
    const d = html('<table class="t"><thead><tr><th>채널</th><th>조회<small>7일</small></th><th><b>준비</b> 2/3</th><th>수집</th></tr></thead><tbody><tr><td>a</td><td>1</td><td>2</td><td>ok</td></tr></tbody></table>');
    const t = d.querySelector('table')!;
    labelTable(t);
    // a header's secondary line stays in the head
    expect(labels(t)).toEqual([['채널', '조회', '준비 2/3', '수집']]);
    expect(t.dataset.cards).toBe('1');
  });

  it('a foldable table (phone row expand) is labelled but never becomes cards', () => {
    const t = html('<table class="t foldable"><thead><tr><th>계정</th><th>갈래</th><th>상태</th><th>손익</th></tr></thead><tbody><tr><td>a</td><td>b</td><td>c</td><td>d</td></tr></tbody></table>').querySelector('table')!;
    t.dataset.cards = '1'; // stale mark from an earlier pass
    labelTable(t);
    expect(t.dataset.cards).toBeUndefined();
  });

  it('counts colspan and gives a whole-row note no label', () => {
    const d = html('<table class="t"><thead><tr><th>a</th><th colspan="2">b</th><th>c</th></tr></thead><tbody><tr><td>1</td><td colspan="2">2</td><td>3</td></tr><tr><td colspan="4">없음</td></tr></tbody></table>');
    const t = d.querySelector('table')!;
    labelTable(t);
    expect(labels(t)).toEqual([['a', 'b', 'c'], ['']]);
  });

  it('keeps a narrow table a table', () => {
    const d = html('<table class="t" data-cards="1"><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>');
    const t = d.querySelector('table')!;
    labelTable(t);
    expect(CARD_COLUMNS).toBe(4);
    expect(t.dataset.cards).toBeUndefined();
    expect(labels(t)).toEqual([['a', 'b']]);
  });

  it('a headless continuation borrows the head of the table before it in its section', () => {
    const d = html('<section><table class="t"><thead><tr><th>w</th><th>x</th><th>y</th><th>z</th></tr></thead><tbody><tr><td>1</td><td>2</td><td>3</td><td>4</td></tr></tbody></table><details><table class="t"><tbody><tr><td>5</td><td>6</td><td>7</td><td>8</td></tr></tbody></table></details></section>');
    labelTables(d);
    const rest = d.querySelectorAll('table')[1]!;
    expect(labels(rest)).toEqual([['w', 'x', 'y', 'z']]);
    expect(rest.dataset.cards).toBe('1');
  });

  it('leaves the text and the cells untouched', () => {
    const d = html('<table class="t"><thead><tr><th>a</th><th>b</th><th>c</th><th>d</th></tr></thead><tbody><tr><td>1</td><td><a href="#">2</a></td><td>3</td><td>4</td></tr></tbody></table>');
    const before = d.textContent;
    labelTables(d);
    expect(d.textContent).toBe(before);
    expect(d.querySelectorAll('td').length).toBe(4);
  });
});
