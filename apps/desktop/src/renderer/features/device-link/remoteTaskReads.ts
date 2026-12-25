import { useSyncExternalStore } from 'react';
import { subscribeDataOwnerGeneration } from '@/contexts/dataOwnerGeneration';
import { extractIpcError } from '@/utils/ipcError';
import type { RemoteSessionStatus } from './remoteProjectsStore';

export type TaskReadFailure = 'timeout' | 'disconnected' | 'upgrading' | 'invalid' | 'unknown';

export interface TaskRead {
  readonly deviceId: string;
  readonly status: RemoteSessionStatus;
  readonly lastSuccessAt: number | null;
  readonly failure: TaskReadFailure | null;
  readonly recoveredAt: number | null;
}

export function taskReadFailure(error: unknown): TaskReadFailure {
  const ipc = extractIpcError(error);
  if (ipc?.code === 'DEVICE_LINK_TIMEOUT') return 'timeout';
  if (ipc?.code === 'DEVICE_LINK_NOT_CONNECTED' || ipc?.code === 'DEVICE_LINK_DEVICE_OFFLINE') return 'disconnected';
  if (ipc && ipc.code !== 'INTERNAL') return 'unknown';
  const message = ipc?.message ?? (error instanceof Error ? error.message : typeof error === 'string' ? error : '');
  const marker = /^(?:Error invoking remote method '[^']+': )?(?:Error: )?\[?([A-Z_]+)(?:\]|:|\s|$)/.exec(message)?.[1];
  switch (marker) {
    case 'DEVICE_LINK_TIMEOUT': return 'timeout';
    case 'CINDY_UPSTREAM_DISCONNECTED':
    case 'REMOTE_DAEMON_STOPPED': return 'disconnected';
    case 'CINDY_APP_UPGRADING':
    case 'CINDY_DAEMON_UPGRADING': return 'upgrading';
    default: return 'unknown';
  }
}

const reads = {
  active: new Map<string, TaskRead>(),
  archived: new Map<string, TaskRead>(),
};
const listeners = new Set<() => void>();
let notices: readonly TaskRead[] = [];
const recoveryTimers = new Map<TaskRead, ReturnType<typeof setTimeout>>();

function publish(next: readonly TaskRead[]): void {
  notices = next;
  for (const listener of listeners) listener();
}

function removeNotices(matches: (read: TaskRead) => boolean): readonly TaskRead[] {
  return notices.filter((read) => {
    if (!matches(read)) return true;
    clearTimeout(recoveryTimers.get(read));
    recoveryTimers.delete(read);
    return false;
  });
}

export function getTaskRead(deviceId: string, status: RemoteSessionStatus): TaskRead | undefined {
  return reads[status].get(deviceId);
}

export function recordTaskRead(deviceId: string, status: RemoteSessionStatus, failure: TaskReadFailure | null): void {
  const previous = getTaskRead(deviceId, status);
  const now = Date.now();
  const read: TaskRead = {
    deviceId, status, failure,
    lastSuccessAt: failure ? previous?.lastSuccessAt ?? null : now,
    recoveredAt: !failure && previous?.failure ? now : null,
  };
  reads[status].set(deviceId, read);
  if (failure === (previous?.failure ?? null)) return;
  const remaining = removeNotices((entry) => entry.deviceId === deviceId && entry.status === status);
  if (read.recoveredAt !== null) {
    recoveryTimers.set(read, setTimeout(() => {
      recoveryTimers.delete(read);
      publish(notices.filter((entry) => entry !== read));
    }, 6000));
  }
  publish([...remaining, read]);
}

export function clearTaskReads(deviceId?: string): void {
  for (const entries of Object.values(reads)) {
    if (deviceId === undefined) entries.clear();
    else entries.delete(deviceId);
  }
  const remaining = removeNotices((read) => deviceId === undefined || read.deviceId === deviceId);
  if (remaining.length !== notices.length) publish(remaining);
}

subscribeDataOwnerGeneration(() => clearTaskReads());

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useTaskReadNotices(): readonly TaskRead[] {
  return useSyncExternalStore(subscribe, () => notices);
}
