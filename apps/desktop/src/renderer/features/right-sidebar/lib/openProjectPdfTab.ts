import type { ChatSessionFileContextValue } from '@/components/chat/ChatSessionFileContext';
import { isPdfPath } from '@/features/cc-agent/workdir-browse/lib/pdfExt';
import { isSafetyDowngradedAttachment } from '@/lib/chatAttachmentSave';
import { isSidebarTabWindow } from '@/lib/sidebarTabWindow';
import { ensureSidebarTabWindowsStateReady, isTabPoppedOut } from '@/lib/sidebarTabWindowState';
import { isSidebarWindow } from '@/lib/sidebarWindow';
import { isWindowsPathLike, stripWindowsLongPathPrefix } from '../../../../shared/workingDir';
import { dropDotSegments, toWorkdirRel } from '../../../../shared/workdirPath';
import { requestRevealSessionTab } from '../globalTabs';
import type { FileBrowserState } from '../plugins/file-browser';
import { addTab, ensureHydrated, getBucket, isTabClosing, setActiveTab } from '../store';
import { requestRightSidebarVisibility } from './sidebarCommands';

interface ProjectPdf {
  sessionId: string;
  workingDir: string;
  absolutePath: string;
  relPath: string;
}

export function resolveProjectPdf(
  ctx: ChatSessionFileContextValue,
  target: string | undefined,
  name: string,
  path: string | undefined,
): ProjectPdf | null {
  if (
    !target || target !== ctx.sessionId || !ctx.localConfirmed || ctx.origin.kind !== 'local' ||
    ctx.disableFileSidebar || !path || !isPdfPath(name) || !isPdfPath(path) ||
    isSidebarWindow() || isSidebarTabWindow() ||
    isSafetyDowngradedAttachment({ name, path })
  ) return null;

  const windows = isWindowsPathLike(ctx.workingDir);
  if (windows !== isWindowsPathLike(path)) return null;
  const relPath = toWorkdirRel(ctx.workingDir, path);
  if (!relPath || relPath.includes('\0') || relPath.includes('\\')) return null;
  if (windows && (!/^[a-z]:[\\/]/i.test(stripWindowsLongPathPrefix(path)) ||
    relPath.includes(':') || relPath.split('/').some(part => /[. ]$/.test(part)))) return null;
  return { sessionId: target, workingDir: ctx.workingDir, absolutePath: path, relPath };
}

export async function isOriginalProjectPdf(pdf: ProjectPdf): Promise<boolean> {
  try {
    const api = window.electronAPI;
    if ((await api?.canRevealChatFile?.(pdf.absolutePath)) !== true) return false;
    const stat = await api.fileBrowser.stat({ workdir: pdf.workingDir, relPath: pdf.relPath });
    return stat.type === 'file';
  } catch {
    return false;
  }
}

function matchesPdf(state: unknown, { relPath, workingDir }: ProjectPdf): boolean {
  const file = state as FileBrowserState | null;
  if (!file || file.externalFilePath || file.revealDirPath || typeof file.selectedFilePath !== 'string') return false;
  const matches = (path: string) => isWindowsPathLike(workingDir)
    ? dropDotSegments(path.replace(/\\/g, '/')).toLowerCase() === relPath.toLowerCase()
    : dropDotSegments(path) === relPath;
  return matches(file.selectedFilePath) &&
    (!file.revealFilePath || (typeof file.revealFilePath === 'string' && matches(file.revealFilePath)));
}

export async function openProjectPdfTab(pdf: ProjectPdf, isCurrent: () => boolean): Promise<void> {
  const { sessionId, relPath } = pdf;
  if (!isCurrent()) return;
  await Promise.all([ensureHydrated(sessionId), ensureSidebarTabWindowsStateReady()]);
  if (!isCurrent()) return;
  const original = await isOriginalProjectPdf(pdf);
  if (!isCurrent()) return;
  if (!original) throw new Error('Project PDF is no longer available as a local original');
  const bucket = getBucket(sessionId);
  const existing = bucket.tabs.find(tab =>
    tab.kind === 'file-browser' && !isTabClosing(tab.id) && matchesPdf(tab.state, pdf),
  );
  if (existing) {
    await setActiveTab(sessionId, existing.id, { userInitiated: true });
    if (isTabPoppedOut(existing.id)) return;
  }
  const tab = existing ?? await addTab(sessionId, 'file-browser', {
    selectedFilePath: relPath,
    revealFilePath: relPath,
    revealFileNonce: 1,
  } satisfies FileBrowserState);
  if (!isCurrent() || getBucket(sessionId).activeTabId !== tab.id) return;
  requestRevealSessionTab(sessionId, tab.id);
  requestRightSidebarVisibility('open', { sessionId, userInitiated: true });
}
