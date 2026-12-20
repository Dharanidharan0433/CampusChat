import type { AuditAction, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';

export async function recordAuditLog(params: {
  actorId: string;
  action: AuditAction;
  targetType: string;
  targetId: string;
  institutionId?: string | null;
  communityId?: string | null;
  justification?: string | null;
  metadata?: Prisma.InputJsonValue;
  ipAddress?: string | null;
}): Promise<void> {
  await prisma.auditLog.create({
    data: {
      actorId: params.actorId,
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId,
      institutionId: params.institutionId ?? null,
      communityId: params.communityId ?? null,
      justification: params.justification ?? null,
      metadata: params.metadata,
      ipAddress: params.ipAddress ?? null,
    },
  });
}
