import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { publicUserSelect, serializeContact } from '../lib/serializers.js';
import { getSocketServer } from './messaging.js';
import { isBlockedBetween } from './permissions.js';

export function normalizePhoneE164(phone?: string | null): string | null {
  if (!phone) return null;
  const cleaned = phone.trim().replace(/[\s()-]/g, '');
  return /^\+[1-9]\d{6,14}$/.test(cleaned) ? cleaned : null;
}

export function normalizeEmailLower(email?: string | null): string | null {
  if (!email) return null;
  const cleaned = email.trim().toLowerCase();
  return cleaned.includes('@') ? cleaned : null;
}

/**
 * Matches a candidate user safely:
 * - Phone matching requires BOTH verified phone ownership (phoneVerifiedAt != null) AND explicit discovery consent (phoneDiscoverable = true).
 * - Email verification never grants phone matching.
 * - Email matching requires a verified email address (emailVerifiedAt != null).
 * - Blocked and suspended accounts never match.
 */
export async function findEligibleMatchedUser(
  ownerId: string,
  identifiers: { phoneNumber?: string | null; email?: string | null },
) {
  const phone = normalizePhoneE164(identifiers.phoneNumber);
  const email = normalizeEmailLower(identifiers.email);

  let matchedUser = null;
  if (phone) {
    matchedUser = await prisma.user.findFirst({
      where: {
        phoneNumber: phone,
        phoneVerifiedAt: { not: null },
        phoneDiscoverable: true,
        isSuspended: false,
        id: { not: ownerId },
      },
      select: publicUserSelect,
    });
  }

  // Always check verified email fallback even when phone was supplied (never skip via else-if)
  if (!matchedUser && email) {
    matchedUser = await prisma.user.findFirst({
      where: {
        email,
        emailVerifiedAt: { not: null },
        isSuspended: false,
        id: { not: ownerId },
      },
      select: publicUserSelect,
    });
  }

  if (matchedUser && (await isBlockedBetween(ownerId, matchedUser.id))) {
    return null;
  }

  return matchedUser;
}

/**
 * Idempotently creates or merges a single Contact row for `ownerId` so duplicate contacts cannot
 * accumulate across (contactUserId, phoneNumber, email) combinations.
 */
export async function upsertSingleOwnerContact(
  ownerId: string,
  params: {
    displayName: string;
    contactUserId?: string | null;
    phoneNumber?: string | null;
    email?: string | null;
    source?: string;
  },
) {
  const phoneNumber = normalizePhoneE164(params.phoneNumber);
  const email = normalizeEmailLower(params.email);
  const contactUserId = params.contactUserId ?? null;

  const orClauses: Prisma.ContactWhereInput[] = [];
  if (contactUserId) orClauses.push({ contactUserId });
  if (phoneNumber) orClauses.push({ phoneNumber });
  if (email) orClauses.push({ email });

  const candidates =
    orClauses.length > 0
      ? await prisma.contact.findMany({
          where: { ownerId, OR: orClauses },
          orderBy: [{ createdAt: 'asc' }],
        })
      : [];

  if (candidates.length === 0) {
    return prisma.contact.create({
      data: {
        ownerId,
        contactUserId,
        displayName: params.displayName,
        phoneNumber,
        email,
        source: params.source ?? 'MANUAL',
      },
      include: { contactUser: { select: publicUserSelect } },
    });
  }

  const keeper = candidates.find((c) => c.contactUserId === contactUserId && contactUserId) ?? candidates[0]!;
  const extraIds = candidates.slice(1).filter((c) => c.id !== keeper.id).map((c) => c.id);
  if (extraIds.length > 0) {
    await prisma.contact.deleteMany({ where: { id: { in: extraIds }, ownerId } });
  }

  const mergedPhone =
    phoneNumber ?? keeper.phoneNumber ?? candidates.map((c) => c.phoneNumber).find(Boolean) ?? null;
  const mergedEmail = email ?? keeper.email ?? candidates.map((c) => c.email).find(Boolean) ?? null;
  const mergedTargetId =
    contactUserId ?? keeper.contactUserId ?? candidates.map((c) => c.contactUserId).find(Boolean) ?? null;

  return prisma.contact.update({
    where: { id: keeper.id },
    data: {
      displayName: params.displayName || keeper.displayName,
      contactUserId: mergedTargetId,
      phoneNumber: mergedPhone,
      email: mergedEmail,
    },
    include: { contactUser: { select: publicUserSelect } },
  });
}

/**
 * Reconciles unlinked Contact rows for an owner when reading contacts, and emits updates
 * when any row transitions to a matched eligible user.
 */
