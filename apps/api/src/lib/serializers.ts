import type {
  AcademicAnswer,
  AcademicEvent,
  AcademicQuestion,
  AnnouncementRead,
  AnnouncementReply,
  AnswerVote,
  Attachment,
  Community,
  CommunityInvite,
  CommunityMember,
  Contact,
  ContactInvite,
  ContactRequest,
  Conversation,
  ConversationParticipant,
  Flashcard,
  FlashcardProgress,
  GroupInvite,
  KnowledgeBookmark,
  KnowledgeCard,
  KnowledgeSource,
  KnowledgeVote,
  Message,
  MessageBookmark,
  MessageReaction,
  MessageReceipt,
  Notification,
  PersonalFolder,
  PersonalNote,
  Poll,
  PollOption,
  PollVote,
  QuestionVote,
  ReadingProgress,
  ResourceBookmark,
  ResourceFeedback,
  RevisionChecklist,
  RevisionProgress,
  Session,
  StudyResource,
  SubjectAnnouncement,
  SubjectUnit,
  User,
} from '@prisma/client';
import type {
  AcademicAnswerDTO,
  AcademicEventDTO,
  AcademicQuestionDTO,
  AttachmentDTO,
  CommunityDTO,
  GroupInviteDTO,
  CommunityInviteDTO,
  ContactDTO,
  ContactInviteDTO,
  ContactRequestDTO,
  ConversationDTO,
  FlashcardDTO,
  FlashcardRating,
  GroupInvitePolicy,
  KnowledgeCardDTO,
  MessageBookmarkDTO,
  MessageDTO,
  MessageReactionSummary,
  NotificationDTO,
  NotificationPreferences,
  PersonalFolderDTO,
  PersonalNoteDTO,
  PollDTO,
  PublicUserDTO,
  RevisionChecklistDTO,
  SessionDeviceDTO,
  StudyResourceDTO,
  SubjectAnnouncementDTO,
  SubjectUnitDTO,
} from '@mca/shared';
import { isUserOnline } from '../services/presence.js';

export const publicUserSelect = {
  id: true,
  username: true,
  phoneNumber: true,
  phoneVerifiedAt: true,
  phoneDiscoverable: true,
  readReceiptsEnabled: true,
  displayName: true,
  avatarUrl: true,
  academicRole: true,
  platformRole: true,
  isVerifiedFaculty: true,
  institution: true,
  department: true,
  graduationYear: true,
  bio: true,
  emailVerifiedAt: true,
  showOnlineStatus: true,
  allowDirectMessages: true,
  lastSeenAt: true,
} as const;

export type PublicUserRecord = Pick<
  User,
  | 'id'
  | 'username'
  | 'displayName'
  | 'avatarUrl'
  | 'academicRole'
  | 'isVerifiedFaculty'
  | 'institution'
  | 'department'
  | 'graduationYear'
  | 'bio'
  | 'showOnlineStatus'
  | 'allowDirectMessages'
  | 'lastSeenAt'
> & {
  email?: string | null;
  passwordHash?: string | null;
  phoneNumber?: string | null;
  phoneVerifiedAt?: Date | null;
  phoneDiscoverable?: boolean;
  readReceiptsEnabled?: boolean;
  groupInvitePolicy?: string;
  emailVerifiedAt?: Date | null;
  platformRole?: 'USER' | 'PLATFORM_ADMIN';
  examModeEnabled?: boolean;
  hideNotificationPreviews?: boolean;
  notificationPreferences?: unknown;
  storageQuotaBytes?: number;
};

