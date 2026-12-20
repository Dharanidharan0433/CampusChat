import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  BellOff,
  BellRing,
  BookmarkCheck,
  Eraser,
  Hash,
  Lock,
  MailOpen,
  Megaphone,
  MoreVertical,
  Pin,
  PinOff,
  Plus,
  Search,
  Send,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  CommunityDTO,
  ContactDTO,
  ContactLookupResultDTO,
  ConversationDTO,
  MessageDTO,
  ReportTargetType,
} from '@mca/shared';
import {
  BulkForwardModal,
  CreateChannelModal,
  CreateCommunityModal,
  CreateGroupModal,
  ForwardModal,
  ReportModal,
} from '../components/CommunityModals';
import { DetailsDrawer } from '../components/DetailsDrawer';
import { KnowledgeModal } from '../components/KnowledgeModal';
import { MessageArea } from '../components/MessageArea';
import { Avatar, ErrorBanner } from '../components/ui';
import { apiFetch } from '../lib/api';
import { connectSocket } from '../lib/socket';
import { useAppStore } from '../stores/useAppStore';

export function MessagesWorkspace({
  mode,
  embeddedCommunityId,
}: {
  mode: 'messages' | 'groups' | 'communities';
  embeddedCommunityId?: string;
}) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { communityId: paramCommunityId, channelId: paramChannelId } = useParams();
  const queryClient = useQueryClient();

  const {
    user,
    onlineUsers,
    typingByConv,
    pendingByConv,
    addPendingMessage,
    markPendingFailed,
    removePendingMessage,
  } = useAppStore();

  const urlConvId = paramChannelId ?? searchParams.get('conversationId');
  const [localConvId, setLocalConvId] = useState<string | null>(urlConvId);
  const [listFilter, setListFilter] = useState<'all' | 'unread' | 'groups'>('all');
  const [showArchived, setShowArchived] = useState(false);
  const [listSearch, setListSearch] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [mobileListPref, setMobileListPref] = useState<boolean | null>(null);
  const [contextConvId, setContextConvId] = useState<string | null>(null);

  const [messageSearch, setMessageSearch] = useState('');
  const [unreadSnapshotByConv, setUnreadSnapshotByConv] = useState<Record<string, number>>({});
  const [olderState, setOlderState] = useState<{
    convId: string;
    messages: MessageDTO[];
    nextCursor: string | null;
  } | null>(null);

  const [showNewChatModal, setShowNewChatModal] = useState(false);
  const [showGroupModal, setShowGroupModal] = useState(false);
  const [showCommunityModal, setShowCommunityModal] = useState(false);
  const [channelModalCommId, setChannelModalCommId] = useState<string | null>(null);
  const [forwardMsgId, setForwardMsgId] = useState<string | null>(null);
  const [bulkForwardIds, setBulkForwardIds] = useState<string[] | null>(null);
  const [threadMsg, setThreadMsg] = useState<MessageDTO | null>(null);
  const [threadReply, setThreadReply] = useState('');
  const [threadSending, setThreadSending] = useState(false);
  const [infoMsg, setInfoMsg] = useState<{
    messageId: string;
    sentAt: string;
    editedAt: string | null;
    recipients: Array<{
      user: { id: string; displayName: string; username: string };
      deliveredAt: string | null;
      readAt: string | null;
    }>;
  } | null>(null);
  const [knowledgeMsg, setKnowledgeMsg] = useState<MessageDTO | null>(null);
  const [reportTarget, setReportTarget] = useState<{
    type: ReportTargetType;
    id: string;
    label: string;
  } | null>(null);

  const conversationsQuery = useQuery({
    queryKey: ['conversations', showArchived],
    queryFn: () =>
      apiFetch<{ conversations: ConversationDTO[] }>(
        `/api/v1/conversations${showArchived ? '?includeArchived=true' : ''}`,
      ),
  });

  const communitiesQuery = useQuery({
    queryKey: ['communities'],
    queryFn: () => apiFetch<{ communities: CommunityDTO[] }>('/api/v1/communities'),
  });

  const communities = useMemo(
    () => communitiesQuery.data?.communities ?? [],
    [communitiesQuery.data],
  );

  const requestedConvId = embeddedCommunityId ? (localConvId ?? urlConvId) : (urlConvId ?? localConvId);

  const activeCommunity = useMemo(() => {
    const targetCommId = embeddedCommunityId ?? paramCommunityId;
    if (targetCommId) {
      return communities.find((c) => c.id === targetCommId) ?? null;
    }
    return communities.find((c) => c.channels.some((ch) => ch.id === requestedConvId)) ?? null;
  }, [communities, embeddedCommunityId, paramCommunityId, requestedConvId]);

  const activeConvId = useMemo(() => {
    if (embeddedCommunityId && activeCommunity?.channels.length) {
      if (requestedConvId && activeCommunity.channels.some((ch) => ch.id === requestedConvId)) {
        return requestedConvId;
      }
      return (
        activeCommunity.channels.find((ch) => ch.title === 'general') ??
        activeCommunity.channels[0]
      )?.id ?? null;
    }
    return requestedConvId;
  }, [embeddedCommunityId, activeCommunity, requestedConvId]);

  const mobileListOpen = mobileListPref ?? (!embeddedCommunityId && !activeConvId);
  const hideSingleChannelSidebar = Boolean(
    embeddedCommunityId && (activeCommunity?.channels.length ?? 0) <= 1,
  );
  const [lookupInput, setLookupInput] = useState('');
  const [lookupResult, setLookupResult] = useState<ContactLookupResultDTO | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [newChatFilter, setNewChatFilter] = useState('');

  const messagesQuery = useQuery({
    queryKey: ['messages', activeConvId],
    queryFn: () =>
      apiFetch<{ messages: MessageDTO[]; nextCursor: string | null }>(
        `/api/v1/conversations/${activeConvId}/messages`,
      ),
    enabled: Boolean(activeConvId),
  });

  const searchMessagesQuery = useQuery({
    queryKey: ['search', activeConvId, messageSearch],
    queryFn: () =>
      apiFetch<{ messages: MessageDTO[] }>(
        `/api/v1/search/messages?conversationId=${activeConvId}&q=${encodeURIComponent(messageSearch)}`,
      ),
    enabled: Boolean(activeConvId && messageSearch.trim()),
  });

  const threadQuery = useQuery({
    queryKey: ['thread', threadMsg?.id],
    queryFn: () =>
      apiFetch<{ parent: MessageDTO; replies: MessageDTO[] }>(
        `/api/v1/conversations/messages/${threadMsg!.id}/thread`,
      ),
    enabled: Boolean(threadMsg),
  });

  const allConversations = useMemo(
    () => conversationsQuery.data?.conversations ?? [],
    [conversationsQuery.data],
  );

  const contactsQuery = useQuery({
    queryKey: ['contacts'],
    queryFn: () => apiFetch<{ contacts: ContactDTO[] }>('/api/v1/contacts'),
    enabled: showNewChatModal,
  });

  const filteredConversations = useMemo(() => {
    return allConversations.filter((c) => {
      if (mode === 'groups' && c.type !== 'GROUP') return false;
      if (showArchived && !c.archivedAt) return false;
      if (!showArchived && c.archivedAt) return false;
      if (listFilter === 'unread' && c.unreadCount === 0) return false;
      if (listFilter === 'groups' && c.type !== 'GROUP') return false;
      if (listSearch.trim()) {
        const other = c.type === 'DIRECT' ? c.participants.find((p) => p.userId !== user?.id)?.user : null;
        const label = (c.type === 'DIRECT' ? other?.displayName : c.title) ?? '';
        if (!label.toLowerCase().includes(listSearch.trim().toLowerCase())) return false;
      }
      return true;
    });
  }, [allConversations, mode, listFilter, showArchived, listSearch, user?.id]);

  const activeConversation = useMemo(() => {
    const directOrGroup = allConversations.find((c) => c.id === activeConvId);
    if (directOrGroup) return directOrGroup;
    return activeCommunity?.channels.find((ch) => ch.id === activeConvId) ?? null;
  }, [allConversations, activeCommunity, activeConvId]);

  const olderMessages = useMemo(
    () => (olderState?.convId === activeConvId ? olderState.messages : []),
    [olderState, activeConvId],
  );
  const nextCursor =
    olderState?.convId === activeConvId
      ? olderState.nextCursor
      : (messagesQuery.data?.nextCursor ?? null);

  const mergedMessages = useMemo(() => {
    const latest = messagesQuery.data?.messages ?? [];
    const byId = new Map<string, MessageDTO>();
    for (const m of [...olderMessages, ...latest]) {
      byId.set(m.id, m);
    }
    return Array.from(byId.values()).sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
    );
  }, [olderMessages, messagesQuery.data?.messages]);

  // Join conversation room (including after reconnect) & acknowledge read when opening a conversation
  useEffect(() => {
    if (!activeConvId) return;
    const socket = connectSocket();
    const joinRoom = () => {
      socket.emit('conversation:join', { conversationId: activeConvId });
    };
    joinRoom();
    socket.on('connect', joinRoom);

    queryClient.setQueriesData<{ conversations: ConversationDTO[] }>(
      { queryKey: ['conversations'] },
      (prev) =>
        prev
          ? {
              ...prev,
              conversations: prev.conversations.map((c) =>
                c.id === activeConvId ? { ...c, unreadCount: 0 } : c,
              ),
            }
          : prev,
    );

    void apiFetch(`/api/v1/conversations/${activeConvId}/read`, {
      method: 'POST',
      body: JSON.stringify({}),
    }).catch(() => undefined);

    return () => {
      socket.off('connect', joinRoom);
    };
  }, [activeConvId, queryClient]);

  const selectConversation = (id: string) => {
    const existingConv = queryClient
      .getQueryData<{ conversations: ConversationDTO[] }>(['conversations'])
      ?.conversations.find((c) => c.id === id);
    if (existingConv && existingConv.unreadCount > 0) {
      setUnreadSnapshotByConv((prev) => ({ ...prev, [id]: existingConv.unreadCount }));
    }
    setLocalConvId(id);
    setMobileListPref(false);
    setMessageSearch('');
    if (mode !== 'communities') {
      setSearchParams({ conversationId: id });
    }
  };

  const handleLoadOlder = useCallback(async () => {
    if (!activeConvId || !nextCursor) return;
    const res = await apiFetch<{ messages: MessageDTO[]; nextCursor: string | null }>(
      `/api/v1/conversations/${activeConvId}/messages?cursor=${nextCursor}`,
    );
    setOlderState((prev) => ({
      convId: activeConvId,
      messages: [...res.messages, ...(prev?.convId === activeConvId ? prev.messages : [])],
      nextCursor: res.nextCursor,
    }));
  }, [activeConvId, nextCursor]);

  async function sendOrRetry(payload: {
    body: string;
    attachmentIds: string[];
    replyToId?: string | null;
    clientTempId?: string;
  }) {
    if (!activeConvId) return;
    const convId = activeConvId;
    const clientTempId = payload.clientTempId ?? crypto.randomUUID();
    addPendingMessage({
      clientTempId,
      conversationId: convId,
      body: payload.body,
      attachmentIds: payload.attachmentIds,
      replyToId: payload.replyToId,
      status: 'SENDING',
      createdAt: new Date().toISOString(),
    });

    const reconcileSentMessage = (delivered: MessageDTO) => {
      queryClient.setQueryData<{ messages: MessageDTO[]; nextCursor: string | null }>(
        ['messages', convId],
        (prev) => {
          if (!prev) return { messages: [delivered], nextCursor: null };
          if (prev.messages.some((m) => m.id === delivered.id)) return prev;
          return { ...prev, messages: [...prev.messages, delivered] };
        },
      );
      queryClient.setQueriesData<{ conversations: ConversationDTO[] }>(
        { queryKey: ['conversations'] },
        (prev) => {
          if (!prev) return prev;
          const idx = prev.conversations.findIndex((c) => c.id === convId);
          if (idx === -1) return prev;
          const updated = {
            ...prev.conversations[idx]!,
            lastMessage: delivered,
            lastMessageAt: delivered.createdAt,
            unreadCount: 0,
          };
          const remaining = prev.conversations.filter((c) => c.id !== convId);
          const next = [updated, ...remaining];
          next.sort((a, b) => {
            const pinA = a.pinnedAt ? new Date(a.pinnedAt).getTime() : 0;
            const pinB = b.pinnedAt ? new Date(b.pinnedAt).getTime() : 0;
            if (pinA !== pinB) return pinB - pinA;
            const timeA = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0;
            const timeB = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0;
            return timeB - timeA;
          });
          return { ...prev, conversations: next };
        },
      );
      removePendingMessage(convId, clientTempId);
    };

    const socket = connectSocket();
    try {
      let deliveredMessage: MessageDTO | undefined;
      if (socket.connected) {
        deliveredMessage = await new Promise<MessageDTO | undefined>((resolve, reject) => {
          socket.emit(
            'message:send',
            {
              conversationId: convId,
              body: payload.body,
              attachmentIds: payload.attachmentIds,
              replyToId: payload.replyToId,
              clientTempId,
            },
            (ack) => {
              if (ack.ok) resolve(ack.data?.message);
              else reject(new Error(ack.error || 'Failed to send'));
            },
          );
        });
      } else {
        const res = await apiFetch<{ message: MessageDTO }>(`/api/v1/conversations/${convId}/messages`, {
          method: 'POST',
          body: JSON.stringify({ ...payload, clientTempId }),
        });
        deliveredMessage = res.message;
      }

      if (deliveredMessage) {
        reconcileSentMessage(deliveredMessage);
      } else {
        removePendingMessage(convId, clientTempId);
      }
    } catch (err) {
      markPendingFailed(
        convId,
        clientTempId,
        err instanceof Error ? err.message : 'Delivery failed',
      );
    }
  }

  async function handleJoinByCode(e: React.FormEvent) {
    e.preventDefault();
    if (!inviteCode.trim()) return;
    setInviteError(null);
    try {
      const res = await apiFetch<{ community: CommunityDTO }>('/api/v1/communities/join-by-code', {
        method: 'POST',
        body: JSON.stringify({ inviteCode: inviteCode.trim() }),
      });
      setInviteCode('');
      await queryClient.invalidateQueries({ queryKey: ['communities'] });
      const general = res.community.channels.find((c) => c.title === 'general') ?? res.community.channels[0];
      if (general) {
        navigate(`/communities/${res.community.id}/channels/${general.id}`);
      }
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : 'Invalid invite code');
    }
  }

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden relative">
      {/* Secondary Contextual Sidebar */}
      {!hideSingleChannelSidebar && (
      <aside
        aria-label="Conversation and community list"
        className={`${
          mobileListOpen ? 'flex' : 'hidden md:flex'
        } w-full md:w-72 lg:w-80 shrink-0 flex-col border-r border-[var(--border-color)] bg-[var(--bg-surface)] overflow-hidden`}
      >
        <div className="p-3.5 border-b border-[var(--border-color)] space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-sm">
              {embeddedCommunityId
                ? activeCommunity?.name ?? 'Subject Channels'
                : mode === 'communities'
                  ? 'Subjects & Hubs'
                  : mode === 'groups'
                    ? 'Group Chats'
                    : 'Chats'}
            </h2>
            {mode === 'communities' && !embeddedCommunityId ? (
              <button
                type="button"
                onClick={() => setShowCommunityModal(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#2563EB] text-white text-xs font-semibold"
              >
                <Plus className="w-3.5 h-3.5" /> New Subject
              </button>
            ) : embeddedCommunityId ? (
              activeCommunity?.myRole && ['OWNER', 'ADMIN'].includes(activeCommunity.myRole) && (
                <button
                  type="button"
                  onClick={() => setChannelModalCommId(activeCommunity.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#2563EB] text-white text-xs font-semibold"
                >
                  <Plus className="w-3.5 h-3.5" /> Channel
                </button>
              )
            ) : (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    const res = await apiFetch<{ conversation: ConversationDTO }>('/api/v1/conversations/self', {
                      method: 'POST',
                    });
                    await queryClient.invalidateQueries({ queryKey: ['conversations'] });
                    selectConversation(res.conversation.id);
                  }}
                  title="Saved Messages (Note to Self)"
                  aria-label="Open Saved Messages"
                  className="min-h-[38px] px-2.5 py-1.5 rounded-lg border border-[var(--border-color)] text-xs font-semibold hover:bg-[var(--bg-subtle)] inline-flex items-center gap-1"
                >
                  <BookmarkCheck className="w-3.5 h-3.5 text-[#2563EB]" /> Saved
                </button>
                <button
                  type="button"
                  onClick={() => setShowNewChatModal(true)}
                  className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold"
                >
                  <Plus className="w-3.5 h-3.5" /> New Chat
                </button>
              </div>
            )}
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              value={listSearch}
              onChange={(e) => setListSearch(e.target.value)}
              placeholder={mode === 'communities' ? 'Filter subjects...' : 'Filter conversations...'}
              aria-label="Filter list"
              className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] pl-9 pr-3 py-2 text-sm"
            />
          </div>

          {mode !== 'communities' && (
            <div className="flex items-center gap-1.5">
              <div className="flex-1 grid grid-cols-3 gap-1 text-xs font-semibold bg-[var(--bg-subtle)] p-1 rounded-lg">
                {(['all', 'unread', 'groups'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => {
                      setShowArchived(false);
                      setListFilter(tab);
                    }}
                    className={`py-1.5 rounded-md capitalize transition ${
                      !showArchived && listFilter === tab
                        ? 'bg-[var(--bg-surface)] shadow-sm text-[#2563EB] dark:text-blue-400'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setShowArchived((v) => !v)}
                aria-label="Toggle archived chats"
                title={showArchived ? 'Back to active chats' : 'Archived chats'}
                className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 ${
                  showArchived
                    ? 'bg-[#18181B] text-white border-[#18181B]'
                    : 'border-[var(--border-color)] text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                <Archive className="w-3.5 h-3.5" />
                {showArchived ? 'Active' : ''}
              </button>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
          {mode === 'communities' ? (
            <>
              {!embeddedCommunityId && (
                <>
                  <form onSubmit={handleJoinByCode} className="flex gap-1.5 pb-1">
                    <input
                      value={inviteCode}
                      onChange={(e) => setInviteCode(e.target.value)}
                      placeholder="Invite code (e.g. CS301FALL)"
                      aria-label="Community invite code"
                      className="flex-1 min-w-0 rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs"
                    />
                    <button type="submit" className="px-3 py-1.5 rounded-lg bg-slate-800 dark:bg-slate-700 text-white text-xs font-semibold">
                      Join
                    </button>
                  </form>
                  {inviteError && <div className="text-[11px] text-rose-500">{inviteError}</div>}
                </>
              )}

              {communities
                .filter((c) => (embeddedCommunityId ? c.id === embeddedCommunityId : true))
                .filter((c) => !listSearch.trim() || c.name.toLowerCase().includes(listSearch.trim().toLowerCase()))
                .map((comm) => (
                  <div key={comm.id} className="surface-subtle rounded-xl p-2.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold truncate">{comm.name}</div>
                        <div className="text-[11px] text-slate-500">
                          {comm.category} · {comm.memberCount} members {comm.myRole ? `· ${comm.myRole}` : ''}
                        </div>
                      </div>
                      {!comm.myRole ? (
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await apiFetch<{ community: CommunityDTO }>(
                              `/api/v1/communities/${comm.id}/join`,
                              { method: 'POST', body: JSON.stringify({}) },
                            );
                            await queryClient.invalidateQueries({ queryKey: ['communities'] });
                            const general =
                              res.community.channels.find((ch) => ch.title === 'general') ??
                              res.community.channels[0];
                            if (general) {
                              navigate(`/communities/${res.community.id}/channels/${general.id}`);
                            }
                          }}
                          aria-label={`Join ${comm.name}`}
                          className="px-2.5 py-1 rounded-lg bg-[#2563EB] text-white text-xs font-semibold shrink-0"
                        >
                          Join
                        </button>
                      ) : (
                        ['OWNER', 'ADMIN'].includes(comm.myRole) && (
                          <button
                            type="button"
                            onClick={() => setChannelModalCommId(comm.id)}
                            aria-label={`Add channel to ${comm.name}`}
                            className="p-1 rounded-lg hover:bg-[var(--bg-surface)] text-[#2563EB]"
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        )
                      )}
                    </div>

                    {comm.myRole && (
                      <ul className="space-y-0.5">
                        {comm.channels.map((ch) => {
                          const active = ch.id === activeConvId;
                          return (
                            <li key={ch.id}>
                              <button
                                type="button"
                                onClick={() => {
                                  if (embeddedCommunityId) {
                                    setLocalConvId(ch.id);
                                  } else {
                                    navigate(`/communities/${comm.id}/channels/${ch.id}`);
                                  }
                                  setMobileListPref(false);
                                }}
                                className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center gap-1.5 transition ${
                                  active
                                    ? 'bg-[#2563EB] text-white font-semibold'
                                    : 'hover:bg-[var(--bg-surface)]'
                                }`}
                              >
                                {ch.isAnnouncementOnly ? (
                                  <Megaphone className="w-3.5 h-3.5 shrink-0" />
                                ) : ch.isPrivate ? (
                                  <Lock className="w-3.5 h-3.5 shrink-0" />
                                ) : (
                                  <Hash className="w-3.5 h-3.5 shrink-0" />
                                )}
                                <span className="truncate">{ch.title}</span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                ))}
            </>
          ) : conversationsQuery.isLoading ? (
            <div className="space-y-2 p-2">
              {[1, 2, 3, 4].map((n) => (
                <div key={n} className="h-14 rounded-xl bg-[var(--bg-subtle)] animate-pulse" />
              ))}
            </div>
          ) : conversationsQuery.error ? (
            <div className="p-2">
              <ErrorBanner
                message="Could not load conversations."
                onRetry={() => void conversationsQuery.refetch()}
              />
            </div>
          ) : filteredConversations.length === 0 ? (
            <div className="p-4 text-center text-xs text-[var(--text-muted)] space-y-2">
              <Users className="w-6 h-6 mx-auto text-[var(--text-muted)]" />
              <p>No conversations match this view.</p>
            </div>
          ) : (
            <ul className="space-y-1">
              {filteredConversations.map((conv) => {
                const other = conv.type === 'DIRECT' ? conv.participants.find((p) => p.userId !== user?.id)?.user : null;
                const label =
                  conv.type === 'SELF'
                    ? 'Saved Messages'
                    : conv.type === 'DIRECT'
                      ? other?.displayName ?? 'Direct Chat'
                      : conv.title ?? 'Group';
                const online = other ? (onlineUsers[other.id] ?? other.isOnline ?? false) : undefined;
                const active = conv.id === activeConvId;
                return (
                  <li key={conv.id} className="relative group">
                    <div
                      className={`flex items-center gap-2.5 px-2.5 py-2.5 rounded-xl transition ${
                        active ? 'bg-blue-50 dark:bg-blue-950/70' : 'hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => selectConversation(conv.id)}
                        className="flex-1 min-w-0 flex items-center gap-2.5 text-left"
                      >
                        <Avatar
                          name={label}
                          src={conv.avatarUrl ?? other?.avatarUrl}
                          size="md"
                          online={online}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-base font-semibold truncate flex items-center gap-1">
                              {conv.pinnedAt && <Pin className="w-3 h-3 text-[#2563EB] shrink-0" />}
                              <span className="truncate">{label}</span>
                            </span>
                            {conv.lastMessageAt && (
                              <span className="text-xs text-[var(--text-muted)] shrink-0">
                                {new Date(conv.lastMessageAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            {(() => {
                              const convTyping = (typingByConv[conv.id] ?? []).filter((t) => t.userId !== user?.id);
                              if (convTyping.length > 0) {
                                return (
                                  <span className="text-sm text-[#2563EB] dark:text-blue-400 font-semibold truncate">
                                    {convTyping.length === 1
                                      ? `${convTyping[0]!.displayName.split(' ')[0]} is typing...`
                                      : `${convTyping.map((t) => t.displayName.split(' ')[0]).join(', ')} typing...`}
                                  </span>
                                );
                              }
                              return (
                                <span className="text-sm text-[var(--text-muted)] truncate">
                                  {conv.notificationsMuted && '🔇 '}
                                  {conv.lastMessage?.body || `${conv.participants.length} members`}
                                </span>
                              );
                            })()}
                            {conv.unreadCount > 0 && (
                              <span className="px-2 py-0.5 rounded-full bg-[#2563EB] text-white text-xs font-bold">
                                {conv.unreadCount}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setContextConvId(contextConvId === conv.id ? null : conv.id)}
                        aria-label={`Options for ${label}`}
                        className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg hover:bg-[var(--bg-surface)] text-[var(--text-muted)]"
                      >
                        <MoreVertical className="w-4 h-4" />
                      </button>
                    </div>

                    {contextConvId === conv.id && (
                      <div className="absolute right-2 top-12 z-30 w-48 surface-panel rounded-xl shadow-lg p-1.5 text-xs space-y-0.5">
                        <button
                          type="button"
                          onClick={async () => {
                            await apiFetch(`/api/v1/conversations/${conv.id}/preferences`, {
                              method: 'PATCH',
                              body: JSON.stringify({ pinned: !conv.pinnedAt }),
                            });
                            setContextConvId(null);
                            await queryClient.invalidateQueries({ queryKey: ['conversations'] });
                          }}
                          className="w-full min-h-[34px] flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-subtle)]"
                        >
                          {conv.pinnedAt ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
                          {conv.pinnedAt ? 'Unpin chat' : 'Pin chat'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiFetch(`/api/v1/conversations/${conv.id}/preferences`, {
                              method: 'PATCH',
                              body: JSON.stringify({ notificationsMuted: !conv.notificationsMuted }),
                            });
                            setContextConvId(null);
                            await queryClient.invalidateQueries({ queryKey: ['conversations'] });
                          }}
                          className="w-full min-h-[34px] flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-subtle)]"
                        >
                          {conv.notificationsMuted ? <BellRing className="w-3.5 h-3.5" /> : <BellOff className="w-3.5 h-3.5" />}
                          {conv.notificationsMuted ? 'Unmute chat' : 'Mute notifications'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiFetch(`/api/v1/conversations/${conv.id}/preferences`, {
                              method: 'PATCH',
                              body: JSON.stringify({ markedUnread: conv.unreadCount === 0 }),
                            });
                            setContextConvId(null);
                            await queryClient.invalidateQueries({ queryKey: ['conversations'] });
                          }}
                          className="w-full min-h-[34px] flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-subtle)]"
                        >
                          <MailOpen className="w-3.5 h-3.5" />
                          {conv.unreadCount === 0 ? 'Mark unread' : 'Mark read'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiFetch(`/api/v1/conversations/${conv.id}/preferences`, {
                              method: 'PATCH',
                              body: JSON.stringify({ archived: !conv.archivedAt }),
                            });
                            setContextConvId(null);
                            await queryClient.invalidateQueries({ queryKey: ['conversations'] });
                          }}
                          className="w-full min-h-[34px] flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-subtle)]"
                        >
                          <Archive className="w-3.5 h-3.5" />
                          {conv.archivedAt ? 'Unarchive' : 'Archive chat'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            if (typeof window !== 'undefined' && !window.confirm('Clear all messages in this chat for yourself?')) return;
                            await apiFetch(`/api/v1/conversations/${conv.id}/clear`, { method: 'POST' });
                            setContextConvId(null);
                            await queryClient.invalidateQueries({ queryKey: ['messages', conv.id] });
                            await queryClient.invalidateQueries({ queryKey: ['conversations'] });
                          }}
                          className="w-full min-h-[34px] flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-subtle)]"
                        >
                          <Eraser className="w-3.5 h-3.5" />
                          Clear chat (for me)
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            if (typeof window !== 'undefined' && !window.confirm('Remove this conversation from your chat list?')) return;
                            await apiFetch(`/api/v1/conversations/${conv.id}`, { method: 'DELETE' });
                            setContextConvId(null);
                            if (activeConvId === conv.id) setLocalConvId(null);
                            await queryClient.invalidateQueries({ queryKey: ['conversations'] });
                          }}
                          className="w-full min-h-[34px] flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete chat (for me)
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>
      )}

      {/* Main Message Area */}
      <div className={`${!hideSingleChannelSidebar && mobileListOpen ? 'hidden md:flex' : 'flex'} flex-1 min-w-0 min-h-0`}>
        <MessageArea
          key={activeConversation?.id ?? 'none'}
          conversation={activeConversation}
          community={activeCommunity}
          messages={mergedMessages}
          pendingMessages={
            activeConvId
              ? (pendingByConv[activeConvId] ?? []).filter(
                  (pm) =>
                    !mergedMessages.some(
                      (m) => m.clientMessageId && m.clientMessageId === pm.clientTempId,
                    ),
                )
              : []
          }
          initialUnreadCount={activeConvId ? unreadSnapshotByConv[activeConvId] : undefined}
          hasMore={Boolean(nextCursor)}
          searchQuery={messageSearch}
          searchResults={searchMessagesQuery.data?.messages ?? []}
          onSearchQueryChange={setMessageSearch}
          onLoadOlder={handleLoadOlder}
          onSendMessage={sendOrRetry}
          onRetryPending={async (pm) => {
            await sendOrRetry({
              body: pm.body,
              attachmentIds: pm.attachmentIds,
              replyToId: pm.replyToId,
              clientTempId: pm.clientTempId,
            });
          }}
          onEditMessage={async (messageId, body) => {
            await apiFetch(`/api/v1/conversations/messages/${messageId}`, {
              method: 'PATCH',
              body: JSON.stringify({ body }),
            });
          }}
          onDeleteMessage={async (messageId, scope) => {
            await apiFetch(`/api/v1/conversations/messages/${messageId}?scope=${scope}`, {
              method: 'DELETE',
            });
          }}
          onBulkDeleteForMe={async (messageIds) => {
            await apiFetch('/api/v1/conversations/messages/bulk-delete', {
              method: 'POST',
              body: JSON.stringify({ messageIds }),
            });
          }}
          onBulkForward={(messageIds) => setBulkForwardIds(messageIds)}
          onVotePoll={async (pollId, optionId) => {
            await apiFetch(`/api/v1/conversations/polls/${pollId}/vote`, {
              method: 'POST',
              body: JSON.stringify({ optionId }),
            });
          }}
          onCreatePoll={async (payload) => {
            if (!activeConvId) return;
            await apiFetch(`/api/v1/conversations/${activeConvId}/polls`, {
              method: 'POST',
              body: JSON.stringify(payload),
            });
          }}
          onOpenMessageInfo={async (msg) => {
            const data = await apiFetch<NonNullable<typeof infoMsg>>(
              `/api/v1/conversations/messages/${msg.id}/info`,
            );
            setInfoMsg(data);
          }}
          onToggleReaction={async (messageId, emoji) => {
            await apiFetch(`/api/v1/conversations/messages/${messageId}/reactions`, {
              method: 'POST',
              body: JSON.stringify({ emoji }),
            });
          }}
          onTogglePin={async (msg) => {
            await apiFetch(`/api/v1/conversations/messages/${msg.id}/pin`, {
              method: msg.pinnedAt ? 'DELETE' : 'POST',
            });
          }}
          onToggleBookmark={async (msg) => {
            const nextBookmarked = !msg.isBookmarked;
            queryClient.setQueryData<{ messages: MessageDTO[]; nextCursor: string | null }>(
              ['messages', msg.conversationId],
              (prev) =>
                prev
                  ? {
                      ...prev,
                      messages: prev.messages.map((m) =>
                        m.id === msg.id ? { ...m, isBookmarked: nextBookmarked } : m,
                      ),
                    }
                  : prev,
            );
            await apiFetch(`/api/v1/bookmarks/${msg.id}`, {
              method: msg.isBookmarked ? 'DELETE' : 'POST',
              ...(msg.isBookmarked ? {} : { body: JSON.stringify({}) }),
            });
            void queryClient.invalidateQueries({ queryKey: ['bookmarks'] });
          }}
          onOpenForward={(msg) => setForwardMsgId(msg.id)}
          onOpenThread={(msg) => setThreadMsg(msg)}
          onTypingChange={(isTyping) => {
            if (!activeConvId) return;
            connectSocket().emit(isTyping ? 'typing:start' : 'typing:stop', {
              conversationId: activeConvId,
            });
          }}
          onReportMessage={(msg) =>
            setReportTarget({
              type: 'MESSAGE',
              id: msg.id,
              label: `message by ${msg.sender.displayName}`,
            })
          }
          onSaveAsKnowledge={(msg) => setKnowledgeMsg(msg)}
          onOpenMobileList={() => setMobileListPref(true)}
        />
      </div>

      {/* Threaded Replies Slide-over */}
      {threadMsg && (
        <aside className="fixed md:static inset-y-0 right-0 z-40 w-80 max-w-[85vw] border-l border-[var(--border-color)] bg-[var(--bg-surface)] flex flex-col">
          <div className="px-4 py-3 border-b border-[var(--border-color)] flex items-center justify-between">
            <h3 className="font-bold text-sm">Thread</h3>
            <button type="button" onClick={() => setThreadMsg(null)} aria-label="Close thread" className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center"><X className="w-4 h-4" /></button>
          </div>
          <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
            <div className="surface-subtle rounded-xl p-3 space-y-1">
              <div className="font-semibold">{threadMsg.sender.displayName}</div>
              <p className="text-sm">{threadMsg.body}</p>
            </div>
            <div className="text-xs font-semibold text-[var(--text-muted)] uppercase">Replies</div>
            {threadQuery.isLoading ? (
              <p className="text-[var(--text-muted)]">Loading replies...</p>
            ) : !threadQuery.data?.replies.length ? (
              <p className="text-[var(--text-muted)]">No replies in this thread yet.</p>
            ) : (
              threadQuery.data.replies.map((r) => (
                <div key={r.id} className="surface-panel rounded-xl p-2.5 space-y-1">
                  <div className="font-semibold flex justify-between">
                    <span>{r.sender.displayName}</span>
                    <span className="text-[var(--text-muted)]">{new Date(r.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                  </div>
                  <p className="text-xs">{r.body}</p>
                </div>
              ))
            )}
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!threadReply.trim()) return;
              setThreadSending(true);
              try {
                await sendOrRetry({
                  body: threadReply.trim(),
                  attachmentIds: [],
                  replyToId: threadMsg.id,
                });
                setThreadReply('');
                await queryClient.invalidateQueries({ queryKey: ['thread', threadMsg.id] });
              } finally {
                setThreadSending(false);
              }
            }}
            className="p-3 border-t border-[var(--border-color)] flex items-center gap-2"
          >
            <input
              value={threadReply}
              onChange={(e) => setThreadReply(e.target.value)}
              placeholder="Reply in thread..."
              className="flex-1 rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
            />
            <button
              type="submit"
              disabled={threadSending || !threadReply.trim()}
              aria-label="Send thread reply"
              className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-lg bg-[#2563EB] text-white disabled:opacity-50"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </aside>
      )}

      {/* Message Delivery & Read Info Modal */}
      {infoMsg && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Message info">
          <div className="w-full max-w-sm surface-panel rounded-2xl p-5 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">Message Info</h3>
              <button type="button" onClick={() => setInfoMsg(null)} aria-label="Close"><X className="w-4 h-4" /></button>
            </div>
            <div className="text-xs text-[var(--text-muted)] space-y-0.5">
              <div>Sent: {new Date(infoMsg.sentAt).toLocaleString()}</div>
              {infoMsg.editedAt && <div>Edited: {new Date(infoMsg.editedAt).toLocaleString()}</div>}
            </div>
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {infoMsg.recipients.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">No delivery receipts recorded yet.</p>
              ) : (
                infoMsg.recipients.map((rec) => (
                  <div key={rec.user.id} className="surface-subtle rounded-xl p-2.5 text-xs space-y-0.5">
                    <div className="font-semibold">{rec.user.displayName}</div>
                    <div className="text-[var(--text-muted)]">
                      Read: {rec.readAt ? new Date(rec.readAt).toLocaleString() : 'Not read yet'}
                    </div>
                    <div className="text-[var(--text-muted)]">
                      Delivered: {rec.deliveredAt ? new Date(rec.deliveredAt).toLocaleString() : 'Pending'}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Contextual Details Drawer */}
      <DetailsDrawer
        conversation={activeConversation}
        community={activeCommunity}
        onBlockUser={async (targetId) => {
          await apiFetch(`/api/v1/blocks/${targetId}`, { method: 'POST' });
          await queryClient.invalidateQueries({ queryKey: ['users'] });
          await queryClient.invalidateQueries({ queryKey: ['conversations'] });
          setLocalConvId(null);
          if (searchParams.has('conversationId')) setSearchParams({}, { replace: true });
        }}
        onReportUser={(u) => setReportTarget({ type: 'USER', id: u.id, label: u.displayName })}
        onUpdateMemberRole={async (communityId, targetUserId, role) => {
          await apiFetch(`/api/v1/communities/${communityId}/members/${targetUserId}/role`, {
            method: 'PATCH',
            body: JSON.stringify({ role }),
          });
          await queryClient.invalidateQueries({ queryKey: ['community', communityId, 'members'] });
        }}
        onMuteMember={async (communityId, targetUserId) => {
          await apiFetch(`/api/v1/communities/${communityId}/members/${targetUserId}/mute`, {
            method: 'POST',
            body: JSON.stringify({ minutes: 60 }),
          });
          await queryClient.invalidateQueries({ queryKey: ['community', communityId, 'members'] });
        }}
        onKickMember={async (communityId, targetUserId) => {
          await apiFetch(`/api/v1/communities/${communityId}/members/${targetUserId}`, {
            method: 'DELETE',
          });
          await queryClient.invalidateQueries({ queryKey: ['community', communityId, 'members'] });
          await queryClient.invalidateQueries({ queryKey: ['communities'] });
        }}
        onLeaveCommunity={async (communityId) => {
          await apiFetch(`/api/v1/communities/${communityId}/leave`, { method: 'POST' });
          await queryClient.invalidateQueries({ queryKey: ['communities'] });
          setLocalConvId(null);
          if (searchParams.has('conversationId')) setSearchParams({}, { replace: true });
        }}
      />

      {showNewChatModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="New chat">
          <div className="w-full max-w-md surface-panel rounded-2xl p-5 shadow-2xl space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">New Chat</h2>
              <button type="button" onClick={() => setShowNewChatModal(false)} aria-label="Close" className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-lg hover:bg-[var(--bg-subtle)]">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowNewChatModal(false);
                  setShowGroupModal(true);
                }}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--border-color)] hover:bg-[var(--bg-subtle)] text-sm font-semibold"
              >
                <Users className="w-4 h-4 text-[#2563EB]" /> New Group
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowNewChatModal(false);
                  navigate('/contacts');
                }}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#2563EB] text-white text-sm font-semibold"
              >
                <UserPlus className="w-4 h-4" /> Add Contact
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setLookupError(null);
                setLookupResult(null);
                if (!lookupInput.trim()) return;
                setLookupBusy(true);
                try {
                  const res = await apiFetch<ContactLookupResultDTO>('/api/v1/contacts/lookup', {
                    method: 'POST',
                    body: JSON.stringify({ identifier: lookupInput.trim() }),
                  });
                  setLookupResult(res);
                } catch (err) {
                  setLookupError(err instanceof Error ? err.message : 'Unable to search this number');
                } finally {
                  setLookupBusy(false);
                }
              }}
              className="space-y-2"
            >
              <label htmlFor="direct-lookup-input" className="block text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Find by Phone Number or Email
              </label>
              <div className="flex gap-1.5">
                <input
                  id="direct-lookup-input"
                  value={lookupInput}
                  onChange={(e) => setLookupInput(e.target.value)}
                  placeholder="+91 98765 43210 or verified email"
                  aria-label="Find person by phone number or email"
                  className="flex-1 rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
                />
                <button
                  type="submit"
                  disabled={lookupBusy || !lookupInput.trim()}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold disabled:opacity-50"
                >
                  {lookupBusy ? 'Searching...' : 'Find'}
                </button>
              </div>
              {lookupError && <div className="text-xs text-rose-500">{lookupError}</div>}
              {lookupResult && lookupResult.status === 'FOUND' && lookupResult.user && (
                <div className="surface-subtle rounded-xl p-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar name={lookupResult.user.displayName} src={lookupResult.user.avatarUrl} size="sm" />
                    <div className="min-w-0">
                      <div className="font-semibold text-sm truncate">{lookupResult.user.displayName}</div>
                      <div className="text-xs text-[var(--text-muted)] truncate">
                        {lookupResult.savedContactId ? 'Saved contact' : 'Not saved · Verified account'}
                      </div>
                    </div>
                  </div>
                  {lookupResult.canDirectMessage ? (
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await apiFetch<{ conversation: ConversationDTO }>('/api/v1/conversations/direct', {
                          method: 'POST',
                          body: JSON.stringify({ targetUserId: lookupResult.user!.id }),
                        });
                        setShowNewChatModal(false);
                        setLookupInput('');
                        setLookupResult(null);
                        await queryClient.invalidateQueries({ queryKey: ['conversations'] });
                        selectConversation(res.conversation.id);
                      }}
                      className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold shrink-0"
                    >
                      Chat
                    </button>
                  ) : (
                    <span className="text-xs text-[var(--text-muted)]">Messaging restricted</span>
                  )}
                </div>
              )}
              {lookupResult && lookupResult.status === 'UNAVAILABLE' && (
                <div className="surface-subtle rounded-xl p-2.5 text-xs text-[var(--text-muted)]">
                  {lookupResult.reason ?? 'Account not available for direct discovery.'}
                </div>
              )}
            </form>

            <input
              value={newChatFilter}
              onChange={(e) => setNewChatFilter(e.target.value)}
              placeholder="Search saved contacts by name or phone..."
              aria-label="Filter saved contacts"
              className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
            />
            <div className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Saved Contacts
            </div>
            <div className="flex-1 overflow-y-auto space-y-1.5">
              {contactsQuery.isLoading ? (
                <div className="text-sm text-[var(--text-muted)] p-3">Loading contacts...</div>
              ) : !(contactsQuery.data?.contacts?.filter((c) => {
                  if (!c.isRegistered || !c.contactUser) return false;
                  const q = newChatFilter.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    c.displayName.toLowerCase().includes(q) ||
                    (c.phoneNumber ?? '').toLowerCase().includes(q) ||
                    (c.email ?? '').toLowerCase().includes(q)
                  );
                }).length) ? (
                <div className="text-sm text-[var(--text-muted)] p-3 surface-subtle rounded-xl">
                  No saved contacts matched. Search by exact phone number or email above, or add a contact.
                </div>
              ) : (
                contactsQuery.data.contacts
                  .filter((c) => {
                    if (!c.isRegistered || !c.contactUser) return false;
                    const q = newChatFilter.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      c.displayName.toLowerCase().includes(q) ||
                      (c.phoneNumber ?? '').toLowerCase().includes(q) ||
                      (c.email ?? '').toLowerCase().includes(q)
                    );
                  })
                  .map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={async () => {
                        const res = await apiFetch<{ conversation: ConversationDTO }>('/api/v1/conversations/direct', {
                          method: 'POST',
                          body: JSON.stringify({ targetUserId: c.contactUser!.id }),
                        });
                        setShowNewChatModal(false);
                        await queryClient.invalidateQueries({ queryKey: ['conversations'] });
                        selectConversation(res.conversation.id);
                      }}
                      className="w-full flex items-center gap-3 p-2.5 rounded-xl hover:bg-[var(--bg-subtle)] text-left"
                    >
                      <Avatar name={c.displayName} src={c.contactUser?.avatarUrl} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-base truncate">{c.displayName}</div>
                        <div className="text-xs text-[var(--text-muted)] truncate">
                          {c.phoneNumber || c.email || `@${c.contactUser!.username}`}
                        </div>
                      </div>
                      <span className="text-xs font-semibold text-[#2563EB]">Chat</span>
                    </button>
                  ))
              )}
            </div>
          </div>
        </div>
      )}

      {showGroupModal && (
        <CreateGroupModal
          onClose={() => setShowGroupModal(false)}
          onCreated={async (convId) => {
            await queryClient.invalidateQueries({ queryKey: ['conversations'] });
            selectConversation(convId);
          }}
        />
      )}
      {showCommunityModal && (
        <CreateCommunityModal
          onClose={() => setShowCommunityModal(false)}
          onCreated={async (commId, channelId) => {
            await queryClient.invalidateQueries({ queryKey: ['communities'] });
            if (channelId) navigate(`/communities/${commId}/channels/${channelId}`);
          }}
        />
      )}
      {channelModalCommId && (
        <CreateChannelModal
          communityId={channelModalCommId}
          onClose={() => setChannelModalCommId(null)}
          onCreated={async (channelId) => {
            await queryClient.invalidateQueries({ queryKey: ['communities'] });
            if (embeddedCommunityId) {
              setLocalConvId(channelId);
            } else {
              navigate(`/communities/${channelModalCommId}/channels/${channelId}`);
            }
          }}
        />
      )}
      {knowledgeMsg && (
        <KnowledgeModal
          sourceMessages={[knowledgeMsg]}
          defaultCommunityId={activeCommunity?.id ?? null}
          defaultConversationId={activeConversation?.id ?? null}
          isPrivateSource={activeConversation?.type === 'DIRECT' || activeConversation?.type === 'GROUP'}
          onClose={() => setKnowledgeMsg(null)}
        />
      )}
      {forwardMsgId && user && (
        <ForwardModal
          messageId={forwardMsgId}
          conversations={allConversations}
          currentUserId={user.id}
          onClose={() => setForwardMsgId(null)}
        />
      )}
      {bulkForwardIds && user && (
        <BulkForwardModal
          messageIds={bulkForwardIds}
          conversations={allConversations}
          currentUserId={user.id}
          onClose={() => setBulkForwardIds(null)}
        />
      )}
      {reportTarget && <ReportModal target={reportTarget} onClose={() => setReportTarget(null)} />}
    </div>
  );
}
