// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BotAudit, botAuditLine } from './BotAudit';

afterEach(cleanup);
const item = (n: number) => ({ id: `i${n}`, kind: '빈 실행', problem: `문제 ${n}`, evidence: `근거 ${n}`, saving: n === 1 ? '주 10k 토큰' : '', action: `제안 ${n}`, weight: 10 - n });
const view = (n: number) => ({ at: '2026-12-05T11:30:00Z', items: Array.from({ length: n }, (_, i) => item(i + 1)) });

describe('BotAudit', () => {
  it('shows problem, evidence, saving and the proposal per item, and the line counts all of them', () => {
    render(<BotAudit view={view(2)} api={{ botAuditPick: vi.fn() }} />);
    expect(screen.getByText('문제 1')).toBeTruthy();
    expect(screen.getByText('근거 1')).toBeTruthy();
    expect(screen.getByText(/주 10k 토큰 절감 · 제안 1/)).toBeTruthy();
    expect(botAuditLine(view(12))).toBe('12건 — 빈 실행');
  });
  it('lists the top 8 and folds the rest (each item once)', () => {
    render(<BotAudit view={view(11)} api={{ botAuditPick: vi.fn() }} />);
    expect(screen.getAllByRole('checkbox')).toHaveLength(8);
    fireEvent.click(screen.getByText('나머지 3건 보기'));
    expect(screen.getAllByRole('checkbox')).toHaveLength(11);
  });
  it('files only the picked ids, and only after the confirm step', async () => {
    const pick = vi.fn().mockResolvedValue({ say: '승인함에 1건 올렸어요', filed: [], ignored: [] });
    render(<BotAudit view={view(3)} api={{ botAuditPick: pick }} />);
    const go = screen.getByText(/승인함에 올리기/) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.click(screen.getAllByRole('checkbox')[1]!);
    fireEvent.click(go);
    expect(pick).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('올리기'));
    await waitFor(() => expect(pick).toHaveBeenCalledWith(['i2']));
    expect(await screen.findByText('승인함에 1건 올렸어요')).toBeTruthy();
  });
  it('is read-only (no checkboxes enabled, no button) on a server without the route', () => {
    render(<BotAudit view={view(2)} api={{}} />);
    expect((screen.getAllByRole('checkbox')[0] as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByText(/승인함에 올리기/)).toBeNull();
  });
  it('shows the server refusal', async () => {
    render(<BotAudit view={view(1)} api={{ botAuditPick: vi.fn().mockRejectedValue(new Error('목록에 없어요')) }} />);
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByText(/승인함에 올리기/));
    fireEvent.click(screen.getByText('올리기'));
    expect(await screen.findByText('목록에 없어요')).toBeTruthy();
  });
});
