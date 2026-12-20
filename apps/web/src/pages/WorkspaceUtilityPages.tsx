import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  Bookmark,
  Check,
  CheckCheck,
  Copy,
  Link2,
  Megaphone,
  MessageSquare,
  Pencil,
  Search,
  Share2,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  ContactDTO,
  ContactInviteDTO,
  ContactRequestDTO,
  ConversationDTO,
  MessageBookmarkDTO,
  MessageDTO,
  NotificationDTO,
} from '@mca/shared';
import { Avatar, EmptyState, ErrorBanner, Skeleton } from '../components/ui';
import { ApiError, apiFetch } from '../lib/api';
import { useAppStore } from '../stores/useAppStore';

// ==================== ANNOUNCEMENTS ====================
export function AnnouncementsPage() {
  const query = useQuery({
    queryKey: ['announcements'],
    queryFn: () =>
      apiFetch<{
        announcements: Array<MessageDTO & { communityName: string | null; channelTitle: string | null }>;
      }>('/api/v1/communities/announcements'),
  });

  return (
    <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
      <div className="max-w-4xl mx-auto space-y-5">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight">Official Updates</h1>
          <p className="text-sm text-[var(--text-muted)]">
            Updates from faculty and coordinators across your joined subjects.
          </p>
        </div>

        {query.isError ? (
          <ErrorBanner message="Failed to load announcements." onRetry={() => void query.refetch()} />
        ) : query.isLoading ? (
          <div className="space-y-3"><Skeleton className="h-24" /><Skeleton className="h-24" /></div>
        ) : !query.data?.announcements.length ? (
          <EmptyState
            icon={<Megaphone className="w-5 h-5" />}
            title="No announcements yet"
            description="Join a subject or study group to receive pinned notices and deadline updates."
            action={
              <Link to="/subjects" className="min-h-[44px] inline-flex items-center px-4 py-2 rounded-lg bg-[#2563EB] text-white text-sm font-semibold">
                Explore Subjects
              </Link>
            }
          />
        ) : (
          <div className="space-y-3">
            {query.data.announcements.map((a) => (
              <article key={a.id} className="surface-panel rounded-xl p-5 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 font-semibold">
                      {a.communityName} · #{a.channelTitle}
                    </span>
                    {a.pinnedAt && (
                      <span className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950 text-[#2563EB] dark:text-blue-300 font-semibold">
                        Pinned
                      </span>
                    )}
                  </div>
                  <span className="text-[var(--text-muted)]">{new Date(a.createdAt).toLocaleString()}</span>
                </div>
                <p className="text-base leading-relaxed whitespace-pre-wrap">{a.body}</p>
                <div className="flex items-center justify-between pt-2 text-xs text-[var(--text-muted)]">
                  <div className="flex items-center gap-2">
                    <Avatar name={a.sender.displayName} src={a.sender.avatarUrl} size="xs" />
                    <span>{a.sender.displayName}</span>
                  </div>
                  <Link to={`/chats?conversationId=${a.conversationId}`} className="text-sm text-[#2563EB] dark:text-blue-400 font-semibold hover:underline">
                    View in chat
                  </Link>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}

// ==================== CONTACTS & PRIVATE DISCOVERY ====================
export function ContactsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const { onlineUsers } = useAppStore();

  const [search, setSearch] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [inviteDraft, setInviteDraft] = useState<string | null>(null);
  const inviteCodeInput = inviteDraft ?? searchParams.get('invite') ?? '';
  const setInviteCodeInput = (val: string) => setInviteDraft(val);
  const [showAddForm, setShowAddForm] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [startingUserId, setStartingUserId] = useState<string | null>(null);
  const [editingContact, setEditingContact] = useState<ContactDTO | null>(null);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const contactsQuery = useQuery({
    queryKey: ['contacts'],
    queryFn: () => apiFetch<{ contacts: ContactDTO[] }>('/api/v1/contacts'),
    refetchOnWindowFocus: true,
  });

  const requestsQuery = useQuery({
    queryKey: ['contacts', 'requests'],
    queryFn: () => apiFetch<{ requests: ContactRequestDTO[] }>('/api/v1/contacts/requests'),
  });

  const invitesQuery = useQuery({
    queryKey: ['contacts', 'invites'],
    queryFn: () => apiFetch<{ invites: ContactInviteDTO[] }>('/api/v1/contacts/invites'),
  });

  async function refreshAll() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['contacts'] }),
      queryClient.invalidateQueries({ queryKey: ['contacts', 'requests'] }),
      queryClient.invalidateQueries({ queryKey: ['contacts', 'invites'] }),
    ]);
  }

  async function handleAddContact(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg(null);
    setFeedback(null);
    if (!contactPhone.trim() && !contactEmail.trim()) {
      setErrorMsg('Enter a phone number with country code (e.g. +14155551234) or an email address.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ contact: ContactDTO }>('/api/v1/contacts', {
        method: 'POST',
        body: JSON.stringify({
          displayName: contactName.trim(),
          ...(contactPhone.trim() ? { phoneNumber: contactPhone.trim() } : {}),
          ...(contactEmail.trim() ? { email: contactEmail.trim().toLowerCase() } : {}),
        }),
      });
      queryClient.setQueryData<{ contacts: ContactDTO[] }>(['contacts'], (prev) => {
        if (!prev) return { contacts: [res.contact] };
        const filtered = prev.contacts.filter((c) => c.id !== res.contact.id);
        return { contacts: [res.contact, ...filtered] };
      });
      setContactName('');
      setContactPhone('');
      setContactEmail('');
      setShowAddForm(false);
      setFeedback(
        res.contact.isRegistered
          ? `${res.contact.displayName} was added to your contacts and is on CampusChat.`
          : `${res.contact.displayName} saved. Status shows "Not available" until they verify and enable discovery or connect via invite link.`,
      );
      void refreshAll();
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Could not save contact.');
    } finally {
      setSubmitting(false);
    }
  }

  async function startChat(targetUserId: string) {
    if (startingUserId) return;
    setErrorMsg(null);
    setStartingUserId(targetUserId);
    try {
      const res = await apiFetch<{ conversation: ConversationDTO }>('/api/v1/conversations/direct', {
        method: 'POST',
        body: JSON.stringify({ targetUserId }),
      });
      queryClient.setQueriesData<{ conversations: ConversationDTO[] }>(
        { queryKey: ['conversations'] },
        (prev) => {
          if (!prev) return prev;
          const exists = prev.conversations.some((c) => c.id === res.conversation.id);
          return exists
            ? prev
            : { ...prev, conversations: [res.conversation, ...prev.conversations] };
        },
      );
      navigate(`/chats?conversationId=${res.conversation.id}`);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Could not start chat.');
    } finally {
      setStartingUserId(null);
    }
  }

  async function removeContact(id: string) {
    await apiFetch(`/api/v1/contacts/${id}`, { method: 'DELETE' });
    await refreshAll();
  }

  async function saveContactEdit(e: FormEvent) {
    e.preventDefault();
    if (!editingContact || !editName.trim() || savingEdit) return;
    setErrorMsg(null);
    setSavingEdit(true);
    try {
      await apiFetch(`/api/v1/contacts/${editingContact.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          displayName: editName.trim(),
          ...(editPhone.trim() ? { phoneNumber: editPhone.trim() } : { phoneNumber: null }),
        }),
      });
      setEditingContact(null);
      setFeedback('Contact updated.');
      await refreshAll();
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Could not update contact.');
    } finally {
      setSavingEdit(false);
    }
  }

  async function respondRequest(id: string, status: 'ACCEPTED' | 'DECLINED' | 'CANCELLED') {
    setErrorMsg(null);
    try {
      await apiFetch(`/api/v1/contacts/requests/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await refreshAll();
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Could not update request.');
    }
  }

  async function createInviteLink() {
    setErrorMsg(null);
    try {
      await apiFetch('/api/v1/contacts/invites', {
        method: 'POST',
        body: JSON.stringify({ label: 'Personal invite', expiresInHours: 168 }),
      });
      await refreshAll();
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Could not generate invite link.');
    }
  }

  async function revokeInvite(id: string) {
    await apiFetch(`/api/v1/contacts/invites/${id}`, { method: 'DELETE' });
    await refreshAll();
  }

  async function redeemInvite(e: FormEvent) {
    e.preventDefault();
    if (!inviteCodeInput.trim()) return;
    setErrorMsg(null);
    setFeedback(null);
    try {
      const res = await apiFetch<{ contact: ContactDTO }>('/api/v1/contacts/invites/redeem', {
        method: 'POST',
        body: JSON.stringify({ code: inviteCodeInput.trim() }),
      });
      setInviteCodeInput('');
      if (searchParams.has('invite')) {
        searchParams.delete('invite');
        setSearchParams(searchParams, { replace: true });
      }
      setFeedback(`Connected with ${res.contact.displayName}.`);
      await refreshAll();
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Could not redeem invite link.');
    }
  }

  async function copyText(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      setFeedback(`Copy link: ${text}`);
    }
  }

  const contacts = (contactsQuery.data?.contacts ?? []).filter((c) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      c.displayName.toLowerCase().includes(q) ||
      (c.phoneNumber ?? '').toLowerCase().includes(q) ||
      (c.email ?? '').toLowerCase().includes(q) ||
      (c.contactUser?.username ?? '').toLowerCase().includes(q)
    );
  });

  const pendingRequests = requestsQuery.data?.requests ?? [];
  const activeInvites = (invitesQuery.data?.invites ?? []).filter((inv) => !inv.revokedAt);

  return (
    <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h1 className="text-[26px] font-bold tracking-tight">Contacts</h1>
            <p className="text-sm text-[var(--text-muted)]">
              Add friends privately by phone number, email, or personal invite link. We never list your account publicly.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-[15px] font-semibold"
          >
            <UserPlus className="w-5 h-5" /> {showAddForm ? 'Close' : 'Add Contact'}
          </button>
        </div>

        {feedback && (
          <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300">
            {feedback}
          </div>
        )}
        {errorMsg && <ErrorBanner message={errorMsg} />}

        {showAddForm && (
          <form onSubmit={handleAddContact} className="surface-panel rounded-2xl p-5 space-y-4">
            <h2 className="text-lg font-bold">Save a Private Contact</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="contact-name" className="block text-sm font-semibold mb-1">Full Name</label>
                <input
                  id="contact-name"
                  required
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="Alex Rivera"
                  className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2.5 text-base"
                />
              </div>
              <div>
                <label htmlFor="contact-phone" className="block text-sm font-semibold mb-1">Phone Number</label>
                <input
                  id="contact-phone"
                  type="tel"
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  placeholder="+14155550199"
                  className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2.5 text-base"
                />
              </div>
              <div>
                <label htmlFor="contact-email" className="block text-sm font-semibold mb-1">Email Address</label>
                <input
                  id="contact-email"
                  type="email"
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  placeholder="alex@example.com"
                  className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2.5 text-base"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-[var(--border-color)] text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 py-2 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-[15px] font-semibold disabled:opacity-50"
              >
                {submitting ? 'Adding...' : 'Save Contact'}
              </button>
            </div>
          </form>
        )}

        {/* Search saved contacts */}
        <div className="surface-panel rounded-xl p-3">
          <div className="relative">
            <Search className="w-5 h-5 text-slate-400 absolute left-3 top-2.5" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search saved contacts by name, phone, or email..."
              aria-label="Search saved contacts"
              className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] pl-10 pr-3 py-2 text-base"
            />
          </div>
        </div>

        {/* Contact list */}
        <section className="space-y-3">
          <h2 className="text-lg font-bold">Saved Contacts ({contacts.length})</h2>
          {contactsQuery.isError ? (
            <ErrorBanner message="Failed to load contacts." onRetry={() => void contactsQuery.refetch()} />
          ) : contactsQuery.isLoading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-32" />)}
            </div>
          ) : contacts.length === 0 ? (
            <EmptyState
              icon={<Users className="w-5 h-5" />}
              title="No saved contacts yet"
              description="Add a classmate by phone or email, or share a personal invite link so you can chat privately."
              action={
                <button
                  type="button"
                  onClick={() => setShowAddForm(true)}
                  className="min-h-[44px] px-4 py-2 rounded-lg bg-[#2563EB] text-white text-sm font-semibold"
                >
                  Add First Contact
                </button>
              }
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {contacts.map((c) => {
                const online = c.contactUser
                  ? (onlineUsers[c.contactUser.id] ?? c.contactUser.isOnline ?? false)
                  : false;
                return (
                  <div key={c.id} className="surface-panel rounded-xl p-4 flex flex-col justify-between gap-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-3 min-w-0">
                        <Avatar name={c.displayName} src={c.contactUser?.avatarUrl} size="lg" online={online} />
                        <div className="min-w-0">
                          <h3 className="font-bold text-base truncate">{c.displayName}</h3>
                          <div className="text-sm text-[var(--text-muted)] truncate">
                            {c.phoneNumber || c.email || (c.contactUser ? `@${c.contactUser.username}` : 'Saved contact')}
                          </div>
                          <span
                            className={`inline-block mt-1 px-2 py-0.5 rounded text-xs font-semibold ${
                              c.isRegistered
                                ? 'bg-blue-50 dark:bg-blue-950/70 text-[#2563EB] dark:text-blue-300'
                                : 'bg-slate-100 dark:bg-slate-800 text-[var(--text-muted)]'
                            }`}
                          >
                            {c.isRegistered ? 'On CampusChat' : 'Not available'}
                          </span>
                          {!c.isRegistered && (
                            <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                              Not verified or phone discovery disabled — share a contact invite link.
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingContact(c);
                            setEditName(c.displayName);
                            setEditPhone(c.phoneNumber ?? '');
                          }}
                          aria-label={`Edit ${c.displayName}`}
                          className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[#2563EB]"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeContact(c.id)}
                          aria-label={`Remove ${c.displayName}`}
                          className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-rose-500"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {editingContact?.id === c.id && (
                      <form onSubmit={saveContactEdit} className="surface-subtle rounded-xl p-3 space-y-2">
                        <input
                          required
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          placeholder="Contact name"
                          aria-label="Edit contact name"
                          className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-sm"
                        />
                        <input
                          value={editPhone}
                          onChange={(e) => setEditPhone(e.target.value)}
                          placeholder="Phone (+91 98765 43210)"
                          aria-label="Edit contact phone"
                          className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-sm"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingContact(null)}
                            className="px-3 py-1 rounded-lg border border-[var(--border-color)] text-xs font-semibold"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={savingEdit}
                            className="px-3 py-1 rounded-lg bg-[#2563EB] text-white text-xs font-semibold disabled:opacity-50"
                          >
                            {savingEdit ? 'Saving...' : 'Save'}
                          </button>
                        </div>
                      </form>
                    )}

                    {c.isRegistered && c.contactUser ? (
                      <button
                        type="button"
                        disabled={startingUserId === c.contactUser.id}
                        onClick={() => startChat(c.contactUser!.id)}
                        className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 py-2 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-[15px] font-semibold disabled:opacity-60"
                      >
                        <MessageSquare className="w-4 h-4" />{' '}
                        {startingUserId === c.contactUser.id ? 'Opening...' : 'Start Chat'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={async () => {
                          const shareUrl = `${window.location.origin}/register`;
                          await copyText(c.id, `Join me on CampusChat: ${shareUrl}`);
                          setFeedback(`Invite link copied for ${c.displayName}.`);
                        }}
                        className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 py-2 rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-subtle)] text-sm font-semibold"
                      >
                        <Share2 className="w-4 h-4" /> Invite to CampusChat
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Contact Requests */}
        {pendingRequests.length > 0 && (
          <section className="surface-panel rounded-2xl p-5 space-y-3">
            <h2 className="text-lg font-bold">Contact Requests</h2>
            <ul className="space-y-2">
              {pendingRequests.map((r) => (
                <li key={r.id} className="surface-subtle rounded-xl p-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar name={r.sender.displayName} src={r.sender.avatarUrl} size="sm" />
                    <div className="min-w-0">
                      <div className="font-semibold text-base truncate">{r.sender.displayName}</div>
                      <div className="text-xs text-[var(--text-muted)]">@{r.sender.username}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => respondRequest(r.id, 'ACCEPTED')}
                      className="min-h-[40px] px-3 py-1.5 rounded-lg bg-[#2563EB] text-white text-sm font-semibold inline-flex items-center gap-1"
                    >
                      <Check className="w-4 h-4" /> Accept
                    </button>
                    <button
                      type="button"
                      onClick={() => respondRequest(r.id, 'DECLINED')}
                      className="min-h-[40px] px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-sm font-semibold inline-flex items-center gap-1"
                    >
                      <X className="w-4 h-4" /> Decline
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Personal Invite Links & Redeem */}
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="surface-panel rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-bold flex items-center gap-2">
                <Link2 className="w-5 h-5 text-[#2563EB]" /> Personal Invite Links
              </h2>
              <button
                type="button"
                onClick={createInviteLink}
                className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-[#2563EB] text-white text-sm font-semibold"
              >
                New Invite Link
              </button>
            </div>
            <p className="text-sm text-[var(--text-muted)]">
              Share a private invite code or link with someone without sharing your phone number.
            </p>
            {activeInvites.length === 0 ? (
              <div className="text-sm text-[var(--text-muted)]">No active invite links yet.</div>
            ) : (
              <ul className="space-y-2">
                {activeInvites.map((inv) => {
                  const fullUrl = `${window.location.origin}/contacts?invite=${inv.code}`;
                  return (
                    <li key={inv.id} className="surface-subtle rounded-xl p-3 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono font-bold text-sm">{inv.code}</div>
                        <div className="text-xs text-[var(--text-muted)]">Used {inv.useCount} time(s)</div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => copyText(inv.id, fullUrl)}
                          className="min-h-[38px] px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-xs font-semibold inline-flex items-center gap-1"
                        >
                          <Copy className="w-3.5 h-3.5" /> {copiedId === inv.id ? 'Copied' : 'Copy Link'}
                        </button>
                        <button
                          type="button"
                          onClick={() => revokeInvite(inv.id)}
                          aria-label="Revoke invite"
                          className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <form onSubmit={redeemInvite} className="surface-panel rounded-2xl p-5 space-y-3">
            <h2 className="text-lg font-bold">Connect with an Invite Code</h2>
            <p className="text-sm text-[var(--text-muted)]">
              Received a CampusChat invite code from a classmate? Enter it below to add each other as contacts.
            </p>
            <div className="flex gap-2">
              <input
                value={inviteCodeInput}
                onChange={(e) => setInviteCodeInput(e.target.value)}
                placeholder="e.g. CC-8F4A21B9"
                aria-label="Contact invite code"
                className="flex-1 rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2.5 text-base font-mono"
              />
              <button
                type="submit"
                className="min-h-[44px] px-4 py-2 rounded-lg bg-[#2563EB] text-white text-[15px] font-semibold"
              >
                Connect
              </button>
            </div>
          </form>
        </section>
      </div>
    </main>
  );
}

// ==================== BOOKMARKS ====================
export function BookmarksPage() {
  const queryClient = useQueryClient();
  const bookmarksQuery = useQuery({
    queryKey: ['bookmarks'],
    queryFn: () => apiFetch<{ bookmarks: MessageBookmarkDTO[] }>('/api/v1/bookmarks'),
  });

  async function removeBookmark(messageId: string) {
    await apiFetch(`/api/v1/bookmarks/${messageId}`, { method: 'DELETE' });
    await queryClient.invalidateQueries({ queryKey: ['bookmarks'] });
  }

  return (
    <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
      <div className="max-w-4xl mx-auto space-y-5">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight">Saved Bookmarks</h1>
          <p className="text-sm text-[var(--text-muted)]">
            Important answers, links, and instructions you bookmarked for quick revision.
          </p>
        </div>

        {bookmarksQuery.isError ? (
          <ErrorBanner message="Failed to load saved bookmarks." onRetry={() => void bookmarksQuery.refetch()} />
        ) : bookmarksQuery.isLoading ? (
          <Skeleton className="h-28" />
        ) : !bookmarksQuery.data?.bookmarks.length ? (
          <EmptyState
            icon={<Bookmark className="w-5 h-5" />}
            title="No bookmarked messages"
            description="Click the bookmark icon on any message inside a chat or channel to save it here."
          />
        ) : (
          <div className="space-y-3">
            {bookmarksQuery.data.bookmarks.map((b) => (
              <div key={b.id} className="surface-panel rounded-xl p-4 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <Avatar name={b.message.sender.displayName} src={b.message.sender.avatarUrl} size="xs" />
                    <span className="font-semibold text-sm">{b.message.sender.displayName}</span>
                    <span className="text-[var(--text-muted)]">{new Date(b.message.createdAt).toLocaleString()}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Link to={`/chats?conversationId=${b.message.conversationId}`} className="text-sm text-[#2563EB] dark:text-blue-400 font-semibold hover:underline">
                      Open Chat
                    </Link>
                    <button type="button" onClick={() => removeBookmark(b.message.id)} aria-label="Remove bookmark" className="text-rose-500 p-1.5">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <p className="text-base whitespace-pre-wrap">{b.message.body || 'Attachment'}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}

// ==================== NOTIFICATIONS ====================
export function NotificationsPage() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['notifications'],
    queryFn: () =>
      apiFetch<{ notifications: NotificationDTO[]; unreadCount: number }>('/api/v1/notifications'),
  });

  async function markAllRead() {
    await apiFetch('/api/v1/notifications/read-all', { method: 'POST' });
    await queryClient.invalidateQueries({ queryKey: ['notifications'] });
    await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  }

  async function markOneRead(id: string) {
    await apiFetch(`/api/v1/notifications/${id}/read`, { method: 'PATCH' });
    await queryClient.invalidateQueries({ queryKey: ['notifications'] });
    await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  }

  return (
    <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
      <div className="max-w-3xl mx-auto space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-[26px] font-bold tracking-tight">Notification Center</h1>
            <p className="text-sm text-[var(--text-muted)]">
              Mentions, direct messages, subject updates, and deadline reminders.
            </p>
          </div>
          {(query.data?.unreadCount ?? 0) > 0 && (
            <button type="button" onClick={markAllRead} className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[var(--border-color)] text-sm font-semibold hover:bg-[var(--bg-subtle)]">
              <CheckCheck className="w-4 h-4 text-[#2563EB]" /> Mark all read
            </button>
          )}
        </div>

        {query.isError ? (
          <ErrorBanner message="Failed to load notifications." onRetry={() => void query.refetch()} />
        ) : query.isLoading ? (
          <Skeleton className="h-24" />
        ) : !query.data?.notifications.length ? (
          <EmptyState
            icon={<Bell className="w-5 h-5" />}
            title="You are all caught up"
            description="New mentions, messages, and subject reminders will appear here."
          />
        ) : (
          <ul className="space-y-2">
            {query.data.notifications.map((n) => (
              <li
                key={n.id}
                className={`surface-panel rounded-xl p-4 flex items-start justify-between gap-3 ${
                  !n.readAt ? 'border-l-4 border-l-[#2563EB]' : 'opacity-75'
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="text-base font-semibold">{n.title}</div>
                  <div className="text-sm text-[var(--text-muted)]">{n.body}</div>
                  <div className="text-xs text-[var(--text-muted)]">{new Date(n.createdAt).toLocaleString()}</div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  {n.linkUrl && (
                    <Link
                      to={n.linkUrl}
                      onClick={() => {
                        if (!n.readAt) void markOneRead(n.id);
                      }}
                      className="text-sm font-semibold text-[#2563EB] dark:text-blue-400 hover:underline"
                    >
                      Open
                    </Link>
                  )}
                  {!n.readAt && (
                    <button type="button" onClick={() => markOneRead(n.id)} className="text-sm text-[var(--text-muted)] hover:underline">
                      Mark read
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}
