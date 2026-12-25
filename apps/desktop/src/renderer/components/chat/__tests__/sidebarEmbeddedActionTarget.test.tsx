// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', async (original) => ({
  ...(await original<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@/components/ui/dropdown-menu', () => ({
  DropdownMenu: ({ open, children }: { open: boolean; children: ReactNode }) =>
    open ? <>{children}</> : null,
  DropdownMenuFixedAnchor: () => null,
  DropdownMenuTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  DropdownMenuContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DropdownMenuSeparator: () => <hr />,
  DropdownMenuShortcut: ({ children }: { children: ReactNode }) => (
    <span aria-hidden>{children}</span>
  ),
  DropdownMenuItem: ({ children, onClick, disabled }: { children: ReactNode; onClick?: () => void; disabled?: boolean }) => (
    <button type="button" disabled={disabled} onClick={onClick}>
      {children}
    </button>
  ),
  DropdownMenuSub: ({ children }: { children: ReactNode }) => <>{children}</>,
  DropdownMenuSubTrigger: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DropdownMenuSubContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

vi.mock('@/features/right-sidebar/lib/openInSidebarBrowser', () => ({
  openUrlInSidebarBrowser: vi.fn(async () => undefined),
  pathToFileUrl: (path: string) => `file://${path}`,
}));

vi.mock('@/features/right-sidebar/lib/openInSidebarFileBrowser', () => ({
  openDirInSidebarFileBrowser: vi.fn(async () => undefined),
  openExternalFileInSidebarFileBrowser: vi.fn(async () => undefined),
  openFileInSidebarFileBrowser: vi.fn(async () => undefined),
}));

vi.mock('@/lib/remoteFileOpen', () => ({
  copyRemoteChatFile: vi.fn(),
  downloadRemoteChatEntry: vi.fn(),
}));

vi.mock('@/lib/toast', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { SessionNavigationModeProvider } from '@/features/cc-agent/embeddedSessionNavigation';
import { RightSidebarHostProvider, type RightSidebarHostBridge } from '@/features/right-sidebar/lib/rightSidebarHostContext';
import { _resetStore, getBucket } from '@/features/right-sidebar/store';
import { getDataOwnerGeneration, setDataOwnerGeneration } from '@/contexts/dataOwnerGeneration';
import { openUrlInSidebarBrowser } from '@/features/right-sidebar/lib/openInSidebarBrowser';
import {
  openExternalFileInSidebarFileBrowser,
  openFileInSidebarFileBrowser,
} from '@/features/right-sidebar/lib/openInSidebarFileBrowser';
import { LOCAL_FILE_ORIGIN } from '@/lib/sessionFileOrigin';
import { ChatSessionFileProvider } from '../ChatSessionFileContext';
import { useFileChipContextMenu } from '../useFileChipContextMenu';
import { useOpenWithMenu } from '../useOpenWithMenu';

function ActionProbe({ html = false }: { html?: boolean }) {
  const menu = useFileChipContextMenu({
    fileName: html ? 'index.html' : 'index.md',
    getAbsPath: () => (html ? '/repo/src/index.html' : '/repo/src/index.md'),
    canOpenInBrowser: html,
    sidebarOpenSessionId: 'worker-a',
  });
  return (
    <>
      <button type="button" onClick={(event) => menu.openAt(10, 20, event.currentTarget)}>
        open-menu
      </button>
      {menu.menu}
    </>
  );
}

function ExternalFileActionProbe() {
  const menu = useFileChipContextMenu({
    fileName: 'outside.md',
    getAbsPath: () => 'C:\\tmp\\outside.md',
  });
  return (
    <>
      <button type="button" onClick={(event) => menu.openAt(10, 20, event.currentTarget)}>
        open-external-menu
      </button>
      {menu.menu}
    </>
  );
}

function ProjectPdfProbe({ path, line, directory }: { path: string; line?: number; directory?: boolean }) {
  const menu = useFileChipContextMenu({
    fileName: 'A.pdf',
    getAbsPath: () => path,
    location: { absPath: path, line },
    sidebarFileBrowserKind: directory ? 'directory' : 'file',
  });
  return (
    <>
      <button type="button" onClick={(event) => menu.openAt(10, 20, event.currentTarget)}>pdf-menu</button>
      {menu.menu}
    </>
  );
}

function projectPdfMenu(
  host: Partial<RightSidebarHostBridge> = {},
  path = '/repo/docs/A.pdf',
  line?: number,
  directory?: boolean,
) {
  return (
    <RightSidebarHostProvider value={{
      isCollapsed: () => false,
      getTabAvailabilityInput: () => ({ remoteHostId: null }),
      setAvailable: vi.fn(),
      setSessionId: vi.fn(),
      setWorkdir: vi.fn(),
      ...host,
    }}>
      <ChatSessionFileProvider value={{
        sessionId: 'pdf', workingDir: '/repo', origin: LOCAL_FILE_ORIGIN, localConfirmed: true,
      }}>
        <ProjectPdfProbe path={path} line={line} directory={directory} />
      </ChatSessionFileProvider>
    </RightSidebarHostProvider>
  );
}

async function enabledPdfAction() {
  const item = screen.getByText('chat.markdownRenderer.openPdfInNewTab') as HTMLButtonElement;
  await waitFor(() => expect(item.disabled).toBe(false));
  return item;
}

function LinkActionProbe() {
  const menu = useOpenWithMenu({ sessionId: 'worker-a' });
  return (
    <>
      <button type="button" onClick={() => menu.openAt(10, 20, 'https://example.com/')}>
        open-link-menu
      </button>
      {menu.menu}
    </>
  );
}

function wrapper(children: ReactNode) {
  return (
    <SessionNavigationModeProvider mode="sidebar-embedded" sidebarTargetSessionId="lead-a">
      <ChatSessionFileProvider
        value={{
          sessionId: 'worker-a',
          workingDir: '/repo',
          origin: LOCAL_FILE_ORIGIN,
        }}
      >
        {children}
      </ChatSessionFileProvider>
    </SessionNavigationModeProvider>
  );
}

describe('sidebar-embedded action target', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        listFileOpeners: vi.fn(async () => []),
        canRevealChatFile: vi.fn(async () => true),
        fileBrowser: {
          stat: vi.fn(async ({ relPath }: { relPath: string }) => ({
            relPath, type: 'file', size: 100, mtimeMs: 1,
          })),
          previewHtml: vi.fn(async () => ({ ok: true, url: 'http://127.0.0.1:12345/preview/' })),
        },
      },
    });
  });

  it('opens file-browser and web-browser tabs in the visible Lead bucket', async () => {
    const { rerender } = render(wrapper(<ActionProbe />));

    fireEvent.click(screen.getByText('open-menu'));
    fireEvent.click(screen.getByText('chat.markdownRenderer.openInSidebarFileBrowser'));
    await waitFor(() =>
      expect(openFileInSidebarFileBrowser).toHaveBeenCalledWith('lead-a', 'src/index.md'),
    );

    rerender(wrapper(<ActionProbe html />));
    fireEvent.click(screen.getByText('open-menu'));
    fireEvent.click(screen.getByText('chat.markdownRenderer.openInSidebarBrowser'));
    await waitFor(() =>
      expect(openUrlInSidebarBrowser).toHaveBeenCalledWith('lead-a', 'file:///repo/src/index.html'),
    );
  });

  it('keeps explicit PDF comparison separate from the existing locate action', async () => {
    render(projectPdfMenu());
    try {
      fireEvent.click(screen.getByText('pdf-menu'));
      fireEvent.click(await enabledPdfAction());
      await waitFor(() => expect(getBucket('pdf').tabs).toHaveLength(1));
      expect(window.electronAPI.canRevealChatFile).toHaveBeenCalledTimes(2);
      expect(getBucket('pdf').tabs[0].state).toMatchObject({ selectedFilePath: 'docs/A.pdf' });
      expect(openFileInSidebarFileBrowser).not.toHaveBeenCalled();
      fireEvent.click(screen.getByText('pdf-menu'));
      fireEvent.click(screen.getByText('chat.markdownRenderer.openInSidebarFileBrowser'));
      await waitFor(() => expect(openFileInSidebarFileBrowser).toHaveBeenCalledWith('pdf', 'docs/A.pdf'));
    } finally {
      _resetStore();
    }
  });

  it('hides comparison outside the attached local project and for line or directory targets', () => {
    for (const entry of [
      projectPdfMenu({ isDetached: () => true }),
      projectPdfMenu({ getTabAvailabilityInput: () => null }),
      projectPdfMenu({ getTabAvailabilityInput: () => ({ remoteHostId: 'ssh' }) }),
      projectPdfMenu({ getTabAvailabilityInput: () => ({ remoteHostId: null, deviceLinkDeviceId: 'phone' }) }),
      projectPdfMenu({}, '/another/A.pdf'),
      projectPdfMenu({}, '/repo/A.pdf', 7),
      projectPdfMenu({}, '/repo/folder.pdf', undefined, true),
    ]) {
      const view = render(entry);
      fireEvent.click(view.getByText('pdf-menu'));
      expect(view.queryByText('chat.markdownRenderer.openPdfInNewTab')).toBeNull();
      expect(view.getByText('chat.markdownRenderer.openInSidebarFileBrowser')).toBeTruthy();
      view.unmount();
    }
  });

  it('denies the tab if original-file verification changes between opening and choosing the action', async () => {
    const check = vi.mocked(window.electronAPI.canRevealChatFile);
    check.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const { toast } = await import('@/lib/toast');
    render(projectPdfMenu());
    try {
      fireEvent.click(screen.getByText('pdf-menu'));
      fireEvent.click(await enabledPdfAction());
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('chat.markdownRenderer.openInSidebarFileBrowserFailed'));
      expect(getBucket('pdf').tabs).toHaveLength(0);
    } finally {
      _resetStore();
    }
  });

  it('rechecks project membership on click and leaves the existing locate action available', async () => {
    const stat = vi.mocked(window.electronAPI.fileBrowser.stat);
    const { toast } = await import('@/lib/toast');
    render(projectPdfMenu());
    try {
      fireEvent.click(screen.getByText('pdf-menu'));
      const action = await enabledPdfAction();
      stat.mockRejectedValueOnce(new Error('outside workdir'));
      fireEvent.click(action);
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('chat.markdownRenderer.openInSidebarFileBrowserFailed'));
      expect(stat).toHaveBeenCalledTimes(2);
      expect(getBucket('pdf').tabs).toHaveLength(0);
      stat.mockRejectedValueOnce(new Error('outside workdir'));
      fireEvent.click(screen.getByText('pdf-menu'));
      await waitFor(() => expect(stat).toHaveBeenCalledTimes(3));
      expect((screen.getByText('chat.markdownRenderer.openPdfInNewTab') as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(screen.getByText('chat.markdownRenderer.openInSidebarFileBrowser'));
      await waitFor(() => expect(openFileInSidebarFileBrowser).toHaveBeenCalledWith('pdf', 'docs/A.pdf'));
    } finally {
      _resetStore();
    }
  });

  it('does not carry a menu across an owner or resource change', async () => {
    const owner = getDataOwnerGeneration();
    const view = render(projectPdfMenu());
    try {
      fireEvent.click(screen.getByText('pdf-menu'));
      await enabledPdfAction();
      setDataOwnerGeneration('next');
      fireEvent.click(screen.getByText('chat.markdownRenderer.openPdfInNewTab'));
      fireEvent.click(screen.getByText('pdf-menu'));
      await enabledPdfAction();
      view.rerender(projectPdfMenu({}, '/repo/other/A.pdf'));
      fireEvent.click(screen.getByText('chat.markdownRenderer.openPdfInNewTab'));
      await Promise.resolve();
      expect(getBucket('pdf').tabs).toHaveLength(0);
    } finally {
      setDataOwnerGeneration(owner.dataOwnerId, owner.generation);
      _resetStore();
    }
  });

  it('routes link menus to the same visible Lead browser bucket', async () => {
    render(wrapper(<LinkActionProbe />));

    fireEvent.click(screen.getByText('open-link-menu'));
    fireEvent.click(screen.getByText('chat.markdownRenderer.openInSidebarBrowser'));

    await waitFor(() =>
      expect(openUrlInSidebarBrowser).toHaveBeenCalledWith('lead-a', 'https://example.com/'),
    );
  });

  it('opens a local file outside the workdir through the external-file preview path', async () => {
    render(wrapper(<ExternalFileActionProbe />));

    fireEvent.click(screen.getByText('open-external-menu'));
    fireEvent.click(screen.getByText('chat.markdownRenderer.openInSidebarFileBrowser'));

    await waitFor(() =>
      expect(openExternalFileInSidebarFileBrowser).toHaveBeenCalledWith(
        'lead-a',
        'C:\\tmp\\outside.md',
      ),
    );
    expect(openFileInSidebarFileBrowser).not.toHaveBeenCalled();
  });
});
