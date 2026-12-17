import crypto from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import {
  ApplyFacultyVerificationSchema,
  CreateBatchSectionSchema,
  CreateCampusSchema,
  CreateDepartmentSchema,
  CreateInstitutionSchema,
  CreateProgrammeSchema,
  CreateTermSchema,
  ReviewFacultyVerificationSchema,
} from '@mca/shared';
import { z } from 'zod';
import { env } from '../config/env.js';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import { publicUserSelect, serializeUser } from '../lib/serializers.js';
import {
  invalidateAuthCacheForUser,
  requireAuth,
  requireVerifiedEmail,
} from '../middleware/auth.js';
import { recordAuditLog } from '../services/audit.js';
import { dispatchNotifications } from '../services/notifications.js';
import { assertInstitutionAdmin, assertInstitutionMember } from '../services/permissions.js';

export const governanceRouter = Router();

function slugifyCode(name: string, code: string): string {
  const base = `${name}-${code}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `${base}-${crypto.randomBytes(2).toString('hex')}`;
}

const bootstrapLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.NODE_ENV === 'test' ? 100 : 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many bootstrap attempts. Try again later.',
    },
  },
});

// Secure bootstrap for the very first Platform Administrator (no hardcoded credentials)
governanceRouter.post('/bootstrap-platform-admin', bootstrapLimiter, requireAuth, requireVerifiedEmail, async (req, res) => {
  const expectedToken = env.PLATFORM_ADMIN_BOOTSTRAP_TOKEN.trim();
  const minLength = env.NODE_ENV === 'production' ? 24 : 16;
  if (!expectedToken || expectedToken.length < minLength) {
    throw new ForbiddenError(
      'Platform administrator bootstrap token is not configured on this server',
      'BOOTSTRAP_DISABLED',
    );
  }

  if (env.PLATFORM_ADMIN_BOOTSTRAP_EXPIRES_AT.trim()) {
    const expiresMs = Date.parse(env.PLATFORM_ADMIN_BOOTSTRAP_EXPIRES_AT.trim());
    if (!Number.isFinite(expiresMs) || Date.now() > expiresMs) {
      env.PLATFORM_ADMIN_BOOTSTRAP_TOKEN = '';
      throw new ForbiddenError(
        'Platform administrator bootstrap token has expired',
        'BOOTSTRAP_EXPIRED',
      );
    }
  }

  const provided =
    (typeof req.headers['x-bootstrap-token'] === 'string'
      ? req.headers['x-bootstrap-token']
      : undefined) ?? (typeof req.body?.bootstrapToken === 'string' ? req.body.bootstrapToken : '');

  const a = Buffer.from(provided);
  const b = Buffer.from(expectedToken);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new ForbiddenError('Invalid platform administrator bootstrap token');
  }

  const promoted = await prisma.$transaction(async (tx) => {
    const existingAdmin = await tx.user.findFirst({
      where: { platformRole: 'PLATFORM_ADMIN' },
      select: { id: true },
    });
    if (existingAdmin) {
      throw new ConflictError('Platform administrator already provisioned');
    }

    return tx.user.update({
      where: { id: req.user!.id },
      data: { platformRole: 'PLATFORM_ADMIN' },
    });
  });

  // Automatically disable bootstrap token in memory after first provisioning to block replays.
  env.PLATFORM_ADMIN_BOOTSTRAP_TOKEN = '';
  invalidateAuthCacheForUser(promoted.id);

  await recordAuditLog({
    actorId: promoted.id,
    action: 'PLATFORM_ADMIN_BOOTSTRAP',
    targetType: 'USER',
    targetId: promoted.id,
    ipAddress: req.ip ?? null,
  });

  res.json({ user: serializeUser(promoted, true) });
});

// Public institution directory for first-time account onboarding selection
governanceRouter.get('/public-institutions', async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  const institutions = await prisma.institution.findMany({
    where: {
      isVerified: true,
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: 'insensitive' } },
              { code: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
    select: { id: true, name: true, code: true },
  });
  res.json({ institutions });
});

governanceRouter.use(requireAuth, requireVerifiedEmail);

// ======================== INSTITUTIONS & MEMBERSHIPS ========================

governanceRouter.get('/institutions', async (req, res) => {
  const userId = req.user!.id;
  const q = String(req.query.q ?? '').trim();

  const [institutions, myMemberships] = await Promise.all([
    prisma.institution.findMany({
      where: q
        ? {
            OR: [
              { name: { contains: q, mode: 'insensitive' } },
              { code: { contains: q, mode: 'insensitive' } },
            ],
          }
        : undefined,
      orderBy: { createdAt: 'desc' },
      take: 50,
    }),
    prisma.institutionMembership.findMany({
      where: { userId },
      include: { institution: true },
    }),
  ]);

  const byInst = new Map(myMemberships.map((m) => [m.institutionId, m]));
  const merged = new Map<string, (typeof institutions)[number]>();
  for (const m of myMemberships) {
    if (
      !q ||
      m.institution.name.toLowerCase().includes(q.toLowerCase()) ||
      m.institution.code.toLowerCase().includes(q.toLowerCase())
    ) {
      merged.set(m.institution.id, m.institution);
    }
  }
  for (const inst of institutions) {
    if (!merged.has(inst.id)) merged.set(inst.id, inst);
  }

  res.json({
    institutions: Array.from(merged.values()).map((inst) => {
      const m = byInst.get(inst.id);
      return {
        id: inst.id,
        name: inst.name,
        slug: inst.slug,
        code: inst.code,
        domain: inst.domain,
        isVerified: inst.isVerified,
        myRole: m?.role ?? null,
        myStatus: m?.status ?? null,
      };
    }),
  });
});

governanceRouter.post('/institutions', async (req, res) => {
  if (req.user!.platformRole !== 'PLATFORM_ADMIN') {
    throw new ForbiddenError('Only Platform Administrators can provision institutions');
  }

  const input = CreateInstitutionSchema.parse(req.body);
  const existingCode = await prisma.institution.findUnique({ where: { code: input.code } });
  if (existingCode) throw new ConflictError('Institution code already exists');

  const inst = await prisma.institution.create({
    data: {
      name: input.name,
      code: input.code,
      slug: slugifyCode(input.name, input.code),
      domain: input.domain ?? null,
      createdById: req.user!.id,
    },
  });

  await recordAuditLog({
    actorId: req.user!.id,
    institutionId: inst.id,
    action: 'INSTITUTION_CREATED',
    targetType: 'INSTITUTION',
    targetId: inst.id,
    ipAddress: req.ip ?? null,
  });

  res.status(201).json({
    institution: {
      id: inst.id,
      name: inst.name,
      slug: inst.slug,
      code: inst.code,
      domain: inst.domain,
      isVerified: inst.isVerified,
      myRole: null,
      myStatus: null,
    },
  });
});

governanceRouter.post('/institutions/:id/join', async (req, res) => {
  const inst = await prisma.institution.findUnique({ where: { id: req.params.id } });
  if (!inst) throw new NotFoundError('Institution not found');

  const membership = await prisma.institutionMembership.upsert({
    where: { institutionId_userId: { institutionId: inst.id, userId: req.user!.id } },
    create: {
      institutionId: inst.id,
      userId: req.user!.id,
      role: 'STUDENT',
      status: 'ACTIVE',
    },
    update: {},
  });

  await prisma.user.update({
    where: { id: req.user!.id },
    data: { institution: inst.name },
  });

  res.status(201).json({ membership });
});

governanceRouter.post('/institutions/:id/admins', async (req, res) => {
  if (req.user!.platformRole !== 'PLATFORM_ADMIN') {
    throw new ForbiddenError('Only Platform Administrators can assign Institution Administrators');
  }

  const { userId } = z.object({ userId: z.string().uuid() }).parse(req.body);
  const inst = await prisma.institution.findUnique({ where: { id: req.params.id } });
  if (!inst) throw new NotFoundError('Institution not found');

  const membership = await prisma.institutionMembership.upsert({
    where: { institutionId_userId: { institutionId: inst.id, userId } },
    create: {
      institutionId: inst.id,
      userId,
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE',
    },
    update: {
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE',
    },
  });

  await recordAuditLog({
    actorId: req.user!.id,
    institutionId: inst.id,
    action: 'ROLE_ASSIGNED',
    targetType: 'INSTITUTION_MEMBERSHIP',
    targetId: membership.id,
    metadata: { assignedRole: 'INSTITUTION_ADMIN', targetUserId: userId },
    ipAddress: req.ip ?? null,
  });

  res.status(201).json({ membership });
});

// ======================== ORGANIZATIONAL STRUCTURE ========================

governanceRouter.get('/institutions/:id/structure', async (req, res) => {
  const isPlatAdmin = req.user!.platformRole === 'PLATFORM_ADMIN';
  if (!isPlatAdmin) {
    await assertInstitutionMember(req.user!.id, req.params.id);
  }

  const [campuses, departments, programmes, terms, batches] = await Promise.all([
    prisma.campus.findMany({ where: { institutionId: req.params.id }, orderBy: { name: 'asc' } }),
    prisma.department.findMany({ where: { institutionId: req.params.id }, orderBy: { name: 'asc' } }),
    prisma.academicProgramme.findMany({ where: { institutionId: req.params.id }, orderBy: { name: 'asc' } }),
    prisma.academicTerm.findMany({ where: { institutionId: req.params.id }, orderBy: { createdAt: 'desc' } }),
    prisma.batchSection.findMany({ where: { institutionId: req.params.id }, orderBy: { intakeYear: 'desc' } }),
  ]);

  res.json({ campuses, departments, programmes, terms, batches });
});

governanceRouter.post('/institutions/:id/campuses', async (req, res) => {
  await assertInstitutionAdmin(req.user!.id, req.params.id);
  const input = CreateCampusSchema.parse(req.body);
  const campus = await prisma.campus.create({
    data: { institutionId: req.params.id, name: input.name, code: input.code },
  });
  res.status(201).json({ campus });
});

governanceRouter.post('/institutions/:id/departments', async (req, res) => {
  await assertInstitutionAdmin(req.user!.id, req.params.id);
  const input = CreateDepartmentSchema.parse(req.body);
  const department = await prisma.department.create({
    data: {
      institutionId: req.params.id,
      name: input.name,
      code: input.code,
      campusId: input.campusId ?? null,
    },
  });
  res.status(201).json({ department });
});

governanceRouter.post('/institutions/:id/programmes', async (req, res) => {
  await assertInstitutionAdmin(req.user!.id, req.params.id);
  const input = CreateProgrammeSchema.parse(req.body);
  const programme = await prisma.academicProgramme.create({
    data: {
      institutionId: req.params.id,
      name: input.name,
      code: input.code,
      departmentId: input.departmentId ?? null,
      degreeLevel: input.degreeLevel,
    },
  });
  res.status(201).json({ programme });
});

governanceRouter.post('/institutions/:id/terms', async (req, res) => {
  await assertInstitutionAdmin(req.user!.id, req.params.id);
  const input = CreateTermSchema.parse(req.body);
  const term = await prisma.academicTerm.create({
    data: {
      institutionId: req.params.id,
      academicYear: input.academicYear,
      semester: input.semester,
      isCurrent: input.isCurrent,
    },
  });
  res.status(201).json({ term });
});

governanceRouter.post('/institutions/:id/batches', async (req, res) => {
  await assertInstitutionAdmin(req.user!.id, req.params.id);
  const input = CreateBatchSectionSchema.parse(req.body);
  const batch = await prisma.batchSection.create({
    data: {
      institutionId: req.params.id,
      name: input.name,
      intakeYear: input.intakeYear,
      departmentId: input.departmentId ?? null,
      programmeId: input.programmeId ?? null,
      termId: input.termId ?? null,
    },
  });
  res.status(201).json({ batch });
});

governanceRouter.get('/institutions/:id/members', async (req, res) => {
  const isPlatAdmin = req.user!.platformRole === 'PLATFORM_ADMIN';
  let canManage = isPlatAdmin;
  if (!isPlatAdmin) {
    const myMem = await assertInstitutionMember(req.user!.id, req.params.id);
    if (myMem.role === 'INSTITUTION_ADMIN') canManage = true;
    else if (myMem.role !== 'FACULTY' || !req.user!.isVerifiedFaculty) {
      throw new ForbiddenError('Only institution admins or verified faculty may list institution members');
    }
  }

  const members = await prisma.institutionMembership.findMany({
    where: { institutionId: req.params.id },
    include: { user: { select: publicUserSelect } },
    orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
  });

  res.json({
    members: members.map((m) => ({
      id: m.id,
      role: m.role,
      status: m.status,
      departmentId: m.departmentId,
      programmeId: m.programmeId,
      batchSectionId: m.batchSectionId,
      user: serializeUser(m.user, canManage),
    })),
  });
});

governanceRouter.patch('/institutions/:id/members/:targetUserId', async (req, res) => {
  await assertInstitutionAdmin(req.user!.id, req.params.id);
  const input = z
    .object({
      role: z.enum(['INSTITUTION_ADMIN', 'FACULTY', 'STUDENT', 'STAFF']).optional(),
      status: z.enum(['ACTIVE', 'PENDING', 'REMOVED', 'SUSPENDED']).optional(),
      departmentId: z.string().uuid().nullable().optional(),
      programmeId: z.string().uuid().nullable().optional(),
      batchSectionId: z.string().uuid().nullable().optional(),
    })
    .parse(req.body);

  const existing = await prisma.institutionMembership.findUnique({
    where: { institutionId_userId: { institutionId: req.params.id, userId: req.params.targetUserId } },
  });
  if (!existing) throw new NotFoundError('Institution membership not found');

  const updated = await prisma.$transaction(async (tx) => {
    const next = await tx.institutionMembership.update({
      where: { id: existing.id },
      data: {
        ...(input.role !== undefined ? { role: input.role } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.departmentId !== undefined ? { departmentId: input.departmentId } : {}),
        ...(input.programmeId !== undefined ? { programmeId: input.programmeId } : {}),
        ...(input.batchSectionId !== undefined ? { batchSectionId: input.batchSectionId } : {}),
      },
    });

    if (input.role !== undefined) {
      const hasAnyFacultyRole =
        next.role === 'FACULTY' && next.status === 'ACTIVE'
          ? true
          : Boolean(
              await tx.institutionMembership.findFirst({
                where: { userId: req.params.targetUserId, role: 'FACULTY', status: 'ACTIVE' },
                select: { id: true },
              }),
            );

      await tx.user.update({
        where: { id: req.params.targetUserId },
        data: {
          isVerifiedFaculty: hasAnyFacultyRole,
          ...(next.role === 'FACULTY' && next.status === 'ACTIVE'
            ? { academicRole: 'FACULTY' }
            : input.role === 'STUDENT'
              ? { academicRole: 'STUDENT' }
              : {}),
        },
      });
    }

    return next;
  });

  invalidateAuthCacheForUser(req.params.targetUserId);

  await recordAuditLog({
    actorId: req.user!.id,
    institutionId: req.params.id,
    action: 'ROLE_ASSIGNED',
    targetType: 'INSTITUTION_MEMBERSHIP',
    targetId: updated.id,
    metadata: { targetUserId: req.params.targetUserId, role: updated.role, status: updated.status },
    ipAddress: req.ip ?? null,
  });

  res.json({ membership: updated });
});

// ======================== FACULTY VERIFICATION WORKFLOW ========================

governanceRouter.post('/faculty-requests', async (req, res) => {
  const input = ApplyFacultyVerificationSchema.parse(req.body);
  const inst = await prisma.institution.findUnique({ where: { id: input.institutionId } });
  if (!inst) throw new NotFoundError('Institution not found');

  await prisma.institutionMembership.upsert({
    where: { institutionId_userId: { institutionId: inst.id, userId: req.user!.id } },
    create: { institutionId: inst.id, userId: req.user!.id, role: 'STUDENT', status: 'ACTIVE' },
    update: {},
  });

  const existingPending = await prisma.facultyVerificationRequest.findFirst({
    where: { institutionId: inst.id, userId: req.user!.id, status: 'PENDING' },
  });
  if (existingPending) {
    throw new ConflictError('A faculty verification request is already pending for this institution');
  }

  const requestRow = await prisma.facultyVerificationRequest.create({
    data: {
      institutionId: inst.id,
      userId: req.user!.id,
      departmentId: input.departmentId ?? null,
      employeeId: input.employeeId ?? null,
      note: input.note ?? null,
    },
  });

  const admins = await prisma.institutionMembership.findMany({
    where: { institutionId: inst.id, role: 'INSTITUTION_ADMIN', status: 'ACTIVE' },
    select: { userId: true },
  });
  await dispatchNotifications({
    recipientIds: admins.map((a) => a.userId),
    excludeUserId: req.user!.id,
    type: 'FACULTY_VERIFICATION',
    title: 'New Faculty Verification Request',
    body: `${req.user!.displayName} requested verified faculty access at ${inst.name}`,
    linkUrl: '/profile',
  });

  res.status(201).json({ request: requestRow });
});

governanceRouter.get('/faculty-requests', async (req, res) => {
  const institutionId = req.query.institutionId ? String(req.query.institutionId) : undefined;
  const userId = req.user!.id;

  let canReview = req.user!.platformRole === 'PLATFORM_ADMIN';
  if (institutionId && !canReview) {
    const m = await prisma.institutionMembership.findUnique({
      where: { institutionId_userId: { institutionId, userId } },
    });
    canReview = m?.role === 'INSTITUTION_ADMIN' && m.status === 'ACTIVE';
    if (!canReview) {
      throw new ForbiddenError('Institution Administrator access is required to view institution requests');
    }
  }

  const requests = await prisma.facultyVerificationRequest.findMany({
    where: canReview && institutionId ? { institutionId } : { userId },
    orderBy: { createdAt: 'desc' },
    include: {
      user: { select: publicUserSelect },
      institution: { select: { id: true, name: true, code: true } },
    },
  });

  res.json({
    requests: requests.map((r) => ({
      ...r,
      user: serializeUser(r.user),
    })),
  });
});

governanceRouter.post('/faculty-requests/:requestId/review', async (req, res) => {
  const input = ReviewFacultyVerificationSchema.parse(req.body);
  const reqRow = await prisma.facultyVerificationRequest.findUnique({
    where: { id: req.params.requestId },
    include: { institution: { select: { id: true, name: true } } },
  });
  if (!reqRow) throw new NotFoundError('Faculty verification request not found');
  if (reqRow.status !== 'PENDING') {
    throw new BadRequestError('This request has already been reviewed');
  }

  await assertInstitutionAdmin(req.user!.id, reqRow.institutionId);

  const updated = await prisma.$transaction(async (tx) => {
    const rev = await tx.facultyVerificationRequest.update({
      where: { id: reqRow.id },
      data: {
        status: input.status,
        reviewedById: req.user!.id,
        reviewNote: input.reviewNote ?? null,
        reviewedAt: new Date(),
      },
    });

    if (input.status === 'APPROVED') {
      await tx.institutionMembership.upsert({
        where: { institutionId_userId: { institutionId: reqRow.institutionId, userId: reqRow.userId } },
        create: {
          institutionId: reqRow.institutionId,
          userId: reqRow.userId,
          role: 'FACULTY',
          departmentId: reqRow.departmentId,
          status: 'ACTIVE',
        },
        update: {
          role: 'FACULTY',
          status: 'ACTIVE',
          ...(reqRow.departmentId ? { departmentId: reqRow.departmentId } : {}),
        },
      });
      await tx.user.update({
        where: { id: reqRow.userId },
        data: {
          academicRole: 'FACULTY',
          isVerifiedFaculty: true,
          institution: reqRow.institution.name,
        },
      });
    }

    return rev;
  });

  invalidateAuthCacheForUser(reqRow.userId);

  await recordAuditLog({
    actorId: req.user!.id,
    institutionId: reqRow.institutionId,
    action: input.status === 'APPROVED' ? 'FACULTY_APPROVED' : 'FACULTY_REJECTED',
    targetType: 'FACULTY_VERIFICATION_REQUEST',
    targetId: reqRow.id,
    justification: input.reviewNote ?? null,
    metadata: { applicantUserId: reqRow.userId },
    ipAddress: req.ip ?? null,
  });

  await dispatchNotifications({
    recipientIds: [reqRow.userId],
    type: 'FACULTY_VERIFICATION',
    title:
      input.status === 'APPROVED'
        ? `Faculty status approved at ${reqRow.institution.name}`
        : `Faculty verification update for ${reqRow.institution.name}`,
    body:
      input.status === 'APPROVED'
        ? 'You can now create official academic subjects and publish verified materials.'
        : input.reviewNote || 'Your request was not approved. Contact your institution administrator.',
    linkUrl: '/subjects',
  });

  res.json({ request: updated });
});

// ======================== IMMUTABLE AUDIT TRAIL ACCESS ========================

governanceRouter.get('/audit-logs', async (req, res) => {
  const institutionId = req.query.institutionId ? String(req.query.institutionId) : undefined;
  const communityId = req.query.communityId ? String(req.query.communityId) : undefined;
  const isPlatAdmin = req.user!.platformRole === 'PLATFORM_ADMIN';

  if (institutionId && !isPlatAdmin) {
    await assertInstitutionAdmin(req.user!.id, institutionId);
  } else if (communityId && !isPlatAdmin) {
    const member = await prisma.communityMember.findUnique({
      where: { communityId_userId: { communityId, userId: req.user!.id } },
    });
    if (!member || member.status !== 'ACTIVE' || !['OWNER', 'ADMIN'].includes(member.role)) {
      throw new ForbiddenError('Only subject administrators can view subject audit logs');
    }
  } else if (!isPlatAdmin) {
    throw new ForbiddenError('Specify an institutionId or communityId you administer');
  }

  const logs = await prisma.auditLog.findMany({
    where: {
      ...(institutionId ? { institutionId } : {}),
      ...(communityId ? { communityId } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
    include: {
      actor: { select: { id: true, username: true, displayName: true } },
    },
  });

  res.json({ logs });
});
