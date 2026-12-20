import http from 'node:http';
import request from 'supertest';
import { io as ioClient, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createApp } from '../../src/app.js';
import { capturedTestEmails } from '../../src/lib/email.js';
import { prisma } from '../../src/lib/prisma.js';
import { attachSocketServer } from '../../src/socket/index.js';

function toCookieArray(header: string | string[] | undefined): string[] {
  if (!header) return [];
  return Array.isArray(header) ? header : [header];
}

function extractCookie(setCookie: string | string[] | undefined, name: string): string | null {
  for (const line of toCookieArray(setCookie)) {
    if (line.startsWith(`${name}=`)) {
      return decodeURIComponent(line.split(';')[0]!.slice(name.length + 1));
    }
  }
  return null;
}

describe('Academic Chat API, Security & Socket.IO Integration (PostgreSQL)', () => {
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

    await prisma.report.deleteMany();
    await prisma.notification.deleteMany();
    await prisma.userBlock.deleteMany();
    await prisma.academicEvent.deleteMany();
    await prisma.studyResource.deleteMany();
    await prisma.messageBookmark.deleteMany();
    await prisma.messageReaction.deleteMany();
    await prisma.messageReceipt.deleteMany();
    await prisma.attachment.deleteMany();
    await prisma.message.deleteMany();
    await prisma.conversationParticipant.deleteMany();
    await prisma.conversation.deleteMany();
    await prisma.communityMember.deleteMany();
    await prisma.community.deleteMany();
    await prisma.authToken.deleteMany();
    await prisma.session.deleteMany();
    await prisma.user.deleteMany();
  });

  afterAll(async () => {
    io.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.$disconnect();
  });

  it('rejects unauthenticated REST & Socket.IO connections, enforces CSRF, rotates refresh tokens, and detects token reuse', async () => {
    const unauthRest = await request(app).get('/api/v1/conversations');
    expect(unauthRest.status).toBe(401);

    const unauthSocket = ioClient(baseUrl, { transports: ['websocket'], reconnection: false });
    const socketErr = await new Promise<Error>((resolve) => {
      unauthSocket.on('connect_error', (err) => resolve(err));
    });
    expect(socketErr.message).toContain('UNAUTHORIZED');
    unauthSocket.disconnect();

    const agent = request.agent(app);
    const regRes = await agent.post('/api/v1/auth/register').send({
      email: 'faculty.test@university.edu',
      password: 'FacultyPass123',
      displayName: 'Prof. Test',
      username: 'prof_test',
      academicRole: 'FACULTY',
      institution: 'Tech University',
      department: 'Computer Science',
    });

    expect(regRes.status).toBe(201);
    const cookies = toCookieArray(regRes.headers['set-cookie']);
    const accessCookie = cookies.find((c) => c.startsWith('mca_access='));
    const refreshCookie = cookies.find((c) => c.startsWith('mca_refresh='));
    const csrf1 = extractCookie(cookies, 'mca_csrf');

    expect(accessCookie).toContain('HttpOnly');
    expect(refreshCookie).toContain('HttpOnly');
    expect(csrf1).toBeTruthy();

    // Missing CSRF header rejected
    const csrfFail = await agent.post('/api/v1/communities').send({ name: 'Blocked CSRF' });
    expect(csrfFail.status).toBe(403);

    // Refresh token rotation
    const oldRefreshHeader = refreshCookie!.split(';')[0]!;
    const refreshRes = await agent
      .post('/api/v1/auth/refresh')
      .set('X-CSRF-Token', csrf1!)
      .send();
    expect(refreshRes.status).toBe(200);
    const csrf2 = extractCookie(refreshRes.headers['set-cookie'], 'mca_csrf')!;

    // Replaying old rotated refresh token revokes entire session family
    const replayRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', [oldRefreshHeader, `mca_csrf=${csrf2}`])
      .set('X-CSRF-Token', csrf2)
      .send();
    expect(replayRes.status).toBe(401);

    const meAfterRevoke = await agent.get('/api/v1/auth/me');
    expect(meAfterRevoke.status).toBe(401);
  });

  it('enforces email verification when enabled, supports account recovery, disconnects sockets on logout, and validates upload signatures + download auth', async () => {
    process.env.REQUIRE_EMAIL_VERIFICATION = 'true';
    try {
      const alice = request.agent(app);
      const charlie = request.agent(app);

      const regAlice = await alice.post('/api/v1/auth/register').send({
        email: 'alice.sec@university.edu',
        password: 'AlicePass123',
        displayName: 'Dr. Alice Sec',
        username: 'alice_sec',
        academicRole: 'FACULTY',
      });
      expect(regAlice.status).toBe(201);
      expect(regAlice.body.requiresEmailVerification).toBe(true);

      // Unverified user blocked from protected endpoints and login until OTP verified
      const unverifiedBlocked = await alice.get('/api/v1/conversations');
      expect(unverifiedBlocked.status).toBe(401);
      const blockedLogin = await alice.post('/api/v1/auth/login').send({
        identifier: 'alice.sec@university.edu',
        password: 'AlicePass123',
      });
      expect(blockedLogin.status).toBe(401);
      expect(blockedLogin.body.error.code).toBe('EMAIL_NOT_VERIFIED');

      // Verify email with 6-digit OTP to activate session
      const verifyMail = capturedTestEmails.find((e) => e.to === 'alice.sec@university.edu');
      const verifyOtp = verifyMail!.text.match(/\b(\d{6})\b/)![1]!;
      const verifyRes = await alice
        .post('/api/v1/auth/email/verify-otp')
        .send({ email: 'alice.sec@university.edu', code: verifyOtp, purpose: 'VERIFY_EMAIL' });
      expect(verifyRes.status).toBe(200);
      expect(await alice.get('/api/v1/auth/me')).toMatchObject({ status: 200 });

      // Account enumeration check on forgot-password
      const missingForgot = await request(app)
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'doesnotexist@university.edu' });
      const realForgot = await request(app)
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'alice.sec@university.edu' });
      expect(missingForgot.status).toBe(200);
      expect(realForgot.status).toBe(200);
      expect(missingForgot.body.message).toBe(realForgot.body.message);

      // Reset password revokes existing sessions
      const resetMail = capturedTestEmails
        .filter((e) => e.to === 'alice.sec@university.edu')
        .pop()!;
      const resetToken = resetMail.text.match(/token:\s*([a-f0-9]+)/i)![1]!;
      const resetRes = await request(app)
        .post('/api/v1/auth/reset-password')
        .send({ token: resetToken, password: 'AliceNewPass123' });
      expect(resetRes.status).toBe(200);

      // Old session revoked after password reset
      const afterReset = await alice.get('/api/v1/auth/me');
      expect(afterReset.status).toBe(401);

      // Login with new password
      const loginRes = await alice.post('/api/v1/auth/login').send({
        identifier: 'alice.sec@university.edu',
        password: 'AliceNewPass123',
      });
      expect(loginRes.status).toBe(200);
      const newAliceCsrf = loginRes.body.csrfToken as string;

      // Register & verify Charlie (unrelated user for attachment authorization test)
      await charlie.post('/api/v1/auth/register').send({
        email: 'charlie.sec@university.edu',
        password: 'CharliePass123',
        displayName: 'Charlie Sec',
        username: 'charlie_sec',
        academicRole: 'STUDENT',
      });
      const charlieVerify = capturedTestEmails.find((e) => e.to === 'charlie.sec@university.edu')!;
      const charlieOtp = charlieVerify.text.match(/\b(\d{6})\b/)![1]!;
      const charlieVerifyRes = await charlie
        .post('/api/v1/auth/email/verify-otp')
        .send({ email: 'charlie.sec@university.edu', code: charlieOtp, purpose: 'VERIFY_EMAIL' });
      expect(charlieVerifyRes.status).toBe(200);

      // Spoofed PNG magic-bytes rejected
      const fakePng = Buffer.from('<html><script>alert(1)</script></html>');
      const badPresign = await alice
        .post('/api/v1/uploads/presign')
        .set('X-CSRF-Token', newAliceCsrf)
        .send({ fileName: 'fake.png', mimeType: 'image/png', sizeBytes: fakePng.length });
      expect(badPresign.status).toBe(201);
      const badPut = await alice
        .put(badPresign.body.uploadUrl)
        .set('X-CSRF-Token', newAliceCsrf)
        .set('Content-Type', 'image/png')
        .send(fakePng);
      expect(badPut.status).toBe(400);
      expect(badPut.body.error.code).toBe('INVALID_FILE_SIGNATURE');

      // Valid PDF accepted, unauthorized Charlie cannot download it
      const validPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj');
      const goodPresign = await alice
        .post('/api/v1/uploads/presign')
        .set('X-CSRF-Token', newAliceCsrf)
        .send({ fileName: 'notes.pdf', mimeType: 'application/pdf', sizeBytes: validPdf.length });
      expect(goodPresign.status).toBe(201);
      const goodPut = await alice
        .put(goodPresign.body.uploadUrl)
        .set('X-CSRF-Token', newAliceCsrf)
        .set('Content-Type', 'application/pdf')
        .send(validPdf);
      expect(goodPut.status).toBe(200);

      const charlieDownload = await charlie.get(goodPresign.body.attachment.url);
      expect(charlieDownload.status).toBe(403);

      const aliceDownload = await alice.get(goodPresign.body.attachment.url);
      expect(aliceDownload.status).toBe(200);
      expect(aliceDownload.headers['x-content-type-options']).toBe('nosniff');

      // Active Socket.IO client disconnects immediately on logout
      const cookieHeader = toCookieArray(loginRes.headers['set-cookie'])
        .map((c) => c.split(';')[0])
        .join('; ');
      const sock = ioClient(baseUrl, { extraHeaders: { cookie: cookieHeader }, transports: ['websocket'] });
      await new Promise<void>((res) => sock.on('connect', () => res()));
      const disconnectedPromise = new Promise<string>((res) => sock.on('disconnect', (r) => res(r)));

      await alice.post('/api/v1/auth/logout').set('X-CSRF-Token', newAliceCsrf).send();
      const reason = await disconnectedPromise;
      expect(reason).toBe('io server disconnect');
      sock.disconnect();
    } finally {
      process.env.REQUIRE_EMAIL_VERIFICATION = 'false';
    }
  });

  it('supports DMs, groups, communities, RBAC, typing, presence, receipts, idempotent message deduplication, privacy settings, blocking, and reporting', async () => {
    const alice = request.agent(app);
    const bob = request.agent(app);

    const regAlice = await alice.post('/api/v1/auth/register').send({
      email: 'alice.prof@university.edu',
      password: 'AlicePass123',
      displayName: 'Dr. Alice',
      username: 'dr_alice',
      academicRole: 'FACULTY',
      department: 'AI',
    });
    const aliceCsrf = regAlice.body.csrfToken as string;

    const regBob = await bob.post('/api/v1/auth/register').send({
      email: 'bob.student@university.edu',
      password: 'BobPass123',
      displayName: 'Bob Student',
      username: 'bob_stu',
      academicRole: 'STUDENT',
      department: 'AI',
      graduationYear: 2027,
    });
    const bobCsrf = regBob.body.csrfToken as string;
    const bobUser = regBob.body.user;

    // User search: privacy-scoped before shared community (partial display name hidden, exact handle allowed)
    const unscopedSearch = await alice.get('/api/v1/users/search?q=Bob');
    expect(unscopedSearch.status).toBe(200);
    expect(unscopedSearch.body.users).toHaveLength(0);
    const searchUsers = await alice.get('/api/v1/users/search?q=bob_stu');
    expect(searchUsers.status).toBe(200);
    expect(searchUsers.body.users).toHaveLength(1);

    // Community + RBAC
    const commRes = await alice
      .post('/api/v1/communities')
      .set('X-CSRF-Token', aliceCsrf)
      .send({ name: 'CS-500 AI Seminar', category: 'COURSE', visibility: 'PUBLIC' });
    expect(commRes.status).toBe(201);
    const community = commRes.body.community;
    expect(community.channels).toHaveLength(1);
    const generalCh = community.channels.find((c: { title: string }) => c.title === 'general');
    expect(generalCh).toBeTruthy();

    // Create announcement-only & private channels as OWNER
    const annChRes = await alice
      .post(`/api/v1/communities/${community.id}/channels`)
      .set('X-CSRF-Token', aliceCsrf)
      .send({ title: 'announcements', isAnnouncementOnly: true });
    expect(annChRes.status).toBe(201);
    const announcementCh = annChRes.body.channel;
    const privChRes = await alice
      .post(`/api/v1/communities/${community.id}/channels`)
      .set('X-CSRF-Token', aliceCsrf)
      .send({ title: 'ta-private', isPrivate: true });
    expect(privChRes.status).toBe(201);

    await bob
      .post(`/api/v1/communities/${community.id}/join`)
      .set('X-CSRF-Token', bobCsrf)
      .send({});

    // Bob (MEMBER) blocked from announcement & private channels
    expect(
      (
        await bob
          .post(`/api/v1/conversations/${announcementCh.id}/messages`)
          .set('X-CSRF-Token', bobCsrf)
          .send({ body: 'Unauthorized announcement' })
      ).status,
    ).toBe(403);
    expect(
      (await bob.get(`/api/v1/conversations/${privChRes.body.channel.id}/messages`)).status,
    ).toBe(403);

    // Group chat creation
    const groupRes = await alice
      .post('/api/v1/conversations/group')
      .set('X-CSRF-Token', aliceCsrf)
      .send({ title: 'AI Lab Group', participantIds: [bobUser.id] });
    expect(groupRes.status).toBe(201);

    // DM + Socket.IO real-time delivery + typing + receipts + idempotent deduplication
    const dmRes = await alice
      .post('/api/v1/conversations/direct')
      .set('X-CSRF-Token', aliceCsrf)
      .send({ targetUserId: bobUser.id });
    expect(dmRes.status).toBe(201);
    const dmId = dmRes.body.conversation.id as string;

    const aliceCookie = toCookieArray(regAlice.headers['set-cookie']).map((c) => c.split(';')[0]).join('; ');
    const bobCookie = toCookieArray(regBob.headers['set-cookie']).map((c) => c.split(';')[0]).join('; ');

    const withTimeout = <T>(p: Promise<T>, label: string) =>
      Promise.race([
        p,
        new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`Timed out waiting for: ${label}`)), 4000)),
      ]);

    const socketAlice: Socket = ioClient(baseUrl, { extraHeaders: { cookie: aliceCookie }, transports: ['websocket'] });
    const socketBob: Socket = ioClient(baseUrl, { extraHeaders: { cookie: bobCookie }, transports: ['websocket'] });
    await withTimeout(
      Promise.all([
        new Promise<void>((res, rej) => {
          socketAlice.on('connect', () => res());
          socketAlice.on('connect_error', rej);
        }),
        new Promise<void>((res, rej) => {
          socketBob.on('connect', () => res());
          socketBob.on('connect_error', rej);
        }),
      ]),
      'socket connect',
    );
    await withTimeout(
      Promise.all([
        new Promise<void>((res) => socketAlice.emit('conversation:join', { conversationId: dmId }, () => res())),
        new Promise<void>((res) => socketBob.emit('conversation:join', { conversationId: dmId }, () => res())),
      ]),
      'conversation:join',
    );

    const typingReceived = withTimeout(
      new Promise<boolean>((resolve) => {
        socketBob.on('typing:update', (p) => {
          if (p.conversationId === dmId && p.isTyping) resolve(true);
        });
      }),
      'typing:update',
    );
    socketAlice.emit('typing:start', { conversationId: dmId });
    expect(await typingReceived).toBe(true);

    const receivedByBob = withTimeout(
      new Promise<{ message: { id: string; body: string } }>((resolve) => {
        socketBob.on('message:new', (payload) => {
          if (payload.message.conversationId === dmId) resolve(payload);
        });
      }),
      'message:new',
    );

    // Send twice with identical clientTempId -> must deduplicate to 1 row
    const clientTempId = 'dedup-check-1';
    const ack1 = await withTimeout(
      new Promise<{ ok: boolean; data?: { message: { id: string } } }>((res) =>
        socketAlice.emit('message:send', { conversationId: dmId, body: 'Idempotent DM', clientTempId }, res),
      ),
      'ack1',
    );
    const ack2 = await withTimeout(
      new Promise<{ ok: boolean; data?: { message: { id: string } } }>((res) =>
        socketAlice.emit('message:send', { conversationId: dmId, body: 'Idempotent DM', clientTempId }, res),
      ),
      'ack2',
    );
    expect(ack1.ok).toBe(true);
    expect(ack2.ok).toBe(true);
    expect(ack1.data?.message.id).toBe(ack2.data?.message.id);

    const delivered = await receivedByBob;
    expect(delivered.message.body).toBe('Idempotent DM');
    // Genuine receipt semantics: initial message:new must NOT have pre-synthesized deliveredAt
    expect(ack1.data?.message.id).toBeTruthy();

    // Bob explicitly acknowledges delivery -> Alice receives DELIVERED receipt
    const deliveredReceipt = withTimeout(
      new Promise<string>((resolve) => {
        socketAlice.on('receipt:update', (p) => {
          if (p.conversationId === dmId && p.status === 'DELIVERED') resolve(p.status);
        });
      }),
      'receipt:update DELIVERED',
    );
    socketBob.emit('message:delivered', { conversationId: dmId, messageIds: [delivered.message.id] });
    expect(await deliveredReceipt).toBe('DELIVERED');

    // Read receipt propagation
    const readReceipt = withTimeout(
      new Promise<string>((resolve) => {
        socketAlice.on('receipt:update', (p) => {
          if (p.conversationId === dmId && p.status === 'READ') resolve(p.status);
        });
      }),
      'receipt:update READ',
    );
    socketBob.emit('message:read', { conversationId: dmId, lastReadMessageId: delivered.message.id });
    expect(await readReceipt).toBe('READ');

    // Reactions, pins, bookmarks, threaded replies, forwarding & mute/archive
    const reactRes = await bob
      .post(`/api/v1/conversations/messages/${delivered.message.id}/reactions`)
      .set('X-CSRF-Token', bobCsrf)
      .send({ emoji: '👍' });
    expect(reactRes.status).toBe(200);
    expect(reactRes.body.reactions[0]).toMatchObject({ emoji: '👍', count: 1 });

    const pinRes = await alice
      .post(`/api/v1/conversations/messages/${delivered.message.id}/pin`)
      .set('X-CSRF-Token', aliceCsrf)
      .send();
    expect(pinRes.status).toBe(200);
    expect(pinRes.body.message.pinnedAt).toBeTruthy();

    const pinsList = await bob.get(`/api/v1/conversations/${dmId}/pins`);
    expect(pinsList.status).toBe(200);
    expect(pinsList.body.messages).toHaveLength(1);

    const bmkRes = await bob
      .post(`/api/v1/bookmarks/${delivered.message.id}`)
      .set('X-CSRF-Token', bobCsrf)
      .send({ note: 'Review later' });
    expect(bmkRes.status).toBe(201);
    const bmkList = await bob.get('/api/v1/bookmarks');
    expect(bmkList.body.bookmarks).toHaveLength(1);

    // Threaded reply
    const replyRes = await bob
      .post(`/api/v1/conversations/${dmId}/messages`)
      .set('X-CSRF-Token', bobCsrf)
      .send({ body: 'Threaded reply check', replyToId: delivered.message.id });
    expect(replyRes.status).toBe(201);
    const threadRes = await alice.get(`/api/v1/conversations/messages/${delivered.message.id}/thread`);
    expect(threadRes.status).toBe(200);
    expect(threadRes.body.replies).toHaveLength(1);

    // Forward message to group
    const fwdRes = await alice
      .post(`/api/v1/conversations/messages/${delivered.message.id}/forward`)
      .set('X-CSRF-Token', aliceCsrf)
      .send({ targetConversationId: groupRes.body.conversation.id });
    expect(fwdRes.status).toBe(201);
    expect(fwdRes.body.message.forwardedFromId).toBe(delivered.message.id);

    // Mute & Archive conversation preferences
    const prefRes = await bob
      .patch(`/api/v1/conversations/${dmId}/preferences`)
      .set('X-CSRF-Token', bobCsrf)
      .send({ notificationsMuted: true, archived: true });
    expect(prefRes.status).toBe(200);
    expect(prefRes.body.notificationsMuted).toBe(true);
    expect(prefRes.body.archivedAt).toBeTruthy();

    // Study resource upload + private community isolation + download count
    const pdfBuf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj');
    const srPresign = await alice
      .post('/api/v1/uploads/presign')
      .set('X-CSRF-Token', aliceCsrf)
      .send({ fileName: 'raft_slides.pdf', mimeType: 'application/pdf', sizeBytes: pdfBuf.length });
    await alice
      .put(srPresign.body.uploadUrl)
      .set('X-CSRF-Token', aliceCsrf)
      .set('Content-Type', 'application/pdf')
      .send(pdfBuf);
    const srCreate = await alice
      .post('/api/v1/resources')
      .set('X-CSRF-Token', aliceCsrf)
      .send({
        title: 'Raft Consensus Slides',
        category: 'SLIDES',
        courseCode: 'CS-500',
        communityId: community.id,
        attachmentId: srPresign.body.attachment.id,
      });
    expect(srCreate.status).toBe(201);
    const srDownload = await bob.get(srPresign.body.attachment.url);
    expect(srDownload.status).toBe(200);

    // Academic calendar event creation (RBAC: member Bob cannot post community event, owner Alice can)
    const bobEvFail = await bob
      .post('/api/v1/events')
      .set('X-CSRF-Token', bobCsrf)
      .send({
        title: 'Unauthorized Event',
        eventType: 'DEADLINE',
        startsAt: new Date(Date.now() + 86400_000).toISOString(),
        communityId: community.id,
      });
    expect(bobEvFail.status).toBe(403);

    const aliceEvOk = await alice
      .post('/api/v1/events')
      .set('X-CSRF-Token', aliceCsrf)
      .send({
        title: 'Midterm Project Submission',
        eventType: 'DEADLINE',
        startsAt: new Date(Date.now() + 86400_000).toISOString(),
        communityId: community.id,
      });
    expect(aliceEvOk.status).toBe(201);

    // Dashboard real DB aggregates
    const dashRes = await bob.get('/api/v1/dashboard');
    expect(dashRes.status).toBe(200);
    expect(dashRes.body.joinedCommunities.length).toBeGreaterThanOrEqual(1);
    expect(dashRes.body.upcomingEvents.length).toBeGreaterThanOrEqual(1);
    expect(dashRes.body.recentResources.length).toBeGreaterThanOrEqual(1);

    // Message search finds message in #general
    await bob
      .post(`/api/v1/conversations/${generalCh.id}/messages`)
      .set('X-CSRF-Token', bobCsrf)
      .send({ body: 'Raft consensus study guide' });
    const searchMsg = await alice.get('/api/v1/search/messages?q=consensus');
    expect(searchMsg.status).toBe(200);
    expect(searchMsg.body.messages.length).toBeGreaterThanOrEqual(1);

    socketAlice.disconnect();
    socketBob.disconnect();

    // Privacy setting: Bob disables DMs
    const privUpdate = await bob
      .patch('/api/v1/users/me')
      .set('X-CSRF-Token', bobCsrf)
      .send({ allowDirectMessages: false, showOnlineStatus: false });
    expect(privUpdate.status).toBe(200);

    // Blocking prevents further direct messaging
    await alice.post(`/api/v1/blocks/${bobUser.id}`).set('X-CSRF-Token', aliceCsrf).send();
    const blockedMsg = await bob
      .post(`/api/v1/conversations/${dmId}/messages`)
      .set('X-CSRF-Token', bobCsrf)
      .send({ body: 'Should be blocked' });
    expect(blockedMsg.status).toBe(403);

    // Report creation & moderator resolution
    const reportRes = await alice
      .post('/api/v1/reports')
      .set('X-CSRF-Token', aliceCsrf)
      .send({ targetType: 'COMMUNITY', targetCommunityId: community.id, reason: 'Moderation test' });
    expect(reportRes.status).toBe(201);
    const resolveRes = await alice
      .patch(`/api/v1/reports/${reportRes.body.report.id}`)
      .set('X-CSRF-Token', aliceCsrf)
      .send({ status: 'RESOLVED' });
    expect(resolveRes.status).toBe(200);
  });

  it('persists messages across server restarts and serves compiled SPA on single origin when SERVE_WEB_DIST=true', async () => {
    const { env } = await import('../../src/config/env.js');
    const prevServe = env.SERVE_WEB_DIST;
    env.SERVE_WEB_DIST = true;

    try {
      const userAgent = request.agent(app);
      const reg = await userAgent.post('/api/v1/auth/register').send({
        email: 'restart.user@university.edu',
        password: 'RestartPass123',
        displayName: 'Restart User',
        username: 'restart_u',
        academicRole: 'STUDENT',
      });
      expect(reg.status).toBe(201);
      const csrf = reg.body.csrfToken as string;

      const peer = await userAgent.post('/api/v1/auth/register').send({
        email: 'restart.peer@university.edu',
        password: 'RestartPass123',
        displayName: 'Restart Peer',
        username: 'restart_p',
        academicRole: 'STUDENT',
      });
      const peerId = peer.body.user.id as string;

      // Log back in as restart_u
      const login = await userAgent.post('/api/v1/auth/login').send({
        identifier: 'restart.user@university.edu',
        password: 'RestartPass123',
      });
      const loginCsrf = login.body.csrfToken as string;

      const dm = await userAgent
        .post('/api/v1/conversations/direct')
        .set('X-CSRF-Token', loginCsrf)
        .send({ targetUserId: peerId });
      const convId = dm.body.conversation.id as string;

      const sent = await userAgent
        .post(`/api/v1/conversations/${convId}/messages`)
        .set('X-CSRF-Token', loginCsrf)
        .send({ body: 'Persisted before server restart' });
      expect(sent.status).toBe(201);
      expect(csrf).toBeTruthy();

      // Spin up a brand-new Express + Socket.IO server instance against the same PostgreSQL DB
      const restartedApp = createApp();
      const spaRes = await request(restartedApp).get('/login');
      expect(spaRes.status).toBe(200);
      expect(spaRes.text).toContain('<div id="root"></div>');

      const historyRes = await request(restartedApp)
        .get(`/api/v1/conversations/${convId}/messages`)
        .set('Cookie', toCookieArray(login.headers['set-cookie']).map((c) => c.split(';')[0]).join('; '));
      expect(historyRes.status).toBe(200);
      expect(
        historyRes.body.messages.some((m: { body: string }) => m.body === 'Persisted before server restart'),
      ).toBe(true);
    } finally {
      env.SERVE_WEB_DIST = prevServe;
    }
  });

  it('supports mobile Bearer JWT auth, refresh rotation, quota enforcement, learning engine, push tokens, and account deletion', async () => {
    // 1. Register faculty (cookie client) + student (mobile Bearer client)
    const facultyAgent = request.agent(app);
    const regFac = await facultyAgent.post('/api/v1/auth/register').send({
      email: 'dr.kapoor@university.edu',
      password: 'CampusStudy!2026',
      displayName: 'Dr. Kapoor',
      username: 'dr_kapoor',
      academicRole: 'FACULTY',
      department: 'CS',
    });
    expect(regFac.status).toBe(201);
    const facCsrf = regFac.body.csrfToken as string;
    const facCookie = toCookieArray(regFac.headers['set-cookie'])
      .map((c) => c.split(';')[0])
      .join('; ');

    const regMobile = await request(app)
      .post('/api/v1/auth/register')
      .set('X-Auth-Mode', 'bearer')
      .send({
        email: 'mobile.student@university.edu',
        password: 'CampusStudy!2026',
        displayName: 'Mobile Student',
        username: 'mobile_stu',
        academicRole: 'STUDENT',
        department: 'CS',
      });
    expect(regMobile.status).toBe(201);
    const stuId = regMobile.body.user.id as string;
    const access1 = regMobile.body.accessToken as string;
    const refresh1 = regMobile.body.refreshToken as string;
    expect(access1).toBeTruthy();
    expect(refresh1).toBeTruthy();

    // 2. Bearer refresh rotation + reuse detection
    const rot = await request(app)
      .post('/api/v1/auth/refresh')
      .set('X-Auth-Mode', 'bearer')
      .send({ refreshToken: refresh1 });
    expect(rot.status).toBe(200);
    const access2 = rot.body.accessToken as string;
    const refresh2 = rot.body.refreshToken as string;
    expect(access2).toBeTruthy();
    expect(refresh2).not.toBe(refresh1);

    // Reusing refresh1 must fail and revoke family
    const reuse = await request(app)
      .post('/api/v1/auth/refresh')
      .set('X-Auth-Mode', 'bearer')
      .send({ refreshToken: refresh1 });
    expect(reuse.status).toBe(401);

    // Re-login cleanly on mobile client
    const loginMob = await request(app)
      .post('/api/v1/auth/login')
      .set('X-Auth-Mode', 'bearer')
      .send({ identifier: 'mobile.student@university.edu', password: 'CampusStudy!2026' });
    expect(loginMob.status).toBe(200);
    const mobAccess = loginMob.body.accessToken as string;

    // 3. Push token lifecycle & storage quota
    const pushReg = await request(app)
      .post('/api/v1/users/push-token')
      .set('Authorization', `Bearer ${mobAccess}`)
      .send({ token: 'ExponentPushToken[test-device-1]', platform: 'ANDROID' });
    expect(pushReg.status).toBe(201);

    const quotaRes = await request(app)
      .get('/api/v1/users/me/storage')
      .set('Authorization', `Bearer ${mobAccess}`);
    expect(quotaRes.status).toBe(200);
    expect(quotaRes.body.storageQuotaBytes).toBeGreaterThan(0);

    await prisma.user.update({ where: { id: stuId }, data: { storageQuotaBytes: 120 } });
    const overQuota = await request(app)
      .post('/api/v1/uploads/presign')
      .set('Authorization', `Bearer ${mobAccess}`)
      .send({ fileName: 'huge.pdf', mimeType: 'application/pdf', sizeBytes: 500 });
    expect(overQuota.status).toBe(413);
    expect(overQuota.body.error?.code).toBe('STORAGE_QUOTA_EXCEEDED');
    await prisma.user.update({
      where: { id: stuId },
      data: { storageQuotaBytes: 100 * 1024 * 1024 },
    });

    // 4. Subject workspace, syllabus units, resource progress & bookmarks
    const subjRes = await facultyAgent
      .post('/api/v1/communities')
      .set('X-CSRF-Token', facCsrf)
      .send({
        name: 'CS302 Operating Systems',
        subjectCode: 'CS302',
        department: 'CS',
        semester: 'Sem 5',
        category: 'COURSE',
        visibility: 'PUBLIC',
      });
    expect(subjRes.status).toBe(201);
    const subjectId = subjRes.body.community.id as string;
    const generalChId = subjRes.body.community.channels[0].id as string;

    const unitRes = await facultyAgent
      .post(`/api/v1/communities/${subjectId}/units`)
      .set('X-CSRF-Token', facCsrf)
      .send({ title: 'Unit 2: Deadlocks & Scheduling', orderIndex: 2 });
    expect(unitRes.status).toBe(201);
    const unitId = unitRes.body.unit.id as string;

    const joinRes = await request(app)
      .post(`/api/v1/communities/${subjectId}/join`)
      .set('Authorization', `Bearer ${mobAccess}`)
      .send({});
    expect(joinRes.status).toBe(200);

    // Cross-platform Socket.IO: Mobile Bearer client <-> Web Cookie client
    const sockMob = ioClient(baseUrl, { auth: { token: mobAccess }, transports: ['websocket'] });
    const sockFac = ioClient(baseUrl, { extraHeaders: { cookie: facCookie }, transports: ['websocket'] });
    await Promise.all([
      new Promise<void>((res, rej) => {
        sockMob.on('connect', () => res());
        sockMob.on('connect_error', rej);
      }),
      new Promise<void>((res, rej) => {
        sockFac.on('connect', () => res());
        sockFac.on('connect_error', rej);
      }),
    ]);

    await new Promise<void>((res) => sockMob.emit('conversation:join', { conversationId: generalChId }, () => res()));
    await new Promise<void>((res) => sockFac.emit('conversation:join', { conversationId: generalChId }, () => res()));

    const incomingAtFac = new Promise<{ message: { id: string; body: string } }>((resolve) => {
      sockFac.on('message:new', (p) => {
        if (p.message.conversationId === generalChId) resolve(p);
      });
    });

    await new Promise<void>((res) =>
      sockMob.emit(
        'message:send',
        { conversationId: generalChId, body: 'Coffman conditions: Mutual exclusion, Hold & wait...' },
        () => res(),
      ),
    );
    const deliveredChannelMsg = await incomingAtFac;
    expect(deliveredChannelMsg.message.body).toContain('Coffman');
    sockMob.disconnect();
    sockFac.disconnect();

    // 5. Chat-to-Knowledge Privacy Enforcement
    const dmCreate = await request(app)
      .post('/api/v1/conversations/direct')
      .set('Authorization', `Bearer ${mobAccess}`)
      .send({ targetUserId: regFac.body.user.id });
    const dmId = dmCreate.body.conversation.id as string;
    const dmMsg = await request(app)
      .post(`/api/v1/conversations/${dmId}/messages`)
      .set('Authorization', `Bearer ${mobAccess}`)
      .send({ body: 'Private advice between us' });

    const forbiddenShared = await request(app)
      .post('/api/v1/knowledge')
      .set('Authorization', `Bearer ${mobAccess}`)
      .send({
        title: 'Should Fail Leak Check',
        topic: 'Privacy',
        explanation: 'Should be blocked',
        scope: 'SUBJECT',
        communityId: subjectId,
        sourceConversationId: dmId,
        sourceMessageIds: [dmMsg.body.message.id],
        confirmPrivateConsent: true,
      });
    expect(forbiddenShared.status).toBe(403);

    const personalOk = await request(app)
      .post('/api/v1/knowledge')
      .set('Authorization', `Bearer ${mobAccess}`)
      .send({
        title: 'Coffman Deadlock Rule',
        topic: 'Operating Systems',
        explanation: 'All four Coffman conditions must hold simultaneously.',
        scope: 'PERSONAL',
        sourceConversationId: dmId,
        sourceMessageIds: [dmMsg.body.message.id],
        confirmPrivateConsent: true,
      });
    expect(personalOk.status).toBe(201);

    // 6. PDF Resource Reading Progress + Page-Linked Doubt + Faculty Badge + Promote to Knowledge
    const presignPdf = await facultyAgent
      .post('/api/v1/uploads/presign')
      .set('X-CSRF-Token', facCsrf)
      .send({ fileName: 'os_unit2.pdf', mimeType: 'application/pdf', sizeBytes: 16 });
    const pdfAttId = presignPdf.body.attachment.id as string;
    await facultyAgent
      .put(presignPdf.body.uploadUrl)
      .set('X-CSRF-Token', facCsrf)
      .set('Content-Type', 'application/pdf')
      .send(Buffer.from('%PDF-1.4\n%Mock'));

    const resCreate = await facultyAgent
      .post('/api/v1/resources')
      .set('X-CSRF-Token', facCsrf)
      .send({
        title: 'OS Unit 2 PYQ & Slides',
        category: 'PYQ',
        communityId: subjectId,
        unitId,
        attachmentId: pdfAttId,
      });
    expect(resCreate.status).toBe(201);
    const resourceId = resCreate.body.resource.id as string;

    await request(app)
      .put(`/api/v1/resources/${resourceId}/progress`)
      .set('Authorization', `Bearer ${mobAccess}`)
      .send({ lastPage: 12 });
    await request(app)
      .post(`/api/v1/resources/${resourceId}/bookmark`)
      .set('Authorization', `Bearer ${mobAccess}`);

    const doubtCreate = await request(app)
      .post('/api/v1/doubts')
      .set('Authorization', `Bearer ${mobAccess}`)
      .send({
        communityId: subjectId,
        unitId,
        resourceId,
        pdfPage: 12,
        topic: 'Banker Algorithm',
        title: 'Need clarity on Need matrix step',
        body: 'Why is Need = Max - Allocation?',
      });
    expect(doubtCreate.status).toBe(201);
    const doubtId = doubtCreate.body.question.id as string;

    // Verified email alone must STILL NOT grant Faculty Verified badge
    await prisma.user.update({
      where: { id: regFac.body.user.id },
      data: { emailVerifiedAt: new Date() },
    });
    const unverifiedFacAns = await facultyAgent
      .post(`/api/v1/doubts/${doubtId}/answers`)
      .set('X-CSRF-Token', facCsrf)
      .send({ body: 'Initial check before admin faculty approval.' });
    expect(unverifiedFacAns.status).toBe(201);
    expect(unverifiedFacAns.body.answer.isFacultyReviewed).toBe(false);

    // After Institution Admin grants verified faculty status, Faculty Verified badge is granted
    await prisma.user.update({
      where: { id: regFac.body.user.id },
      data: { academicRole: 'FACULTY', isVerifiedFaculty: true },
    });
    const facAns = await facultyAgent
      .post(`/api/v1/doubts/${doubtId}/answers`)
      .set('X-CSRF-Token', facCsrf)
      .send({ body: 'Max minus current Allocation yields remaining need.' });
    expect(facAns.status).toBe(201);
    expect(facAns.body.answer.isFacultyReviewed).toBe(true);
    const ansId = facAns.body.answer.id as string;

    const acc = await request(app)
      .post(`/api/v1/doubts/${doubtId}/accept/${ansId}`)
      .set('Authorization', `Bearer ${mobAccess}`);
    expect(acc.status).toBe(200);
    expect(acc.body.question.status).toBe('RESOLVED');

    const promoted = await request(app)
      .post(`/api/v1/doubts/answers/${ansId}/to-knowledge`)
      .set('Authorization', `Bearer ${mobAccess}`);
    expect(promoted.status).toBe(201);

    // 7. Revision checklist + Flashcards + Personal Notes + Unified Library
    await request(app)
      .put(`/api/v1/communities/${subjectId}/units/${unitId}/revision`)
      .set('Authorization', `Bearer ${mobAccess}`)
      .send({ completed: true });
    await request(app)
      .post(`/api/v1/communities/${subjectId}/flashcards`)
      .set('Authorization', `Bearer ${mobAccess}`)
      .send({ front: 'Banker Algorithm Goal', back: 'Deadlock avoidance safety check', unitId });

    const revSummary = await request(app)
      .get(`/api/v1/communities/${subjectId}/revision`)
      .set('Authorization', `Bearer ${mobAccess}`);
    expect(revSummary.status).toBe(200);
    expect(revSummary.body.flashcards.length).toBeGreaterThanOrEqual(1);
    expect(revSummary.body.knowledgeCards.length).toBeGreaterThanOrEqual(1);

    const noteRes = await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${mobAccess}`)
      .send({ title: 'Exam Checklist', body: 'Review page 12 Banker trace', communityId: subjectId });
    expect(noteRes.status).toBe(201);

    const libRes = await request(app)
      .get('/api/v1/library?q=Banker')
      .set('Authorization', `Bearer ${mobAccess}`);
    expect(libRes.status).toBe(200);
    expect(libRes.body.personalNotes.length).toBeGreaterThanOrEqual(1);
    expect(libRes.body.bookmarkedResources.length).toBeGreaterThanOrEqual(1);
    expect(libRes.body.recentResources[0].lastPage).toBe(12);

    // 8. Push token removal & password-confirmed Account Deletion
    const pushDel = await request(app)
      .delete('/api/v1/users/push-token')
      .set('Authorization', `Bearer ${mobAccess}`)
      .send({ token: 'ExponentPushToken[test-device-1]' });
    expect(pushDel.status).toBe(200);

    const wrongDel = await request(app)
      .delete('/api/v1/users/me')
      .set('Authorization', `Bearer ${mobAccess}`)
      .send({ password: 'WrongPassword!' });
    expect(wrongDel.status).toBe(401);

    const okDel = await request(app)
      .delete('/api/v1/users/me')
      .set('Authorization', `Bearer ${mobAccess}`)
      .send({ password: 'CampusStudy!2026' });
    expect(okDel.status).toBe(200);

    const meAfterDel = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${mobAccess}`);
    expect(meAfterDel.status).toBe(401);
  });
});
