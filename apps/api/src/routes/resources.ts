import { Router } from 'express';
import {
  CreatePersonalFolderSchema,
  CreateStudyResourceSchema,
  ModerateResourceSchema,
  ResourceCategorySchema,
  ResourceFeedbackSchema,
  UpdatePersonalFolderSchema,
  UpdateReadingProgressSchema,
  UpdateStudyResourceSchema,
} from '@mca/shared';
import { z } from 'zod';
import { BadRequestError, ForbiddenError, NotFoundError } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import {
  publicUserSelect,
  serializePersonalFolder,
  serializeStudyResource,
} from '../lib/serializers.js';
import { requireAuth, requireVerifiedEmail } from '../middleware/auth.js';
import { recordAuditLog } from '../services/audit.js';
import { dispatchNotifications } from '../services/notifications.js';
import { assertCommunityMember, COMMUNITY_MANAGER_ROLES } from '../services/permissions.js';
import { deleteStoredObject } from '../services/storage.js';

export const resourcesRouter = Router();
resourcesRouter.use(requireAuth, requireVerifiedEmail);

function buildResourceInclude(userId: string) {
  return {
    uploader: { select: publicUserSelect },
    attachment: true,
    community: { select: { id: true, name: true } },
    unit: { select: { id: true, title: true } },
    bookmarks: { where: { userId } },
    readingProgresses: { where: { userId } },
    feedbacks: true,
  };
}

async function assertResourceAccess(userId: string, resourceId: string) {
  const resource = await prisma.studyResource.findUnique({
    where: { id: resourceId },
    include: { community: { select: { id: true, visibility: true } } },
  });
  if (!resource) throw new NotFoundError('Study resource not found');

  if (!resource.communityId) {
    if (resource.uploaderId !== userId) {
      throw new ForbiddenError('Private unattached resources are restricted to their owner');
    }
    return resource;
  }

  const member = await assertCommunityMember(userId, resource.communityId);
  if (
    resource.moderationStatus !== 'APPROVED' &&
    resource.uploaderId !== userId &&
    !COMMUNITY_MANAGER_ROLES.includes(member.role)
  ) {
    throw new ForbiddenError('This contribution is pending faculty review');
  }

  return resource;
}

resourcesRouter.get('/', async (req, res) => {
  const userId = req.user!.id;
  const q = String(req.query.q ?? '').trim();
  const categoryRaw = req.query.category ? String(req.query.category) : '';
  const communityId = req.query.communityId ? String(req.query.communityId) : undefined;
  const unitId = req.query.unitId ? String(req.query.unitId) : undefined;
  const includeOutdated = req.query.includeOutdated === 'true';

  const category = categoryRaw ? ResourceCategorySchema.parse(categoryRaw) : undefined;

  const memberships = await prisma.communityMember.findMany({
    where: { userId, status: 'ACTIVE' },
    select: { communityId: true, role: true },
  });
  const joinedIds = memberships.map((m) => m.communityId);
  const roleByComm = new Map(memberships.map((m) => [m.communityId, m.role]));

  if (communityId) {
    await assertCommunityMember(userId, communityId);
  }

  const resources = await prisma.studyResource.findMany({
    where: {
      AND: [
        communityId
          ? { communityId }
          : {
              OR: [
                { communityId: null, uploaderId: userId },
                ...(joinedIds.length > 0 ? [{ communityId: { in: joinedIds } }] : []),
              ],
            },
        ...(q
          ? [
              {
                OR: [
                  { title: { contains: q, mode: 'insensitive' as const } },
                  { description: { contains: q, mode: 'insensitive' as const } },
                  { courseCode: { contains: q, mode: 'insensitive' as const } },
                ],
              },
            ]
          : []),
      ],
      ...(unitId ? { unitId } : {}),
      ...(category ? { category } : {}),
      ...(!includeOutdated ? { isOutdated: false } : {}),
    },
    orderBy: [{ isOfficial: 'desc' }, { versionNumber: 'desc' }, { createdAt: 'desc' }],
    take: 80,
    include: buildResourceInclude(userId),
  });

  const visible = resources.filter((r) => {
    if (r.moderationStatus === 'APPROVED' || r.uploaderId === userId) return true;
    const role = r.communityId ? roleByComm.get(r.communityId) : undefined;
    return Boolean(role && COMMUNITY_MANAGER_ROLES.includes(role));
  });

  const folders = communityId
    ? await prisma.personalFolder.findMany({
        where: { communityId },
        orderBy: { name: 'asc' },
        include: { _count: { select: { notes: true, resources: true, children: true } } },
      })
    : [];

  res.json({
    resources: visible.map((r) => serializeStudyResource(r, userId)),
    ...(communityId ? { folders: folders.map(serializePersonalFolder) } : {}),
  });
});