export function serializeUser(
  user: PublicUserRecord,
  includePrivate = false,
  storageUsedBytes?: number,
): PublicUserDTO {
  const showPresence = includePrivate || user.showOnlineStatus;
  const exposePhone = includePrivate || Boolean(user.phoneDiscoverable);
  return {
    id: user.id,
    ...(includePrivate && user.email ? { email: user.email } : {}),
    ...(exposePhone && user.phoneNumber ? { phoneNumber: user.phoneNumber } : {}),
    ...(includePrivate && user.phoneVerifiedAt !== undefined
      ? { phoneVerifiedAt: user.phoneVerifiedAt ? user.phoneVerifiedAt.toISOString() : null }
      : {}),
    ...(user.emailVerifiedAt !== undefined
      ? { emailVerifiedAt: user.emailVerifiedAt ? user.emailVerifiedAt.toISOString() : null }
      : {}),
    ...(includePrivate
      ? {
          platformRole: user.platformRole ?? 'USER',
          phoneDiscoverable: user.phoneDiscoverable ?? false,
          readReceiptsEnabled: user.readReceiptsEnabled ?? true,
          groupInvitePolicy: ((user.groupInvitePolicy as GroupInvitePolicy | undefined) ?? 'EVERYONE'),
          ...(user.passwordHash !== undefined ? { hasPassword: Boolean(user.passwordHash) } : {}),
          showOnlineStatus: user.showOnlineStatus,
          allowDirectMessages: user.allowDirectMessages,
          examModeEnabled: user.examModeEnabled ?? false,
          hideNotificationPreviews: user.hideNotificationPreviews ?? false,
          ...(user.notificationPreferences && typeof user.notificationPreferences === 'object'
            ? { notificationPreferences: user.notificationPreferences as NotificationPreferences }
            : {}),
          ...(user.storageQuotaBytes !== undefined ? { storageQuotaBytes: user.storageQuotaBytes } : {}),
          ...(storageUsedBytes !== undefined ? { storageUsedBytes } : {}),
        }
      : {}),
    username: user.username,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    academicRole: user.academicRole,
    isVerifiedFaculty: user.isVerifiedFaculty,
    institution: user.institution,
    department: user.department,
    graduationYear: user.graduationYear,
    bio: user.bio,
    lastSeenAt: showPresence && user.lastSeenAt ? user.lastSeenAt.toISOString() : null,
    isOnline: showPresence ? isUserOnline(user.id) : false,
  };
}

export function serializeAttachment(att: Attachment): AttachmentDTO {
  return {
    id: att.id,
    originalName: att.originalName,
    mimeType: att.mimeType,
    sizeBytes: att.sizeBytes,
    url: att.url,
    ...(att.durationMs !== undefined ? { durationMs: att.durationMs } : {}),
    ...(att.isVoiceNote !== undefined ? { isVoiceNote: att.isVoiceNote } : {}),
  };
}

export function groupReactions(reactions: MessageReaction[]): MessageReactionSummary[] {
  const byEmoji = new Map<string, string[]>();
  for (const r of reactions) {
    const list = byEmoji.get(r.emoji) ?? [];
    list.push(r.userId);
    byEmoji.set(r.emoji, list);
  }
  return Array.from(byEmoji.entries()).map(([emoji, userIds]) => ({
    emoji,
    count: userIds.length,
    userIds,
  }));
}

export type FullPollRecord = Poll & {
  options: PollOption[];
  votes: PollVote[];
};

export function serializePoll(poll: FullPollRecord, currentUserId?: string): PollDTO {
  const uniqueVoters = new Set(poll.votes.map((v) => v.userId));
  return {
    id: poll.id,
    question: poll.question,
    allowMultiple: poll.allowMultiple,
    closesAt: poll.closesAt ? poll.closesAt.toISOString() : null,
    totalVotes: uniqueVoters.size,
    options: [...poll.options]
      .sort((a, b) => a.orderIndex - b.orderIndex)
      .map((opt) => {
        const optionVotes = poll.votes.filter((v) => v.optionId === opt.id);
        return {
          id: opt.id,
          text: opt.text,
          voteCount: optionVotes.length,
          hasVoted: currentUserId ? optionVotes.some((v) => v.userId === currentUserId) : false,
        };
      }),
  };
}

export type FullMessageRecord = Message & {
  sender: PublicUserRecord;
  attachments: Attachment[];
  receipts: MessageReceipt[];
  reactions?: MessageReaction[];
  bookmarks?: MessageBookmark[];
  poll?: FullPollRecord | null;
  _count?: { replies: number };
  replyTo?: (Message & { sender: { displayName: string } }) | null;
  forwardedFrom?: { sender: { displayName: string } } | null;
};

