// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSessionFileContextValue } from '@/components/chat/ChatSessionFileContext';
import {
  __resetSidebarTabWindowsStateForTest,
  __setSidebarTabWindowsStateForTest,
} from '@/lib/sidebarTabWindowState';
import { subscribeRevealSessionTab } from '../../globalTabs';
import {
  _resetStore,
  addTab,
  closeTab,
  getBucket,
  getPdfTabReading,
  invalidateSessionCaches,
  refreshSessionFromDb,
  setTabCloseInterceptor,
} from '../../store';
import { openProjectPdfTab, resolveProjectPdf } from '../openProjectPdfTab';
import { onRequestRightSidebarVisibility } from '../sidebarCommands';
import { sidebarTabLimitMessageKey } from '../sidebarTabLimit';

const local: ChatSessionFileContextValue = {
  sessionId: 'one',
  workingDir: 'C:\\Papers',
  origin: { kind: 'local' },
  localConfirmed: true,
};

function open(path: string, ctx = local, isCurrent = () => true) {
  const target = resolveProjectPdf(ctx, ctx.sessionId, 'note.pdf', path);
  if (!target) throw new Error('Expected a project PDF');
  return openProjectPdfTab(target, isCurrent);
}

function localFileBrowser() {
  return {
    stat: vi.fn(async ({ relPath }: { relPath: string }) => ({
      relPath, type: 'file' as const, size: 100, mtimeMs: 1,
    })),
  };
}

beforeEach(() => {
  vi.stubGlobal('electronAPI', { canRevealChatFile: vi.fn(async () => true), fileBrowser: localFileBrowser() });
});

afterEach(() => {
  _resetStore();
  __resetSidebarTabWindowsStateForTest();
  vi.unstubAllGlobals();
});

