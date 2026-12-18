import express, { Router } from 'express';
import { ALLOWED_UPLOAD_MIME_TYPES, PresignUploadSchema } from '@mca/shared';
import { env } from '../config/env.js';
import { BadRequestError, ForbiddenError, NotFoundError, UnauthorizedError } from '../lib/errors.js';
import { ACCESS_COOKIE_NAME } from '../lib/jwt.js';
import { prisma } from '../lib/prisma.js';
import { serializeAttachment } from '../lib/serializers.js';
import { isUserVerificationSatisfied, isVerificationRequired, requireAuth, requireVerifiedEmail, resolveAuthenticatedAccessToken } from '../middleware/auth.js';
import { assertConversationAccess, COMMUNITY_MANAGER_ROLES, isBlockedBetween } from '../services/permissions.js';
import {
  buildStorageKey,
  computeSha256Hex,
  createPresignedUpload,
  deleteStoredObject,
  putS3ObjectBuffer,
  readLocalUploadPath,
  readS3ObjectStream,
  saveLocalUpload,
  signFileAccessToken,
  validateFileSignature,
  verifyAndHashS3Object,
  verifyFileAccessToken,
} from '../services/storage.js';

export const uploadsRouter = Router();

async function resolveViewerUserId(
  req: express.Request,
  storageKey: string,
): Promise<string> {
  // 1. Standard cookie or Bearer JWT
  const cookieToken = req.cookies?.[ACCESS_COOKIE_NAME] as string | undefined;
  const authHeader = req.headers.authorization;
  const bearerToken =
    !cookieToken && authHeader?.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length).trim()
      : undefined;

  const jwt = cookieToken || bearerToken;
  if (jwt) {
    const authUser = await resolveAuthenticatedAccessToken(jwt);
    if (authUser && (!isVerificationRequired() || isUserVerificationSatisfied(authUser))) {
      return authUser.id;
    }
  }

  // 2. Short-lived HMAC-signed URL query token (?sig=...&uid=...&exp=...)
  const sig = typeof req.query.sig === 'string' ? req.query.sig : '';
  const uid = typeof req.query.uid === 'string' ? req.query.uid : '';
  const exp = typeof req.query.exp === 'string' ? Number(req.query.exp) : NaN;
  if (sig && uid && Number.isFinite(exp)) {
    const valid = verifyFileAccessToken({ storageKey, userId: uid, exp, sig });
    if (valid) {
      const user = await prisma.user.findUnique({
        where: { id: uid },
        select: { id: true, isSuspended: true, email: true, emailVerifiedAt: true, phoneVerifiedAt: true },
      });
      if (
        user &&
        !user.isSuspended &&
        (!isVerificationRequired() || isUserVerificationSatisfied(user))
      ) {
        return user.id;
      }
    }
  }

  throw new UnauthorizedError('Authentication or valid signed file URL is required');
}