export function serializeMessage(msg: FullMessageRecord, currentUserId?: string): MessageDTO {
  const deliveredToUserIds = msg.receipts.filter((r) => r.deliveredAt !== null).map((r) => r.userId);
  const readByUserIds = msg.receipts.filter((r) => r.readAt !== null).map((r) => r.userId);
  const isBookmarked =
    currentUserId && msg.bookmarks
      ? msg.bookmarks.some((b) => b.userId === currentUserId)
      : undefined;

  return {
    id: msg.id,
    conversationId: msg.conversationId,
    senderId: msg.senderId,
    sender: serializeUser(msg.sender),
    clientMessageId: msg.clientMessageId ?? null,
    replyToId: msg.replyToId,
    replyTo: msg.replyTo
      ? {
          id: msg.replyTo.id,
          body: msg.replyTo.deletedAt ? 'Message deleted' : msg.replyTo.body,
          senderDisplayName: msg.replyTo.sender.displayName,
          deletedAt: msg.replyTo.deletedAt ? msg.replyTo.deletedAt.toISOString() : null,
        }
      : null,
    replyCount: msg._count?.replies ?? 0,
    forwardedFromId: msg.forwardedFromId,
    forwardedFrom:
      !msg.deletedAt && msg.forwardedFromId && msg.forwardedFrom
        ? { id: msg.forwardedFromId, senderDisplayName: msg.forwardedFrom.sender.displayName }
        : null,
    poll: !msg.deletedAt && msg.poll ? serializePoll(msg.poll, currentUserId) : null,
    body: msg.deletedAt ? '' : msg.body,
    type: msg.type,
    attachments: msg.deletedAt ? [] : msg.attachments.map(serializeAttachment),
    receipts: {
      deliveredCount: deliveredToUserIds.length,
      readCount: readByUserIds.length,
      deliveredToUserIds,
      readByUserIds,
    },
    reactions: msg.deletedAt ? [] : groupReactions(msg.reactions ?? []),
    pinnedAt: msg.pinnedAt ? msg.pinnedAt.toISOString() : null,
    pinnedById: msg.pinnedById,
    ...(isBookmarked !== undefined ? { isBookmarked } : {}),
    editedAt: msg.editedAt ? msg.editedAt.toISOString() : null,
    deletedAt: msg.deletedAt ? msg.deletedAt.toISOString() : null,
    createdAt: msg.createdAt.toISOString(),
  };
}

export type FullConversationRecord = Conversation & {
  community?: Pick<Community, 'id' | 'name'> | null;
  participants: Array<ConversationParticipant & { user: PublicUserRecord }>;
  messages?: FullMessageRecord[];
};

export function serializeConversation(
  conv: FullConversationRecord,
  unreadCount = 0,
  currentUserId?: string,
): ConversationDTO {
  const latest = conv.messages?.[0] ?? null;
  const myPart = currentUserId
    ? conv.participants.find((p) => p.userId === currentUserId)
    : undefined;

  return {
    id: conv.id,
    type: conv.type,
    title: conv.title,
    description: conv.description,
    avatarUrl: conv.avatarUrl,
    ownerId: conv.ownerId ?? conv.createdById ?? null,
    communityId: conv.communityId,
    communityName: conv.community?.name ?? null,
    isPrivate: conv.isPrivate,
    isAnnouncementOnly: conv.isAnnouncementOnly,
    postingPolicy:
      conv.postingPolicy === 'ADMINS_ONLY' ? ('ADMINS_ONLY' as const) : ('ALL_MEMBERS' as const),
    membersCanInvite: Boolean(conv.membersCanInvite),
    notificationsMuted: myPart?.notificationsMuted ?? false,
    mutedUntil: myPart?.mutedUntil ? myPart.mutedUntil.toISOString() : null,
    pinnedAt: myPart?.pinnedAt ? myPart.pinnedAt.toISOString() : null,
    markedUnread: myPart?.markedUnread ?? false,
    clearedAt: myPart?.clearedAt ? myPart.clearedAt.toISOString() : null,
    draftBody: myPart?.draftBody ?? null,
    archivedAt: myPart?.archivedAt ? myPart.archivedAt.toISOString() : null,
    lastMessageAt: conv.lastMessageAt ? conv.lastMessageAt.toISOString() : null,
    unreadCount,
    lastMessage: latest ? serializeMessage(latest, currentUserId) : null,
    participants: conv.participants.map((p) => ({
      userId: p.userId,
      role: p.role,
      user: serializeUser(p.user),
    })),
  };
}

