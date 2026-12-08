import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Download, HelpCircle, RotateCcw, Trash2, X } from 'lucide-react';
import type { StudyResourceDTO } from '@mca/shared';
import { AttachmentCard } from './AttachmentCard';
import { apiFetch, resolveFileUrl } from '../lib/api';
import {
  cancelAttachmentDownload,
  downloadAndStoreFile,
  getDownloadedBlob,
  openDownloadedFile,
  removeDownloadedFile,
  useAttachmentDownloadState,
} from '../lib/offlineFiles';

export function PdfViewerModal({
  resource,
  initialPage,
  onClose,
  onAskDoubtAtPage,
}: {
  resource: StudyResourceDTO;
  initialPage?: number;
  onClose: () => void;
  onAskDoubtAtPage?: (resource: StudyResourceDTO, page: number) => void;
}) {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(initialPage ?? resource.lastPage ?? 1);
  const [saving, setSaving] = useState(false);
  const [offlineUrl, setOfflineUrl] = useState<string | null>(null);
  const attState = useAttachmentDownloadState(resource.attachment.id);
  const downloaded = attState.status === 'downloaded';

  const fileUrl =
    attState.status === 'downloaded' && offlineUrl
      ? offlineUrl
      : resolveFileUrl(resource.attachment.url);
  const isPdf = resource.attachment.mimeType === 'application/pdf';
  const isImage = resource.attachment.mimeType.startsWith('image/');

  useEffect(() => {
    let active = true;
    let createdObjUrl: string | null = null;
    if (attState.status !== 'downloaded') {
      return;
    }
    void (async () => {
      const blob = await getDownloadedBlob(resource.attachment.id);
      if (blob && active) {
        createdObjUrl = URL.createObjectURL(blob);
        setOfflineUrl(createdObjUrl);
      }
    })();
    return () => {
      active = false;
      if (createdObjUrl) URL.revokeObjectURL(createdObjUrl);
    };
  }, [resource.attachment.id, attState.status]);

  useEffect(() => {
    let active = true;
    const t = window.setTimeout(() => {
      if (active) setSaving(true);
      void apiFetch(`/api/v1/resources/${resource.id}/progress`, {
        method: 'PUT',
        body: JSON.stringify({ lastPage: page }),
      })
        .then(async () => {
          if (!active) return;
          await queryClient.invalidateQueries({ queryKey: ['resources'] });
          await queryClient.invalidateQueries({ queryKey: ['library'] });
        })
        .catch(() => undefined)
        .finally(() => {
          if (active) setSaving(false);
        });
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(t);
    };
  }, [page, resource.id, queryClient]);

  async function handleSaveOffline() {
    await downloadAndStoreFile({
      id: resource.attachment.id,
      url: resource.attachment.url,
      originalName: resource.attachment.originalName,
      mimeType: resource.attachment.mimeType,
      sizeBytes: resource.attachment.sizeBytes,
    }).catch(() => undefined);
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 flex flex-col p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Viewing ${resource.title}`}
    >
      <div className="flex-1 surface-panel rounded-2xl overflow-hidden flex flex-col max-w-6xl w-full mx-auto shadow-2xl">
        <div className="px-4 py-3 border-b border-[var(--border-color)] bg-[var(--bg-surface)] flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-bold text-sm truncate">{resource.title}</h2>
            <p className="text-xs text-[var(--text-muted)] truncate">
              {resource.attachment.originalName} · Page {page} {saving ? '· Saving progress...' : ''}
              {downloaded ? ' · Available offline' : ''}
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="inline-flex items-center gap-1 surface-subtle rounded-lg px-2 py-1 text-xs">
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                aria-label="Previous page"
                className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded hover:bg-[var(--bg-surface)]"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <label htmlFor="pdf-page-num" className="sr-only">Current page</label>
              <input
                id="pdf-page-num"
                type="number"
                min={1}
                max={5000}
                value={page}
                onChange={(e) => setPage(Math.max(1, Number(e.target.value) || 1))}
                className="w-12 text-center bg-transparent font-semibold"
              />
              <button
                type="button"
                onClick={() => setPage((p) => p + 1)}
                aria-label="Next page"
                className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded hover:bg-[var(--bg-surface)]"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {onAskDoubtAtPage && resource.communityId && (
              <button
                type="button"
                onClick={() => onAskDoubtAtPage(resource, page)}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-blue-700"
              >
                <HelpCircle className="w-3.5 h-3.5" /> Ask Doubt on Page {page}
              </button>
            )}

            {attState.status === 'downloading' ? (
              <div className="inline-flex items-center gap-2">
                <span className="text-xs font-semibold">{attState.progress}%</span>
                <button
                  type="button"
                  onClick={() => cancelAttachmentDownload(resource.attachment.id)}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-xs font-semibold"
                >
                  Cancel
                </button>
              </div>
            ) : attState.status === 'downloaded' ? (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void openDownloadedFile(resource.attachment.id, resource.attachment.originalName)}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-xs font-semibold hover:bg-[var(--bg-subtle)]"
                >
                  Open File
                </button>
                <button
                  type="button"
                  onClick={() => void removeDownloadedFile(resource.attachment.id)}
                  aria-label="Remove Download"
                  title="Remove Download"
                  className="min-h-[38px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--border-color)] text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Remove Download
                </button>
              </div>
            ) : attState.status === 'failed' ? (
              <button
                type="button"
                onClick={() => void handleSaveOffline()}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Retry
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleSaveOffline()}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-xs font-semibold hover:bg-[var(--bg-subtle)]"
              >
                <Download className="w-3.5 h-3.5" /> Download
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close reader"
              className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-lg hover:bg-[var(--bg-subtle)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 bg-slate-100 dark:bg-slate-950 overflow-auto flex items-center justify-center p-2">
          {isPdf ? (
            <iframe
              key={`${fileUrl}#page=${page}`}
              src={`${fileUrl}#page=${page}`}
              title={resource.title}
              className="w-full h-full rounded-lg border border-[var(--border-color)] bg-white"
            />
          ) : isImage ? (
            <img src={fileUrl} alt={resource.title} className="max-h-full max-w-full rounded-lg object-contain" />
          ) : (
            <div className="surface-panel rounded-xl p-6 text-center max-w-md space-y-3">
              <p className="text-sm font-semibold">{resource.attachment.originalName}</p>
              <p className="text-xs text-[var(--text-muted)]">
                Inline preview is supported for PDF and image files. Download this {resource.attachment.mimeType} file to view locally.
              </p>
              <AttachmentCard attachment={resource.attachment} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