async function authorizeAttachmentRead(userId: string, storageKey: string) {
  const attachment = await prisma.attachment.findUnique({
    where: { storageKey },
    include: {
      message: {
        select: { conversationId: true, deletedAt: true },
      },
      studyResources: {
        select: {
          id: true,
          communityId: true,
          uploaderId: true,
          moderationStatus: true,
        },
      },
      subjectAnnouncements: {
        select: { communityId: true },
      },
    },
  });
  if (!attachment) {
    throw new NotFoundError('File not found');
  }

  let authorized = attachment.uploaderId === userId;

  if (!authorized && attachment.message && !attachment.message.deletedAt) {
    await assertConversationAccess(userId, attachment.message.conversationId);
    authorized = true;
  }

  if (!authorized && attachment.studyResources.length > 0) {
    for (const sr of attachment.studyResources) {
      if (!sr.communityId) {
        if (sr.uploaderId === userId) {
          authorized = true;
          break;
        }
        continue;
      }
      const member = await prisma.communityMember.findUnique({
        where: { communityId_userId: { communityId: sr.communityId, userId } },
      });
      if (!member || member.status !== 'ACTIVE') continue;

      if (
        sr.moderationStatus === 'APPROVED' ||
        sr.uploaderId === userId ||
        COMMUNITY_MANAGER_ROLES.includes(member.role)
      ) {
        authorized = true;
        break;
      }
    }
  }

  if (!authorized && attachment.subjectAnnouncements.length > 0) {
    for (const ann of attachment.subjectAnnouncements) {
      const member = await prisma.communityMember.findUnique({
        where: { communityId_userId: { communityId: ann.communityId, userId } },
      });
      if (member && member.status === 'ACTIVE') {
        authorized = true;
        break;
      }
    }
  }

  if (!authorized) {
    const avatarOwner = await prisma.user.findFirst({
      where: { avatarUrl: attachment.url, isSuspended: false },
      select: { id: true },
    });
    if (avatarOwner && !(await isBlockedBetween(userId, avatarOwner.id))) {
      authorized = true;
    }
  }

  if (!authorized) {
    const groupWithAvatar = await prisma.conversation.findFirst({
      where: {
        avatarUrl: attachment.url,
        participants: { some: { userId } },
      },
      select: { id: true },
    });
    if (groupWithAvatar) {
      authorized = true;
    }
  }

  if (!authorized) {
    const subjectWithIcon = await prisma.community.findFirst({
      where: {
        iconUrl: attachment.url,
        OR: [
          { visibility: 'PUBLIC' },
          { members: { some: { userId, status: 'ACTIVE' } } },
        ],
      },
      select: { id: true },
    });
    if (subjectWithIcon) {
      authorized = true;
    }
  }

  if (!authorized) {
    throw new ForbiddenError('You do not have permission to access this attachment');
  }

  return attachment;
}

uploadsRouter.post('/presign', requireAuth, requireVerifiedEmail, async (req, res) => {
  const input = PresignUploadSchema.parse(req.body);
  if (input.sizeBytes > env.UPLOAD_MAX_BYTES) {
    throw new BadRequestError(`File exceeds maximum size of ${env.UPLOAD_MAX_BYTES} bytes`);
  }

  const [user, agg] = await Promise.all([
    prisma.user.findUniqueOrThrow({
      where: { id: req.user!.id },
      select: { storageQuotaBytes: true },
    }),
    prisma.attachment.aggregate({
      where: { uploaderId: req.user!.id },
      _sum: { sizeBytes: true },
    }),
  ]);

  const used = agg._sum.sizeBytes ?? 0;
  if (used + input.sizeBytes > user.storageQuotaBytes) {
    res.status(413).json({
      error: {
        code: 'STORAGE_QUOTA_EXCEEDED',
        message: 'Upload would exceed your personal storage quota',
      },
    });
    return;
  }

  const storageKey = buildStorageKey(req.user!.id, input.fileName);
  const presigned = await createPresignedUpload({
    storageKey,
    mimeType: input.mimeType,
    sizeBytes: input.sizeBytes,
  });

  const attachment = await prisma.attachment.create({
    data: {
      uploaderId: req.user!.id,
      storageKey,
      url: presigned.publicUrl,
      originalName: input.fileName,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      durationMs: input.durationMs ?? null,
      isVoiceNote: Boolean(input.isVoiceNote),
    },
  });

  res.status(201).json({
    attachment: serializeAttachment(attachment),
    uploadUrl: presigned.uploadUrl,
    driver: presigned.driver,
  });
});

async function cleanupUnlinkedAttachment(attachmentId: string, storageKey: string): Promise<void> {
  await deleteStoredObject(storageKey).catch(() => undefined);
  await prisma.attachment.deleteMany({
    where: {
      id: attachmentId,
      messageId: null,
      studyResources: { none: {} },
      subjectAnnouncements: { none: {} },
    },
  });
}