export function serializeSubjectUnit(
  unit: SubjectUnit & { revisionProgresses?: RevisionProgress[] },
): SubjectUnitDTO {
  const prog = unit.revisionProgresses?.[0];
  return {
    id: unit.id,
    communityId: unit.communityId,
    title: unit.title,
    description: unit.description,
    orderIndex: unit.orderIndex,
    ...(prog ? { completed: prog.completed, notes: prog.notes } : { completed: false, notes: null }),
  };
}

export type FullCommunityRecord = Community & {
  _count: { members: number };
  members?: CommunityMember[];
  units?: Array<SubjectUnit & { revisionProgresses?: RevisionProgress[] }>;
  channels: FullConversationRecord[];
};

export function serializeCommunity(
  community: FullCommunityRecord,
  myMember: CommunityMember | null,
  currentUserId?: string,
): CommunityDTO {
  const isActiveMember = myMember?.status === 'ACTIVE';
  const canSeeInvite = isActiveMember && myMember && ['OWNER', 'ADMIN', 'MODERATOR'].includes(myMember.role);
  return {
    id: community.id,
    name: community.name,
    slug: community.slug,
    subjectCode: community.subjectCode,
    subjectKind: community.subjectKind,
    institutionId: community.institutionId,
    institution: community.institution,
    department: community.department,
    semester: community.semester,
    description: community.description,
    category: community.category,
    visibility: community.visibility,
    requiresApprovalToJoin: community.requiresApprovalToJoin,
    allowStudentResources: community.allowStudentResources,
    requireResourceApproval: community.requireResourceApproval,
    postingPolicy: community.postingPolicy,
    membersCanInvite: community.membersCanInvite,
    iconUrl: community.iconUrl,
    inviteCode: canSeeInvite || (isActiveMember && community.membersCanInvite) ? community.inviteCode : null,
    memberCount: community._count.members,
    myRole: isActiveMember ? (myMember?.role ?? null) : null,
    myStatus: myMember?.status ?? null,
    units: isActiveMember ? (community.units ?? []).map(serializeSubjectUnit) : [],
    channels: isActiveMember ? community.channels.map((c) => serializeConversation(c, 0, currentUserId)) : [],
  };
}

export function serializeNotification(n: Notification): NotificationDTO {
  return {
    id: n.id,
    type: n.type,
    title: n.title,
    body: n.body,
    linkUrl: n.linkUrl,
    readAt: n.readAt ? n.readAt.toISOString() : null,
    createdAt: n.createdAt.toISOString(),
  };
}

export function serializeStudyResource(
  res: StudyResource & {
    uploader: PublicUserRecord;
    attachment: Attachment;
    community: Pick<Community, 'id' | 'name'> | null;
    unit?: Pick<SubjectUnit, 'id' | 'title'> | null;
    bookmarks?: ResourceBookmark[];
    readingProgresses?: ReadingProgress[];
    feedbacks?: ResourceFeedback[];
  },
  currentUserId?: string,
): StudyResourceDTO {
  const myBookmark = currentUserId ? res.bookmarks?.some((b) => b.userId === currentUserId) ?? false : false;
  const myProgress = currentUserId ? res.readingProgresses?.find((p) => p.userId === currentUserId) : undefined;
  const feedbacks = res.feedbacks ?? [];
  const helpfulCount = feedbacks.filter((f) => f.isHelpful).length;
  const hasMarkedHelpful = currentUserId
    ? feedbacks.some((f) => f.userId === currentUserId && f.isHelpful)
    : false;

  return {
    id: res.id,
    title: res.title,
    description: res.description,
    category: res.category,
    courseCode: res.courseCode,
    communityId: res.communityId,
    communityName: res.community?.name ?? null,
    unitId: res.unitId,
    unitTitle: res.unit?.title ?? null,
    folderId: res.folderId ?? null,
    sourceResourceId: res.sourceResourceId ?? null,
    uploader: serializeUser(res.uploader),
    attachment: serializeAttachment(res.attachment),
    isOfficial: res.isOfficial,
    moderationStatus: res.moderationStatus,
    moderationNote: res.moderationNote,
    versionNumber: res.versionNumber,
    parentResourceId: res.parentResourceId,
    isOutdated: res.isOutdated,
    helpfulCount,
    hasMarkedHelpful,
    feedbackCount: feedbacks.length,
    downloadCount: res.downloadCount,
    isBookmarked: myBookmark,
    lastPage: myProgress?.lastPage ?? null,
    totalPages: myProgress?.totalPages ?? null,
    createdAt: res.createdAt.toISOString(),
  };
}

