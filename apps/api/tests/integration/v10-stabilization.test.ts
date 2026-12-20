import http from 'node:http';
import crypto from 'node:crypto';
import request from 'supertest';
import { io as ioClient } from 'socket.io-client';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/lib/prisma.js';
import { attachSocketServer } from '../../src/socket/index.js';

const app = createApp();

// Minimal valid 1x1 PNG buffer (67 bytes)
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

async function createVerifiedUser(suffix: string) {
  const email = `v10-${suffix}@campuschat.example`;
  await request(app)
    .post('/api/v1/auth/register')
    .set('X-Auth-Mode', 'bearer')
    .send({
      email,
      displayName: `V10 User ${suffix}`,
      password: 'CampusStudy!2026',
    })
    .expect(201);

  const otpRes = await request(app)
    .get(`/api/v1/auth/__test/last-email-otp?email=${encodeURIComponent(email)}`)
    .expect(200);

  const verifyRes = await request(app)
    .post('/api/v1/auth/email/verify-otp')
    .set('X-Auth-Mode', 'bearer')
    .send({ email, code: otpRes.body.code, purpose: 'VERIFY_EMAIL' })
    .expect(200);

  return {
    token: verifyRes.body.accessToken as string,
    user: verifyRes.body.user as { id: string; displayName: string; email: string; avatarUrl: string | null },
  };
}