// Local disk upload receiver with file size, SHA-256 hash & magic-byte validation
uploadsRouter.put(
  '/local/:storageKey(*)',
  requireAuth,
  requireVerifiedEmail,
  express.raw({ type: '*/*', limit: '16mb' }),
  async (req, res) => {
    const params = req.params as Record<string, string | string[] | undefined>;
    const raw = params.storageKey ?? params['storageKey(*)'] ?? params['0'];
    const rawParam = Array.isArray(raw) ? raw[0] : raw;
    const storageKey = decodeURIComponent(rawParam ?? '');
    const attachment = await prisma.attachment.findUnique({
      where: { storageKey },
    });

    if (!attachment || attachment.uploaderId !== req.user!.id) {
      throw new NotFoundError('Upload target not found');
    }

    const body = req.body as Buffer;
    if (!Buffer.isBuffer(body) || body.length === 0) {
      throw new BadRequestError('Empty file payload');
    }
    if (body.length > env.UPLOAD_MAX_BYTES || body.length !== attachment.sizeBytes) {
      throw new BadRequestError('Uploaded file size does not match presigned declaration');
    }

    const validSignature = await validateFileSignature(attachment.mimeType, body);
    if (!validSignature) {
      throw new BadRequestError('File content does not match declared file type', 'INVALID_FILE_SIGNATURE');
    }

    const sha256Hash = computeSha256Hex(body);
    await saveLocalUpload(storageKey, body);
    const updated = await prisma.attachment.update({
      where: { id: attachment.id },
      data: { sha256Hash },
    });

    res.json({ attachment: serializeAttachment(updated), sha256Hash });
  },
);

// Same-origin fallback relay for environments where direct S3 presigned PUT is blocked by strict firewalls
uploadsRouter.put(
  '/relay/:id',
  requireAuth,
  requireVerifiedEmail,
  express.raw({ type: '*/*', limit: '16mb' }),
  async (req, res) => {
    const attachment = await prisma.attachment.findUnique({
      where: { id: String(req.params.id) },
    });
    if (!attachment || attachment.uploaderId !== req.user!.id) {
      throw new NotFoundError('Upload target not found');
    }

    const body = req.body as Buffer;
    if (!Buffer.isBuffer(body) || body.length === 0) {
      throw new BadRequestError('Empty file payload');
    }
    if (body.length > env.UPLOAD_MAX_BYTES || body.length !== attachment.sizeBytes) {
      throw new BadRequestError('Uploaded file size does not match presigned declaration');
    }

    const validSignature = await validateFileSignature(attachment.mimeType, body);
    if (!validSignature) {
      throw new BadRequestError('File content does not match declared file type', 'INVALID_FILE_SIGNATURE');
    }

    const sha256Hash = computeSha256Hex(body);
    if (env.STORAGE_DRIVER === 's3') {
      await putS3ObjectBuffer(attachment.storageKey, attachment.mimeType, body);
    } else {
      await saveLocalUpload(attachment.storageKey, body);
    }

    const updated = await prisma.attachment.update({
      where: { id: attachment.id },
      data: { sha256Hash },
    });
    res.json({ attachment: serializeAttachment(updated), sha256Hash });
  },
);

// Verify & hash direct S3/R2 uploads after client presigned PUT completes
uploadsRouter.post('/:id/finalize', requireAuth, requireVerifiedEmail, async (req, res) => {
  const attachment = await prisma.attachment.findUnique({ where: { id: String(req.params.id) } });
  if (!attachment || attachment.uploaderId !== req.user!.id) {
    throw new NotFoundError('Upload target not found');
  }
  if (attachment.sha256Hash) {
    res.json({ attachment: serializeAttachment(attachment), sha256Hash: attachment.sha256Hash });
    return;
  }
  if (env.STORAGE_DRIVER !== 's3') {
    res.json({ attachment: serializeAttachment(attachment), sha256Hash: attachment.sha256Hash });
    return;
  }

  const verified = await verifyAndHashS3Object({
    storageKey: attachment.storageKey,
    mimeType: attachment.mimeType,
    expectedSize: attachment.sizeBytes,
  });
  if (!verified.ok) {
    await deleteStoredObject(attachment.storageKey);
    await prisma.attachment.deleteMany({ where: { id: attachment.id, uploaderId: req.user!.id } });
    throw new BadRequestError(verified.reason, 'INVALID_FILE_SIGNATURE');
  }

  const updated = await prisma.attachment.update({
    where: { id: attachment.id },
    data: { sha256Hash: verified.sha256Hash },
  });
  res.json({ attachment: serializeAttachment(updated), sha256Hash: verified.sha256Hash });
});

