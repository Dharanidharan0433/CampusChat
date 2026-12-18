import { Router } from 'express';
import {
  CreatePersonalFolderSchema,
  CreatePersonalNoteSchema,
  CreateRevisionChecklistSchema,
  UpdatePersonalFolderSchema,
  UpdatePersonalNoteSchema,
  UpdateRevisionChecklistSchema,
} from '@mca/shared';
import { BadRequestError, ForbiddenError, NotFoundError } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import {
  publicUserSelect,
  serializeBookmark,
  serializeKnowledgeCard,
  serializePersonalFolder,
  serializePersonalNote,
  serializeRevisionChecklist,
  serializeStudyResource,
} from '../lib/serializers.js';
import { requireAuth, requireVerifiedEmail } from '../middleware/auth.js';
import { fullMessageInclude } from '../services/messaging.js';
import { assertCommunityMember, getAccessibleConversationIds } from '../services/permissions.js';

export const notesRouter = Router();
notesRouter.use(requireAuth, requireVerifiedEmail);

notesRouter.get('/library', async (req, res) => {
  const userId = req.user!.id;
  const q = String(req.query.q ?? '').trim();
  const communityId = req.query.communityId ? String(req.query.communityId) : undefined;

  const memberships = await prisma.communityMember.findMany({
    where: { userId, status: 'ACTIVE' },
    select: { communityId: true },
  });
  const joinedIds = memberships.map((m) => m.communityId);

  const folderId = req.query.folderId ? String(req.query.folderId) : undefined;

  const [
    knowledgeCards,
    resourceBookmarks,
    readingProgresses,
    personalResources,
    folders,
    checklists,
    messageBookmarks,
    personalNotes,
    clearedParts,
  ] = await Promise.all([
      prisma.knowledgeCard.findMany({
        where: {
          ...(communityId ? { communityId } : {}),
          AND: [
            {
              OR: [
                { authorId: userId },
                { bookmarks: { some: { userId } } },
                ...(joinedIds.length > 0
                  ? [{ scope: 'SUBJECT' as const, communityId: { in: joinedIds }, reviewStatus: 'APPROVED' as const }]
                  : []),
              ],
            },
            ...(q
              ? [
                  {
                    OR: [
                      { title: { contains: q, mode: 'insensitive' as const } },
                      { topic: { contains: q, mode: 'insensitive' as const } },
                      { explanation: { contains: q, mode: 'insensitive' as const } },
                    ],
                  },
                ]
              : []),
          ],
        },
        orderBy: { updatedAt: 'desc' },
        take: 40,
        include: {
          author: { select: publicUserSelect },
          community: { select: { id: true, name: true } },
          unit: { select: { id: true, title: true } },
          sources: true,
          votes: true,
          bookmarks: true,
        },
      }),
      prisma.resourceBookmark.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        include: {
          resource: {
            include: {
              uploader: { select: publicUserSelect },
              attachment: true,
              community: { select: { id: true, name: true } },
              unit: { select: { id: true, title: true } },
              bookmarks: { where: { userId } },
              readingProgresses: { where: { userId } },
              feedbacks: true,
            },
          },
        },
      }),
      prisma.readingProgress.findMany({
        where: { userId },
        orderBy: { updatedAt: 'desc' },
        take: 15,
        include: {
          resource: {
            include: {
              uploader: { select: publicUserSelect },
              attachment: true,
              community: { select: { id: true, name: true } },
              unit: { select: { id: true, title: true } },
              bookmarks: { where: { userId } },
              readingProgresses: { where: { userId } },
              feedbacks: true,
            },
          },
        },
      }),
      prisma.studyResource.findMany({
        where: {
          communityId: null,
          uploaderId: userId,
          isOutdated: false,
          ...(folderId ? { folderId } : {}),
          ...(q
            ? {
                OR: [
                  { title: { contains: q, mode: 'insensitive' as const } },
                  { description: { contains: q, mode: 'insensitive' as const } },
                ],
              }
            : {}),
        },
        orderBy: { updatedAt: 'desc' },
        include: {
          uploader: { select: publicUserSelect },
          attachment: true,
          community: { select: { id: true, name: true } },
          unit: { select: { id: true, title: true } },
          bookmarks: { where: { userId } },
          readingProgresses: { where: { userId } },
          feedbacks: true,
        },
      }),
      prisma.personalFolder.findMany({
        where: { userId, communityId: null },
        orderBy: { name: 'asc' },
        include: { _count: { select: { notes: true, resources: true, children: true } } },
      }),
      prisma.revisionChecklist.findMany({
        where: { userId, ...(communityId ? { communityId } : {}) },
        orderBy: [{ completed: 'asc' }, { orderIndex: 'asc' }, { createdAt: 'desc' }],
      }),
      prisma.messageBookmark.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 25,
        include: { message: { include: fullMessageInclude } },
      }),
      prisma.personalNote.findMany({
        where: {
          userId,
          ...(communityId ? { communityId } : {}),
          ...(folderId ? { folderId } : {}),
          ...(q
            ? {
                OR: [
                  { title: { contains: q, mode: 'insensitive' } },
                  { body: { contains: q, mode: 'insensitive' } },
                ],
              }
            : {}),
        },
        orderBy: { updatedAt: 'desc' },
        include: { community: { select: { id: true, name: true } } },
      }),
      prisma.conversationParticipant.findMany({
        where: { userId, clearedAt: { not: null } },
        select: { conversationId: true, clearedAt: true },
      }),
    ]);

  const clearedByConv = new Map(clearedParts.map((p) => [p.conversationId, p.clearedAt!]));
  const hiddenMsgIds = new Set(
    (
      await prisma.messageDeletion.findMany({
        where: { userId, messageId: { in: messageBookmarks.map((mb) => mb.messageId) } },
        select: { messageId: true },
      })
    ).map((d) => d.messageId),
  );

  const accessibleConvSet = await getAccessibleConversationIds(
    userId,
    messageBookmarks.map((mb) => mb.message.conversationId),
  );
  const accessibleMessages = [];
  for (const mb of messageBookmarks) {
    if (mb.message.deletedAt || hiddenMsgIds.has(mb.messageId)) continue;
    const clearedAt = clearedByConv.get(mb.message.conversationId);
    if (clearedAt && mb.message.createdAt <= clearedAt) continue;
    if (accessibleConvSet.has(mb.message.conversationId)) {
      accessibleMessages.push(serializeBookmark(mb, userId));
    }
  }

  const joinedSet = new Set(joinedIds);
  const canAccessStudyResource = (resItem: {
    communityId: string | null;
    uploaderId: string;
    moderationStatus: string;
  }) => {
    if (communityId && resItem.communityId !== communityId) return false;
    if (!resItem.communityId) return resItem.uploaderId === userId;
    if (!joinedSet.has(resItem.communityId)) return false;
    return resItem.moderationStatus === 'APPROVED' || resItem.uploaderId === userId;
  };

  res.json({
    knowledgeCards: knowledgeCards.map((c) => serializeKnowledgeCard(c, userId)),
    bookmarkedResources: resourceBookmarks
      .filter((rb) => canAccessStudyResource(rb.resource))
      .map((rb) => serializeStudyResource(rb.resource, userId)),
    recentResources: readingProgresses
      .filter((rp) => canAccessStudyResource(rp.resource))
      .map((rp) => serializeStudyResource(rp.resource, userId)),
    personalResources: personalResources.map((r) => serializeStudyResource(r, userId)),
    folders: folders.map(serializePersonalFolder),
    checklists: checklists.map(serializeRevisionChecklist),
    bookmarkedMessages: accessibleMessages,
    personalNotes: personalNotes.map(serializePersonalNote),
  });
});