describe('V10 Functional Stabilization (Uploads, Idempotency, Avatar Sync & Retired Update Replies)', () => {
  it('enforces exact presigned upload byte size, cleans up failed/cancelled unlinked uploads, and blocks deleting linked files', async () => {
    const suffix = crypto.randomBytes(4).toString('hex');
    const alice = await createVerifiedUser(`up-${suffix}`);
    const bob = await createVerifiedUser(`upb-${suffix}`);

    // 1. Mismatched presign declaration (e.g. stale fallback 50000 vs actual 68 bytes) rejects and cleans up orphan record
    const mismatchPresign = await request(app)
      .post('/api/v1/uploads/presign')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({
        fileName: 'avatar.png',
        mimeType: 'image/png',
        sizeBytes: 50000,
      })
      .expect(201);

    const mismatchId = mismatchPresign.body.attachment.id as string;
    const mismatchUpload = await request(app)
      .put(mismatchPresign.body.uploadUrl as string)
      .set('Authorization', `Bearer ${alice.token}`)
      .set('Content-Type', 'image/png')
      .send(TINY_PNG)
      .expect(400);
    expect(mismatchUpload.body.error.message).toMatch(/Uploaded file size does not match presigned declaration/i);

    // Client cleans up failed presigned attachment cleanly via DELETE /:id
    await request(app)
      .delete(`/api/v1/uploads/${mismatchId}`)
      .set('Authorization', `Bearer ${alice.token}`)
      .expect(200);

    const cleanedRow = await prisma.attachment.findUnique({ where: { id: mismatchId } });
    expect(cleanedRow).toBeNull();

    // 2. Cancelled unlinked upload can be cleaned up cleanly via DELETE /:id
    const cancelPresign = await request(app)
      .post('/api/v1/uploads/presign')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({
        fileName: 'cancelled.png',
        mimeType: 'image/png',
        sizeBytes: TINY_PNG.length,
      })
      .expect(201);

    const cancelId = cancelPresign.body.attachment.id as string;
    await request(app)
      .delete(`/api/v1/uploads/${cancelId}`)
      .set('Authorization', `Bearer ${alice.token}`)
      .expect(200);
    expect(await prisma.attachment.findUnique({ where: { id: cancelId } })).toBeNull();

    // 3. Valid exact-byte upload succeeds and cannot be deleted once linked to a message
    const validPresign = await request(app)
      .post('/api/v1/uploads/presign')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({
        fileName: 'photo.png',
        mimeType: 'image/png',
        sizeBytes: TINY_PNG.length,
      })
      .expect(201);

    await request(app)
      .put(validPresign.body.uploadUrl as string)
      .set('Authorization', `Bearer ${alice.token}`)
      .set('Content-Type', 'image/png')
      .send(TINY_PNG)
      .expect(200);

    const dm = await request(app)
      .post('/api/v1/conversations/direct')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ targetUserId: bob.user.id })
      .expect(201);

    await request(app)
      .post(`/api/v1/conversations/${dm.body.conversation.id}/messages`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ body: '', attachmentIds: [validPresign.body.attachment.id] })
      .expect(201);

    const delLinked = await request(app)
      .delete(`/api/v1/uploads/${validPresign.body.attachment.id}`)
      .set('Authorization', `Bearer ${alice.token}`)
      .expect(400);
    expect(delLinked.body.error.code).toBe('ATTACHMENT_IN_USE');
  });

  it('prevents duplicate DB messages under concurrent clientTempId retries while preserving identical-text separate sends', async () => {
    const suffix = crypto.randomBytes(4).toString('hex');
    const alice = await createVerifiedUser(`msg-${suffix}`);
    const bob = await createVerifiedUser(`msgb-${suffix}`);

    const dm = await request(app)
      .post('/api/v1/conversations/direct')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ targetUserId: bob.user.id })
      .expect(201);
    const convId = dm.body.conversation.id as string;

    const sharedTempId = `v10-race-${suffix}`;
    const [r1, r2] = await Promise.all([
      request(app)
        .post(`/api/v1/conversations/${convId}/messages`)
        .set('Authorization', `Bearer ${alice.token}`)
        .send({ body: 'Single delivery guarantee', clientTempId: sharedTempId }),
      request(app)
        .post(`/api/v1/conversations/${convId}/messages`)
        .set('Authorization', `Bearer ${alice.token}`)
        .send({ body: 'Single delivery guarantee', clientTempId: sharedTempId }),
    ]);

    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r1.body.message.id).toBe(r2.body.message.id);
    expect(r1.body.message.clientMessageId).toBe(sharedTempId);

    const dedupCount = await prisma.message.count({
      where: { conversationId: convId, clientMessageId: sharedTempId },
    });
    expect(dedupCount).toBe(1);

    // 10 intentional messages including identical text with distinct clientTempIds must create 10 separate rows
    for (let i = 0; i < 10; i++) {
      await request(app)
        .post(`/api/v1/conversations/${convId}/messages`)
        .set('Authorization', `Bearer ${alice.token}`)
        .send({
          body: i < 2 ? 'Ok' : `Rapid message ${i}`,
          clientTempId: `v10-seq-${suffix}-${i}`,
        })
        .expect(201);
    }

    const totalCount = await prisma.message.count({ where: { conversationId: convId } });
    expect(totalCount).toBe(11);
  });

  it('persists avatar updates across conversations/me and returns 410 for retired Update replies', async () => {
    const suffix = crypto.randomBytes(4).toString('hex');
    const owner = await createVerifiedUser(`av-${suffix}`);
    const peer = await createVerifiedUser(`avp-${suffix}`);

    const presign = await request(app)
      .post('/api/v1/uploads/presign')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        fileName: 'pfp.png',
        mimeType: 'image/png',
        sizeBytes: TINY_PNG.length,
      })
      .expect(201);

    await request(app)
      .put(presign.body.uploadUrl as string)
      .set('Authorization', `Bearer ${owner.token}`)
      .set('Content-Type', 'image/png')
      .send(TINY_PNG)
      .expect(200);

    const dm = await request(app)
      .post('/api/v1/conversations/direct')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ targetUserId: peer.user.id })
      .expect(201);

    await request(app)
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ avatarUrl: presign.body.attachment.url })
      .expect(200);

    const meRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    expect(meRes.body.user.avatarUrl).toBe(presign.body.attachment.url);

    const peerConvs = await request(app)
      .get('/api/v1/conversations')
      .set('Authorization', `Bearer ${peer.token}`)
      .expect(200);
    const matchingDm = (peerConvs.body.conversations as Array<{
      id: string;
      participants: Array<{ user: { id: string; avatarUrl: string | null } }>;
    }>).find((c) => c.id === dm.body.conversation.id);
    const ownerPart = matchingDm?.participants.find((p) => p.user.id === owner.user.id);
    expect(ownerPart?.user.avatarUrl).toBe(presign.body.attachment.url);

    const subj = await request(app)
      .post('/api/v1/communities')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: `Algorithms ${suffix}`, subjectKind: 'PEER_STUDY', visibility: 'PRIVATE' })
      .expect(201);

    const ann = await request(app)
      .post(`/api/v1/announcements/subjects/${subj.body.community.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: 'Exam Schedule', content: 'Friday 9 AM', announcementType: 'EXAM' })
      .expect(201);

    const rep = await request(app)
      .post(`/api/v1/announcements/${ann.body.announcement.id}/replies`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ body: 'Any syllabus change?' })
      .expect(410);
    expect(rep.body.error.code).toBe('REPLIES_RETIRED');
  });

  it('V11: supports direct phone/email discovery without saving contact, enforces verified-phone ownership, edits contacts safely, and clears stale typing on send/disconnect', async () => {
    const suffix = crypto.randomBytes(4).toString('hex');
    const alice = await createVerifiedUser(`v11a-${suffix}`);
    const bob = await createVerifiedUser(`v11b-${suffix}`);
    const charlie = await createVerifiedUser(`v11c-${suffix}`);

    // Unverified phone must NOT be discoverable via lookup even if phoneDiscoverable=true
    const bobPhone = `+91987${String(Date.now()).slice(-7)}`;
    await prisma.user.update({
      where: { id: bob.user.id },
      data: { phoneNumber: bobPhone, phoneVerifiedAt: null, phoneDiscoverable: true },
    });
    const unverifiedLookup = await request(app)
      .post('/api/v1/contacts/lookup')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ identifier: bobPhone })
      .expect(200);
    expect(unverifiedLookup.body.status).toBe('UNAVAILABLE');

    // Partial phone query must fail exact validation
    await request(app)
      .post('/api/v1/contacts/lookup')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ identifier: '9876' })
      .expect(400);

    // Verified phone + discoverable user IS matched via normalized spaces/hyphens format
    await prisma.user.update({
      where: { id: bob.user.id },
      data: { phoneVerifiedAt: new Date(), phoneDiscoverable: true },
    });
    const spacedPhone = `${bobPhone.slice(0, 3)} ${bobPhone.slice(3, 8)}-${bobPhone.slice(8)}`;
    const verifiedLookup = await request(app)
      .post('/api/v1/contacts/lookup')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ identifier: spacedPhone })
      .expect(200);
    expect(verifiedLookup.body.status).toBe('FOUND');
    expect(verifiedLookup.body.user.id).toBe(bob.user.id);
    expect(verifiedLookup.body.canDirectMessage).toBe(true);
    expect(verifiedLookup.body.savedContactId).toBeNull();

    // Start direct conversation with unsaved Bob concurrently -> only 1 conversation created
    const [dm1, dm2] = await Promise.all([
      request(app)
        .post('/api/v1/conversations/direct')
        .set('Authorization', `Bearer ${alice.token}`)
        .send({ targetUserId: bob.user.id }),
      request(app)
        .post('/api/v1/conversations/direct')
        .set('Authorization', `Bearer ${alice.token}`)
        .send({ targetUserId: bob.user.id }),
    ]);
    expect(dm1.status).toBe(201);
    expect(dm2.status).toBe(201);
    expect(dm1.body.conversation.id).toBe(dm2.body.conversation.id);
    const convId = dm1.body.conversation.id as string;

    // Unsaved Bob receives and replies cleanly; Alice saves Bob from contactUserId, edits name, then removes contact -> conversation remains intact!
    await request(app)
      .post(`/api/v1/conversations/${convId}/messages`)
      .set('Authorization', `Bearer ${bob.token}`)
      .send({ body: 'Hi Alice without saving contact!' })
      .expect(201);

    const saved = await request(app)
      .post('/api/v1/contacts')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ displayName: 'Bob Unedited', contactUserId: bob.user.id })
      .expect(201);

    const edited = await request(app)
      .patch(`/api/v1/contacts/${saved.body.contact.id}`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ displayName: 'Bob Updated' })
      .expect(200);
    expect(edited.body.contact.displayName).toBe('Bob Updated');

    await request(app)
      .delete(`/api/v1/contacts/${saved.body.contact.id}`)
      .set('Authorization', `Bearer ${alice.token}`)
      .expect(200);

    const msgsStillThere = await request(app)
      .get(`/api/v1/conversations/${convId}/messages`)
      .set('Authorization', `Bearer ${alice.token}`)
      .expect(200);
    expect(msgsStillThere.body.messages.some((m: { body: string }) => m.body === 'Hi Alice without saving contact!')).toBe(true);

    // Blocked user & allowDirectMessages=false must not be discoverable/messageable
    await request(app)
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${charlie.token}`)
      .send({ allowDirectMessages: false })
      .expect(200);
    const restrictedLookup = await request(app)
      .post('/api/v1/contacts/lookup')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ identifier: charlie.user.email })
      .expect(200);
    expect(restrictedLookup.body.canDirectMessage).toBe(false);

    // Real Socket.IO typing auto-clear on message:send and disconnect + latency check
    const server = http.createServer(app);
    attachSocketServer(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const wsUrl = `http://127.0.0.1:${addr.port}`;

    const aliceSock = ioClient(wsUrl, { auth: { token: alice.token }, transports: ['websocket'] });
    const bobSock = ioClient(wsUrl, { auth: { token: bob.token }, transports: ['websocket'] });

    try {
      await Promise.all([
        new Promise<void>((r) => aliceSock.on('connect', r)),
        new Promise<void>((r) => bobSock.on('connect', r)),
      ]);
      await new Promise<void>((r) => aliceSock.emit('conversation:join', { conversationId: convId }, () => r()));
      await new Promise<void>((r) => bobSock.emit('conversation:join', { conversationId: convId }, () => r()));

      const typingEvents: Array<{ isTyping: boolean; at?: number }> = [];
      bobSock.on('typing:update', (evt: { isTyping: boolean; at?: number }) => typingEvents.push(evt));

      aliceSock.emit('typing:start', { conversationId: convId });
      await new Promise((r) => setTimeout(r, 120));
      expect(typingEvents.some((e) => e.isTyping === true)).toBe(true);

      const sendStartedAt = Date.now();
      await new Promise<void>((resolve, reject) => {
        aliceSock.emit(
          'message:send',
          { conversationId: convId, body: 'Clear typing on send', clientTempId: `t-v11-${suffix}` },
          (ack: { ok: boolean }) => (ack.ok ? resolve() : reject(new Error('ack failed'))),
        );
      });
      const ackMs = Date.now() - sendStartedAt;
      expect(ackMs).toBeLessThan(2000);
      await new Promise((r) => setTimeout(r, 120));
      expect(typingEvents[typingEvents.length - 1]?.isTyping).toBe(false);

      // Emit typing:start then disconnect Alice -> Bob receives automatic typing stop
      aliceSock.emit('typing:start', { conversationId: convId });
      await new Promise((r) => setTimeout(r, 100));
      aliceSock.disconnect();
      await new Promise((r) => setTimeout(r, 150));
      expect(typingEvents[typingEvents.length - 1]?.isTyping).toBe(false);
    } finally {
      aliceSock.disconnect();
      bobSock.disconnect();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('V12: supports Bearer PDF/PPTX/DOCX uploads without CSRF cookies, idempotent finalize, and strict unauthorized 403 isolation', async () => {
    const suffix = crypto.randomBytes(4).toString('hex');
    const alice = await createVerifiedUser(`v12a-${suffix}`);
    const bob = await createVerifiedUser(`v12b-${suffix}`);
    const eve = await createVerifiedUser(`v12e-${suffix}`);

    // Direct conversation Alice -> Bob (without Eve)
    const dmRes = await request(app)
      .post('/api/v1/conversations/direct')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ targetUserId: bob.user.id })
      .expect(201);
    const convId = dmRes.body.conversation.id as string;

    const samples = [
      {
        name: 'Operating_Systems_Unit_2.pdf',
        mime: 'application/pdf',
        buf: Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF'),
      },
      {
        name: 'Architecture_Slides.pptx',
        mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        buf: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]),
      },
      {
        name: 'Lab_Report.docx',
        mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        buf: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00]),
      },
    ];

    const attachmentIds: string[] = [];
    const fileUrls: string[] = [];
    for (const s of samples) {
      const presign = await request(app)
        .post('/api/v1/uploads/presign')
        .set('Authorization', `Bearer ${alice.token}`)
        .send({ fileName: s.name, mimeType: s.mime, sizeBytes: s.buf.length })
        .expect(201);

      await request(app)
        .put(presign.body.uploadUrl as string)
        .set('Authorization', `Bearer ${alice.token}`)
        .set('Content-Type', s.mime)
        .send(s.buf)
        .expect(200);

      // Idempotent finalize works repeatedly
      const fin1 = await request(app)
        .post(`/api/v1/uploads/${presign.body.attachment.id}/finalize`)
        .set('Authorization', `Bearer ${alice.token}`)
        .expect(200);
      const fin2 = await request(app)
        .post(`/api/v1/uploads/${presign.body.attachment.id}/finalize`)
        .set('Authorization', `Bearer ${alice.token}`)
        .expect(200);
      expect(fin1.body.sha256Hash).toBeTruthy();
      expect(fin2.body.sha256Hash).toBe(fin1.body.sha256Hash);

      attachmentIds.push(presign.body.attachment.id as string);
      fileUrls.push(presign.body.attachment.url as string);
    }

    // Send message with attachment + retry identical clientTempId -> no duplicate DB message
    const clientTempId = `v12-att-${suffix}`;
    const m1 = await request(app)
      .post(`/api/v1/conversations/${convId}/messages`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ body: 'Unit 2 materials', attachmentIds, clientTempId })
      .expect(201);
    const m2 = await request(app)
      .post(`/api/v1/conversations/${convId}/messages`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ body: 'Unit 2 materials', attachmentIds, clientTempId })
      .expect(201);
    expect(m2.body.message.id).toBe(m1.body.message.id);

    // Bob can read/download every attachment; Eve (non-participant) receives 403
    for (const fileUrl of fileUrls) {
      await request(app).get(fileUrl).set('Authorization', `Bearer ${bob.token}`).expect(200);
      await request(app).get(fileUrl).set('Authorization', `Bearer ${eve.token}`).expect(403);
    }
  });
});