export async function reconcileContactsForOwner(ownerId: string): Promise<void> {
  const unlinked = await prisma.contact.findMany({
    where: {
      ownerId,
      contactUserId: null,
      OR: [{ phoneNumber: { not: null } }, { email: { not: null } }],
    },
  });
  if (unlinked.length === 0) return;

  const phones = Array.from(
    new Set(unlinked.map((r) => normalizePhoneE164(r.phoneNumber)).filter((v): v is string => Boolean(v))),
  );
  const emails = Array.from(
    new Set(unlinked.map((r) => normalizeEmailLower(r.email)).filter((v): v is string => Boolean(v))),
  );
  if (phones.length === 0 && emails.length === 0) return;

  const [phoneMatches, emailMatches, blocks] = await Promise.all([
    phones.length > 0
      ? prisma.user.findMany({
          where: {
            phoneNumber: { in: phones },
            phoneVerifiedAt: { not: null },
            phoneDiscoverable: true,
            isSuspended: false,
            id: { not: ownerId },
          },
          select: { id: true, phoneNumber: true },
        })
      : Promise.resolve([]),
    emails.length > 0
      ? prisma.user.findMany({
          where: {
            email: { in: emails },
            emailVerifiedAt: { not: null },
            isSuspended: false,
            id: { not: ownerId },
          },
          select: { id: true, email: true },
        })
      : Promise.resolve([]),
    prisma.userBlock.findMany({
      where: { OR: [{ blockerId: ownerId }, { blockedId: ownerId }] },
      select: { blockerId: true, blockedId: true },
    }),
  ]);

  const blockedSet = new Set<string>();
  for (const b of blocks) {
    blockedSet.add(b.blockerId);
    blockedSet.add(b.blockedId);
  }
  const byPhone = new Map(
    phoneMatches.filter((u) => u.phoneNumber && !blockedSet.has(u.id)).map((u) => [u.phoneNumber!, u.id]),
  );
  const byEmail = new Map(
    emailMatches.filter((u) => u.email && !blockedSet.has(u.id)).map((u) => [u.email!.toLowerCase(), u.id]),
  );

  for (const row of unlinked) {
    const phone = normalizePhoneE164(row.phoneNumber);
    const email = normalizeEmailLower(row.email);
    const matchedId = (phone ? byPhone.get(phone) : undefined) ?? (email ? byEmail.get(email) : undefined);
    if (!matchedId) continue;

    const existingLinked = await prisma.contact.findUnique({
      where: { ownerId_contactUserId: { ownerId, contactUserId: matchedId } },
    });
    if (existingLinked && existingLinked.id !== row.id) {
      await prisma.contact.delete({ where: { id: row.id } });
      await prisma.contact.update({
        where: { id: existingLinked.id },
        data: {
          phoneNumber: existingLinked.phoneNumber ?? row.phoneNumber,
          email: existingLinked.email ?? row.email,
        },
      });
    } else {
      await prisma.contact.update({
        where: { id: row.id },
        data: { contactUserId: matchedId },
      });
    }
  }
}

/**
 * Called when a user verifies email, verifies phone, or toggles `phoneDiscoverable` so
 * any owner who previously saved their phone/email gets updated automatically and notified live.
 */
export async function reconcileContactsForTargetUser(targetUserId: string): Promise<void> {
  const target = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: {
      id: true,
      email: true,
      emailVerifiedAt: true,
      phoneNumber: true,
      phoneVerifiedAt: true,
      phoneDiscoverable: true,
      isSuspended: true,
    },
  });
  if (!target) return;

  const affectedOwners = new Set<string>();
  const orMatchers: Prisma.ContactWhereInput[] = [];
  if (target.phoneNumber) orMatchers.push({ phoneNumber: target.phoneNumber });
  if (target.email) orMatchers.push({ email: target.email });

  if (orMatchers.length > 0 && !target.isSuspended) {
    const staleRows = await prisma.contact.findMany({
      where: {
        ownerId: { not: targetUserId },
        contactUserId: null,
        OR: orMatchers,
      },
    });

    for (const row of staleRows) {
      const phoneEligible =
        Boolean(target.phoneNumber && row.phoneNumber === target.phoneNumber) &&
        Boolean(target.phoneVerifiedAt) &&
        target.phoneDiscoverable;
      const emailEligible =
        Boolean(target.email && row.email === target.email) && Boolean(target.emailVerifiedAt);

      if (!phoneEligible && !emailEligible) continue;
      if (await isBlockedBetween(row.ownerId, targetUserId)) continue;

      const existingLinked = await prisma.contact.findUnique({
        where: { ownerId_contactUserId: { ownerId: row.ownerId, contactUserId: targetUserId } },
      });
      if (existingLinked && existingLinked.id !== row.id) {
        await prisma.contact.delete({ where: { id: row.id } });
        await prisma.contact.update({
          where: { id: existingLinked.id },
          data: {
            phoneNumber: existingLinked.phoneNumber ?? row.phoneNumber,
            email: existingLinked.email ?? row.email,
          },
        });
      } else {
        await prisma.contact.update({
          where: { id: row.id },
          data: { contactUserId: targetUserId },
        });
      }
      affectedOwners.add(row.ownerId);
    }
  }

  // If user turned off phone discovery or lost eligibility on phone-only contacts, unlink non-email manual phone rows
  if (!target.phoneDiscoverable || !target.phoneVerifiedAt) {
    const linkedPhoneOnly = await prisma.contact.findMany({
      where: {
        contactUserId: targetUserId,
        source: { in: ['MANUAL', 'PHONE_SYNC'] },
      },
    });
    for (const row of linkedPhoneOnly) {
      const emailVerifiedMatch = Boolean(target.email && target.emailVerifiedAt && row.email === target.email);
      if (!emailVerifiedMatch && row.phoneNumber === target.phoneNumber && row.source !== 'INVITE') {
        await prisma.contact.update({
          where: { id: row.id },
          data: { contactUserId: null },
        });
        affectedOwners.add(row.ownerId);
      }
    }
  }

  const io = getSocketServer();
  for (const ownerId of affectedOwners) {
    io?.to(`user:${ownerId}`).emit('contacts:updated');
  }
}

export { serializeContact };
