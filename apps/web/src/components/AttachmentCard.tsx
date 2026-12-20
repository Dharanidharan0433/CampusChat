import type { ReactNode } from 'react';
import {
  formatAttachmentMetadata,
  formatFileSizeLabel,
  formatFileTypeLabel,
  resolveAttachmentDisplayName,
  resolveUploadMimeType,
} from '@mca/shared';
import {
  Download,
  ExternalLink,
  FileArchive,
  FileSpreadsheet,
  FileText,
  Presentation,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { resolveFileUrl } from '../lib/api';
import {
  cancelAttachmentDownload,
  downloadAndStoreFile,
  openDownloadedFile,
  removeDownloadedFile,
  useAttachmentDownloadState,
} from '../lib/offlineFiles';

export interface AttachmentLike {
  id: string;
  url: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  durationMs?: number | null;
  isVoiceNote?: boolean;
}

export function formatAttachmentBytes(bytes: number): string {
  return formatFileSizeLabel(bytes);
}

function getFileVisualMeta(mimeType: string, fileName: string) {
  const typeLabel = formatFileTypeLabel(mimeType, fileName);
  if (typeLabel === 'PDF') {
    return {
      label: 'PDF',
      badgeClass: 'bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300',
      Icon: FileText,
    };
  }
  if (typeLabel === 'PPTX' || typeLabel === 'PPT') {
    return {
      label: typeLabel,
      badgeClass: 'bg-amber-100 text-amber-700 dark:bg-amber-950/70 dark:text-amber-300',
      Icon: Presentation,
    };
  }
  if (typeLabel === 'XLSX' || typeLabel === 'XLS' || typeLabel === 'CSV') {
    return {
      label: typeLabel,
      badgeClass: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300',
      Icon: FileSpreadsheet,
    };
  }
  if (typeLabel === 'ZIP') {
    return {
      label: 'ZIP',
      badgeClass: 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200',
      Icon: FileArchive,
    };
  }
  if (typeLabel === 'DOCX' || typeLabel === 'DOC') {
    return {
      label: typeLabel,
      badgeClass: 'bg-blue-100 text-[#2563EB] dark:bg-blue-950/70 dark:text-blue-300',
      Icon: FileText,
    };
  }
  return {
    label: typeLabel,
    badgeClass: 'bg-slate-100 text-[#182230] dark:bg-slate-800 dark:text-slate-200',
    Icon: FileText,
  };
}

export function AttachmentCard({
  attachment,
  subtitle,
  variant = 'surface',
  isSender = false,
  onOpen,
  extraActions,
}: {
  attachment: AttachmentLike;
  subtitle?: string;
  variant?: 'bubble-mine' | 'surface';
  isSender?: boolean;
  onOpen?: () => void;
  extraActions?: ReactNode;
}) {
  const safeName = resolveAttachmentDisplayName(attachment.originalName, attachment.url, 'Document');
  const effectiveMime =
    resolveUploadMimeType(safeName, attachment.mimeType) ?? attachment.mimeType ?? 'application/octet-stream';
  const safeSize = typeof attachment.sizeBytes === 'number' && Number.isFinite(attachment.sizeBytes) ? attachment.sizeBytes : 0;
  const state = useAttachmentDownloadState(attachment.id);
  const isMine = variant === 'bubble-mine';
  const isAudio = effectiveMime.startsWith('audio/') || Boolean(attachment.isVoiceNote);
  const isVideo = effectiveMime.startsWith('video/');

  const cardContainerClass = isMine
    ? 'bg-[#D3E3FA]/75 border-[#BFD5F6] text-[#182230] dark:bg-[#162C4A] dark:border-[#2C4E7E] dark:text-[#F1F5F9]'
    : 'surface-subtle border-[var(--border-color)] text-[var(--text-main)]';

  const mutedTextClass = isMine
    ? 'text-[#475569] dark:text-slate-300'
    : 'text-[var(--text-muted)]';

  if (isAudio) {
    const resolved = resolveFileUrl(attachment.url);
    return (
      <div className={`p-2.5 rounded-xl border text-xs space-y-1.5 min-w-[230px] ${cardContainerClass}`}>
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold truncate">
            {attachment.isVoiceNote ? 'Voice message' : attachment.originalName}
          </span>
          <span className={mutedTextClass}>{formatAttachmentBytes(attachment.sizeBytes)}</span>
        </div>
        <audio controls preload="metadata" src={resolved} className="w-full h-9" />
      </div>
    );
  }

  if (isVideo) {
    const resolved = resolveFileUrl(attachment.url);
    return (
      <div className={`p-2 rounded-xl border text-xs space-y-1.5 max-w-xs ${cardContainerClass}`}>
        <video controls preload="metadata" src={resolved} className="w-full max-h-60 rounded-lg bg-black" />
        <div className="flex items-center justify-between gap-2 px-1">
          <span className="truncate font-medium">{attachment.originalName}</span>
          <span className={mutedTextClass}>{formatAttachmentBytes(attachment.sizeBytes)}</span>
        </div>
      </div>
    );
  }

  const startDownload = () => {
    void downloadAndStoreFile({
      id: attachment.id,
      url: attachment.url,
      originalName: attachment.originalName,
      mimeType: attachment.mimeType,
      sizeBytes: attachment.sizeBytes,
    }).catch(() => undefined);
  };

  const handleOpen = async () => {
    if (onOpen) {
      onOpen();
      return;
    }
    if (state.status === 'downloaded') {
      const opened = await openDownloadedFile(attachment.id, attachment.originalName);
      if (opened) return;
    }
    // Sender (or recovered missing cache) fetches securely and opens immediately
    await downloadAndStoreFile({
      id: attachment.id,
      url: attachment.url,
      originalName: attachment.originalName,
      mimeType: attachment.mimeType,
      sizeBytes: attachment.sizeBytes,
    })
      .then(() => openDownloadedFile(attachment.id, attachment.originalName))
      .catch(() => undefined);
  };

  const visual = getFileVisualMeta(effectiveMime, safeName);
  const FileTypeIcon = visual.Icon;
  const metaSummary = subtitle ?? formatAttachmentMetadata(effectiveMime, safeName, safeSize);

  return (
    <div className={`p-3 rounded-xl border text-sm space-y-2 max-w-full ${cardContainerClass}`}>
      <div className="flex items-center gap-2.5 min-w-0">
        <div
          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${visual.badgeClass}`}
          aria-hidden="true"
        >
          <FileTypeIcon className="w-5 h-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="font-semibold text-sm truncate" title={attachment.originalName}>
            {attachment.originalName}
          </div>
          <div className={`text-xs ${mutedTextClass}`}>
            {metaSummary}
            {state.status === 'downloaded' && !isSender ? ' · Saved' : ''}
          </div>
          {state.status === 'failed' && state.error && (
            <div className="text-xs mt-0.5 text-rose-600 dark:text-rose-400">{state.error}</div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {state.status === 'downloading' ? (
            <>
              <span className="text-xs font-semibold tabular-nums">{state.progress}%</span>
              <button
                type="button"
                onClick={() => cancelAttachmentDownload(attachment.id)}
                aria-label={`Cancel download for ${attachment.originalName}`}
                className="min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1 border border-[var(--border-color)] bg-[var(--bg-surface)] text-[var(--text-main)] hover:opacity-90"
              >
                <X className="w-3.5 h-3.5" /> Cancel
              </button>
            </>
          ) : state.status === 'downloaded' || isSender ? (
            <>
              <button
                type="button"
                onClick={() => void handleOpen()}
                aria-label={`Open ${attachment.originalName}`}
                className="min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1 bg-[#2563EB] hover:bg-blue-700 text-white"
              >
                <ExternalLink className="w-3.5 h-3.5" /> Open
              </button>
              {state.status === 'downloaded' && !isSender && (
                <button
                  type="button"
                  onClick={() => void removeDownloadedFile(attachment.id)}
                  aria-label={`Remove download for ${attachment.originalName}`}
                  title="Remove Download"
                  className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </>
          ) : state.status === 'failed' ? (
            <button
              type="button"
              onClick={startDownload}
              aria-label={`Retry download for ${attachment.originalName}`}
              className="min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1 bg-rose-600 hover:bg-rose-700 text-white"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Retry
            </button>
          ) : (
            <button
              type="button"
              onClick={startDownload}
              aria-label={`Download ${attachment.originalName}`}
              className="min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1 border border-[var(--border-color)] bg-[var(--bg-surface)] text-[var(--text-main)] hover:opacity-90"
            >
              <Download className="w-3.5 h-3.5" /> Download
            </button>
          )}
          {extraActions}
        </div>
      </div>

      {state.status === 'downloading' && (
        <div className="w-full h-1.5 rounded-full bg-slate-300/60 dark:bg-slate-700 overflow-hidden">
          <div className="h-full bg-[#2563EB] transition-all" style={{ width: `${state.progress}%` }} />
        </div>
      )}
    </div>
  );
}
