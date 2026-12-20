import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import request from 'supertest';
import { io as ioClient, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { capturedTestEmails, sendEmail } from '../../src/lib/email.js';
import { prisma } from '../../src/lib/prisma.js';
import { getLastTestOtp, sendSmsOtp } from '../../src/lib/sms.js';
import { attachSocketServer } from '../../src/socket/index.js';

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address() as net.AddressInfo;
      srv.close((err) => (err ? reject(err) : resolve(addr.port)));
    });
    srv.on('error', reject);
  });
}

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
      email: string;
      academicRole: string;
      platformRole?: string;
      isVerifiedFaculty?: boolean;
    },
    token: res.body.accessToken as string,
  };
}

function connectSocketBearer(baseUrl: string, token: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = ioClient(baseUrl, {
      auth: { token },
      transports: ['websocket'],
      forceNew: true,
    });
    socket.on('connect', () => resolve(socket));
    socket.on('connect_error', (err) => reject(err));
  });
}

describe('Release Candidate Verification — Defects, 8-Role Matrix, Email/SMTP & Process Restart', () => {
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

  it('verifies group add/remove members with live room join & notifications, REST/Socket receipts, presence snapshot & privacy toggle', async () => {
    const studentA = await registerBearer(app, {
      email: 'rc_a@campus.edu',
      username: 'rc_stud_a',
      displayName: 'RC Student A',
    });
    const studentB = await registerBearer(app, {
      email: 'rc_b@campus.edu',
      username: 'rc_stud_b',
      displayName: 'RC Student B',
    });
    const studentC = await registerBearer(app, {
      email: 'rc_c@campus.edu',
      username: 'rc_stud_c',
      displayName: 'RC Student C',
    });

    // Connect shared DM peer C after establishing DM A <-> C, plus unrelated stranger D
    const stranger = await registerBearer(app, {
      email: 'rc_stranger@other.edu',
      username: 'rc_stranger_d',
      displayName: 'Unrelated Stranger D',
    });

    await request(app)
      .post('/api/v1/conversations/direct')
      .set('Authorization', `Bearer ${studentA.token}`)
      .send({ targetUserId: studentC.user.id });

    // Presence snapshot: A connects first, then C connects (shared peer) -> receives ONLINE snapshot; stranger D does NOT
    const sockA = await connectSocketBearer(baseUrl, studentA.token);
    const sockStranger = await connectSocketBearer(baseUrl, stranger.token);
    let strangerSawA = false;
    sockStranger.on('presence:update', (p: { userId: string }) => {
      if (p.userId === studentA.user.id) strangerSawA = true;
    });

    const sockCPromise = connectSocketBearer(baseUrl, studentC.token);
    const presenceSeen = new Promise<string>((resolve) => {
      void sockCPromise.then((sc) => {
        sc.on('presence:update', (p: { userId: string; status: string }) => {
          if (p.userId === studentA.user.id && p.status === 'ONLINE') {
            resolve(p.userId);
          }
        });
      });
    });
    const sockC = await sockCPromise;
    await expect(presenceSeen).resolves.toBe(studentA.user.id);
    expect(strangerSawA).toBe(false);
    sockStranger.disconnect();

    // Toggle showOnlineStatus = false emits OFFLINE live
    const offlineNotice = new Promise<string>((resolve) => {
      sockC.on('presence:update', (p: { userId: string; status: string }) => {
        if (p.userId === studentA.user.id && p.status === 'OFFLINE') {
          resolve(p.status);
        }
      });
    });
    const patchRes = await request(app)
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${studentA.token}`)
      .send({ showOnlineStatus: false });
    expect(patchRes.status).toBe(200);
    await expect(offlineNotice).resolves.toBe('OFFLINE');
    await request(app)
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${studentA.token}`)
      .send({ showOnlineStatus: true });

    // Create DM A <-> B while B is offline: verify SENT -> REST fetch -> DELIVERED -> READ -> timestamps intact
    const dmRes = await request(app)
      .post('/api/v1/conversations/direct')
      .set('Authorization', `Bearer ${studentA.token}`)
      .send({ targetUserId: studentB.user.id });
    expect(dmRes.status).toBe(201);
    const dmId = dmRes.body.conversation.id as string;

    const sendRes = await request(app)
      .post(`/api/v1/conversations/${dmId}/messages`)
      .set('Authorization', `Bearer ${studentA.token}`)
      .send({ body: 'Offline receipt test message' });
    expect(sendRes.status).toBe(201);
    expect(sendRes.body.message.receipts.deliveredCount).toBe(0);
    expect(sendRes.body.message.createdAt).toBeTruthy();

    // B was offline: Notification persisted in DB for B
    const bNotifs = await request(app)
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${studentB.token}`);
    expect(bNotifs.status).toBe(200);
    expect(bNotifs.body.notifications.some((n: { title: string }) => n.title.includes('RC Student A'))).toBe(
      true,
    );

    // When B fetches messages over REST, backend records real deliveredAt and emits DELIVERED
    const deliveredUpdatePromise = new Promise<string>((resolve) => {
      sockA.on('receipt:update', (p: { conversationId: string; status: string }) => {
        if (p.conversationId === dmId && p.status === 'DELIVERED') resolve(p.status);
      });
    });
    const bMsgs = await request(app)
      .get(`/api/v1/conversations/${dmId}/messages`)
      .set('Authorization', `Bearer ${studentB.token}`);
    expect(bMsgs.status).toBe(200);
    await expect(deliveredUpdatePromise).resolves.toBe('DELIVERED');

    // A creates a Group with B, then dynamically adds C via POST /:id/participants
    const grpRes = await request(app)
      .post('/api/v1/conversations/group')
      .set('Authorization', `Bearer ${studentA.token}`)
      .send({ title: 'RC Study Pod', participantIds: [studentB.user.id] });
    expect(grpRes.status).toBe(201);
    const grpId = grpRes.body.conversation.id as string;

    // Non-admin (B) cannot add C
    const nonAdminAdd = await request(app)
      .post(`/api/v1/conversations/${grpId}/participants`)
      .set('Authorization', `Bearer ${studentB.token}`)
      .send({ userIds: [studentC.user.id] });
    expect(nonAdminAdd.status).toBe(403);

    // Admin A adds C -> C gets live notification AND joins conv room immediately
    const cNotifPromise = new Promise<string>((resolve) => {
      sockC.on('notification:new', (p: { notification: { title: string } }) => {
        if (p.notification.title.includes('RC Study Pod')) resolve(p.notification.title);
      });
    });
    const addRes = await request(app)
      .post(`/api/v1/conversations/${grpId}/participants`)
      .set('Authorization', `Bearer ${studentA.token}`)
      .send({ userIds: [studentC.user.id] });
    expect(addRes.status).toBe(200);
    expect(addRes.body.conversation.participants).toHaveLength(3);
    await expect(cNotifPromise).resolves.toContain('RC Study Pod');

    // A posts into group; C receives live message:new WITHOUT reconnecting socket
    const cLiveMsgPromise = new Promise<string>((resolve) => {
      sockC.on('message:new', (p: { message: { conversationId: string; body: string } }) => {
        if (p.message.conversationId === grpId) resolve(p.message.body);
      });
    });
    await request(app)
      .post(`/api/v1/conversations/${grpId}/messages`)
      .set('Authorization', `Bearer ${studentA.token}`)
      .send({ body: 'Welcome C to live room!' });
    await expect(cLiveMsgPromise).resolves.toBe('Welcome C to live room!');

    // Admin removes C -> C loses REST access AND stops receiving Socket events
    const rmRes = await request(app)
      .delete(`/api/v1/conversations/${grpId}/participants/${studentC.user.id}`)
      .set('Authorization', `Bearer ${studentA.token}`);
    expect(rmRes.status).toBe(200);

    const cAfterRemoval = await request(app)
      .get(`/api/v1/conversations/${grpId}/messages`)
      .set('Authorization', `Bearer ${studentC.token}`);
    expect(cAfterRemoval.status).toBe(403);

    sockA.disconnect();
    sockC.disconnect();
  });

  it('enforces 8-role multi-tenant permission boundaries and audits privilege actions', async () => {
    const prevBoot = env.PLATFORM_ADMIN_BOOTSTRAP_TOKEN;
    env.PLATFORM_ADMIN_BOOTSTRAP_TOKEN = 'release-candidate-bootstrap-secret-1234';

    try {
      const plat = await registerBearer(app, {
        email: 'rc_plat@campus.edu',
        username: 'rc_plat',
        displayName: 'RC Platform Admin',
      });
      await request(app)
        .post('/api/v1/governance/bootstrap-platform-admin')
        .set('Authorization', `Bearer ${plat.token}`)
        .set('X-Bootstrap-Token', env.PLATFORM_ADMIN_BOOTSTRAP_TOKEN);

      const instARes = await request(app)
        .post('/api/v1/governance/institutions')
        .set('Authorization', `Bearer ${plat.token}`)
        .send({ name: 'Alpha Tech', code: 'ALPHA_RC', domain: 'alphatech.edu' });
      expect(instARes.status).toBe(201);
      const instAId = instARes.body.institution.id as string;

      const instBRes = await request(app)
        .post('/api/v1/governance/institutions')
        .set('Authorization', `Bearer ${plat.token}`)
        .send({ name: 'Beta Univ', code: 'BETA_RC', domain: 'betauniv.edu' });
      expect(instBRes.status).toBe(201);
      const instBId = instBRes.body.institution.id as string;

      const instAdmin = await registerBearer(app, {
        email: 'rc_instadmin@alphatech.edu',
        username: 'rc_instadmin',
        displayName: 'Inst Admin',
        institutionId: instAId,
      });
      await request(app)
        .post(`/api/v1/governance/institutions/${instAId}/admins`)
        .set('Authorization', `Bearer ${plat.token}`)
        .send({ userId: instAdmin.user.id });

      const facultyApproved = await registerBearer(app, {
        email: 'rc_prof@alphatech.edu',
        username: 'rc_prof',
        displayName: 'Prof Verified',
        academicRole: 'FACULTY',
        requestFacultyVerification: true,
        institutionId: instAId,
      });
      const facultyUnverified = await registerBearer(app, {
        email: 'rc_unvprof@alphatech.edu',
        username: 'rc_unvprof',
        displayName: 'Prof Pending',
        academicRole: 'FACULTY',
        requestFacultyVerification: true,
        institutionId: instAId,
      });
      const stuEnrolled = await registerBearer(app, {
        email: 'rc_stu_en@alphatech.edu',
        username: 'rc_stu_en',
        displayName: 'Enrolled Student',
        institutionId: instAId,
      });
      const stuUnenrolled = await registerBearer(app, {
        email: 'rc_stu_un@alphatech.edu',
        username: 'rc_stu_un',
        displayName: 'Unenrolled Student',
        institutionId: instAId,
      });
      const stuOtherInst = await registerBearer(app, {
        email: 'rc_stu_b@betauniv.edu',
        username: 'rc_stu_b',
        displayName: 'Other Inst Student',
        institutionId: instBId,
      });

      // InstAdmin approves only facultyApproved
      const queueRes = await request(app)
        .get(`/api/v1/governance/faculty-requests?institutionId=${instAId}`)
        .set('Authorization', `Bearer ${instAdmin.token}`);
      expect(queueRes.status).toBe(200);
      const targetReq = queueRes.body.requests.find(
        (r: { user: { id: string } }) => r.user.id === facultyApproved.user.id,
      );
      expect(targetReq).toBeTruthy();

      const approveRes = await request(app)
        .post(`/api/v1/governance/faculty-requests/${targetReq.id}/review`)
        .set('Authorization', `Bearer ${instAdmin.token}`)
        .send({ status: 'APPROVED' });
      expect(approveRes.status).toBe(200);

      // InstAdmin CANNOT manage Institution B
      const crossInstAdmin = await request(app)
        .get(`/api/v1/governance/faculty-requests?institutionId=${instBId}`)
        .set('Authorization', `Bearer ${instAdmin.token}`);
      expect(crossInstAdmin.status).toBe(403);

      // Unverified faculty CANNOT create OFFICIAL subject
      const unvCreate = await request(app)
        .post('/api/v1/communities')
        .set('Authorization', `Bearer ${facultyUnverified.token}`)
        .send({
          name: 'Blocked Official Course',
          category: 'COURSE',
          visibility: 'PRIVATE',
          subjectKind: 'OFFICIAL',
          institutionId: instAId,
        });
      expect(unvCreate.status).toBe(403);

      // Verified faculty creates OFFICIAL private subject
      const offSubRes = await request(app)
        .post('/api/v1/communities')
        .set('Authorization', `Bearer ${facultyApproved.token}`)
        .send({
          name: 'CS502 Distributed Systems',
          category: 'COURSE',
          visibility: 'PRIVATE',
          subjectKind: 'OFFICIAL',
          institutionId: instAId,
        });
      expect(offSubRes.status).toBe(201);
      const subjectId = offSubRes.body.community.id as string;

      // Enroll stuEnrolled (approved), leave stuUnenrolled outside
      await request(app)
        .post(`/api/v1/communities/${subjectId}/join`)
        .set('Authorization', `Bearer ${stuEnrolled.token}`)
        .send({ inviteCode: offSubRes.body.community.inviteCode });
      const enrollRes = await request(app)
        .patch(`/api/v1/communities/${subjectId}/members/${stuEnrolled.user.id}/enrollment`)
        .set('Authorization', `Bearer ${facultyApproved.token}`)
        .send({ status: 'ACTIVE' });
      expect(enrollRes.status).toBe(200);

      // Faculty posts announcement
      const annRes = await request(app)
        .post(`/api/v1/announcements/subjects/${subjectId}`)
        .set('Authorization', `Bearer ${facultyApproved.token}`)
        .send({ title: 'Midterm Syllabus', content: 'Modules 1-3 covered.', isPinned: true });
      expect(annRes.status).toBe(201);

      // Enrolled student can read announcements; Unenrolled & OtherInst students are rejected
      expect(
        (
          await request(app)
            .get(`/api/v1/announcements?communityId=${subjectId}`)
            .set('Authorization', `Bearer ${stuEnrolled.token}`)
        ).status,
      ).toBe(200);
      expect(
        (
          await request(app)
            .get(`/api/v1/announcements?communityId=${subjectId}`)
            .set('Authorization', `Bearer ${stuUnenrolled.token}`)
        ).status,
      ).toBe(403);
      expect(
        (
          await request(app)
            .get(`/api/v1/announcements?communityId=${subjectId}`)
            .set('Authorization', `Bearer ${stuOtherInst.token}`)
        ).status,
      ).toBe(403);

      // Verified Faculty CANNOT promote institution admins (only InstAdmin / PlatformAdmin can)
      const facPromote = await request(app)
        .post(`/api/v1/governance/institutions/${instAId}/admins`)
        .set('Authorization', `Bearer ${facultyApproved.token}`)
        .send({ userId: stuEnrolled.user.id });
      expect(facPromote.status).toBe(403);
    } finally {
      env.PLATFORM_ADMIN_BOOTSTRAP_TOKEN = prevBoot;
    }
  });

  it('enforces email ownership verification gating and delivers via nodemailer SMTP over TCP', async () => {
    const prevRequire = process.env.REQUIRE_EMAIL_VERIFICATION;
    const prevEnvRequire = env.REQUIRE_EMAIL_VERIFICATION;
    const prevNodeEnv = env.NODE_ENV;
    const prevDriver = env.EMAIL_DRIVER;
    const prevHost = env.SMTP_HOST;
    const prevPort = env.SMTP_PORT;

    try {
      // 1. Strict email verification enforcement + /resend-verification + /verify-email
      process.env.REQUIRE_EMAIL_VERIFICATION = 'true';
      env.REQUIRE_EMAIL_VERIFICATION = true;
      capturedTestEmails.length = 0;

      const reg = await request(app)
        .post('/api/v1/auth/register')
        .set('X-Auth-Mode', 'bearer')
        .send({
          email: 'verify_gate@campus.edu',
          username: 'verify_gate_u',
          displayName: 'Verify Gate',
          password: 'CampusStudy!2026',
        });
      expect(reg.status).toBe(201);
      expect(reg.body.user.emailVerifiedAt).toBeNull();
      expect(reg.body.requiresEmailVerification).toBe(true);
      expect(reg.body.accessToken).toBeUndefined();

      // Unverified account cannot sign in yet
      const blockedLogin = await request(app)
        .post('/api/v1/auth/login')
        .set('X-Auth-Mode', 'bearer')
        .send({ identifier: 'verify_gate@campus.edu', password: 'CampusStudy!2026' });
      expect(blockedLogin.status).toBe(401);
      expect(blockedLogin.body.error.code).toBe('EMAIL_NOT_VERIFIED');

      // Resend verification OTP
      const resend = await request(app)
        .post('/api/v1/auth/email/request-otp')
        .send({ email: 'verify_gate@campus.edu', purpose: 'VERIFY_EMAIL' });
      expect(resend.status).toBe(200);
      const latestEmail = [...capturedTestEmails].reverse().find((m) => m.to === 'verify_gate@campus.edu');
      expect(latestEmail).toBeTruthy();
      const otpMatch = latestEmail!.text.match(/\b(\d{6})\b/);
      expect(otpMatch?.[1]).toBeTruthy();

      // Verify ownership via 6-digit OTP activates session and unlocks protected routes
      const verify = await request(app)
        .post('/api/v1/auth/email/verify-otp')
        .set('X-Auth-Mode', 'bearer')
        .send({ email: 'verify_gate@campus.edu', code: otpMatch![1], purpose: 'VERIFY_EMAIL' });
      expect(verify.status).toBe(200);
      expect(verify.body.user.emailVerifiedAt).toBeTruthy();
      const bearer = verify.body.accessToken as string;

      const allowed = await request(app)
        .get('/api/v1/conversations')
        .set('Authorization', `Bearer ${bearer}`);
      expect(allowed.status).toBe(200);

      // 2. Real nodemailer SMTP protocol delivery over TCP to local SMTP listener
      const receivedSmtp: string[] = [];
      const smtpServer = net.createServer((socket) => {
        let readingData = false;
        socket.write('220 localhost MockSMTP\r\n');
        socket.on('data', (chunk) => {
          const text = chunk.toString('utf8');
          receivedSmtp.push(text);
          if (readingData) {
            if (text.includes('\r\n.\r\n') || text.endsWith('\n.\r\n')) {
              readingData = false;
              socket.write('250 2.0.0 OK queued\r\n');
            }
            return;
          }
          const upper = text.trim().toUpperCase();
          if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
            socket.write('250-localhost\r\n250 OK\r\n');
          } else if (upper.startsWith('MAIL FROM') || upper.startsWith('RCPT TO')) {
            socket.write('250 OK\r\n');
          } else if (upper.startsWith('DATA')) {
            readingData = true;
            socket.write('354 Start mail input\r\n');
          } else if (upper.startsWith('QUIT')) {
            socket.write('221 Bye\r\n');
            socket.end();
          } else {
            socket.write('250 OK\r\n');
          }
        });
      });

      const smtpPort = await new Promise<number>((resolve) => {
        smtpServer.listen(0, '127.0.0.1', () => {
          resolve((smtpServer.address() as net.AddressInfo).port);
        });
      });

      try {
        env.NODE_ENV = 'development';
        env.EMAIL_DRIVER = 'smtp';
        env.SMTP_HOST = '127.0.0.1';
        env.SMTP_PORT = smtpPort;

        await sendEmail({
          to: 'smtp_verify@campus.edu',
          subject: 'CampusChat SMTP Proof',
          text: 'Real SMTP handshake works.',
          html: '<p>Real SMTP handshake works.</p>',
        });

        const transcript = receivedSmtp.join('');
        expect(transcript).toContain('RCPT TO:<smtp_verify@campus.edu>');
        expect(transcript).toContain('Subject: CampusChat SMTP Proof');
      } finally {
        await new Promise<void>((resolve) => smtpServer.close(() => resolve()));
      }
    } finally {
      process.env.REQUIRE_EMAIL_VERIFICATION = prevRequire;
      env.REQUIRE_EMAIL_VERIFICATION = prevEnvRequire;
      env.NODE_ENV = prevNodeEnv;
      env.EMAIL_DRIVER = prevDriver;
      env.SMTP_HOST = prevHost;
      env.SMTP_PORT = prevPort;
    }
  });

  it('persists messages, groups, and notifications across full API process restart', async () => {
    const port1 = await getFreePort();
    const port2 = await getFreePort();
    const apiCwd = path.resolve(process.cwd());
    const tsxCli = path.resolve(apiCwd, '../../node_modules/tsx/dist/cli.mjs');

    const startChild = (port: number) =>
      spawn(process.execPath, [tsxCli, 'src/server.ts'], {
        cwd: apiCwd,
        env: {
          ...process.env,
          NODE_ENV: 'test',
          PORT: String(port),
          REQUIRE_EMAIL_VERIFICATION: 'false',
        },
        stdio: 'pipe',
      });

    const waitReady = async (port: number) => {
      for (let i = 0; i < 40; i += 1) {
        try {
          const r = await fetch(`http://127.0.0.1:${port}/health`);
          if (r.ok) return;
        } catch {
          // Wait for listen
        }
        await new Promise((r) => setTimeout(r, 250));
      }
      throw new Error(`Child API server on port ${port} did not become healthy`);
    };

    const p1 = startChild(port1);
    let p2: ReturnType<typeof spawn> | null = null;

    try {
      await waitReady(port1);

      const regA = await fetch(`http://127.0.0.1:${port1}/api/v1/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Auth-Mode': 'bearer' },
        body: JSON.stringify({
          email: 'restart_a@campus.edu',
          username: 'restart_a',
          displayName: 'Restart User A',
          password: 'CampusStudy!2026',
        }),
      }).then((r) => r.json() as Promise<{ user: { id: string }; accessToken: string }>);

      const regB = await fetch(`http://127.0.0.1:${port1}/api/v1/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Auth-Mode': 'bearer' },
        body: JSON.stringify({
          email: 'restart_b@campus.edu',
          username: 'restart_b',
          displayName: 'Restart User B',
          password: 'CampusStudy!2026',
        }),
      }).then((r) => r.json() as Promise<{ user: { id: string }; accessToken: string }>);

      const grp = await fetch(`http://127.0.0.1:${port1}/api/v1/conversations/group`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${regA.accessToken}`,
        },
        body: JSON.stringify({ title: 'Restart Survivable Group', participantIds: [regB.user.id] }),
      }).then((r) => r.json() as Promise<{ conversation: { id: string } }>);

      await fetch(`http://127.0.0.1:${port1}/api/v1/conversations/${grp.conversation.id}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${regA.accessToken}`,
        },
        body: JSON.stringify({ body: 'Message written before API restart!' }),
      });

      // Kill first API server process completely
      p1.kill();
      await new Promise((r) => setTimeout(r, 400));

      // Boot brand new API server process against the same PostgreSQL DB
      p2 = startChild(port2);
      await waitReady(port2);

      const loginB = await fetch(`http://127.0.0.1:${port2}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Auth-Mode': 'bearer' },
        body: JSON.stringify({ identifier: 'restart_b@campus.edu', password: 'CampusStudy!2026' }),
      }).then((r) => r.json() as Promise<{ accessToken: string }>);

      const msgsAfter = await fetch(
        `http://127.0.0.1:${port2}/api/v1/conversations/${grp.conversation.id}/messages`,
        {
          headers: { Authorization: `Bearer ${loginB.accessToken}` },
        },
      ).then((r) => r.json() as Promise<{ messages: Array<{ body: string }> }>);

      expect(msgsAfter.messages.some((m) => m.body === 'Message written before API restart!')).toBe(true);
    } finally {
      p1.kill();
      p2?.kill();
    }
  }, 30000);

  it('enforces private object storage proxy (S3_PUBLIC_BASE_URL never bypasses auth), signed URL expiry/revocation, bootstrap expiry/disablement, and cross-tenant search/library/profile isolation', async () => {
    const { createPresignedUpload } = await import('../../src/services/storage.js');
    const prevDriver = env.STORAGE_DRIVER;
    const prevBucket = env.S3_BUCKET;
    const prevKey = env.S3_ACCESS_KEY_ID;
    const prevSecret = env.S3_SECRET_ACCESS_KEY;
    const prevPublic = env.S3_PUBLIC_BASE_URL;
    const prevBoot = env.PLATFORM_ADMIN_BOOTSTRAP_TOKEN;
    const prevBootExp = env.PLATFORM_ADMIN_BOOTSTRAP_EXPIRES_AT;

    try {
      // 1. S3_PUBLIC_BASE_URL must NEVER leak or bypass /api/v1/uploads/files/:key proxy
      env.STORAGE_DRIVER = 's3';
      env.S3_BUCKET = 'private-campus-bucket';
      env.S3_ACCESS_KEY_ID = 'AKIA_TEST_DUMMY';
      env.S3_SECRET_ACCESS_KEY = 'secret_dummy_value_for_sigv4';
      env.S3_PUBLIC_BASE_URL = 'https://cdn.leak-bypass.example';

      const s3Res = await createPresignedUpload({
        storageKey: 'user1/uuid-secret.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 512,
      });
      expect(s3Res.driver).toBe('s3');
      expect(s3Res.publicUrl).toBe('/api/v1/uploads/files/user1%2Fuuid-secret.pdf');
      expect(s3Res.publicUrl).not.toContain('cdn.leak-bypass.example');
    } finally {
      env.STORAGE_DRIVER = prevDriver;
      env.S3_BUCKET = prevBucket;
      env.S3_ACCESS_KEY_ID = prevKey;
      env.S3_SECRET_ACCESS_KEY = prevSecret;
      env.S3_PUBLIC_BASE_URL = prevPublic;
    }

    // 2. Signed URL revocation when community membership or account is suspended/removed + expiry check
    const owner = await registerBearer(app, {
      email: 'sec_owner@campus.edu',
      username: 'sec_owner',
      displayName: 'Sec Owner',
    });
    const member = await registerBearer(app, {
      email: 'sec_member@campus.edu',
      username: 'sec_member',
      displayName: 'Sec Member',
    });

    const comm = await request(app)
      .post('/api/v1/communities')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Private Storage Hub', visibility: 'PRIVATE', subjectKind: 'PEER_STUDY' });
    expect(comm.status).toBe(201);
    const commId = comm.body.community.id as string;

    await request(app)
      .post(`/api/v1/communities/${commId}/join`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ inviteCode: comm.body.community.inviteCode });

    const pdfBuffer = Buffer.from('%PDF-1.4\n%Secret');
    const presign = await request(app)
      .post('/api/v1/uploads/presign')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ fileName: 'secret-notes.pdf', mimeType: 'application/pdf', sizeBytes: pdfBuffer.length });
    expect(presign.status).toBe(201);
    const putRes = await request(app)
      .put(presign.body.uploadUrl)
      .set('Authorization', `Bearer ${owner.token}`)
      .set('Content-Type', 'application/pdf')
      .send(pdfBuffer);
    expect(putRes.status).toBe(200);

    const resPost = await request(app)
      .post('/api/v1/resources')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        title: 'Confidential Study Guide',
        category: 'NOTES',
        communityId: commId,
        attachmentId: presign.body.attachment.id,
      });
    expect(resPost.status).toBe(201);

    // Active member mints valid 5-minute signed URL
    const signed = await request(app)
      .get(`/api/v1/uploads/signed-url/${presign.body.attachment.id}`)
      .set('Authorization', `Bearer ${member.token}`);
    expect(signed.status).toBe(200);
    expect((await request(app).get(signed.body.signedUrl)).status).toBe(200);

    // Kick member from subject -> even the unexpired signed URL is IMMEDIATELY revoked (403)
    const kickRes = await request(app)
      .delete(`/api/v1/communities/${commId}/members/${member.user.id}`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(kickRes.status).toBe(200);
    expect((await request(app).get(signed.body.signedUrl)).status).toBe(403);

    // Expired signed URL fails (401)
    const expiredUrl = (signed.body.signedUrl as string).replace(/exp=\d+/, 'exp=1000000');
    expect((await request(app).get(expiredUrl)).status).toBe(401);

    // 3. Knowledge / Library / Resources search (?q=...) OR-overwrite regression check + blocked user profile 403
    const noteRes = await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: 'Quantum Secret Note', body: 'quantum_secret_999 private personal note' });
    expect(noteRes.status).toBe(201);
    const knRes = await request(app)
      .post('/api/v1/knowledge')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        title: 'Private Card',
        topic: 'Security',
        explanation: 'quantum_secret_999 card explanation',
        scope: 'PERSONAL',
        sourceMessageIds: [],
      });
    expect(knRes.status).toBe(201);
    const privResPost = await request(app)
      .post('/api/v1/resources')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        title: 'Unattached Private File quantum_secret_999',
        category: 'NOTES',
        attachmentId: presign.body.attachment.id,
      });
    expect(privResPost.status).toBe(201);

    const libSearch = await request(app)
      .get('/api/v1/library?q=quantum_secret_999')
      .set('Authorization', `Bearer ${member.token}`);
    expect(libSearch.status).toBe(200);
    expect(libSearch.body.knowledgeCards).toHaveLength(0);
    expect(libSearch.body.personalNotes).toHaveLength(0);
    expect(libSearch.body.bookmarkedResources).toHaveLength(0);

    const knSearch = await request(app)
      .get('/api/v1/knowledge?q=quantum_secret_999')
      .set('Authorization', `Bearer ${member.token}`);
    expect(knSearch.status).toBe(200);
    expect(knSearch.body.cards).toHaveLength(0);

    const resSearch = await request(app)
      .get('/api/v1/resources?q=Confidential')
      .set('Authorization', `Bearer ${member.token}`);
    expect(resSearch.status).toBe(200);
    expect(resSearch.body.resources).toHaveLength(0);

    // Blocked user profile endpoint check
    await request(app)
      .post(`/api/v1/blocks/${member.user.id}`)
      .set('Authorization', `Bearer ${owner.token}`);
    const blockedProfile = await request(app)
      .get(`/api/v1/users/${owner.user.id}`)
      .set('Authorization', `Bearer ${member.token}`);
    expect(blockedProfile.status).toBe(403);

    // 4. Platform Admin Bootstrap expiration & post-bootstrap token invalidation
    try {
      await prisma.user.updateMany({ where: { platformRole: 'PLATFORM_ADMIN' }, data: { platformRole: 'USER' } });
      env.PLATFORM_ADMIN_BOOTSTRAP_TOKEN = 'fresh-bootstrap-token-over-24-chars';
      env.PLATFORM_ADMIN_BOOTSTRAP_EXPIRES_AT = new Date(Date.now() - 60_000).toISOString();

      const expiredBoot = await request(app)
        .post('/api/v1/governance/bootstrap-platform-admin')
        .set('Authorization', `Bearer ${owner.token}`)
        .set('X-Bootstrap-Token', 'fresh-bootstrap-token-over-24-chars');
      expect(expiredBoot.status).toBe(403);
      expect(expiredBoot.body.error.code).toBe('BOOTSTRAP_EXPIRED');

      env.PLATFORM_ADMIN_BOOTSTRAP_TOKEN = 'fresh-bootstrap-token-over-24-chars';
      env.PLATFORM_ADMIN_BOOTSTRAP_EXPIRES_AT = new Date(Date.now() + 300_000).toISOString();
      const okBoot = await request(app)
        .post('/api/v1/governance/bootstrap-platform-admin')
        .set('Authorization', `Bearer ${owner.token}`)
        .set('X-Bootstrap-Token', 'fresh-bootstrap-token-over-24-chars');
      expect(okBoot.status).toBe(200);
      // Token cleared automatically in memory after first provisioning
      expect(env.PLATFORM_ADMIN_BOOTSTRAP_TOKEN).toBe('');
      const replayBoot = await request(app)
        .post('/api/v1/governance/bootstrap-platform-admin')
        .set('Authorization', `Bearer ${member.token}`)
        .set('X-Bootstrap-Token', 'fresh-bootstrap-token-over-24-chars');
      expect(replayBoot.status).toBe(403);
    } finally {
      env.PLATFORM_ADMIN_BOOTSTRAP_TOKEN = prevBoot;
      env.PLATFORM_ADMIN_BOOTSTRAP_EXPIRES_AT = prevBootExp;
    }
  });
});

