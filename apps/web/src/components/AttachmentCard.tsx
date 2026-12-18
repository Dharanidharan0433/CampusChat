import type { ReactNode } from 'react';
import { Download, ExternalLink, FileText, RotateCcw, Trash2, X } from 'lucide-react';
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
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AttachmentCard({
  attachment,
  subtitle,
  variant = 'surface',
  onOpen,
  extraActions,
}: {
  attachment: AttachmentLike;
  subtitle?: string;
  variant?: 'bubble-mine' | 'surface';
  onOpen?: () => void;
  extraActions?: ReactNode;
}) {
  const state = useAttachmentDownloadState(attachment.id);
  const isMine = variant === 'bubble-mine';
  const isAudio = attachment.mimeType.startsWith('audio/') || Boolean(attachment.isVoiceNote);
  const isVideo = attachment.mimeType.startsWith('video/');

  if (isAudio) {
    const resolved = resolveFileUrl(attachment.url);
    return (
      <div
        className={`p-2.5 rounded-xl border text-xs space-y-1.5 min-w-[230px] ${
          isMine ? 'bg-white/15 border-white/25 text-white' : 'surface-subtle border-[var(--border-color)]'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold truncate">
            {attachment.isVoiceNote ? 'Voice message' : attachment.originalName}
          </span>
          <span className={isMine ? 'text-blue-100' : 'text-[var(--text-muted)]'}>
            {formatAttachmentBytes(attachment.sizeBytes)}
          </span>
        </div>
        <audio controls preload="metadata" src={resolved} className="w-full h-9" />
      </div>
    );
  }

  if (isVideo) {
    const resolved = resolveFileUrl(attachment.url);
    return (
      <div
        className={`p-2 rounded-xl border text-xs space-y-1.5 max-w-xs ${
          isMine ? 'bg-white/15 border-white/25 text-white' : 'surface-subtle border-[var(--border-color)]'
        }`}
      >
        <video controls preload="metadata" src={resolved} className="w-full max-h-60 rounded-lg bg-black" />
        <div className="flex items-center justify-between gap-2 px-1">
          <span className="truncate font-medium">{attachment.originalName}</span>
          <span className={isMine ? 'text-blue-100' : 'text-[var(--text-muted)]'}>
            {formatAttachmentBytes(attachment.sizeBytes)}
          </span>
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

  const handleOpen = () => {
    if (onOpen) {
      onOpen();
      return;
    }
    void openDownloadedFile(attachment.id, attachment.originalName);
  };

  return (
    <div
      className={`p-3 rounded-xl border text-sm space-y-2 ${
        isMine ? 'bg-white/15 border-white/25 text-white' : 'surface-subtle border-[var(--border-color)]'
      }`}
    >
      <div className="flex items-center gap-2.5">
        <FileText className="w-5 h-5 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="font-medium truncate">{attachment.originalName}</div>
          <div className={`text-xs ${isMine ? 'text-blue-100' : 'text-[var(--text-muted)]'}`}>
            {subtitle ?? formatAttachmentBytes(attachment.sizeBytes)}
            {state.status === 'downloaded' ? ' · Saved on device' : ''}
          </div>
          {state.status === 'failed' && state.error && (
            <div className={`text-xs mt-0.5 ${isMine ? 'text-rose-200' : 'text-rose-600 dark:text-rose-400'}`}>
              {state.error}
            </div>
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
                className={`min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1 ${
                  isMine ? 'bg-black/20 hover:bg-black/30 text-white' : 'border border-[var(--border-color)] hover:bg-[var(--bg-surface)]'
                }`}
              >
                <X className="w-3.5 h-3.5" /> Cancel
              </button>
            </>
          ) : state.status === 'downloaded' ? (
            <>
              <button
                type="button"
                onClick={handleOpen}
                aria-label={`Open ${attachment.originalName}`}
                className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1 ${
                  isMine
                    ? 'bg-white/20 hover:bg-white/30 text-white'
                    : 'bg-[#2563EB] hover:bg-blue-700 text-white'
                }`}
              >
                <ExternalLink className="w-3.5 h-3.5" /> Open
              </button>
              <button
                type="button"
                onClick={() => void removeDownloadedFile(attachment.id)}
                aria-label={`Remove download for ${attachment.originalName}`}
                title="Remove Download"
                className={`min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg ${
                  isMine ? 'hover:bg-black/20 text-white' : 'border border-[var(--border-color)] text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30'
                }`}
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </>
          ) : state.status === 'failed' ? (
            <button
              type="button"
              onClick={startDownload}
              aria-label={`Retry download for ${attachment.originalName}`}
              className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1 ${
                isMine ? 'bg-rose-600/80 hover:bg-rose-600 text-white' : 'bg-rose-600 hover:bg-rose-700 text-white'
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" /> Retry
            </button>
          ) : (
            <button
              type="button"
              onClick={startDownload}
              aria-label={`Download ${attachment.originalName}`}
              className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1 ${
                isMine ? 'bg-black/20 hover:bg-black/30 text-white' : 'border border-[var(--border-color)] hover:bg-[var(--bg-surface)]'
              }`}
            >
              <Download className="w-3.5 h-3.5" /> Download
            </button>
          )}
          {extraActions}
        </div>
      </div>

      {state.status === 'downloading' && (
        <div className="w-full h-1.5 rounded-full bg-black/20 overflow-hidden">
          <div
            className={`h-full transition-all ${isMine ? 'bg-white' : 'bg-[#2563EB]'}`}
            style={{ width: `${state.progress}%` }}
          />
        </div>
      )}
    </div>
  );
}