resourcesRouter.get('/folders', async (req, res) => {
  const userId = req.user!.id;
  const communityId = req.query.communityId ? String(req.query.communityId) : undefined;
  if (!communityId) {
    throw new BadRequestError('communityId is required');
  }
  await assertCommunityMember(userId, communityId);

  const folders = await prisma.personalFolder.findMany({
    where: { communityId },
    orderBy: { name: 'asc' },
    include: { _count: { select: { notes: true, resources: true, children: true } } },
  });
  res.json({ folders: folders.map(serializePersonalFolder) });
});

resourcesRouter.post('/folders', async (req, res) => {
  const userId = req.user!.id;
  const input = CreatePersonalFolderSchema.parse(req.body);
  if (!input.communityId) {
    throw new BadRequestError('communityId is required for subject material folders');
  }

  const member = await assertCommunityMember(userId, input.communityId);
  const subject = await prisma.community.findUniqueOrThrow({
    where: { id: input.communityId },
    select: { allowStudentResources: true },
  });
  if (!COMMUNITY_MANAGER_ROLES.includes(member.role) && !subject.allowStudentResources) {
    throw new ForbiddenError('Folder creation is limited to subject managers');
  }

  if (input.parentId) {
    const parent = await prisma.personalFolder.findFirst({
      where: { id: input.parentId, communityId: input.communityId },
      select: { id: true },
    });
    if (!parent) throw new NotFoundError('Parent folder not found in this subject');
  }

  const folder = await prisma.personalFolder.create({
    data: {
      userId,
      communityId: input.communityId,
      parentId: input.parentId ?? null,
      name: input.name,
      color: input.color ?? null,
    },
    include: { _count: { select: { notes: true, resources: true, children: true } } },
  });
  res.status(201).json({ folder: serializePersonalFolder(folder) });
});

resourcesRouter.patch('/folders/:id', async (req, res) => {
  const userId = req.user!.id;
  const input = UpdatePersonalFolderSchema.parse(req.body);
  const existing = await prisma.personalFolder.findUnique({
    where: { id: req.params.id },
  });
  if (!existing || !existing.communityId) {
    throw new NotFoundError('Subject folder not found');
  }

  const member = await assertCommunityMember(userId, existing.communityId);
  if (existing.userId !== userId && !COMMUNITY_MANAGER_ROLES.includes(member.role)) {
    throw new ForbiddenError('You do not have permission to edit this folder');
  }

  if (input.parentId !== undefined && input.parentId !== null) {
    if (input.parentId === existing.id) {
      throw new BadRequestError('A folder cannot be placed inside itself');
    }
    const allFolders = await prisma.personalFolder.findMany({
      where: { communityId: existing.communityId },
      select: { id: true, parentId: true },
    });
    const byId = new Map(allFolders.map((f) => [f.id, f.parentId]));
    if (!byId.has(input.parentId)) throw new NotFoundError('Target folder not found');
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
    include: { _count: { select: { notes: true, resources: true, children: true } } },
  });
  res.json({ folder: serializePersonalFolder(updated) });
});

resourcesRouter.delete('/folders/:id', async (req, res) => {
  const userId = req.user!.id;
  const existing = await prisma.personalFolder.findUnique({
    where: { id: req.params.id },
  });
  if (!existing || !existing.communityId) {
    throw new NotFoundError('Subject folder not found');
  }

  const member = await assertCommunityMember(userId, existing.communityId);
  if (existing.userId !== userId && !COMMUNITY_MANAGER_ROLES.includes(member.role)) {
    throw new ForbiddenError('You do not have permission to delete this folder');
  }

  const allFolders = await prisma.personalFolder.findMany({
    where: { communityId: existing.communityId },
    select: { id: true, parentId: true },
  });
  const subtreeIds = new Set<string>([existing.id]);
  let added = true;
  while (added) {
    added = false;
    for (const f of allFolders) {
      if (f.parentId && subtreeIds.has(f.parentId) && !subtreeIds.has(f.id)) {
        subtreeIds.add(f.id);
        added = true;
      }
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.studyResource.updateMany({
      where: { communityId: existing.communityId, folderId: { in: Array.from(subtreeIds) } },
      data: { folderId: existing.parentId ?? null },
    });
    await tx.personalFolder.delete({ where: { id: existing.id } });
  });
  res.json({ ok: true });
});