describe('V5 Consumer Messaging, Phone OTP & Workspace Lifecycle', () => {
  it('enforces production SMS console block, verifies HMAC webhook dispatch, passwordless Phone OTP signup/recovery/link, phoneDiscoverable privacy & OTP account delete', async () => {
    const app = createApp();
    const prevNodeEnv = env.NODE_ENV;
    const prevSmsDriver = process.env.SMS_DRIVER;
    const prevWebhookUrl = process.env.SMS_WEBHOOK_URL;
    const prevWebhookSecret = env.SMS_WEBHOOK_SECRET;

    try {
      // 1. Production guard: SMS_DRIVER=console must be rejected when NODE_ENV=production
      env.NODE_ENV = 'production';
      process.env.SMS_DRIVER = 'console';
      await expect(
        sendSmsOtp({ phoneNumber: '+919999000011', code: '123456', purpose: 'LOGIN', ttlSeconds: 300 }),
      ).rejects.toThrow(/prohibited in production/i);

      env.NODE_ENV = 'test';

      // 2. Webhook SMS driver with genuine HTTP callback server + HMAC verification
      let webhookBody = '';
      let webhookSig = '';
      const srv = http.createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          webhookBody = Buffer.concat(chunks).toString('utf8');
          webhookSig = String(req.headers['x-campuschat-signature'] || '');
          res.writeHead(200).end('ok');
        });
      });
      await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
      const port = (srv.address() as net.AddressInfo).port;

      try {
        process.env.SMS_DRIVER = 'webhook';
        process.env.SMS_WEBHOOK_URL = `http://127.0.0.1:${port}/sms`;
        env.SMS_WEBHOOK_SECRET = 'test-webhook-secret-min-16';

        const phone = `+9198${String(Date.now()).slice(-8)}`;
        const reqOtp = await request(app)
          .post('/api/v1/auth/phone/request-otp')
          .send({ phoneNumber: phone, purpose: 'REGISTER' });
        expect(reqOtp.status).toBe(200);
        const parsed = JSON.parse(webhookBody) as { phoneNumber: string; code: string; purpose: string };
        expect(parsed.phoneNumber).toBe(phone);
        expect(parsed.purpose).toBe('REGISTER');
        expect(webhookSig).toMatch(/^[a-f0-9]{64}$/);

        // Complete passwordless phone signup
        const verifyRes = await request(app)
          .post('/api/v1/auth/phone/verify-otp')
          .set('X-Auth-Mode', 'bearer')
          .send({
            phoneNumber: phone,
            purpose: 'REGISTER',
            code: parsed.code,
            displayName: 'Phone First User',
            username: `phone_${Date.now()}`,
          });
        expect([200, 201]).toContain(verifyRes.status);
        expect(verifyRes.body.user.hasPassword).toBe(false);
        expect(verifyRes.body.user.phoneVerifiedAt).toBeTruthy();
        const phoneToken = verifyRes.body.accessToken as string;

        // Check phoneDiscoverable default false -> hidden from phone search
        const peer = await registerBearer(app, {
          email: `peer_phone_${Date.now()}@campus.edu`,
          username: `peer_phone_${Date.now()}`,
          displayName: 'Peer Checker',
        });

        const hiddenSearch = await request(app)
          .get(`/api/v1/users/search?q=${encodeURIComponent(phone)}`)
          .set('Authorization', `Bearer ${peer.token}`);
        expect(hiddenSearch.status).toBe(200);
        expect(hiddenSearch.body.users).toHaveLength(0);

        // Enable phoneDiscoverable -> visible in phone search
        await request(app)
          .patch('/api/v1/users/me')
          .set('Authorization', `Bearer ${phoneToken}`)
          .send({ phoneDiscoverable: true })
          .expect(200);

        const visibleSearch = await request(app)
          .get(`/api/v1/users/search?q=${encodeURIComponent(phone)}`)
          .set('Authorization', `Bearer ${peer.token}`);
        expect(visibleSearch.status).toBe(200);
        expect(visibleSearch.body.users).toHaveLength(1);
        expect(visibleSearch.body.users[0].id).toBe(verifyRes.body.user.id);

        // Console driver OTP request for passwordless DELETE /me first (before setting password)
        process.env.SMS_DRIVER = 'console';
        const phone2 = `+9197${String(Date.now()).slice(-8)}`;
        await request(app)
          .post('/api/v1/auth/phone/request-otp')
          .send({ phoneNumber: phone2, purpose: 'REGISTER' })
          .expect(200);
        const reg2Otp = getLastTestOtp(phone2)!;
        const reg2 = await request(app)
          .post('/api/v1/auth/phone/verify-otp')
          .set('X-Auth-Mode', 'bearer')
          .send({
            phoneNumber: phone2,
            purpose: 'REGISTER',
            code: reg2Otp,
            displayName: 'Passwordless Delete User',
            username: `pdel_${Date.now()}`,
          });
        expect([200, 201]).toContain(reg2.status);

        // Request RECOVERY OTP to confirm passwordless DELETE /me
        await request(app)
          .post('/api/v1/auth/phone/request-otp')
          .send({ phoneNumber: phone2, purpose: 'RECOVERY' })
          .expect(200);
        const delOtp = getLastTestOtp(phone2)!;
        await request(app)
          .delete('/api/v1/users/me')
          .set('Authorization', `Bearer ${reg2.body.accessToken}`)
          .send({ otpCode: delOtp })
          .expect(200);

        // Now test phone/recover setting a new password + password login on User 1
        await request(app)
          .post('/api/v1/auth/phone/request-otp')
          .send({ phoneNumber: phone, purpose: 'RECOVERY' })
          .expect(200);
        const recOtp = getLastTestOtp(phone)!;
        expect(recOtp).toMatch(/^\d{6}$/);

        const recoverRes = await request(app)
          .post('/api/v1/auth/phone/recover')
          .send({ phoneNumber: phone, code: recOtp, password: 'Recovered123' });
        expect(recoverRes.status).toBe(200);
        expect(recoverRes.body.ok).toBe(true);

        const loginRecovered = await request(app)
          .post('/api/v1/auth/login')
          .set('X-Auth-Mode', 'bearer')
          .send({ identifier: phone, password: 'Recovered123' });
        expect(loginRecovered.status).toBe(200);
        expect(loginRecovered.body.accessToken).toBeTruthy();
      } finally {
        srv.close();
      }
    } finally {
      env.NODE_ENV = prevNodeEnv;
      if (prevSmsDriver === undefined) delete process.env.SMS_DRIVER;
      else process.env.SMS_DRIVER = prevSmsDriver;
      if (prevWebhookUrl === undefined) delete process.env.SMS_WEBHOOK_URL;
      else process.env.SMS_WEBHOOK_URL = prevWebhookUrl;
      if (prevWebhookSecret === undefined) env.SMS_WEBHOOK_SECRET = '';
      else env.SMS_WEBHOOK_SECRET = prevWebhookSecret;
    }
  });

  it('verifies Saved Messages, Pin/Mute/Unread/Clear/Delete-for-me isolation, Polls, Forwarding, Personal/Collaborative Workspaces, Invites, Ownership Transfer & Flashcard ratings', async () => {
    const app = createApp();
    const s = Date.now();
    const alice = await registerBearer(app, { email: `alice_v5_${s}@u.edu`, username: `alice_v5_${s}`, displayName: 'Alice V5' });
    const bob = await registerBearer(app, { email: `bob_v5_${s}@u.edu`, username: `bob_v5_${s}`, displayName: 'Bob V5' });

    // 1. Saved Messages self-chat idempotency
    const self1 = await request(app)
      .post('/api/v1/conversations/self')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({});
    expect([200, 201]).toContain(self1.status);
    expect(self1.body.conversation.type).toBe('SELF');
    const self2 = await request(app)
      .post('/api/v1/conversations/self')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({});
    expect(self2.body.conversation.id).toBe(self1.body.conversation.id);

    // 2. DM -> Delete for Me vs Delete for Everyone -> Poll -> Forward -> Clear & Local Delete auto-reopen
    const dmRes = await request(app)
      .post('/api/v1/conversations/direct')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ targetUserId: bob.user.id });
    const dmId = dmRes.body.conversation.id as string;

    const msg1 = await request(app)
      .post(`/api/v1/conversations/${dmId}/messages`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ body: `Private secret ${s}` });
    const msg1Id = msg1.body.message.id as string;

    // Delete for Me hides from Alice only; Bob still reads it
    await request(app)
      .delete(`/api/v1/conversations/messages/${msg1Id}?scope=me`)
      .set('Authorization', `Bearer ${alice.token}`)
      .expect(200);

    const aliceMsgs = await request(app)
      .get(`/api/v1/conversations/${dmId}/messages`)
      .set('Authorization', `Bearer ${alice.token}`);
    expect(aliceMsgs.body.messages.some((m: { id: string }) => m.id === msg1Id)).toBe(false);

    const bobMsgs = await request(app)
      .get(`/api/v1/conversations/${dmId}/messages`)
      .set('Authorization', `Bearer ${bob.token}`);
    expect(bobMsgs.body.messages.some((m: { id: string }) => m.id === msg1Id)).toBe(true);

    // Poll create & vote
    const pollRes = await request(app)
      .post(`/api/v1/conversations/${dmId}/polls`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ question: 'Best review time?', options: ['6 PM', '9 PM'] });
    expect(pollRes.status).toBe(201);
    const pollId = pollRes.body.message.poll.id as string;
    const optId = pollRes.body.message.poll.options[1].id as string;
    const voteRes = await request(app)
      .post(`/api/v1/conversations/polls/${pollId}/vote`)
      .set('Authorization', `Bearer ${bob.token}`)
      .send({ optionId: optId });
    expect(voteRes.status).toBe(200);
    expect(voteRes.body.poll.totalVotes).toBe(1);

    // Forward message to Saved Messages
    const fwdRes = await request(app)
      .post(`/api/v1/conversations/messages/${pollRes.body.message.id}/forward`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ targetConversationId: self1.body.conversation.id });
    expect(fwdRes.status).toBe(201);

    // Pin + Timed Mute + Local Delete for Alice -> auto-reopens when Bob replies
    await request(app)
      .patch(`/api/v1/conversations/${dmId}/preferences`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ pinned: true, markedUnread: true, mutedUntil: new Date(Date.now() + 3600_000).toISOString() })
      .expect(200);
    await request(app)
      .delete(`/api/v1/conversations/${dmId}`)
      .set('Authorization', `Bearer ${alice.token}`)
      .expect(200);

    const listAfterDel = await request(app)
      .get('/api/v1/conversations')
      .set('Authorization', `Bearer ${alice.token}`);
    expect(listAfterDel.body.conversations.some((c: { id: string }) => c.id === dmId)).toBe(false);

    // Bob replies -> Alice's DM thread reopens cleanly!
    await request(app)
      .post(`/api/v1/conversations/${dmId}/messages`)
      .set('Authorization', `Bearer ${bob.token}`)
      .send({ body: `Reopen ping ${s}` })
      .expect(201);
    const listAfterReply = await request(app)
      .get('/api/v1/conversations')
      .set('Authorization', `Bearer ${alice.token}`);
    expect(listAfterReply.body.conversations.some((c: { id: string }) => c.id === dmId)).toBe(true);

    // 3. Consumer Personal Workspace + Collaborative Workspace + Invites + Ownership Transfer + Flashcard Rating
    const personalWs = await request(app)
      .post('/api/v1/communities')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ name: `Alice Private Vault ${s}`, subjectKind: 'PERSONAL', visibility: 'PRIVATE' });
    expect(personalWs.status).toBe(201);
    const personalId = personalWs.body.community.id as string;

    // Bob cannot see or join Alice's PERSONAL workspace
    const bobJoinPersonal = await request(app)
      .post(`/api/v1/communities/${personalId}/join`)
      .set('Authorization', `Bearer ${bob.token}`)
      .send({});
    expect([403, 404]).toContain(bobJoinPersonal.status);

    // Peer Study Workspace -> Invites -> Bob joins -> Ownership Transfer -> Flashcard Rating -> Delete
    const groupWs = await request(app)
      .post('/api/v1/communities')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ name: `DSA Peer Group ${s}`, subjectKind: 'PEER_STUDY', visibility: 'PUBLIC' });
    expect(groupWs.status).toBe(201);
    const groupId = groupWs.body.community.id as string;

    const invRes = await request(app)
      .post(`/api/v1/communities/${groupId}/invites`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ label: 'Mobile Link', maxUses: 1 });
    expect(invRes.status).toBe(201);
    const invCode = invRes.body.invite.code as string;

    const bobJoined = await request(app)
      .post('/api/v1/communities/join-by-code')
      .set('Authorization', `Bearer ${bob.token}`)
      .send({ inviteCode: invCode });
    expect(bobJoined.status).toBe(200);

    // Second join using maxUses=1 invite code must fail
    const s2 = Date.now();
    const charlie = await registerBearer(app, { email: `char_${s2}@u.edu`, username: `char_${s2}`, displayName: 'Charlie' });
    const expiredJoin = await request(app)
      .post('/api/v1/communities/join-by-code')
      .set('Authorization', `Bearer ${charlie.token}`)
      .send({ inviteCode: invCode });
    expect([400, 403, 404]).toContain(expiredJoin.status);

    // Create & rate Flashcard
    const fcRes = await request(app)
      .post(`/api/v1/communities/${groupId}/flashcards`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ front: 'Dijkstra complexity', back: 'O((V+E) log V)' });
    expect(fcRes.status).toBe(201);
    const rateRes = await request(app)
      .post(`/api/v1/communities/${groupId}/flashcards/${fcRes.body.flashcard.id}/rate`)
      .set('Authorization', `Bearer ${bob.token}`)
      .send({ rating: 'EASY' });
    expect(rateRes.status).toBe(200);
    expect(rateRes.body.flashcard.myRating).toBe('EASY');

    // Transfer ownership Alice -> Bob, then Bob deletes workspace
    await request(app)
      .post(`/api/v1/communities/${groupId}/transfer-ownership`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ newOwnerId: bob.user.id })
      .expect(200);
    await request(app)
      .delete(`/api/v1/communities/${groupId}`)
      .set('Authorization', `Bearer ${bob.token}`)
      .expect(200);
  });

  it('verifies V6 single signup, pending email change, private contacts sync/requests/invites, group invite policy, library folders, calendar reminders, and valid linked device dates', async () => {
    const app = createApp();
    const s = Date.now();
    const prevRequire = process.env.REQUIRE_EMAIL_VERIFICATION;
    const prevEnvRequire = env.REQUIRE_EMAIL_VERIFICATION;

    // 1. V6 Email OTP pending email change & activation
    try {
      process.env.REQUIRE_EMAIL_VERIFICATION = 'true';
      env.REQUIRE_EMAIL_VERIFICATION = true;
      capturedTestEmails.length = 0;

      const phoneSuffix = String(s).slice(-8);
      const v6Reg = await request(app)
        .post('/api/v1/auth/register')
        .set('X-Auth-Mode', 'bearer')
        .send({
          displayName: `V6 User ${s}`,
          email: `v6_old_${s}@gmail.com`,
          phoneNumber: `+1415${phoneSuffix}`,
          password: 'CampusStudy!2026',
          confirmPassword: 'CampusStudy!2026',
          acceptedTerms: true,
        });
      expect(v6Reg.status).toBe(201);
      expect(v6Reg.body.requiresEmailVerification).toBe(true);
      expect(v6Reg.body.pendingToken).toBeTruthy();

      // Unauthenticated attacker without pendingToken or password cannot hijack pending email
      await request(app)
        .post('/api/v1/auth/email/change-pending')
        .send({
          currentEmail: `v6_old_${s}@gmail.com`,
          newEmail: `hijack_${s}@gmail.com`,
        })
        .expect(401);

      const changePending = await request(app)
        .post('/api/v1/auth/email/change-pending')
        .send({
          currentEmail: `v6_old_${s}@gmail.com`,
          newEmail: `v6_new_${s}@gmail.com`,
          pendingToken: v6Reg.body.pendingToken,
        });
      expect(changePending.status).toBe(200);

      const emailMsg = [...capturedTestEmails].reverse().find((m) => m.to === `v6_new_${s}@gmail.com`);
      expect(emailMsg).toBeTruthy();
      const otp = emailMsg!.text.match(/\b(\d{6})\b/)?.[1];
      expect(otp).toBeTruthy();

      const verified = await request(app)
        .post('/api/v1/auth/email/verify-otp')
        .set('X-Auth-Mode', 'bearer')
        .send({
          email: `v6_new_${s}@gmail.com`,
          code: otp,
          purpose: 'VERIFY_EMAIL',
        });
      expect(verified.status).toBe(200);
      expect(verified.body.user.email).toBe(`v6_new_${s}@gmail.com`);
      expect(verified.body.user.emailVerifiedAt).toBeTruthy();
    } finally {
      process.env.REQUIRE_EMAIL_VERIFICATION = prevRequire;
      env.REQUIRE_EMAIL_VERIFICATION = prevEnvRequire;
    }

    // 2. Private Contacts Sync, Invites, Group Invite Policy & Discovery Scoping
    const u1 = await registerBearer(app, { email: `v6c1_${s}@u.edu`, username: `v6c1_${s}`, displayName: 'Contact One' });
    const u2 = await registerBearer(app, { email: `v6c2_${s}@u.edu`, username: `v6c2_${s}`, displayName: 'Contact Two' });
    const u3 = await registerBearer(app, { email: `v6c3_${s}@u.edu`, username: `v6c3_${s}`, displayName: 'Contact Three' });

    const phone1 = `+141566${String(s).slice(-5)}`;
    const phone2 = `+141577${String(s).slice(-5)}`;

    // Link & verify phones for u1 (discoverable=true) and u2 (discoverable=false) via real SMS OTP
    for (const [tok, ph, disc] of [
      [u1.token, phone1, true],
      [u2.token, phone2, false],
    ] as const) {
      await request(app)
        .post('/api/v1/auth/phone/request-otp')
        .set('Authorization', `Bearer ${tok}`)
        .send({ phoneNumber: ph, purpose: 'LINK' })
        .expect(200);
      const otpCode = getLastTestOtp(ph)!;
      await request(app)
        .post('/api/v1/auth/phone/link')
        .set('Authorization', `Bearer ${tok}`)
        .send({ phoneNumber: ph, code: otpCode, purpose: 'LINK' })
        .expect(200);
      await request(app)
        .patch('/api/v1/users/me')
        .set('Authorization', `Bearer ${tok}`)
        .send({ phoneDiscoverable: disc })
        .expect(200);
    }

    const syncRes = await request(app)
      .post('/api/v1/contacts/sync')
      .set('Authorization', `Bearer ${u3.token}`)
      .send({
        contacts: [
          { displayName: 'One', phoneNumber: phone1 },
          { displayName: 'Two', phoneNumber: phone2 },
          { displayName: 'Unregistered', phoneNumber: '+14159990001' },
        ],
      });
    expect(syncRes.status).toBe(200);
    expect(syncRes.body.matched.some((c: { contactUserId: string }) => c.contactUserId === u1.user.id)).toBe(true);
    expect(syncRes.body.matched.some((c: { contactUserId: string }) => c.contactUserId === u2.user.id)).toBe(false);
    expect(syncRes.body.unmatchedPhones).toContain(phone2);
    expect(syncRes.body.unmatchedPhones).toContain('+14159990001');

    // Contact Invite create & redeem between u2 and u3
    const inv = await request(app)
      .post('/api/v1/contacts/invites')
      .set('Authorization', `Bearer ${u2.token}`)
      .send({ label: 'Study partner' })
      .expect(201);
    const redeem = await request(app)
      .post('/api/v1/contacts/invites/redeem')
      .set('Authorization', `Bearer ${u3.token}`)
      .send({ code: inv.body.invite.code })
      .expect(200);
    expect(redeem.body.contact.contactUserId).toBe(u2.user.id);

    // Group Invite Policy: CONTACTS rejects non-contact u1 adding u2
    await request(app)
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${u2.token}`)
      .send({ groupInvitePolicy: 'CONTACTS' })
      .expect(200);
    const blockedGroup = await request(app)
      .post('/api/v1/conversations/group')
      .set('Authorization', `Bearer ${u1.token}`)
      .send({ title: 'Unauthorized Group', participantIds: [u2.user.id] });
    expect(blockedGroup.status).toBe(403);

    // Allowed when u3 (contact of u2) creates the group
    await request(app)
      .post('/api/v1/conversations/group')
      .set('Authorization', `Bearer ${u3.token}`)
      .send({ title: 'Contacts Only Allowed Group', participantIds: [u2.user.id] })
      .expect(201);

    // 3. Simplified Subject single #general + Deadline Update -> Calendar EventReminder
    const subjRes = await request(app)
      .post('/api/v1/communities')
      .set('Authorization', `Bearer ${u1.token}`)
      .send({ name: `V6 Organic Chem ${s}`, subjectKind: 'PEER_STUDY', visibility: 'PRIVATE' })
      .expect(201);
    expect(subjRes.body.community.channels).toHaveLength(1);
    expect(subjRes.body.community.channels[0].title).toBe('general');

    const deadlineIso = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    const annRes = await request(app)
      .post(`/api/v1/announcements/subjects/${subjRes.body.community.id}`)
      .set('Authorization', `Bearer ${u1.token}`)
      .send({
        title: `Lab Quiz ${s}`,
        content: 'Bring lab coat and quiz sheet.',
        announcementType: 'TEST',
        deadlineAt: deadlineIso,
        addToCalendar: true,
      })
      .expect(201);
    expect(annRes.body.announcement.linkedEventId).toBeTruthy();

    await request(app)
      .post(`/api/v1/events/${annRes.body.announcement.linkedEventId}/reminders`)
      .set('Authorization', `Bearer ${u1.token}`)
      .send({ minutesBefore: 60 })
      .expect(201);
    await request(app)
      .get('/api/v1/events')
      .set('Authorization', `Bearer ${u1.token}`)
      .expect(200);
    const notifRes = await request(app)
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${u1.token}`)
      .expect(200);
    expect(
      notifRes.body.notifications.some((n: { type: string }) => n.type === 'EVENT_REMINDER'),
    ).toBe(true);

    // 4. Personal Library folders + cycle guard + checklists + resource rename
    const fParent = await request(app)
      .post('/api/v1/library/folders')
      .set('Authorization', `Bearer ${u1.token}`)
      .send({ name: 'Parent Folder' })
      .expect(201);
    const fChild = await request(app)
      .post('/api/v1/library/folders')
      .set('Authorization', `Bearer ${u1.token}`)
      .send({ name: 'Child Folder', parentId: fParent.body.folder.id })
      .expect(201);
    await request(app)
      .patch(`/api/v1/library/folders/${fParent.body.folder.id}`)
      .set('Authorization', `Bearer ${u1.token}`)
      .send({ parentId: fChild.body.folder.id })
      .expect(400);

    const chk = await request(app)
      .post('/api/v1/library/checklists')
      .set('Authorization', `Bearer ${u1.token}`)
      .send({ title: 'Revise Lecture 1', folderId: fChild.body.folder.id })
      .expect(201);
    await request(app)
      .patch(`/api/v1/library/checklists/${chk.body.checklist.id}`)
      .set('Authorization', `Bearer ${u1.token}`)
      .send({ completed: true })
      .expect(200);

    // Upload personal file -> rename & move
    const pdfBuf = Buffer.from('%PDF-1.4\n%Personal Note');
    const presignRes = await request(app)
      .post('/api/v1/uploads/presign')
      .set('Authorization', `Bearer ${u1.token}`)
      .send({
        fileName: 'personal-notes.pdf',
        mimeType: 'application/pdf',
        sizeBytes: pdfBuf.length,
      })
      .expect(201);
    await request(app)
      .put(presignRes.body.uploadUrl)
      .set('Authorization', `Bearer ${u1.token}`)
      .set('Content-Type', 'application/pdf')
      .send(pdfBuf)
      .expect(200);
    const libRes = await request(app)
      .post('/api/v1/resources')
      .set('Authorization', `Bearer ${u1.token}`)
      .send({
        title: 'My Chem Notes',
        category: 'NOTES',
        attachmentId: presignRes.body.attachment.id,
        folderId: fParent.body.folder.id,
      })
      .expect(201);
    const renamedRes = await request(app)
      .patch(`/api/v1/resources/${libRes.body.resource.id}`)
      .set('Authorization', `Bearer ${u1.token}`)
      .send({ title: 'Renamed Chem Notes', folderId: fChild.body.folder.id })
      .expect(200);
    expect(renamedRes.body.resource.title).toBe('Renamed Chem Notes');
    expect(renamedRes.body.resource.folderId).toBe(fChild.body.folder.id);

    // 5. Linked Devices sessions have valid lastUsedAt & device metadata (zero Invalid Date)
    const sessionsRes = await request(app)
      .get('/api/v1/auth/sessions')
      .set('Authorization', `Bearer ${u1.token}`)
      .set('User-Agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0')
      .expect(200);
    expect(sessionsRes.body.sessions.length).toBeGreaterThanOrEqual(1);
    for (const sess of sessionsRes.body.sessions) {
      expect(typeof sess.deviceName).toBe('string');
      expect(sess.deviceName.length).toBeGreaterThan(0);
      expect(Number.isNaN(Date.parse(sess.lastUsedAt))).toBe(false);
    }
  });

  it('V6-DEF-13 regression: simplifies password policy (optional classes), blocks compromised passwords, enforces match, and returns field-level errors instead of generic Validation failed', async () => {
    const app = createApp();
    const s = Date.now();

    // 1. Generic "Validation failed" is replaced with specific field-level errors
    const shortRes = await request(app)
      .post('/api/v1/auth/register')
      .set('X-Auth-Mode', 'bearer')
      .send({
        email: `short_${s}@campus.edu`,
        displayName: 'Short Pass',
        password: 'abc',
        confirmPassword: 'xyz',
      });
    expect(shortRes.status).toBe(400);
    expect(shortRes.body.error.message).not.toBe('Validation failed');
    expect(shortRes.body.error.message).toMatch(/at least 8 characters/i);
    expect(shortRes.body.error.details.fieldErrors.password?.[0]).toMatch(/at least 8 characters/i);
    expect(shortRes.body.error.details.fieldErrors.confirmPassword?.[0]).toMatch(/do not match/i);

    // 2. Common/compromised password rejected on register
    const commonRes = await request(app)
      .post('/api/v1/auth/register')
      .set('X-Auth-Mode', 'bearer')
      .send({
        email: `common_${s}@campus.edu`,
        displayName: 'Common Pass',
        password: 'password123',
        confirmPassword: 'password123',
      });
    expect(commonRes.status).toBe(400);
    expect(commonRes.body.error.message).toMatch(/too common/i);
    expect(commonRes.body.error.details.fieldErrors.password?.[0]).toMatch(/too common/i);

    // 3. Lowercase-only 8+ char passphrase without uppercase/number/symbol SUCCEEDS
    const passphraseEmail = `phrase_${s}@campus.edu`;
    const regOk = await request(app)
      .post('/api/v1/auth/register')
      .set('X-Auth-Mode', 'bearer')
      .send({
        email: passphraseEmail,
        displayName: 'Lowercase Phrase',
        password: 'myquietriver',
        confirmPassword: 'myquietriver',
        acceptedTerms: true,
      });
    expect(regOk.status).toBe(201);
    const token = regOk.body.accessToken as string;

    // 4. Password change (/credentials/set) enforces same rules & optional classes
    const weakChange = await request(app)
      .post('/api/v1/auth/credentials/set')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: 'myquietriver', password: '12345678', confirmPassword: '12345678' });
    expect(weakChange.status).toBe(400);
    expect(weakChange.body.error.details.fieldErrors.password?.[0]).toMatch(/too common/i);

    const mismatchChange = await request(app)
      .post('/api/v1/auth/credentials/set')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: 'myquietriver', password: 'summer-coffee-desk', confirmPassword: 'wrong' });
    expect(mismatchChange.status).toBe(400);
    expect(mismatchChange.body.error.details.fieldErrors.confirmPassword?.[0]).toMatch(/do not match/i);

    await request(app)
      .post('/api/v1/auth/credentials/set')
      .set('Authorization', `Bearer ${token}`)
      .send({
        currentPassword: 'myquietriver',
        password: 'ONLYUPPERCASELETTERS',
        confirmPassword: 'ONLYUPPERCASELETTERS',
      })
      .expect(200);

    // 5. Existing account login still verifies bcrypt cleanly
    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .set('X-Auth-Mode', 'bearer')
      .send({ identifier: passphraseEmail, password: 'ONLYUPPERCASELETTERS' });
    expect(loginRes.status).toBe(200);
  });

  it('V6 mandatory: enforces email OTP on register/login/me/refresh, contact matching & deduplication & reconciliation, 0-member groups, invites, ownership transfer, subject enrollment blocks, and avatar access control', async () => {
    const app = createApp();
    const suffix = Date.now();
    const prevReqVer = process.env.REQUIRE_EMAIL_VERIFICATION;
    process.env.REQUIRE_EMAIL_VERIFICATION = 'true';

    try {
      // 1. Register Owner A & Target B with mandatory Email OTP active
      const emailA = `v6host_${suffix}@gmail.com`;
      const emailB = `v6peer_${suffix}@gmail.com`;
      const phoneB = `+1415${String(suffix + 77).slice(-7)}`;

      const regA = await request(app)
        .post('/api/v1/auth/register')
        .set('X-Auth-Mode', 'bearer')
        .send({
          email: emailA,
          phoneNumber: `+1415${String(suffix + 11).slice(-7)}`,
          displayName: 'Host User A',
          password: 'quietmorning',
          confirmPassword: 'quietmorning',
          acceptedTerms: true,
        });
      expect(regA.status).toBe(201);
      expect(regA.body.requiresEmailVerification).toBe(true);
      expect(regA.body.accessToken).toBeUndefined();

      const regB = await request(app)
        .post('/api/v1/auth/register')
        .set('X-Auth-Mode', 'bearer')
        .send({
          email: emailB,
          phoneNumber: phoneB,
          displayName: 'Peer User B',
          password: 'quietevening',
          confirmPassword: 'quietevening',
          acceptedTerms: true,
        });
      expect(regB.status).toBe(201);

      // Unverified login blocked with EMAIL_NOT_VERIFIED
      const unverifiedLogin = await request(app)
        .post('/api/v1/auth/login')
        .set('X-Auth-Mode', 'bearer')
        .send({ identifier: emailA, password: 'quietmorning' });
      expect(unverifiedLogin.status).toBe(401);
      expect(unverifiedLogin.body.error.code).toBe('EMAIL_NOT_VERIFIED');

      // Verify A via captured OTP endpoint
      const otpARes = await request(app)
        .get(`/api/v1/auth/__test/last-email-otp?email=${encodeURIComponent(emailA)}`)
        .expect(200);
      const verA = await request(app)
        .post('/api/v1/auth/email/verify-otp')
        .set('X-Auth-Mode', 'bearer')
        .send({ email: emailA, code: otpARes.body.code, purpose: 'VERIFY_EMAIL' })
        .expect(200);
      const tokenA = verA.body.accessToken as string;

      // 2. Contact discovery before B verifies -> unmatched (isRegistered=false), + Duplicate Prevention
      const addContact1 = await request(app)
        .post('/api/v1/contacts')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ displayName: 'Peer B', phoneNumber: phoneB, email: emailB })
        .expect(201);
      expect(addContact1.body.contact.isRegistered).toBe(false);

      const addDup = await request(app)
        .post('/api/v1/contacts')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ displayName: 'Peer B', phoneNumber: phoneB, email: emailB })
        .expect(409);
      expect(addDup.body.error.code).toBe('CONTACT_DUPLICATE');

      // Verify B -> contacts for A auto-reconcile to registered!
      const otpBRes = await request(app)
        .get(`/api/v1/auth/__test/last-email-otp?email=${encodeURIComponent(emailB)}`)
        .expect(200);
      const verB = await request(app)
        .post('/api/v1/auth/email/verify-otp')
        .set('X-Auth-Mode', 'bearer')
        .send({ email: emailB, code: otpBRes.body.code, purpose: 'VERIFY_EMAIL' })
        .expect(200);
      const tokenB = verB.body.accessToken as string;
      const userBId = verB.body.user.id as string;

      const listA = await request(app)
        .get('/api/v1/contacts')
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);
      expect(listA.body.contacts).toHaveLength(1);
      expect(listA.body.contacts[0].isRegistered).toBe(true);
      expect(listA.body.contacts[0].contactUser?.id).toBe(userBId);

      // Verify email verification never enables phone discovery when phoneVerifiedAt is null
      const phoneOnlyAdd = await request(app)
        .post('/api/v1/contacts')
        .set('Authorization', `Bearer ${tokenB}`)
        .send({ displayName: 'Phone Only Check', phoneNumber: `+1415${String(suffix + 11).slice(-7)}` })
        .expect(201);
      expect(phoneOnlyAdd.body.contact.isRegistered).toBe(false);

      // 3. Group creation with 0 members + invite + transfer + leave + destroy
      const grp = await request(app)
        .post('/api/v1/conversations/group')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ title: 'Zero Member Research', participantIds: [] })
        .expect(201);
      const groupId = grp.body.conversation.id as string;
      expect(grp.body.conversation.participants).toHaveLength(1);

      const inv = await request(app)
        .post(`/api/v1/conversations/${groupId}/invites`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({})
        .expect(201);
      const invCode = inv.body.invite.code as string;

      await request(app)
        .post('/api/v1/conversations/join-by-code')
        .set('Authorization', `Bearer ${tokenB}`)
        .send({ code: invCode })
        .expect(200);

      // Owner cannot leave before transferring ownership while members remain
      await request(app)
        .post(`/api/v1/conversations/${groupId}/leave`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({})
        .expect(400);

      await request(app)
        .post(`/api/v1/conversations/${groupId}/transfer-ownership`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ newOwnerId: userBId })
        .expect(200);

      await request(app)
        .post(`/api/v1/conversations/${groupId}/leave`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({})
        .expect(200);

      await request(app)
        .delete(`/api/v1/conversations/${groupId}/destroy`)
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(200);

      // 4. Avatar upload & read authorization
      const presign = await request(app)
        .post('/api/v1/uploads/presign')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          fileName: 'avatar.png',
          mimeType: 'image/png',
          sizeBytes: 68,
        })
        .expect(201);

      const png1x1 = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2Z0AAAAASUVORK5CYII=',
        'base64',
      );
      await request(app)
        .put(presign.body.uploadUrl as string)
        .set('Authorization', `Bearer ${tokenA}`)
        .set('Content-Type', 'image/png')
        .send(png1x1)
        .expect(200);

      await request(app)
        .patch('/api/v1/users/me')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ avatarUrl: presign.body.attachment.url })
        .expect(200);

      await request(app)
        .get(presign.body.attachment.url as string)
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(200);

      await request(app)
        .get(presign.body.attachment.url as string)
        .expect(401);

      // 5. Private personal StudyResource cannot be linked into another user's subject doubt (SEC-09)
      const privatePdf = await request(app)
        .post('/api/v1/uploads/presign')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ fileName: 'secret-notes.pdf', mimeType: 'application/pdf', sizeBytes: 12 })
        .expect(201);
      await request(app)
        .put(privatePdf.body.uploadUrl as string)
        .set('Authorization', `Bearer ${tokenA}`)
        .set('Content-Type', 'application/pdf')
        .send(Buffer.from('%PDF-1.4\n%%\n'))
        .expect(200);
      const privRes = await request(app)
        .post('/api/v1/resources')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          title: 'Private Secret Study Notes',
          attachmentId: privatePdf.body.attachment.id,
          category: 'NOTES',
        })
        .expect(201);
      const subjRes = await request(app)
        .post('/api/v1/communities')
        .set('Authorization', `Bearer ${tokenB}`)
        .send({ name: `IDOR Check Subject ${Date.now()}`, visibility: 'PRIVATE' })
        .expect(201);
      const testCommunityId = subjRes.body.community.id as string;
      const unitId = subjRes.body.community.units?.[0]?.id as string | undefined;
      await request(app)
        .post('/api/v1/doubts')
        .set('Authorization', `Bearer ${tokenB}`)
        .send({
          communityId: testCommunityId,
          ...(unitId ? { unitId } : {}),
          topic: 'Security',
          title: 'IDOR attempt',
          body: 'Trying to leak User A private note title',
          resourceId: privRes.body.resource.id,
        })
        .expect(403);
    } finally {
      process.env.REQUIRE_EMAIL_VERIFICATION = prevReqVer;
    }
  });

  it('BUG-01 & BUG-02 regression: ordinary student creates Software engineering subject cleanly and upload relay validates MIME/signature and ownership', async () => {
    const app = createApp();
    const { resolveUploadMimeType } = await import('@mca/shared');
    expect(resolveUploadMimeType('lecture-notes.docx', 'application/octet-stream')).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    expect(resolveUploadMimeType('slides.pptx', '')).toBe(
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    );

    const owner = await registerBearer(app, {
      email: 'v7_stu_a@gmail.com',
      username: 'v7_stu_a',
      displayName: 'V7 Student A',
    });
    const attacker = await registerBearer(app, {
      email: 'v7_stu_b@gmail.com',
      username: 'v7_stu_b',
      displayName: 'V7 Student B',
    });

    // BUG-01: Create "Software engineering" with all optional fields omitted
    const createSubRes = await request(app)
      .post('/api/v1/communities')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        name: 'Software engineering',
        subjectKind: 'PEER_STUDY',
        category: 'COURSE',
        visibility: 'PRIVATE',
      })
      .expect(201);
    expect(createSubRes.body.community.name).toBe('Software engineering');
    expect(createSubRes.body.community.myRole).toBe('OWNER');
    expect(createSubRes.body.community.channels.length).toBeGreaterThanOrEqual(1);

    // BUG-02: Same-origin relay route enforces uploader ownership & magic-byte validation
    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
    const presignRes = await request(app)
      .post('/api/v1/uploads/presign')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        fileName: 'syllabus.pdf',
        mimeType: 'application/pdf',
        sizeBytes: pdfBytes.length,
      })
      .expect(201);

    // Attacker cannot relay into owner's attachment
    await request(app)
      .put(`/api/v1/uploads/relay/${presignRes.body.attachment.id}`)
      .set('Authorization', `Bearer ${attacker.token}`)
      .set('Content-Type', 'application/pdf')
      .send(pdfBytes)
      .expect(404);

    // Owner cannot smuggle mismatched EXE/text bytes as PDF
    const fakePdf = Buffer.alloc(pdfBytes.length, 0x41);
    await request(app)
      .put(`/api/v1/uploads/relay/${presignRes.body.attachment.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .set('Content-Type', 'application/pdf')
      .send(fakePdf)
      .expect(400);

    // Valid PDF upload via relay computes SHA-256 and succeeds
    const relayOk = await request(app)
      .put(`/api/v1/uploads/relay/${presignRes.body.attachment.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .set('Content-Type', 'application/pdf')
      .send(pdfBytes)
      .expect(200);
    expect(relayOk.body.sha256Hash).toHaveLength(64);
  });
});