export function serializeKnowledgeCard(
  card: KnowledgeCard & {
    author: PublicUserRecord;
    community: Pick<Community, 'id' | 'name'> | null;
    unit: Pick<SubjectUnit, 'id' | 'title'> | null;
    sources: KnowledgeSource[];
    votes: KnowledgeVote[];
    bookmarks: KnowledgeBookmark[];
  },
  currentUserId: string,
): KnowledgeCardDTO {
  return {
    id: card.id,
    title: card.title,
    topic: card.topic,
    explanation: card.explanation,
    tags: card.tags,
    scope: card.scope,
    communityId: card.communityId,
    communityName: card.community?.name ?? null,
    unitId: card.unitId,
    unitTitle: card.unit?.title ?? null,
    author: serializeUser(card.author),
    sourceConversationId: card.sourceConversationId,
    reviewStatus: card.reviewStatus,
    sources: card.sources.map((s) => ({
      id: s.id,
      messageId: s.messageId,
      sourceAuthor: s.sourceAuthor,
      quotedBody: s.quotedBody,
    })),
    votesCount: card.votes.length,
    hasVoted: card.votes.some((v) => v.userId === currentUserId),
    isBookmarked: card.bookmarks.some((b) => b.userId === currentUserId),
    createdAt: card.createdAt.toISOString(),
    updatedAt: card.updatedAt.toISOString(),
  };
}

export function serializeAnswer(
  ans: AcademicAnswer & { author: PublicUserRecord; votes: AnswerVote[] },
  acceptedAnswerId: string | null,
  currentUserId: string,
): AcademicAnswerDTO {
  return {
    id: ans.id,
    questionId: ans.questionId,
    author: serializeUser(ans.author),
    body: ans.body,
    isFacultyReviewed: ans.isFacultyReviewed,
    votesCount: ans.votes.length,
    hasVoted: ans.votes.some((v) => v.userId === currentUserId),
    isAccepted: acceptedAnswerId === ans.id,
    createdAt: ans.createdAt.toISOString(),
  };
}

export function serializeQuestion(
  q: AcademicQuestion & {
    author: PublicUserRecord;
    unit: Pick<SubjectUnit, 'id' | 'title'> | null;
    resource: Pick<StudyResource, 'id' | 'title'> | null;
    votes: QuestionVote[];
    answers: Array<AcademicAnswer & { author: PublicUserRecord; votes: AnswerVote[] }>;
  },
  currentUserId: string,
): AcademicQuestionDTO {
  return {
    id: q.id,
    communityId: q.communityId,
    unitId: q.unitId,
    unitTitle: q.unit?.title ?? null,
    topic: q.topic,
    title: q.title,
    body: q.body,
    resourceId: q.resourceId,
    resourceTitle: q.resource?.title ?? null,
    pdfPage: q.pdfPage,
    author: serializeUser(q.author),
    status: q.status,
    acceptedAnswerId: q.acceptedAnswerId,
    votesCount: q.votes.length,
    hasVoted: q.votes.some((v) => v.userId === currentUserId),
    answers: q.answers.map((a) => serializeAnswer(a, q.acceptedAnswerId, currentUserId)),
    createdAt: q.createdAt.toISOString(),
  };
}

export function serializeFlashcard(
  fc: Flashcard & { progresses?: FlashcardProgress[] },
): FlashcardDTO {
  const prog = fc.progresses?.[0];
  return {
    id: fc.id,
    communityId: fc.communityId,
    unitId: fc.unitId,
    knowledgeCardId: fc.knowledgeCardId,
    front: fc.front,
    back: fc.back,
    authorId: fc.authorId,
    myRating: (prog?.rating as FlashcardRating | undefined) ?? 'NEW',
    reviewCount: prog?.reviewCount ?? 0,
    nextReviewAt: prog?.nextReviewAt ? prog.nextReviewAt.toISOString() : null,
    createdAt: fc.createdAt.toISOString(),
  };
}

