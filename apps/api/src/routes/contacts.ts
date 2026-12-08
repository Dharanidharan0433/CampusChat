import crypto from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import {
  AddContactSchema,
  CreateContactInviteSchema,
  SyncContactsSchema,
} from '@mca/shared';
import { z } from 'zod';
import { env } from '../config/env.js';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import {
  publicUserSelect,
  serializeContact,
  serializeContactInvite,
  serializeContactRequest,
} from '../lib/serializers.js';
import { requireAuth, requireVerifiedEmail } from '../middleware/auth.js';
import {
  findEligibleMatchedUser,
  normalizeEmailLower,
  normalizePhoneE164,
  reconcileContactsForOwner,
  upsertSingleOwnerContact,
} from '../services/contactsReconcile.js';
import { getSocketServer } from '../services/messaging.js';
import { isBlockedBetween } from '../services/permissions.js';

export const contactsRouter = Router();
contactsRouter.use(requireAuth, requireVerifiedEmail);

const contactDiscoveryLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.NODE_ENV === 'test' ? 1000 : 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many contact lookup requests. Please wait.' } },
});

function genInviteCode(): string {
  return `CC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

contactsRouter.get('/', async (req, res) => {
  const userId = req.user!.id;
  await reconcileContactsForOwner(userId);
  const blocks = await prisma.userBlock.findMany({
    where: { OR: [{ blockerId: userId }, { blockedId: userId }] },
    select: { blockerId: true, blockedId: true },
  });
  const blockedIds = new Set<string>();
  for (const b of blocks) {
    blockedIds.add(b.blockerId);
    blockedIds.add(b.blockedId);
  }

  const rows = await prisma.contact.findMany({
    where: { ownerId: userId },
    orderBy: [{ displayName: 'asc' }, { createdAt: 'desc' }],
    include: { contactUser: { select: publicUserSelect } },
  });

  const contacts = rows
    .filter((r) => !r.contactUserId || !blockedIds.has(r.contactUserId))
    .map(serializeContact);

  res.json({ contacts });
});

contactsRouter.post('/', contactDiscoveryLimiter, async (req, res) => {
  const userId = req.user!.id;
  const input = AddContactSchema.parse(req.body);
  const phoneNumber = normalizePhoneE164(input.phoneNumber);
  const email = normalizeEmailLower(input.email);
  if (!phoneNumber && !email) {
    throw new BadRequestError('Enter a phone number with country code or an email address');
  }

  const matchedUser = await findEligibleMatchedUser(userId, { phoneNumber, email });

  const duplicateOrClauses = [
    ...(matchedUser ? [{ contactUserId: matchedUser.id }] : []),
    ...(phoneNumber ? [{ phoneNumber }] : []),
    ...(email ? [{ email }] : []),
  ];
  const existing = await prisma.contact.findFirst({
    where: {
      ownerId: userId,
      OR: duplicateOrClauses,
    },
  });

  if (existing) {
    const wouldLinkNewUser = Boolean(matchedUser && existing.contactUserId !== matchedUser.id);
    const hasNewIdentifier =
      (phoneNumber && !existing.phoneNumber) || (email && !existing.email);
    if (!wouldLinkNewUser && !hasNewIdentifier) {
      throw new ConflictError(
        'This contact is already saved in your contacts list.',
        'CONTACT_DUPLICATE',
        { contactId: existing.id },
      );
    }
  }

  const contact = await upsertSingleOwnerContact(userId, {
    displayName: input.displayName,
    contactUserId: matchedUser?.id ?? null,
    phoneNumber: phoneNumber ?? (matchedUser?.phoneDiscoverable ? matchedUser.phoneNumber : null),
    email,
    source: 'MANUAL',
  });

  res.status(201).json({ contact: serializeContact(contact) });
});

contactsRouter.post('/sync', contactDiscoveryLimiter, async (req, res) => {
  const userId = req.user!.id;
  const input = SyncContactsSchema.parse(req.body);
  const phones = Array.from(new Set(input.contacts.map((c) => c.phoneNumber)));
  if (phones.length === 0) {
    res.json({ matched: [], unmatchedPhones: [] });
    return;
  }

  const blocks = await prisma.userBlock.findMany({
    where: { OR: [{ blockerId: userId }, { blockedId: userId }] },
    select: { blockerId: true, blockedId: true },
  });
  const blockedIds = new Set<string>([userId]);
  for (const b of blocks) {
    blockedIds.add(b.blockerId);
    blockedIds.add(b.blockedId);
  }

  // Only verified, discoverable phones participate in private contact matching
  const matchedUsers = await prisma.user.findMany({
    where: {
      phoneNumber: { in: phones },
      phoneVerifiedAt: { not: null },
      phoneDiscoverable: true,
      isSuspended: false,
      id: { notIn: Array.from(blockedIds) },
    },
    select: publicUserSelect,
  });

  const phoneToName = new Map(input.contacts.map((c) => [c.phoneNumber, c.displayName]));
  const matchedPhones = new Set<string>();
  const saved: ReturnType<typeof serializeContact>[] = [];

  for (const target of matchedUsers) {
    if (!target.phoneNumber) continue;
    matchedPhones.add(target.phoneNumber);
    const preferredName = phoneToName.get(target.phoneNumber) || target.displayName;
    const row = await upsertSingleOwnerContact(userId, {
      displayName: preferredName,
      contactUserId: target.id,
      phoneNumber: target.phoneNumber,
      source: 'PHONE_SYNC',
    });
    saved.push(serializeContact(row));
  }

  const unmatchedPhones = phones.filter((p) => !matchedPhones.has(p));
  res.json({ matched: saved, unmatchedPhones });
});

contactsRouter.delete('/:id', async (req, res) => {
  const deleted = await prisma.contact.deleteMany({
    where: { id: req.params.id, ownerId: req.user!.id },
  });
  if (deleted.count === 0) {
    throw new NotFoundError('Contact not found');
  }
  res.json({ ok: true });
});

contactsRouter.get('/requests', async (req, res) => {
  const userId = req.user!.id;
  const rows = await prisma.contactRequest.findMany({
    where: { OR: [{ receiverId: userId }, { senderId: userId }], status: 'PENDING' },
    orderBy: { createdAt: 'desc' },
    include: {
      sender: { select: publicUserSelect },
      receiver: { select: publicUserSelect },
    },
  });
  res.json({ requests: rows.map(serializeContactRequest) });
});

const SendRequestSchema = z.object({
  targetUserId: z.string().uuid().optional(),
  phoneNumber: z.string().trim().optional(),
  message: z.string().trim().max(240).optional(),
});

contactsRouter.post('/requests', contactDiscoveryLimiter, async (req, res) => {
  const userId = req.user!.id;
  const input = SendRequestSchema.parse(req.body);
  let targetId = input.targetUserId;
  if (!targetId && input.phoneNumber) {
    const cleaned = input.phoneNumber.replace(/[\s()-]/g, '');
    const user = await prisma.user.findFirst({
      where: {
        phoneNumber: cleaned,
        phoneVerifiedAt: { not: null },
        phoneDiscoverable: true,
        isSuspended: false,
      },
      select: { id: true },
    });
    if (!user) throw new NotFoundError('No discoverable user matches this phone number');
    targetId = user.id;
  }
  if (!targetId || targetId === userId) {
    throw new BadRequestError('Valid recipient is required');
  }
  if (await isBlockedBetween(userId, targetId)) {
    throw new ForbiddenError('Cannot send contact request');
  }

  const row = await prisma.contactRequest.upsert({
    where: { senderId_receiverId: { senderId: userId, receiverId: targetId } },
    create: { senderId: userId, receiverId: targetId, message: input.message ?? null },
    update: { status: 'PENDING', message: input.message ?? null, respondedAt: null },
    include: {
      sender: { select: publicUserSelect },
      receiver: { select: publicUserSelect },
    },
  });
  res.status(201).json({ request: serializeContactRequest(row) });
});

contactsRouter.patch('/requests/:id', async (req, res) => {
  const userId = req.user!.id;
  const { status } = z.object({ status: z.enum(['ACCEPTED', 'DECLINED', 'CANCELLED']) }).parse(req.body);

  const reqRow = await prisma.contactRequest.findUnique({
    where: { id: req.params.id },
    include: { sender: true, receiver: true },
  });
  if (!reqRow) throw new NotFoundError('Contact request not found');

  if (status === 'CANCELLED') {
    if (reqRow.senderId !== userId) throw new ForbiddenError('Only sender can cancel');
  } else if (reqRow.receiverId !== userId) {
    throw new ForbiddenError('Only recipient can respond');
  }

  const updated = await prisma.contactRequest.update({
    where: { id: reqRow.id },
    data: { status, respondedAt: new Date() },
    include: {
      sender: { select: publicUserSelect },
      receiver: { select: publicUserSelect },
    },
  });
  if (status === 'ACCEPTED') {
    await Promise.all([
      upsertSingleOwnerContact(reqRow.senderId, {
        displayName: reqRow.receiver.displayName,
        contactUserId: reqRow.receiverId,
        source: 'REQUEST',
      }),
      upsertSingleOwnerContact(reqRow.receiverId, {
        displayName: reqRow.sender.displayName,
        contactUserId: reqRow.senderId,
        source: 'REQUEST',
      }),
    ]);
    getSocketServer()?.to(`user:${reqRow.senderId}`).emit('contacts:updated');
    getSocketServer()?.to(`user:${reqRow.receiverId}`).emit('contacts:updated');
  }

  res.json({ request: serializeContactRequest(updated) });
});

contactsRouter.get('/invites', async (req, res) => {
  const invites = await prisma.contactInvite.findMany({
    where: { userId: req.user!.id },
    orderBy: { createdAt: 'desc' },
  });
  res.json({ invites: invites.map(serializeContactInvite) });
});

contactsRouter.post('/invites', async (req, res) => {
  const input = CreateContactInviteSchema.parse(req.body ?? {});
  const invite = await prisma.contactInvite.create({
    data: {
      userId: req.user!.id,
      code: genInviteCode(),
      label: input.label ?? null,
      maxUses: input.maxUses ?? null,
      expiresAt: input.expiresInHours ? new Date(Date.now() + input.expiresInHours * 3600 * 1000) : null,
    },
  });
  res.status(201).json({ invite: serializeContactInvite(invite) });
});

contactsRouter.delete('/invites/:id', async (req, res) => {
  const updated = await prisma.contactInvite.updateMany({
    where: { id: req.params.id, userId: req.user!.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (updated.count === 0) throw new NotFoundError('Invite link not found');
  res.json({ ok: true });
});

contactsRouter.post('/invites/redeem', contactDiscoveryLimiter, async (req, res) => {
  const userId = req.user!.id;
  const { code } = z.object({ code: z.string().trim().min(4).max(32) }).parse(req.body);

  const invite = await prisma.contactInvite.findUnique({
    where: { code },
    include: { user: { select: { id: true, displayName: true, isSuspended: true } } },
  });

  if (!invite || invite.revokedAt || invite.user.isSuspended) {
    throw new NotFoundError('Invite link is invalid or revoked');
  }
  if (invite.expiresAt && invite.expiresAt < new Date()) {
    throw new BadRequestError('Invite link has expired', 'INVITE_EXPIRED');
  }
  if (invite.maxUses !== null && invite.useCount >= invite.maxUses) {
    throw new BadRequestError('Invite link usage limit reached', 'INVITE_EXHAUSTED');
  }
  if (invite.userId === userId) {
    throw new BadRequestError('Cannot redeem your own invite link');
  }
  if (await isBlockedBetween(userId, invite.userId)) {
    throw new ForbiddenError('Cannot connect with blocked user');
  }

  const me = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { displayName: true } });

  await prisma.contactInvite.update({
    where: { id: invite.id },
    data: { useCount: { increment: 1 } },
  });

  const [, contact] = await Promise.all([
    upsertSingleOwnerContact(invite.userId, {
      displayName: me.displayName,
      contactUserId: userId,
      source: 'INVITE',
    }),
    upsertSingleOwnerContact(userId, {
      displayName: invite.user.displayName,
      contactUserId: invite.userId,
      source: 'INVITE',
    }),
  ]);

  getSocketServer()?.to(`user:${invite.userId}`).emit('contacts:updated');
  getSocketServer()?.to(`user:${userId}`).emit('contacts:updated');

  res.json({ contact: serializeContact(contact) });
});