resourcesRouter.get('/bookmarks', async (req, res) => {
  const userId = req.user!.id;
  const memberships = await prisma.communityMember.findMany({
    where: { userId, status: 'ACTIVE' },
    select: { communityId: true },
  });
  const activeSet = new Set(memberships.map((m) => m.communityId));

  const rows = await prisma.resourceBookmark.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    include: { resource: { include: buildResourceInclude(userId) } },
  });
  res.json({
    resources: rows
      .filter((r) =>
        r.resource.communityId
          ? activeSet.has(r.resource.communityId)
          : r.resource.uploaderId === userId,
      )
      .map((r) => serializeStudyResource(r.resource, userId)),
  });
});

resourcesRouter.get('/recent', async (req, res) => {
  const userId = req.user!.id;
  const memberships = await prisma.communityMember.findMany({
    where: { userId, status: 'ACTIVE' },
    select: { communityId: true },
  });
  const activeSet = new Set(memberships.map((m) => m.communityId));

  const rows = await prisma.readingProgress.findMany({
    where: { userId },
    orderBy: { updatedAt: 'desc' },
    take: 20,
    include: { resource: { include: buildResourceInclude(userId) } },
  });
  res.json({
    resources: rows
      .filter((r) =>
        r.resource.communityId
          ? activeSet.has(r.resource.communityId)
          : r.resource.uploaderId === userId,
      )
      .map((r) => serializeStudyResource(r.resource, userId)),
  });
});

resourcesRouter.post('/', async (req, res) => {
  const input = CreateStudyResourceSchema.parse(req.body);
  const userId = req.user!.id;

  const attachment = await prisma.attachment.findUnique({ where: { id: input.attachmentId } });
  if (!attachment || attachment.uploaderId !== userId) {
    throw new BadRequestError('Invalid attachment ownership');
  }

  let isOfficial = false;
  let moderationStatus: 'APPROVED' | 'PENDING' = 'APPROVED';
  let subjectName = '';

  if (input.communityId) {
    const member = await assertCommunityMember(userId, input.communityId);
    const subject = await prisma.community.findUniqueOrThrow({
      where: { id: input.communityId },
      select: {
        name: true,
        subjectKind: true,
        allowStudentResources: true,
        requireResourceApproval: true,
      },
    });
    subjectName = subject.name;

    const isManager = COMMUNITY_MANAGER_ROLES.includes(member.role);
    if (!isManager && !req.user!.isVerifiedFaculty) {
      if (!subject.allowStudentResources) {
        throw new ForbiddenError('Student uploads are disabled for this official subject');
      }
      if (subject.requireResourceApproval) {
        moderationStatus = 'PENDING';
      }
    } else if (subject.subjectKind === 'OFFICIAL') {
      isOfficial = true;
    }
  }

  if (input.unitId && input.communityId) {
    const unit = await prisma.subjectUnit.findFirst({
      where: { id: input.unitId, communityId: input.communityId },
    });
    if (!unit) throw new BadRequestError('Selected unit does not belong to this subject');
  }
  if (input.folderId) {
    if (input.communityId) {
      const folder = await prisma.personalFolder.findFirst({
        where: { id: input.folderId, communityId: input.communityId },
        select: { id: true },
      });
      if (!folder) throw new BadRequestError('Selected folder does not belong to this subject');
    } else {
      const folder = await prisma.personalFolder.findFirst({
        where: { id: input.folderId, userId, communityId: null },
        select: { id: true },
      });
      if (!folder) throw new BadRequestError('Selected folder does not exist');
    }
  }
  if (input.sourceResourceId) {
    await assertResourceAccess(userId, input.sourceResourceId);
  }

  // SHA-256 duplicate detection within the same subject
  let duplicateWarning: { existingResourceId: string; existingTitle: string } | null = null;
  if (input.communityId && attachment.sha256Hash) {
    const existingDup = await prisma.studyResource.findFirst({
      where: {
        communityId: input.communityId,
        isOutdated: false,
        attachment: { sha256Hash: attachment.sha256Hash },
      },
      select: { id: true, title: true },
    });
    if (existingDup) {
      duplicateWarning = {
        existingResourceId: existingDup.id,
        existingTitle: existingDup.title,
      };
    }
  }

  const created = await prisma.studyResource.create({
    data: {
      title: input.title,
      description: input.description ?? null,
      category: input.category,
      courseCode: input.courseCode ?? null,
      communityId: input.communityId ?? null,
      unitId: input.unitId ?? null,
      folderId: input.folderId ?? null,
      sourceResourceId: input.sourceResourceId ?? null,
      uploaderId: userId,
      attachmentId: input.attachmentId,
      isOfficial,
      moderationStatus,
    },
    include: buildResourceInclude(userId),
  });

  if (input.communityId && moderationStatus === 'APPROVED') {
    const members = await prisma.communityMember.findMany({
      where: { communityId: input.communityId, status: 'ACTIVE', userId: { not: userId } },
      select: { userId: true },
    });
    await dispatchNotifications({
      recipientIds: members.map((m) => m.userId),
      excludeUserId: userId,
      type: 'RESOURCE_NEW',
      title: `${subjectName || 'Subject'}: New ${isOfficial ? 'official ' : ''}material`,
      body: created.title,
      linkUrl: `/subjects/${input.communityId}?tab=resources`,
    });
  }

  res.status(201).json({
    resource: serializeStudyResource(created, userId),
    ...(duplicateWarning ? { duplicateWarning } : {}),
  });
});

