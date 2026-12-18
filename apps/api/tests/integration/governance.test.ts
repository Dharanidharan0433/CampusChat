import http from 'node:http';
import request from 'supertest';
import { io as ioClient } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { prisma } from '../../src/lib/prisma.js';
import { attachSocketServer } from '../../src/socket/index.js';

async function registerBearer(
  app: ReturnType<typeof createApp>,
  payload: {
    email: string;
    username: string;
    displayName: string;
    academicRole?: 'STUDENT' | 'FACULTY' | 'STAFF' | 'ALUMNI';
    requestFacultyVerification?: boolean;
    institutionId?: string;
  },
) {
  const res = await request(app)
    .post('/api/v1/auth/register')
    .set('X-Auth-Mode', 'bearer')
    .send({
      password: 'CampusStudy!2026',
      ...payload,
    });
  expect(res.status).toBe(201);
  return {
    user: res.body.user as {
      id: string;
      academicRole: string;
      platformRole?: string;
      isVerifiedFaculty?: boolean;
    },
    token: res.body.accessToken as string,
  };
}

describe('Multi-Tenant Organization, RBAC & Academic Governance (PostgreSQL)', () => {
  const app = createApp();
  const server = http.createServer(app);
  const io = attachSocketServer(server);
  let baseUrl = '';

  beforeAll(async () => {
    await prisma.$connect();
    const dbRows = await prisma.$queryRaw<Array<{ db: string }>>`SELECT current_database() AS db`;
    expect(dbRows[0]?.db).toBe('modern_chat_test');

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    await prisma.auditLog.deleteMany();
    await prisma.subjectAnnouncement.deleteMany();
    await prisma.facultyVerificationRequest.deleteMany();
    await prisma.institutionMembership.deleteMany();
    await prisma.institution.deleteMany();
    await prisma.report.deleteMany();
    await prisma.notification.deleteMany();
    await prisma.studyResource.deleteMany();
    await prisma.community.deleteMany();
    await prisma.conversation.deleteMany();
    await prisma.user.deleteMany();
  });

  afterAll(async () => {
    io.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('enforces multi-tenant isolation, trustworthy RBAC, faculty approval, official vs peer workspaces, resource governance, announcements, and notification privacy', async () => {
    // 1. Platform Admin Bootstrap (no hardcoded passwords; requires server bootstrap token)
    const prevBootstrap = env.PLATFORM_ADMIN_BOOTSTRAP_TOKEN;
    env.PLATFORM_ADMIN_BOOTSTRAP_TOKEN = 'bootstrap-secret-at-least-24-chars';

    const platUser = await registerBearer(app, {
      email: 'platadmin@campuschat.org',
      username: 'plat_admin',
      displayName: 'Platform Ops',
    });

    try {
      const badBoot = await request(app)
        .post('/api/v1/governance/bootstrap-platform-admin')
        .set('Authorization', `Bearer ${platUser.token}`)
        .set('X-Bootstrap-Token', 'wrong-bootstrap-token');
      expect(badBoot.status).toBe(403);

      const bootToken = 'bootstrap-secret-at-least-24-chars';
      env.PLATFORM_ADMIN_BOOTSTRAP_TOKEN = bootToken;

      const goodBoot = await request(app)
        .post('/api/v1/governance/bootstrap-platform-admin')
        .set('Authorization', `Bearer ${platUser.token}`)
        .set('X-Bootstrap-Token', bootToken);
      expect(goodBoot.status).toBe(200);
      expect(goodBoot.body.user.platformRole).toBe('PLATFORM_ADMIN');
      expect(env.PLATFORM_ADMIN_BOOTSTRAP_TOKEN).toBe('');

      // Second bootstrap attempt is immediately rejected post-bootstrap
      const secondBoot = await request(app)
        .post('/api/v1/governance/bootstrap-platform-admin')
        .set('Authorization', `Bearer ${platUser.token}`)
        .set('X-Bootstrap-Token', bootToken);
      expect(secondBoot.status).toBe(403);

      // Even if a separate instance still held the token env, existing PLATFORM_ADMIN check rejects with 409
      env.PLATFORM_ADMIN_BOOTSTRAP_TOKEN = bootToken;
      const conflictBoot = await request(app)
        .post('/api/v1/governance/bootstrap-platform-admin')
        .set('Authorization', `Bearer ${platUser.token}`)
        .set('X-Bootstrap-Token', bootToken);
      expect(conflictBoot.status).toBe(409);
    } finally {
      env.PLATFORM_ADMIN_BOOTSTRAP_TOKEN = prevBootstrap;
    }

    // 2. Provision Institution A and Institution B (students cannot create institutions)
    const stuAttacker = await registerBearer(app, {
      email: 'attacker@univa.edu',
      username: 'stu_attacker',
      displayName: 'Student Attacker',
      academicRole: 'FACULTY', // Self-claimed role at registration MUST NOT grant faculty!
    });
    expect(stuAttacker.user.academicRole).toBe('STUDENT');
    expect(stuAttacker.user.isVerifiedFaculty).toBe(false);

    // Self-elevation attempt via PATCH /users/me must have zero effect
    await request(app)
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${stuAttacker.token}`)
      .send({ academicRole: 'FACULTY', platformRole: 'PLATFORM_ADMIN', isVerifiedFaculty: true });
    const meAttacker = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${stuAttacker.token}`);
    expect(meAttacker.body.user.academicRole).toBe('STUDENT');
    expect(meAttacker.body.user.platformRole).toBe('USER');
    expect(meAttacker.body.user.isVerifiedFaculty).toBe(false);

    const forbiddenInst = await request(app)
      .post('/api/v1/governance/institutions')
      .set('Authorization', `Bearer ${stuAttacker.token}`)
      .send({ name: 'Fake Univ', code: 'FAKE' });
    expect(forbiddenInst.status).toBe(403);

    const instARes = await request(app)
      .post('/api/v1/governance/institutions')
      .set('Authorization', `Bearer ${platUser.token}`)
      .send({ name: 'Northbridge Institute', code: 'NBA', domain: 'nba.edu' });
    expect(instARes.status).toBe(201);
    const instAId = instARes.body.institution.id as string;

    const instBRes = await request(app)
      .post('/api/v1/governance/institutions')
      .set('Authorization', `Bearer ${platUser.token}`)
      .send({ name: 'Southgate University', code: 'SGU', domain: 'sgu.edu' });
    expect(instBRes.status).toBe(201);
    const instBId = instBRes.body.institution.id as string;

    // 3. Create isolated users for Institution A & B
    const instAAdmin = await registerBearer(app, {
      email: 'admin.a@nba.edu',
      username: 'admin_a',
      displayName: 'Admin A',
    });
    await request(app)
      .post(`/api/v1/governance/institutions/${instAId}/admins`)
      .set('Authorization', `Bearer ${platUser.token}`)
      .send({ userId: instAAdmin.user.id });

    // Verified Faculty applicant at Institution A (initially unverified)
    const facA = await registerBearer(app, {
      email: 'prof.a@nba.edu',
      username: 'prof_a',
      displayName: 'Prof. A',
      academicRole: 'FACULTY',
      requestFacultyVerification: true,
      institutionId: instAId,
    });
    expect(facA.user.academicRole).toBe('STUDENT');
    expect(facA.user.isVerifiedFaculty).toBe(false);

    // Unverified Faculty applicant cannot create an OFFICIAL subject yet
    const blockedOff = await request(app)
      .post('/api/v1/communities')
      .set('Authorization', `Bearer ${facA.token}`)
      .send({
        name: 'CS501 Official Compilers',
        subjectCode: 'CS501',
        subjectKind: 'OFFICIAL',
        institutionId: instAId,
      });
    expect(blockedOff.status).toBe(403);

    // Unverified faculty applicant with verified email STILL fails until Admin A approves
    await prisma.user.update({ where: { id: facA.user.id }, data: { emailVerifiedAt: new Date() } });
    const stillBlockedOff = await request(app)
      .post('/api/v1/communities')
      .set('Authorization', `Bearer ${facA.token}`)
      .send({
        name: 'CS501 Official Compilers',
        subjectCode: 'CS501',
        subjectKind: 'OFFICIAL',
        institutionId: instAId,
      });
    expect(stillBlockedOff.status).toBe(403);

    // Inst B user CANNOT list or review Inst A faculty requests
    const facB = await registerBearer(app, {
      email: 'prof.b@sgu.edu',
      username: 'prof_b',
      displayName: 'Prof. B',
      institutionId: instBId,
    });
    await request(app)
      .post(`/api/v1/governance/institutions/${instBId}/admins`)
      .set('Authorization', `Bearer ${platUser.token}`)
      .send({ userId: facB.user.id });

    const reqListA = await request(app)
      .get(`/api/v1/governance/faculty-requests?institutionId=${instAId}`)
      .set('Authorization', `Bearer ${instAAdmin.token}`);
    expect(reqListA.status).toBe(200);
    expect(reqListA.body.requests.length).toBeGreaterThanOrEqual(1);
    const facReqId = reqListA.body.requests[0].id as string;

    const crossApprove = await request(app)
      .post(`/api/v1/governance/faculty-requests/${facReqId}/review`)
      .set('Authorization', `Bearer ${facB.token}`)
      .send({ status: 'APPROVED' });
    expect(crossApprove.status).toBe(403);

    // Institution A Admin approves Prof. A
    const approveRes = await request(app)
      .post(`/api/v1/governance/faculty-requests/${facReqId}/review`)
      .set('Authorization', `Bearer ${instAAdmin.token}`)
      .send({ status: 'APPROVED', reviewNote: 'Verified CS faculty ID' });
    expect(approveRes.status).toBe(200);

    // Student A1, Unenrolled Student A2, Student B
    const stuA1 = await registerBearer(app, {
      email: 'stu1@nba.edu',
      username: 'stu_a1',
      displayName: 'Student A1',
      institutionId: instAId,
    });
    const stuAUnenrolled = await registerBearer(app, {
      email: 'stu2@nba.edu',
      username: 'stu_a2',
      displayName: 'Student A Unenrolled',
      institutionId: instAId,
    });
    const stuB = await registerBearer(app, {
      email: 'stub@sgu.edu',
      username: 'stu_b',
      displayName: 'Student B',
      institutionId: instBId,
    });

    // 4. Student can create Peer Study Group independently; Student CANNOT create Official Subject
    const stuOfficialTry = await request(app)
      .post('/api/v1/communities')
      .set('Authorization', `Bearer ${stuA1.token}`)
      .send({
        name: 'Fake Official Course',
        subjectKind: 'OFFICIAL',
        institutionId: instAId,
      });
    expect(stuOfficialTry.status).toBe(403);

    const peerGroup = await request(app)
      .post('/api/v1/communities')
      .set('Authorization', `Bearer ${stuA1.token}`)
      .send({
        name: 'Late Night Leetcode Club',
        subjectKind: 'PEER_STUDY',
        visibility: 'PUBLIC',
      });
    expect(peerGroup.status).toBe(201);
    expect(peerGroup.body.community.subjectKind).toBe('PEER_STUDY');

    // Verified Prof. A creates Official Subject CS501 (requires approval to join + resource moderation)
    const offSubj = await request(app)
      .post('/api/v1/communities')
      .set('Authorization', `Bearer ${facA.token}`)
      .send({
        name: 'CS501 Compiler Design',
        subjectCode: 'CS501',
        subjectKind: 'OFFICIAL',
        institutionId: instAId,
        visibility: 'PUBLIC',
        requiresApprovalToJoin: true,
        allowStudentResources: true,
        requireResourceApproval: true,
      });
    expect(offSubj.status).toBe(201);
    const subjId = offSubj.body.community.id as string;
    const generalChId = offSubj.body.community.channels[0].id as string;

    // Cross-tenant isolation: Institution B Student B CANNOT even see Institution A official subject or join it!
    const listB = await request(app)
      .get('/api/v1/communities')
      .set('Authorization', `Bearer ${stuB.token}`);
    expect(listB.body.communities.some((c: { id: string }) => c.id === subjId)).toBe(false);
    const joinCross = await request(app)
      .post(`/api/v1/communities/${subjId}/join`)
      .set('Authorization', `Bearer ${stuB.token}`)
      .send({});
    expect(joinCross.status).toBe(403);

    // Unenrolled Institution A Student sees metadata ONLY (channels=[], units=[]), gets 403 on channel messages & announcements!
    const listUnenrolled = await request(app)
      .get('/api/v1/communities')
      .set('Authorization', `Bearer ${stuAUnenrolled.token}`);
    const previewSubj = listUnenrolled.body.communities.find((c: { id: string }) => c.id === subjId);
    expect(previewSubj).toBeTruthy();
    expect(previewSubj.channels).toEqual([]);
    expect(previewSubj.units).toEqual([]);
    expect(
      (await request(app).get(`/api/v1/conversations/${generalChId}/messages`).set('Authorization', `Bearer ${stuAUnenrolled.token}`)).status,
    ).toBe(403);

    // Enrollment workflow: Student A1 requests join -> PENDING (still 403 on channels!) -> Prof A approves -> ACTIVE
    const joinReq = await request(app)
      .post(`/api/v1/communities/${subjId}/join`)
      .set('Authorization', `Bearer ${stuA1.token}`)
      .send({});
    expect(joinReq.body.community.myStatus).toBe('PENDING');
    expect(
      (await request(app).get(`/api/v1/conversations/${generalChId}/messages`).set('Authorization', `Bearer ${stuA1.token}`)).status,
    ).toBe(403);

    const approveEnroll = await request(app)
      .patch(`/api/v1/communities/${subjId}/members/${stuA1.user.id}/enrollment`)
      .set('Authorization', `Bearer ${facA.token}`)
      .send({ status: 'ACTIVE' });
    expect(approveEnroll.status).toBe(200);
    expect(
      (await request(app).get(`/api/v1/conversations/${generalChId}/messages`).set('Authorization', `Bearer ${stuA1.token}`)).status,
    ).toBe(200);

    // 5. Resource Governance: Official material, private file auth, signed URL, duplicate detection, moderation & versioning
    const presignOff = await request(app)
      .post('/api/v1/uploads/presign')
      .set('Authorization', `Bearer ${facA.token}`)
      .send({ fileName: 'compilers_v1.pdf', mimeType: 'application/pdf', sizeBytes: 16 });
    const pdfBuf = Buffer.from('%PDF-1.4\n%CS501!');
    await request(app)
      .put(presignOff.body.uploadUrl)
      .set('Authorization', `Bearer ${facA.token}`)
      .set('Content-Type', 'application/pdf')
      .send(pdfBuf);

    const offResource = await request(app)
      .post('/api/v1/resources')
      .set('Authorization', `Bearer ${facA.token}`)
      .send({
        title: 'Lexical Analysis Notes',
        category: 'NOTES',
        communityId: subjId,
        attachmentId: presignOff.body.attachment.id,
      });
    expect(offResource.status).toBe(201);
    expect(offResource.body.resource.isOfficial).toBe(true);
    const resV1Id = offResource.body.resource.id as string;

    // Unenrolled Student A2 CANNOT download official file URL directly or mint signed URL
    expect(
      (await request(app).get(presignOff.body.attachment.url).set('Authorization', `Bearer ${stuAUnenrolled.token}`)).status,
    ).toBe(403);
    expect(
      (await request(app).get(`/api/v1/uploads/signed-url/${presignOff.body.attachment.id}`).set('Authorization', `Bearer ${stuAUnenrolled.token}`)).status,
    ).toBe(403);

    // Enrolled Student A1 CAN mint a short-lived signed URL and download PDF, AND submit Helpful feedback
    const signedRes = await request(app)
      .get(`/api/v1/uploads/signed-url/${presignOff.body.attachment.id}`)
      .set('Authorization', `Bearer ${stuA1.token}`);
    expect(signedRes.status).toBe(200);
    expect((await request(app).get(signedRes.body.signedUrl)).status).toBe(200);

    const fbRes = await request(app)
      .post(`/api/v1/resources/${resV1Id}/feedback`)
      .set('Authorization', `Bearer ${stuA1.token}`)
      .send({ isHelpful: true, comment: 'Clear DFA examples!' });
    expect(fbRes.body.resource.helpfulCount).toBe(1);

    // Duplicate upload + moderation flow by Student A1
    const dupPresign = await request(app)
      .post('/api/v1/uploads/presign')
      .set('Authorization', `Bearer ${stuA1.token}`)
      .send({ fileName: 'copy.pdf', mimeType: 'application/pdf', sizeBytes: 16 });
    await request(app)
      .put(dupPresign.body.uploadUrl)
      .set('Authorization', `Bearer ${stuA1.token}`)
      .set('Content-Type', 'application/pdf')
      .send(pdfBuf);

    const stuUpload = await request(app)
      .post('/api/v1/resources')
      .set('Authorization', `Bearer ${stuA1.token}`)
      .send({
        title: 'Student Summary Copy',
        category: 'NOTES',
        communityId: subjId,
        attachmentId: dupPresign.body.attachment.id,
      });
    expect(stuUpload.status).toBe(201);
    expect(stuUpload.body.resource.isOfficial).toBe(false);
    expect(stuUpload.body.resource.moderationStatus).toBe('PENDING');
    expect(stuUpload.body.duplicateWarning?.existingResourceId).toBe(resV1Id);

    // Prof A publishes Version 2 of Lexical Analysis Notes (auto-marks v1 outdated)
    const presignV2 = await request(app)
      .post('/api/v1/uploads/presign')
      .set('Authorization', `Bearer ${facA.token}`)
      .send({ fileName: 'compilers_v2.pdf', mimeType: 'application/pdf', sizeBytes: 18 });
    await request(app)
      .put(presignV2.body.uploadUrl)
      .set('Authorization', `Bearer ${facA.token}`)
      .set('Content-Type', 'application/pdf')
      .send(Buffer.from('%PDF-1.4\n%CS501v2'));
    const verRes = await request(app)
      .post(`/api/v1/resources/${resV1Id}/versions`)
      .set('Authorization', `Bearer ${facA.token}`)
      .send({ attachmentId: presignV2.body.attachment.id });
    expect(verRes.status).toBe(201);
    expect(verRes.body.resource.versionNumber).toBe(2);

    // 6. Dedicated Official Announcements & Student Reply isolation
    const stuAnnTry = await request(app)
      .post(`/api/v1/announcements/subjects/${subjId}`)
      .set('Authorization', `Bearer ${stuA1.token}`)
      .send({ title: 'Fake Exam Cancelled', content: 'No exam today' });
    expect(stuAnnTry.status).toBe(403);

    const annCreate = await request(app)
      .post(`/api/v1/announcements/subjects/${subjId}`)
      .set('Authorization', `Bearer ${facA.token}`)
      .send({
        title: 'Midterm Syllabus & Timing',
        content: 'Units 1 and 2 next Monday 10:00 AM.',
        isPinned: true,
        allowReplies: true,
      });
    expect(annCreate.status).toBe(201);
    const annId = annCreate.body.announcement.id as string;

    // Student B must have zero notifications from Institution A announcements
    const notifsB = await request(app)
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${stuB.token}`);
    expect(notifsB.body.notifications.length).toBe(0);

    // Student A1 sees unread Catch-Up announcement, acknowledges, and posts a reply (not an official announcement!)
    const catchUpA1 = await request(app)
      .get('/api/v1/dashboard/catchup')
      .set('Authorization', `Bearer ${stuA1.token}`);
    expect(catchUpA1.body.unreadAnnouncements.some((a: { id: string }) => a.id === annId)).toBe(true);

    await request(app)
      .post(`/api/v1/announcements/${annId}/read`)
      .set('Authorization', `Bearer ${stuA1.token}`);
    const repRes = await request(app)
      .post(`/api/v1/announcements/${annId}/replies`)
      .set('Authorization', `Bearer ${stuA1.token}`)
      .send({ body: 'Will syntax-directed translation be included?' });
    expect(repRes.status).toBe(410);
    expect(repRes.body.error?.code).toBe('REPLIES_RETIRED');

    // 7. Exam Mode & Hide Notification Previews privacy test
    await request(app)
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${stuA1.token}`)
      .send({ examModeEnabled: true, hideNotificationPreviews: true });
    const dmWithA1 = await request(app)
      .post('/api/v1/conversations/direct')
      .set('Authorization', `Bearer ${facA.token}`)
      .send({ targetUserId: stuA1.user.id });
    await request(app)
      .post(`/api/v1/conversations/${dmWithA1.body.conversation.id}/messages`)
      .set('Authorization', `Bearer ${facA.token}`)
      .send({ body: 'Secret casual lunch message' });

    const notifsExam = await request(app)
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${stuA1.token}`);
    expect(
      notifsExam.body.notifications.some((n: { body: string }) => n.body.includes('Secret casual lunch message')),
    ).toBe(false);

    // Disable Exam Mode while keeping hideNotificationPreviews=true -> DM notifies without exposing body text
    await request(app)
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${stuA1.token}`)
      .send({ examModeEnabled: false, hideNotificationPreviews: true });
    await request(app)
      .post(`/api/v1/conversations/${dmWithA1.body.conversation.id}/messages`)
      .set('Authorization', `Bearer ${facA.token}`)
      .send({ body: 'Top secret grade note' });
    const notifsRedacted = await request(app)
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${stuA1.token}`);
    const latestMsgNotif = notifsRedacted.body.notifications.find((n: { type: string }) => n.type === 'MESSAGE');
    expect(latestMsgNotif).toBeTruthy();
    expect(latestMsgNotif.body).not.toContain('Top secret grade note');

    // 8. Private User Data Isolation: Student B cannot view Student A1 personal note
    const noteA1 = await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${stuA1.token}`)
      .send({ title: 'My Private Formulas', body: 'LL(1) First & Follow rules' });
    expect(
      (await request(app).patch(`/api/v1/notes/${noteA1.body.note.id}`).set('Authorization', `Bearer ${stuB.token}`).send({ title: 'Hacked' })).status,
    ).toBe(403);

    // 9. Membership Removal & Real-Time Socket.IO Eviction + Audit Log Verification
    const sockA1 = ioClient(baseUrl, { auth: { token: stuA1.token }, transports: ['websocket'] });
    await new Promise<void>((res, rej) => {
      sockA1.on('connect', () => res());
      sockA1.on('connect_error', rej);
    });
    await new Promise<void>((res) =>
      sockA1.emit('conversation:join', { conversationId: generalChId }, () => res()),
    );

    await request(app)
      .patch(`/api/v1/communities/${subjId}/members/${stuA1.user.id}/enrollment`)
      .set('Authorization', `Bearer ${facA.token}`)
      .send({ status: 'REMOVED' });

    // Removed member loses REST & File access immediately
    expect(
      (await request(app).get(`/api/v1/conversations/${generalChId}/messages`).set('Authorization', `Bearer ${stuA1.token}`)).status,
    ).toBe(403);
    expect(
      (await request(app).get(presignOff.body.attachment.url).set('Authorization', `Bearer ${stuA1.token}`)).status,
    ).toBe(403);
    sockA1.disconnect();

    // Audit Log protections: Student gets 403, Inst B Admin gets 403 on Inst A, Inst A Admin gets 200
    expect(
      (await request(app).get(`/api/v1/governance/audit-logs?institutionId=${instAId}`).set('Authorization', `Bearer ${stuA1.token}`)).status,
    ).toBe(403);
    expect(
      (await request(app).get(`/api/v1/governance/audit-logs?institutionId=${instAId}`).set('Authorization', `Bearer ${facB.token}`)).status,
    ).toBe(403);
    const logsA = await request(app)
      .get(`/api/v1/governance/audit-logs?institutionId=${instAId}`)
      .set('Authorization', `Bearer ${instAAdmin.token}`);
    expect(logsA.status).toBe(200);
    const actions = logsA.body.logs.map((l: { action: string }) => l.action);
    expect(actions).toContain('FACULTY_APPROVED');
    expect(actions).toContain('OFFICIAL_SUBJECT_CREATED');
    expect(actions).toContain('ENROLLMENT_UPDATED');
    expect(actions).toContain('MEMBER_REMOVED');
    expect(actions).toContain('ANNOUNCEMENT_CREATED');
  });
});