export function serializeCommunityInvite(inv: CommunityInvite): CommunityInviteDTO {
  return {
    id: inv.id,
    communityId: inv.communityId,
    code: inv.code,
    label: inv.label,
    maxUses: inv.maxUses,
    useCount: inv.useCount,
    expiresAt: inv.expiresAt ? inv.expiresAt.toISOString() : null,
    revokedAt: inv.revokedAt ? inv.revokedAt.toISOString() : null,
    createdAt: inv.createdAt.toISOString(),
  };
}

export function serializeGroupInvite(inv: GroupInvite): GroupInviteDTO {
  return {
    id: inv.id,
    conversationId: inv.conversationId,
    code: inv.code,
    label: inv.label,
    maxUses: inv.maxUses,
    useCount: inv.useCount,
    expiresAt: inv.expiresAt ? inv.expiresAt.toISOString() : null,
    revokedAt: inv.revokedAt ? inv.revokedAt.toISOString() : null,
    createdAt: inv.createdAt.toISOString(),
  };
}

export function serializePersonalNote(
  n: PersonalNote & { community: Pick<Community, 'id' | 'name'> | null },
): PersonalNoteDTO {
  return {
    id: n.id,
    communityId: n.communityId,
    communityName: n.community?.name ?? null,
    unitId: n.unitId,
    folderId: n.folderId,
    resourceId: n.resourceId,
    pdfPage: n.pdfPage,
    messageId: n.messageId,
    knowledgeCardId: n.knowledgeCardId,
    title: n.title,
    body: n.body,
    createdAt: n.createdAt.toISOString(),
    updatedAt: n.updatedAt.toISOString(),
  };
}

export function serializePersonalFolder(
  folder: PersonalFolder & { _count?: { notes: number; resources: number; children?: number } },
): PersonalFolderDTO {
  return {
    id: folder.id,
    communityId: folder.communityId ?? null,
    parentId: folder.parentId,
    name: folder.name,
    color: folder.color,
    itemCount: folder._count
      ? folder._count.notes + folder._count.resources + (folder._count.children ?? 0)
      : undefined,
    createdAt: folder.createdAt.toISOString(),
    updatedAt: folder.updatedAt.toISOString(),
  };
}

export function serializeRevisionChecklist(item: RevisionChecklist): RevisionChecklistDTO {
  return {
    id: item.id,
    communityId: item.communityId,
    folderId: item.folderId,
    title: item.title,
    completed: item.completed,
    dueAt: item.dueAt ? item.dueAt.toISOString() : null,
    createdAt: item.createdAt.toISOString(),
    updatedAt: item.updatedAt.toISOString(),
  };
}

export function serializeContact(
  c: Contact & { contactUser: PublicUserRecord | null },
): ContactDTO {
  return {
    id: c.id,
    contactUserId: c.contactUserId,
    displayName: c.displayName,
    phoneNumber: c.phoneNumber,
    email: c.email,
    source: c.source,
    isRegistered: Boolean(c.contactUserId),
    contactUser: c.contactUser ? serializeUser(c.contactUser) : null,
    createdAt: c.createdAt.toISOString(),
  };
}

export function serializeContactRequest(
  req: ContactRequest & { sender: PublicUserRecord; receiver: PublicUserRecord },
): ContactRequestDTO {
  return {
    id: req.id,
    status: req.status,
    message: req.message,
    sender: serializeUser(req.sender),
    receiver: serializeUser(req.receiver),
    createdAt: req.createdAt.toISOString(),
  };
}

export function serializeContactInvite(inv: ContactInvite): ContactInviteDTO {
  return {
    id: inv.id,
    code: inv.code,
    label: inv.label,
    maxUses: inv.maxUses,
    useCount: inv.useCount,
    expiresAt: inv.expiresAt ? inv.expiresAt.toISOString() : null,
    revokedAt: inv.revokedAt ? inv.revokedAt.toISOString() : null,
    createdAt: inv.createdAt.toISOString(),
  };
}