notesRouter.get('/library/folders', async (req, res) => {
  const folders = await prisma.personalFolder.findMany({
    where: { userId: req.user!.id, communityId: null },
    orderBy: { name: 'asc' },
    include: { _count: { select: { notes: true, resources: true, children: true } } },
  });
  res.json({ folders: folders.map(serializePersonalFolder) });
});

notesRouter.get('/library/export', async (req, res) => {
  const userId = req.user!.id;
  const [folders, notes, personalResources, checklists, knowledgeCards] = await Promise.all([
    prisma.personalFolder.findMany({
      where: { userId, communityId: null },
      orderBy: { name: 'asc' },
      include: { _count: { select: { notes: true, resources: true, children: true } } },
    }),
    prisma.personalNote.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
      include: { community: { select: { id: true, name: true } } },
    }),
    prisma.studyResource.findMany({
      where: { communityId: null, uploaderId: userId },
      orderBy: { createdAt: 'desc' },
      include: {
        uploader: { select: publicUserSelect },
        attachment: true,
        community: { select: { id: true, name: true } },
        unit: { select: { id: true, title: true } },
        bookmarks: { where: { userId } },
        readingProgresses: { where: { userId } },
        feedbacks: true,
      },
    }),
    prisma.revisionChecklist.findMany({
      where: { userId },
      orderBy: [{ completed: 'asc' }, { orderIndex: 'asc' }, { createdAt: 'desc' }],
    }),
    prisma.knowledgeCard.findMany({
      where: { authorId: userId },
      orderBy: { updatedAt: 'desc' },
      include: {
        author: { select: publicUserSelect },
        community: { select: { id: true, name: true } },
        unit: { select: { id: true, title: true } },
        sources: true,
        votes: true,
        bookmarks: true,
      },
    }),
  ]);

  res.setHeader('Content-Disposition', 'attachment; filename="campuschat-personal-archive.json"');
  res.json({
    exportedAt: new Date().toISOString(),
    folders: folders.map(serializePersonalFolder),
    personalNotes: notes.map(serializePersonalNote),
    personalResources: personalResources.map((r) => serializeStudyResource(r, userId)),
    checklists: checklists.map(serializeRevisionChecklist),
    knowledgeCards: knowledgeCards.map((c) => serializeKnowledgeCard(c, userId)),
  });
});