resourcesRouter.patch('/:id', async (req, res) => {
  const userId = req.user!.id;
  const input = UpdateStudyResourceSchema.parse(req.body);
  const resource = await prisma.studyResource.findUnique({ where: { id: req.params.id } });
  if (!resource) throw new NotFoundError('Study resource not found');

  if (resource.communityId) {
    const member = await assertCommunityMember(userId, resource.communityId);
    const isManager = COMMUNITY_MANAGER_ROLES.includes(member.role);
    if (resource.uploaderId !== userId && !isManager) {
      throw new ForbiddenError('You do not have permission to rename or move this material');
    }
    if (input.unitId !== undefined && input.unitId !== null) {
      const unit = await prisma.subjectUnit.findFirst({
        where: { id: input.unitId, communityId: resource.communityId },
      });
      if (!unit) throw new BadRequestError('Target unit does not belong to this subject');
    }
    if (input.folderId !== undefined && input.folderId !== null) {
      const folder = await prisma.personalFolder.findFirst({
        where: { id: input.folderId, communityId: resource.communityId },
        select: { id: true },
      });
      if (!folder) throw new BadRequestError('Target folder does not belong to this subject');
    }
  } else {
    if (resource.uploaderId !== userId) {
      throw new ForbiddenError('Cannot modify another user personal file');
    }
    if (input.folderId !== undefined && input.folderId !== null) {
      const folder = await prisma.personalFolder.findFirst({
        where: { id: input.folderId, userId, communityId: null },
        select: { id: true },
      });
      if (!folder) throw new BadRequestError('Target folder not found');
    }
  }

  const updated = await prisma.studyResource.update({
    where: { id: resource.id },
    data: {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.category !== undefined ? { category: input.category } : {}),
      ...(input.unitId !== undefined ? { unitId: input.unitId } : {}),
      ...(input.folderId !== undefined ? { folderId: input.folderId } : {}),
    },
    include: buildResourceInclude(userId),
  });
  res.json({ resource: serializeStudyResource(updated, userId) });
});