// Clean up abandoned or failed unlinked uploads owned by the caller
uploadsRouter.delete('/:id', requireAuth, requireVerifiedEmail, async (req, res) => {
  const attachment = await prisma.attachment.findUnique({
    where: { id: String(req.params.id) },
    include: {
      _count: {
        select: { studyResources: true, subjectAnnouncements: true },
      },
    },
  });
  if (!attachment || attachment.uploaderId !== req.user!.id) {
    throw new NotFoundError('Upload target not found');
  }
  if (
    attachment.messageId ||
    attachment._count.studyResources > 0 ||
    attachment._count.subjectAnnouncements > 0
  ) {
    throw new BadRequestError('Cannot delete an attachment that is already attached', 'ATTACHMENT_IN_USE');
  }

  await cleanupUnlinkedAttachment(attachment.id, attachment.storageKey);
  res.json({ ok: true });
});

// Generate short-lived signed file URL (5 minute expiry) for authorized viewers
uploadsRouter.get('/signed-url/:attachmentId', requireAuth, requireVerifiedEmail, async (req, res) => {
  const att = await prisma.attachment.findUnique({ where: { id: String(req.params.attachmentId) } });
  if (!att) throw new NotFoundError('Attachment not found');
  await authorizeAttachmentRead(req.user!.id, att.storageKey);

  const signed = signFileAccessToken({ storageKey: att.storageKey, userId: req.user!.id, expiresInSec: 300 });
  const qs = new URLSearchParams({
    sig: signed.sig,
    uid: signed.uid,
    exp: String(signed.exp),
  }).toString();

  res.json({
    signedUrl: `/api/v1/uploads/files/${encodeURIComponent(att.storageKey)}?${qs}`,
    expiresAt: new Date(signed.exp * 1000).toISOString(),
  });
});

// Authorized file streaming (requires active membership/participation OR valid short-lived HMAC signature)
uploadsRouter.get('/files/:storageKey(*)', async (req, res) => {
  const params = req.params as Record<string, string | string[] | undefined>;
  const raw = params.storageKey ?? params['storageKey(*)'] ?? params['0'];
  const rawParam = Array.isArray(raw) ? raw[0] : raw;
  const storageKey = decodeURIComponent(rawParam ?? '');

  const viewerId = await resolveViewerUserId(req, storageKey);
  const attachment = await authorizeAttachmentRead(viewerId, storageKey);

  const isRangeProbe =
    typeof req.headers.range === 'string' && !req.headers.range.startsWith('bytes=0-');
  if (attachment.studyResources.length > 0 && !isRangeProbe) {
    void prisma.studyResource.updateMany({
      where: { attachmentId: attachment.id },
      data: { downloadCount: { increment: 1 } },
    });
  }

  const isInlineMedia =
    ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(attachment.mimeType) ||
    attachment.mimeType.startsWith('audio/') ||
    attachment.mimeType.startsWith('video/');
  if (!ALLOWED_UPLOAD_MIME_TYPES.includes(attachment.mimeType as (typeof ALLOWED_UPLOAD_MIME_TYPES)[number])) {
    throw new BadRequestError('Disallowed MIME type');
  }

  const safeDownloadName = attachment.originalName.replace(/[\r\n"]/g, '');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', attachment.mimeType);
  res.setHeader(
    'Content-Disposition',
    `${isInlineMedia ? 'inline' : 'attachment'}; filename="${safeDownloadName}"`,
  );

  if (env.STORAGE_DRIVER === 's3') {
    const reqRange = typeof req.headers.range === 'string' ? req.headers.range : undefined;
    const obj = await readS3ObjectStream(storageKey, reqRange);
    if (!obj) {
      throw new NotFoundError('File missing from private object storage');
    }
    if (obj.contentRange) {
      res.status(206);
      res.setHeader('Content-Range', obj.contentRange);
    }
    if (obj.contentLength !== undefined) {
      res.setHeader('Content-Length', String(obj.contentLength));
    }
    obj.stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.end();
    });
    obj.stream.pipe(res);
    return;
  }

  const filePath = await readLocalUploadPath(storageKey);
  if (!filePath) {
    throw new NotFoundError('File missing from storage');
  }
  res.sendFile(filePath);
});