describe('project PDF tabs from chat', () => {
  it('keeps both documents and the side chat intact, even when C is requested concurrently', async () => {
    await addTab('one', 'file-browser', { selectedFilePath: 'a.pdf' });
    await addTab('one', 'file-browser', { selectedFilePath: 'b.pdf' });
    await addTab('one', 'side-chat', { sessionId: 'question' });
    const original = getBucket('one').tabs;
    const reveal = vi.fn();
    const show = vi.fn();
    const stopReveal = subscribeRevealSessionTab(reveal);
    const stopShow = onRequestRightSidebarVisibility(show);
    try {
      await Promise.all([open('C:/Papers/docs/./C.pdf'), open('c:\\papers\\DOCS\\c.PDF')]);
      const { tabs, activeTabId } = getBucket('one');
      expect(tabs.slice(0, 3)).toEqual(original);
      expect(tabs).toHaveLength(4);
      expect(tabs[3]).toMatchObject({
        id: activeTabId, kind: 'file-browser',
        state: { selectedFilePath: 'docs/C.pdf', revealFilePath: 'docs/C.pdf', revealFileNonce: 1 },
      });
      expect(reveal).toHaveBeenCalledWith('one', activeTabId);
      expect(show).toHaveBeenCalledWith('open', expect.objectContaining({ sessionId: 'one' }));
    } finally {
      stopShow();
      stopReveal();
    }
  });

  it('focuses a normalized selection without patching it or consuming another tab’s pending navigation', async () => {
    const first = await addTab('one', 'file-browser', { selectedFilePath: 'x/a.pdf', revealDirPath: 'y' });
    const existing = await addTab('one', 'file-browser', { selectedFilePath: 'X\\.\\A.pdf' });
    await addTab('one', 'file-browser', { selectedFilePath: 'dirty.ts' });
    await open('c:/papers//x/a.pdf');
    expect(getBucket('one').activeTabId).toBe(existing.id);
    expect(getBucket('one').tabs[0]).toEqual(first);
    expect(getBucket('one').tabs[1]).toEqual(existing);
    await open('c:/papers/y/a.pdf');
    expect(getBucket('one').tabs).toHaveLength(4);
    expect(getBucket('one').tabs[2].state).toEqual({ selectedFilePath: 'dirty.ts' });
  });

  it('keeps POSIX case, separate sessions and identical basenames distinct', async () => {
    const ctx = { ...local, workingDir: '/project' };
    await open('/project/one/Note.pdf', ctx);
    await open('/project/one/note.pdf', ctx);
    await open('/project/two/note.pdf', ctx);
    await open('/project/./two//note.pdf', ctx);
    await open('/project/one/note.pdf', { ...ctx, sessionId: 'two' });
    expect(getBucket('one').tabs).toHaveLength(3);
    expect(getBucket('two').tabs).toHaveLength(1);
    expect(getBucket('one').tabs[1].id).not.toBe(getBucket('two').activeTabId);
  });

  it('refuses a 21st tab without replacing anything and can still focus an existing PDF', async () => {
    await open('C:/papers/a.pdf');
    for (let n = 1; n < 20; n++) {
      await addTab('one', 'file-browser', { selectedFilePath: null });
    }
    const full = getBucket('one');
    const failure = await open('C:/papers/b.pdf').catch(error => error);
    expect(sidebarTabLimitMessageKey(failure)).toBe('ipcError.RIGHT_SIDEBAR_TOO_MANY_TABS');
    expect(getBucket('one')).toBe(full);
    await open('C:/papers/A.pdf');
    expect(getBucket('one').activeTabId).toBe(full.tabs[0].id);
    expect(getBucket('one').tabs).toBe(full.tabs);
  });

  it('focuses a popped-out match in its window and forgets its reading when closed there', async () => {
    await open('C:/papers/a.pdf');
    const original = getBucket('one').tabs[0];
    const reading = getPdfTabReading('one', original.id);
    reading.current = { document: 'v1', page: 8, fraction: 0.25, left: 0.1, zoom: { mode: 'page' } };
    const other = await addTab('one', 'side-chat', { sessionId: 'question' });
    __setSidebarTabWindowsStateForTest({ [original.id]: { windowId: 'popped', sessionId: 'one', open: true } });
    const focus = vi.fn(async () => undefined);
    const list = vi.fn(async () => ({ tabs: [other], activeTabId: other.id }));
    vi.stubGlobal('electronAPI', {
      canRevealChatFile: async () => true,
      fileBrowser: localFileBrowser(),
      sidebarTabWindow: { focus },
      localDb: { rightSidebarTabs: { list } },
    });
    await open('C:/papers/A.pdf');
    expect(focus).toHaveBeenCalledWith(original.id, { userInitiated: true });
    expect(getBucket('one').activeTabId).toBe(other.id);
    expect(getBucket('one').tabs).toHaveLength(2);
    await refreshSessionFromDb('one');
    expect(getBucket('one').tabs).toEqual([other]);
    expect(getPdfTabReading('one', original.id).current).toBeNull();
  });

  it('ignores a stale menu action before hydration completes', async () => {
    let current = true;
    const opening = open('C:/papers/a.pdf', local, () => current);
    current = false;
    await opening;
    expect(getBucket('one').tabs).toHaveLength(0);
  });

  it('keeps bookmarks off the tab payload and discards them only after close or cache invalidation', async () => {
    await open('C:/papers/a.pdf');
    const tab = getBucket('one').tabs[0];
    const reading = getPdfTabReading('one', tab.id);
    reading.current = { document: 'v1', page: 8, fraction: 0.25, left: 0.1, zoom: { mode: 'custom', scale: 1.5 } };
    expect(JSON.stringify(tab.state)).not.toContain('fraction');
    expect(getPdfTabReading('two', tab.id).current).toBeNull();
    const remove = setTabCloseInterceptor(tab.id, () => false);
    await closeTab('one', tab.id);
    expect(getPdfTabReading('one', tab.id)).toBe(reading);
    remove();
    await closeTab('one', tab.id);
    expect(getPdfTabReading('one', tab.id).current).toBeNull();
    await open('C:/papers/b.pdf');
    const next = getBucket('one').tabs[0];
    getPdfTabReading('one', next.id).current = reading.current;
    invalidateSessionCaches();
    expect(getPdfTabReading('one', next.id).current).toBeNull();
  });

  it('requires the project file service to accept the exact path before creating or focusing a tab', async () => {
    await open('C:/papers/a.pdf');
    await open('C:/papers/b.pdf');
    const before = getBucket('one');
    const stat = vi.mocked(window.electronAPI.fileBrowser.stat);
    stat.mockRejectedValueOnce(new Error('outside workdir'));
    await expect(open('C:/papers/./junction/other.pdf')).rejects.toThrow();
    expect(stat).toHaveBeenLastCalledWith({ workdir: local.workingDir, relPath: 'junction/other.pdf' });
    stat.mockRejectedValueOnce(new Error('file no longer exists'));
    await expect(open('C:/papers/a.pdf')).rejects.toThrow();
    stat.mockResolvedValueOnce({ relPath: 'folder.pdf', type: 'directory', size: 0, mtimeMs: 1 });
    await expect(open('C:/papers/folder.pdf')).rejects.toThrow();
    expect(getBucket('one')).toBe(before);
  });

  it('uses the host’s original-file check without blocking a project folder named like a cache', async () => {
    const localFile = 'C:/papers/remote-file-cache/a.pdf';
    const managed = 'C:/papers/cache/chat-attachment-cache/a.pdf';
    const check = vi.mocked(window.electronAPI.canRevealChatFile);
    check.mockImplementation(async (path) => path === localFile);
    await open(localFile);
    expect(check).toHaveBeenCalledWith(localFile);
    const original = getBucket('one');
    expect(original.tabs[0].state).toMatchObject({ selectedFilePath: 'remote-file-cache/a.pdf' });
    await expect(open(managed)).rejects.toThrow();
    check.mockRejectedValueOnce(new Error('unavailable'));
    await expect(open(localFile)).rejects.toThrow();
    expect(window.electronAPI.fileBrowser.stat).toHaveBeenCalledTimes(1);
    expect(getBucket('one')).toBe(original);
  });

  it('excludes external paths, unresolved owners, remote origins, redirects and restricted files', () => {
    const path = 'C:/papers/a.pdf';
    const resolve = (overrides: Partial<ChatSessionFileContextValue>, target = 'one', name = 'a.pdf') =>
      resolveProjectPdf({ ...local, ...overrides }, target, name, path);
    expect(resolve({ localConfirmed: undefined })).toBeNull();
    expect(resolve({ disableFileSidebar: true })).toBeNull();
    expect(resolve({ origin: { kind: 'ssh', remoteHostId: 'remote' } })).toBeNull();
    expect(resolve({ origin: { kind: 'device', deviceId: 'other' } })).toBeNull();
    expect(resolve({}, 'parent')).toBeNull();
    expect(resolve({}, 'one', 'disguised.exe')).toBeNull();
    for (const candidate of [
      undefined, 'a.pdf', 'C:/papers-other/a.pdf', 'C:/papers/../a.pdf', 'C:/papers/a.bin',
      'C:/papers/file:alternate.pdf', 'C:/papers/.. /a.pdf',
    ]) {
      expect(resolveProjectPdf(local, 'one', 'a.pdf', candidate)).toBeNull();
    }
    expect(resolveProjectPdf({ ...local, workingDir: '\\\\share\\team' }, 'one', 'a.pdf', '\\\\share\\team\\a.pdf')).toBeNull();
  });
});