// Publish updated version of an existing material (marks previous version outdated)
resourcesRouter.post('/:id/versions', async (req, res) => {
  const userId = req.user!.id;
  const parent = await prisma.studyResource.findUnique({ where: { id: req.params.id } });
  if (!parent) throw new NotFoundError('Base resource not found');

  let isOfficial = parent.isOfficial;
  let moderationStatus: 'APPROVED' | 'PENDING' = 'APPROVED';
  if (parent.communityId) {
    const member = await assertCommunityMember(userId, parent.communityId);
    const subject = await prisma.community.findUniqueOrThrow({
      where: { id: parent.communityId },
      select: { requireResourceApproval: true, subjectKind: true },
    });
    const isManager = COMMUNITY_MANAGER_ROLES.includes(member.role) || req.user!.isVerifiedFaculty;
    if (parent.uploaderId !== userId && !isManager) {
      throw new ForbiddenError('You do not have permission to publish a new version of this material');
    }
    if (isManager && subject.subjectKind === 'OFFICIAL') isOfficial = true;
    if (!isManager && subject.requireResourceApproval) moderationStatus = 'PENDING';
  } else if (parent.uploaderId !== userId) {
    throw new ForbiddenError('Cannot update another user resource');
  }

  const input = z
    .object({
      attachmentId: z.string().uuid(),
      title: z.string().trim().min(2).max(160).optional(),
      description: z.string().trim().max(500).optional(),
    })
    .parse(req.body);

  const attachment = await prisma.attachment.findUnique({ where: { id: input.attachmentId } });
  if (!attachment || attachment.uploaderId !== userId) {
    throw new BadRequestError('Invalid attachment ownership');
  }

  const nextResource = await prisma.$transaction(async (tx) => {
    await tx.studyResource.update({
      where: { id: parent.id },
      data: { isOutdated: true },
    });
    return tx.studyResource.create({
      data: {
        title: input.title ?? parent.title,
        description: input.description ?? parent.description,
        category: parent.category,
        courseCode: parent.courseCode,
        communityId: parent.communityId,
        unitId: parent.unitId,
        folderId: parent.folderId,
        uploaderId: userId,
        attachmentId: input.attachmentId,
        isOfficial,
        moderationStatus,
        versionNumber: parent.versionNumber + 1,
        parentResourceId: parent.parentResourceId ?? parent.id,
      },
      include: buildResourceInclude(userId),
    });
  });

  await recordAuditLog({
    actorId: userId,
    communityId: parent.communityId,
    action: 'RESOURCE_VERSIONED',
    targetType: 'STUDY_RESOURCE',
    targetId: nextResource.id,
    metadata: { previousResourceId: parent.id, versionNumber: nextResource.versionNumber },
    ipAddress: req.ip ?? null,
  });

  res.status(201).json({ resource: serializeStudyResource(nextResource, userId) });
});

resourcesRouter.patch('/:id/outdated', async (req, res) => {
  const userId = req.user!.id;
  const resource = await prisma.studyResource.findUnique({ where: { id: req.params.id } });
  if (!resource) throw new NotFoundError('Resource not found');

  if (resource.communityId) {
    const member = await assertCommunityMember(userId, resource.communityId);
    if (resource.uploaderId !== userId && !COMMUNITY_MANAGER_ROLES.includes(member.role)) {
      throw new ForbiddenError('Insufficient permissions to mark material outdated');
    }
  } else if (resource.uploaderId !== userId) {
    throw new ForbiddenError('Forbidden');
  }

  const { isOutdated } = z.object({ isOutdated: z.boolean() }).parse(req.body);
  const updated = await prisma.studyResource.update({
    where: { id: resource.id },
    data: { isOutdated },
    include: buildResourceInclude(userId),
  });

  res.json({ resource: serializeStudyResource(updated, userId) });
});

resourcesRouter.patch('/:id/moderate', async (req, res) => {
  const userId = req.user!.id;
  const resource = await prisma.studyResource.findUnique({
    where: { id: req.params.id },
    include: { community: { select: { id: true, name: true, institutionId: true } } },
  });
  if (!resource || !resource.communityId) {
    throw new NotFoundError('Subject resource not found');
  }

  await assertCommunityMember(userId, resource.communityId, COMMUNITY_MANAGER_ROLES);
  const input = ModerateResourceSchema.parse(req.body);

  const updated = await prisma.studyResource.update({
    where: { id: resource.id },
    data: {
      moderationStatus: input.moderationStatus,
      moderatedById: userId,
      moderatedAt: new Date(),
      moderationNote: input.moderationNote ?? null,
    },
    include: buildResourceInclude(userId),
  });

  await recordAuditLog({
    actorId: userId,
    institutionId: resource.community?.institutionId ?? null,
    communityId: resource.communityId,
    action: 'RESOURCE_MODERATED',
    targetType: 'STUDY_RESOURCE',
    targetId: resource.id,
    metadata: { status: input.moderationStatus, note: input.moderationNote ?? null },
    ipAddress: req.ip ?? null,
  });

  await dispatchNotifications({
    recipientIds: [resource.uploaderId],
    excludeUserId: userId,
    type: 'RESOURCE_MODERATION',
    title:
      input.moderationStatus === 'APPROVED'
        ? `Study material approved in ${resource.community?.name ?? 'Subject'}`
        : `Study material update in ${resource.community?.name ?? 'Subject'}`,
    body: input.moderationNote || resource.title,
    linkUrl: `/subjects/${resource.communityId}?tab=resources`,
  });

  res.json({ resource: serializeStudyResource(updated, userId) });
});