export function parseDeviceMetadata(userAgent: string | null | undefined): {
  deviceName: string;
  browser: string;
  os: string;
} {
  const ua = (userAgent || '').trim();
  if (!ua) {
    return { deviceName: 'CampusChat Session', browser: 'Unknown Browser', os: 'Unknown OS' };
  }
  const lower = ua.toLowerCase();
  if (lower.includes('expo') || lower.includes('okhttp') || lower.includes('reactnative')) {
    const os = lower.includes('ios') || lower.includes('darwin') ? 'iOS' : 'Android';
    return { deviceName: `CampusChat Mobile (${os})`, browser: 'Mobile App', os };
  }
  let os = 'Unknown OS';
  if (lower.includes('windows')) os = 'Windows';
  else if (lower.includes('mac os') || lower.includes('macintosh')) os = 'macOS';
  else if (lower.includes('android')) os = 'Android';
  else if (lower.includes('iphone') || lower.includes('ipad')) os = 'iOS';
  else if (lower.includes('linux')) os = 'Linux';

  let browser = 'Browser';
  if (lower.includes('edg/')) browser = 'Edge';
  else if (lower.includes('opr/') || lower.includes('opera')) browser = 'Opera';
  else if (lower.includes('firefox/')) browser = 'Firefox';
  else if (lower.includes('chrome/') || lower.includes('crios')) browser = 'Chrome';
  else if (lower.includes('safari/')) browser = 'Safari';

  return { deviceName: `${browser} on ${os}`, browser, os };
}

export function serializeSessionDevice(
  session: Pick<Session, 'id' | 'userAgent' | 'ipAddress' | 'lastUsedAt' | 'createdAt' | 'expiresAt'>,
  currentSessionId: string,
): SessionDeviceDTO {
  const parsed = parseDeviceMetadata(session.userAgent);
  const lastActive = session.lastUsedAt ?? session.createdAt;
  return {
    id: session.id,
    deviceName: parsed.deviceName,
    browser: parsed.browser,
    os: parsed.os,
    userAgent: session.userAgent,
    ipAddress: session.ipAddress,
    lastUsedAt: lastActive.toISOString(),
    createdAt: session.createdAt.toISOString(),
    expiresAt: session.expiresAt.toISOString(),
    isCurrent: session.id === currentSessionId,
  };
}

export function serializeAcademicEvent(
  ev: AcademicEvent & {
    createdBy: PublicUserRecord;
    community: Pick<Community, 'id' | 'name'> | null;
  },
): AcademicEventDTO {
  return {
    id: ev.id,
    title: ev.title,
    description: ev.description,
    eventType: ev.eventType,
    startsAt: ev.startsAt.toISOString(),
    endsAt: ev.endsAt ? ev.endsAt.toISOString() : null,
    location: ev.location,
    communityId: ev.communityId,
    communityName: ev.community?.name ?? null,
    createdBy: serializeUser(ev.createdBy),
    createdAt: ev.createdAt.toISOString(),
  };
}

export function serializeBookmark(
  b: MessageBookmark & { message: FullMessageRecord },
  currentUserId: string,
): MessageBookmarkDTO {
  return {
    id: b.id,
    note: b.note,
    createdAt: b.createdAt.toISOString(),
    message: serializeMessage(b.message, currentUserId),
  };
}

export function serializeSubjectAnnouncement(
  ann: SubjectAnnouncement & {
    community?: { id: string; name: string } | null;
    author: PublicUserRecord;
    attachment: Attachment | null;
    reads: AnnouncementRead[];
    replies: Array<AnnouncementReply & { author: PublicUserRecord }>;
  },
  currentUserId: string,
): SubjectAnnouncementDTO {
  return {
    id: ann.id,
    communityId: ann.communityId,
    communityName: ann.community?.name ?? null,
    title: ann.title,
    content: ann.content,
    announcementType: ann.announcementType,
    targetAudience: ann.targetAudience,
    author: serializeUser(ann.author),
    attachment: ann.attachment ? serializeAttachment(ann.attachment) : null,
    deadlineAt: ann.deadlineAt ? ann.deadlineAt.toISOString() : null,
    eventStartsAt: ann.eventStartsAt ? ann.eventStartsAt.toISOString() : null,
    linkedEventId: ann.linkedEventId ?? null,
    isPinned: ann.isPinned,
    isImportant: ann.isImportant,
    allowReplies: ann.allowReplies,
    isRead: ann.reads.some((r) => r.userId === currentUserId),
    readCount: ann.reads.length,
    replies: ann.replies.map((rep) => ({
      id: rep.id,
      author: serializeUser(rep.author),
      body: rep.body,
      createdAt: rep.createdAt.toISOString(),
    })),
    publishedAt: ann.publishedAt.toISOString(),
    editedAt: ann.editedAt ? ann.editedAt.toISOString() : null,
  };
}
