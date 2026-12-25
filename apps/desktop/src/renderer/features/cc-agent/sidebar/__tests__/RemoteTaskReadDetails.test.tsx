// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { clearTaskReads, recordTaskRead, useTaskReadNotices } from '@/features/device-link/remoteTaskReads';
import { RemoteTaskReadDetails, RemoteTaskRecovery } from '../RemoteTaskReadDetails';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en' },
    t: (key: string, args?: { time?: string; device?: string }) =>
      [key.split('.').at(-1), args?.device, args?.time].filter(Boolean).join(' '),
  }),
}));

function Notices() {
  const rows = useTaskReadNotices().map((read) => ({ ...read, name: read.deviceId, online: true }));
  const failures = rows.filter((row) => row.failure);
  return (
    <>
      {failures.length > 0 && <RemoteTaskReadDetails failures={failures} />}
      {rows.filter((row) => row.recoveredAt !== null).map((row) => <RemoteTaskRecovery key={row.deviceId} row={row} />)}
    </>
  );
}

afterEach(() => {
  cleanup();
  clearTaskReads();
  vi.useRealTimers();
});

it('exposes separate read evidence through a focusable native disclosure', async () => {
  const user = userEvent.setup();
  recordTaskRead('Studio', 'active', null);
  recordTaskRead('Studio', 'active', 'timeout');
  recordTaskRead('Laptop', 'active', 'disconnected');
  render(<Notices />);
  const summary = screen.getByText('details');
  await user.tab();
  expect(document.activeElement).toBe(summary);
  expect(summary.tagName).toBe('SUMMARY');
  await user.click(summary);
  expect(summary.closest('details')?.open).toBe(true);
  expect(screen.getAllByText(/online/)).toHaveLength(2);
  expect(screen.getByText('timeout').parentElement?.textContent).toContain('last ');
  expect(screen.getByText('disconnected').parentElement?.textContent).toContain('never');
  await user.click(summary);
  expect(summary.closest('details')?.open).toBe(false);
  expect(document.activeElement).toBe(summary);
});

it('only announces a fresh success after failure and drops notices on removal', () => {
  vi.useFakeTimers();
  render(<Notices />);
  act(() => recordTaskRead('Studio', 'active', null));
  expect(screen.queryByRole('status')).toBeNull();
  act(() => recordTaskRead('Studio', 'active', 'timeout'));
  act(() => recordTaskRead('Studio', 'archived', null));
  expect(screen.queryByRole('status')).toBeNull();
  act(() => recordTaskRead('Studio', 'active', null));
  expect(screen.getByRole('status').textContent).toBe('recovered Studio');
  act(() => { vi.advanceTimersByTime(6000); });
  expect(screen.queryByRole('status')).toBeNull();
  act(() => recordTaskRead('Studio', 'active', 'unknown'));
  act(() => clearTaskReads('Studio'));
  expect(screen.queryByText('details')).toBeNull();
  expect(screen.queryByRole('status')).toBeNull();
});
