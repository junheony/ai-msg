// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AllowlistEditor } from './AllowlistEditor';

afterEach(cleanup);
describe('AllowlistEditor', () => {
  it('adds a safe command, refuses a dangerous one, and removes an entry', () => {
    const onChange = vi.fn();
    render(<AllowlistEditor list={['git status']} onChange={onChange} />);
    const input = screen.getByLabelText('허용할 명령 추가');
    fireEvent.change(input, { target: { value: 'rm -rf' } });
    expect(screen.getByRole('alert')).toBeTruthy();
    expect((screen.getByText('추가') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: 'npm test' } });
    fireEvent.click(screen.getByText('추가'));
    expect(onChange).toHaveBeenLastCalledWith(['git status', 'npm test']);
    fireEvent.click(screen.getByLabelText('git status 삭제'));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });
});