notesRouter.post('/library/folders', async (req, res) => {
  const userId = req.user!.id;
  const input = CreatePersonalFolderSchema.parse(req.body);
  if (input.parentId) {
    const parent = await prisma.personalFolder.findFirst({
      where: { id: input.parentId, userId },
      select: { id: true },
    });
    if (!parent) throw new NotFoundError('Parent folder not found');
  }
  const folder = await prisma.personalFolder.create({
    data: {
      userId,
      parentId: input.parentId ?? null,
      name: input.name,
      color: input.color ?? null,
    },
    include: { _count: { select: { notes: true, resources: true } } },
  });
  res.status(201).json({ folder: serializePersonalFolder(folder) });
});

notesRouter.patch('/library/folders/:id', async (req, res) => {
  const userId = req.user!.id;
  const input = UpdatePersonalFolderSchema.parse(req.body);
  const existing = await prisma.personalFolder.findFirst({
    where: { id: req.params.id, userId },
  });
  if (!existing) throw new NotFoundError('Folder not found');

  if (input.parentId !== undefined && input.parentId !== null) {
    if (input.parentId === existing.id) {
      throw new BadRequestError('A folder cannot be inside itself');
    }
    const allFolders = await prisma.personalFolder.findMany({
      where: { userId },
      select: { id: true, parentId: true },
    });
    const byId = new Map(allFolders.map((f) => [f.id, f.parentId]));
    if (!byId.has(input.parentId)) throw new NotFoundError('Parent folder not found');
    let cursor: string | null | undefined = input.parentId;
    while (cursor) {
      if (cursor === existing.id) {
        throw new BadRequestError('Cannot move a folder inside one of its subfolders');
      }
      cursor = byId.get(cursor);
    }
  }

  const updated = await prisma.personalFolder.update({
    where: { id: existing.id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.parentId !== undefined ? { parentId: input.parentId } : {}),
      ...(input.color !== undefined ? { color: input.color } : {}),
    },
    include: { _count: { select: { notes: true, resources: true } } },
  });
  res.json({ folder: serializePersonalFolder(updated) });
});

notesRouter.delete('/library/folders/:id', async (req, res) => {
  const userId = req.user!.id;
  const existing = await prisma.personalFolder.findFirst({
    where: { id: req.params.id, userId },
  });
  if (!existing) throw new NotFoundError('Folder not found');
  await prisma.personalFolder.delete({ where: { id: existing.id } });
  res.json({ ok: true });
});

