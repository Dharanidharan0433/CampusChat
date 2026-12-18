import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/lib/prisma.js';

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
});
