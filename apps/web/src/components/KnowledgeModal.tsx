import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Lightbulb, X } from 'lucide-react';
import type { CommunityDTO, KnowledgeScope, MessageDTO } from '@mca/shared';
import { apiFetch, ApiError } from '../lib/api';
import { ErrorBanner } from './ui';

export function KnowledgeModal({
  sourceMessages,
  defaultCommunityId,
  defaultConversationId,
  isPrivateSource,
  onClose,
  onSaved,
}: {
  sourceMessages: MessageDTO[];
  defaultCommunityId?: string | null;
  defaultConversationId?: string | null;
  isPrivateSource: boolean;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState('');
  const [topic, setTopic] = useState('');
  const [explanation, setExplanation] = useState(
    sourceMessages.map((m) => m.body).filter(Boolean).join('\n\n'),
  );
  const [tagsRaw, setTagsRaw] = useState('');
  const [scope, setScope] = useState<KnowledgeScope>(
    isPrivateSource || !defaultCommunityId ? 'PERSONAL' : 'SUBJECT',
  );
  const [communityId, setCommunityId] = useState(defaultCommunityId ?? '');
  const [unitId, setUnitId] = useState('');
  const [consentChecked, setConsentChecked] = useState(!isPrivateSource);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const communitiesQuery = useQuery({
    queryKey: ['communities'],
    queryFn: () => apiFetch<{ communities: CommunityDTO[] }>('/api/v1/communities'),
  });

  const joinedSubjects = (communitiesQuery.data?.communities ?? []).filter((c) => Boolean(c.myRole));
  const selectedSubject = joinedSubjects.find((c) => c.id === communityId);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (isPrivateSource && scope === 'PERSONAL' && !consentChecked) {
      setError('Please confirm consent before saving private messages to your personal knowledge library.');
      return;
    }

    setSaving(true);
    try {
      await apiFetch('/api/v1/knowledge', {
        method: 'POST',
        body: JSON.stringify({
          title,
          topic,
          explanation,
          tags: tagsRaw
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
          scope,
          communityId: communityId || null,
          unitId: unitId || null,
          sourceConversationId: defaultConversationId ?? sourceMessages[0]?.conversationId ?? null,
          sourceMessageIds: sourceMessages.map((m) => m.id),
          confirmPrivateConsent: consentChecked,
        }),
      });
      await queryClient.invalidateQueries({ queryKey: ['knowledge'] });
      await queryClient.invalidateQueries({ queryKey: ['library'] });
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save knowledge card');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Save to Library"
    >
      <div className="w-full max-w-lg surface-panel rounded-2xl p-5 shadow-2xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-bold text-base flex items-center gap-2">
            <Lightbulb className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
            Save Explanation to Library
          </h2>
          <button type="button" onClick={onClose} aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="mb-3">
            <ErrorBanner message={error} />
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          {sourceMessages.length > 0 && (
            <div className="surface-subtle rounded-xl p-3 text-xs space-y-1 max-h-28 overflow-y-auto">
              <div className="font-semibold text-slate-500">
                Source Attribution ({sourceMessages.length} message{sourceMessages.length > 1 ? 's' : ''})
              </div>
              {sourceMessages.map((m) => (
                <div key={m.id} className="truncate">
                  <strong>{m.sender.displayName}:</strong> {m.body || 'Attachment'}
                </div>
              ))}
            </div>
          )}

          <div>
            <label htmlFor="kc-title" className="block text-xs font-semibold mb-1">
              Study Note Title
            </label>
            <input
              id="kc-title"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Raft Leader Election Split-Vote Prevention"
              className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="kc-topic" className="block text-xs font-semibold mb-1">
                Topic
              </label>
              <input
                id="kc-topic"
                required
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="Consensus Algorithms"
                className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="kc-scope" className="block text-xs font-semibold mb-1">
                Visibility Scope
              </label>
              <select
                id="kc-scope"
                value={scope}
                disabled={isPrivateSource}
                onChange={(e) => setScope(e.target.value as KnowledgeScope)}
                className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-sm disabled:opacity-60"
              >
                <option value="PERSONAL">My Personal Library</option>
                {!isPrivateSource && <option value="SUBJECT">Share with Subject Members</option>}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="kc-subject" className="block text-xs font-semibold mb-1">
                Subject Workspace
              </label>
              <select
                id="kc-subject"
                value={communityId}
                required={scope === 'SUBJECT'}
                onChange={(e) => {
                  setCommunityId(e.target.value);
                  setUnitId('');
                }}
                className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
              >
                <option value="">General / Unassigned</option>
                {joinedSubjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.subjectCode ? `${s.subjectCode} · ` : ''}{s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="kc-unit" className="block text-xs font-semibold mb-1">
                Syllabus Unit
              </label>
              <select
                id="kc-unit"
                value={unitId}
                disabled={!selectedSubject}
                onChange={(e) => setUnitId(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-sm disabled:opacity-60"
              >
                <option value="">Any Unit</option>
                {selectedSubject?.units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.title}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="kc-exp" className="block text-xs font-semibold mb-1">
              Structured Explanation
            </label>
            <textarea
              id="kc-exp"
              required
              rows={4}
              value={explanation}
              onChange={(e) => setExplanation(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label htmlFor="kc-tags" className="block text-xs font-semibold mb-1">
              Tags (comma separated)
            </label>
            <input
              id="kc-tags"
              value={tagsRaw}
              onChange={(e) => setTagsRaw(e.target.value)}
              placeholder="exam, raft, distributed-systems"
              className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
            />
          </div>

          {isPrivateSource && (
            <label className="flex items-start gap-2 text-xs surface-subtle p-2.5 rounded-lg cursor-pointer">
              <input
                type="checkbox"
                checked={consentChecked}
                onChange={(e) => setConsentChecked(e.target.checked)}
              />
              <span>
                Confirm saving this message privately in your personal library (private conversations stay visible only to you).
              </span>
            </label>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg border border-[var(--border-color)] text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[#2563EB] text-white text-xs font-semibold disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save to Library'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