resourcesRouter.post('/:id/feedback', async (req, res) => {
  const userId = req.user!.id;
  const resource = await assertResourceAccess(userId, req.params.id);
  const input = ResourceFeedbackSchema.parse(req.body);

  await prisma.resourceFeedback.upsert({
    where: { resourceId_userId: { resourceId: resource.id, userId } },
    create: {
      resourceId: resource.id,
      userId,
      isHelpful: input.isHelpful,
      comment: input.comment ?? null,
    },
    update: {
      isHelpful: input.isHelpful,
      comment: input.comment ?? null,
    },
  });

  const updated = await prisma.studyResource.findUniqueOrThrow({
    where: { id: resource.id },
    include: buildResourceInclude(userId),
  });

  res.json({ resource: serializeStudyResource(updated, userId) });
});

resourcesRouter.post('/:id/bookmark', async (req, res) => {
  const userId = req.user!.id;
  const resource = await assertResourceAccess(userId, req.params.id);

  await prisma.resourceBookmark.upsert({
    where: { userId_resourceId: { userId, resourceId: resource.id } },
    create: { userId, resourceId: resource.id },
    update: {},
  });

  res.status(201).json({ isBookmarked: true });
});

resourcesRouter.delete('/:id/bookmark', async (req, res) => {
  await prisma.resourceBookmark.deleteMany({
    where: { userId: req.user!.id, resourceId: req.params.id },
  });
  res.json({ isBookmarked: false });
});

resourcesRouter.put('/:id/progress', async (req, res) => {
  const input = UpdateReadingProgressSchema.parse(req.body);
  const userId = req.user!.id;
  const resource = await assertResourceAccess(userId, req.params.id);

  const progress = await prisma.readingProgress.upsert({
    where: { userId_resourceId: { userId, resourceId: resource.id } },
    create: {
      userId,
      resourceId: resource.id,
      lastPage: input.lastPage,
      totalPages: input.totalPages ?? null,
    },
    update: {
      lastPage: input.lastPage,
      ...(input.totalPages !== undefined ? { totalPages: input.totalPages } : {}),
    },
  });

  res.json({ progress });
});

resourcesRouter.delete('/:id', async (req, res) => {
  const userId = req.user!.id;
  const resource = await prisma.studyResource.findUnique({
    where: { id: req.params.id },
    include: { attachment: { select: { id: true, storageKey: true } } },
  });
  if (!resource) throw new NotFoundError('Study resource not found');

  let allowed = resource.uploaderId === userId;
  if (!allowed && resource.communityId) {
    const member = await prisma.communityMember.findUnique({
      where: { communityId_userId: { communityId: resource.communityId, userId } },
    });
    if (member && member.status === 'ACTIVE' && COMMUNITY_MANAGER_ROLES.includes(member.role)) {
      allowed = true;
    }
  }
  if (!allowed) throw new ForbiddenError('You do not have permission to remove this resource');

  await prisma.studyResource.delete({ where: { id: resource.id } });

  // Clean up Attachment & stored file if nothing else references it
  if (resource.attachmentId && resource.attachment) {
    const [otherResources, linkedMsg, linkedAnn] = await Promise.all([
      prisma.studyResource.count({ where: { attachmentId: resource.attachmentId } }),
      prisma.message.count({ where: { attachments: { some: { id: resource.attachmentId } } } }),
      prisma.subjectAnnouncement.count({ where: { attachmentId: resource.attachmentId } }),
    ]);
    if (otherResources === 0 && linkedMsg === 0 && linkedAnn === 0) {
      await prisma.attachment.deleteMany({ where: { id: resource.attachmentId } });
      await deleteStoredObject(resource.attachment.storageKey);
    }
  }
  res.json({ ok: true });
});