notesRouter.post('/library/checklists', async (req, res) => {
  const userId = req.user!.id;
  const input = CreateRevisionChecklistSchema.parse(req.body);
  if (input.communityId) await assertCommunityMember(userId, input.communityId);
  const item = await prisma.revisionChecklist.create({
    data: {
      userId,
      communityId: input.communityId ?? null,
      folderId: input.folderId ?? null,
      title: input.title,
      dueAt: input.dueAt ? new Date(input.dueAt) : null,
    },
  });
  res.status(201).json({ checklist: serializeRevisionChecklist(item) });
});

notesRouter.patch('/library/checklists/:id', async (req, res) => {
  const userId = req.user!.id;
  const input = UpdateRevisionChecklistSchema.parse(req.body);
  const existing = await prisma.revisionChecklist.findFirst({
    where: { id: req.params.id, userId },
  });
  if (!existing) throw new NotFoundError('Checklist item not found');
  const updated = await prisma.revisionChecklist.update({
    where: { id: existing.id },
    data: {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.completed !== undefined ? { completed: input.completed } : {}),
      ...(input.dueAt !== undefined ? { dueAt: input.dueAt ? new Date(input.dueAt) : null } : {}),
    },
  });
  res.json({ checklist: serializeRevisionChecklist(updated) });
});

notesRouter.delete('/library/checklists/:id', async (req, res) => {
  const deleted = await prisma.revisionChecklist.deleteMany({
    where: { id: req.params.id, userId: req.user!.id },
  });
  if (deleted.count === 0) throw new NotFoundError('Checklist item not found');
  res.json({ ok: true });
});

notesRouter.get('/notes', async (req, res) => {
  const notes = await prisma.personalNote.findMany({
    where: { userId: req.user!.id },
    orderBy: { updatedAt: 'desc' },
    include: { community: { select: { id: true, name: true } } },
  });
  res.json({ notes: notes.map(serializePersonalNote) });
});

notesRouter.post('/notes', async (req, res) => {
  const input = CreatePersonalNoteSchema.parse(req.body);
  if (input.communityId) {
    await assertCommunityMember(req.user!.id, input.communityId);
  }
  if (input.folderId) {
    const folder = await prisma.personalFolder.findFirst({
      where: { id: input.folderId, userId: req.user!.id },
      select: { id: true },
    });
    if (!folder) throw new NotFoundError('Target folder not found');
  }
  const note = await prisma.personalNote.create({
    data: {
      userId: req.user!.id,
      communityId: input.communityId ?? null,
      unitId: input.unitId ?? null,
      folderId: input.folderId ?? null,
      resourceId: input.resourceId ?? null,
      pdfPage: input.pdfPage ?? null,
      messageId: input.messageId ?? null,
      knowledgeCardId: input.knowledgeCardId ?? null,
      title: input.title,
      body: input.body,
    },
    include: { community: { select: { id: true, name: true } } },
  });
  res.status(201).json({ note: serializePersonalNote(note) });
});

notesRouter.patch('/notes/:id', async (req, res) => {
  const input = UpdatePersonalNoteSchema.parse(req.body);
  const existing = await prisma.personalNote.findUnique({ where: { id: req.params.id } });
  if (!existing) throw new NotFoundError('Note not found');
  if (existing.userId !== req.user!.id) throw new ForbiddenError('Cannot modify another user note');

  if (input.folderId !== undefined && input.folderId !== null) {
    const folder = await prisma.personalFolder.findFirst({
      where: { id: input.folderId, userId: req.user!.id },
      select: { id: true },
    });
    if (!folder) throw new NotFoundError('Target folder not found');
  }

  const updated = await prisma.personalNote.update({
    where: { id: existing.id },
    data: {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.body !== undefined ? { body: input.body } : {}),
      ...(input.folderId !== undefined ? { folderId: input.folderId } : {}),
    },
    include: { community: { select: { id: true, name: true } } },
  });
  res.json({ note: serializePersonalNote(updated) });
});

notesRouter.delete('/notes/:id', async (req, res) => {
  const existing = await prisma.personalNote.findUnique({ where: { id: req.params.id } });
  if (!existing) throw new NotFoundError('Note not found');
  if (existing.userId !== req.user!.id) throw new ForbiddenError('Cannot delete another user note');

  await prisma.personalNote.delete({ where: { id: existing.id } });
  res.json({ ok: true });
});
