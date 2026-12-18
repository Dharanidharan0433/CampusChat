import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';

const app = createApp();

async function createVerifiedUser(suffix: string) {
  const email = `v8-${suffix}@campuschat.example`;
  await request(app)
    .post('/api/v1/auth/register')
    .set('X-Auth-Mode', 'bearer')
    .send({
      email,
      displayName: `V8 User ${suffix}`,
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
    user: verifyRes.body.user as { id: string; displayName: string; email: string },
  };
}

describe('V8 Messaging, Media, Group Permissions & Delta Sync', () => {
  it('supports voice notes/audio & video uploads, magic-byte validation, inline Range streaming, and categorized shared-media', async () => {
    const suffix = crypto.randomBytes(4).toString('hex');
    const alice = await createVerifiedUser(`alice-${suffix}`);
    const bob = await createVerifiedUser(`bob-${suffix}`);

    // Group creation with both members
    const groupRes = await request(app)
      .post('/api/v1/conversations/group')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({
        title: 'V8 Audio Video Group',
        participantIds: [bob.user.id],
      })
      .expect(201);

    const convId = groupRes.body.conversation.id as string;

    // Upload fake bytes pretending to be audio/ogg -> should reject
    const badPresign = await request(app)
      .post('/api/v1/uploads/presign')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({
        fileName: 'spoof.ogg',
        mimeType: 'audio/ogg',
        sizeBytes: 32,
        isVoiceNote: true,
        durationMs: 3200,
      })
      .expect(201);

    await request(app)
      .put(`/api/v1/uploads/relay/${badPresign.body.attachment.id}`)
      .set('Authorization', `Bearer ${alice.token}`)
      .set('Content-Type', 'audio/ogg')
      .send(Buffer.from('NOT_A_REAL_OGG_FILE_BYTES_123456'))
      .expect(400);

    // Valid OggS voice note upload
    const oggBuffer = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(60, 0x22)]);
    const oggPresign = await request(app)
      .post('/api/v1/uploads/presign')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({
        fileName: 'voice-note.ogg',
        mimeType: 'audio/ogg',
        sizeBytes: oggBuffer.length,
        isVoiceNote: true,
        durationMs: 4200,
      })
      .expect(201);

    await request(app)
      .put(`/api/v1/uploads/relay/${oggPresign.body.attachment.id}`)
      .set('Authorization', `Bearer ${alice.token}`)
      .set('Content-Type', 'audio/ogg')
      .send(oggBuffer)
      .expect(200);

    const finalizedOgg = await request(app)
      .post(`/api/v1/uploads/${oggPresign.body.attachment.id}/finalize`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({})
      .expect(200);

    expect(finalizedOgg.body.attachment.isVoiceNote).toBe(true);
    expect(finalizedOgg.body.attachment.durationMs).toBe(4200);

    // Attach voice note + URL link message
    const voiceMsgRes = await request(app)
      .post(`/api/v1/conversations/${convId}/messages`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({
        body: 'Quick voice update and reference https://campuschat-app.onrender.com',
        type: 'AUDIO',
        attachmentIds: [finalizedOgg.body.attachment.id],
      })
      .expect(201);

    expect(voiceMsgRes.body.message.attachments[0].isVoiceNote).toBe(true);
    expect(voiceMsgRes.body.message.attachments[0].durationMs).toBe(4200);

    // Verify HTTP Range (206) + inline disposition on local upload streaming
    const fileUrl = finalizedOgg.body.attachment.url as string;
    const rangeRes = await request(app)
      .get(fileUrl)
      .set('Authorization', `Bearer ${bob.token}`)
      .set('Range', 'bytes=0-15')
      .expect(206);
    expect(rangeRes.headers['accept-ranges']).toBe('bytes');
    expect(rangeRes.headers['content-range']).toMatch(/^bytes 0-15\/\d+/);
    expect(rangeRes.headers['content-disposition']).toMatch(/^inline;/);

    // Check shared-media categorization (audio vs links)
    const mediaRes = await request(app)
      .get(`/api/v1/conversations/${convId}/shared-media`)
      .set('Authorization', `Bearer ${bob.token}`)
      .expect(200);
    expect(mediaRes.body.audio.length).toBe(1);
    expect(mediaRes.body.links.length).toBe(1);
    expect(mediaRes.body.links[0].url).toContain('https://campuschat-app.onrender.com');
  });

  it('enforces group postingPolicy ADMINS_ONLY, returns conversation context in GET /messages, and supports ?after= delta sync', async () => {
    const suffix = crypto.randomBytes(4).toString('hex');
    const owner = await createVerifiedUser(`owner-${suffix}`);
    const member = await createVerifiedUser(`member-${suffix}`);

    const grp = await request(app)
      .post('/api/v1/conversations/group')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        title: 'Placement Announcements',
        participantIds: [member.user.id],
      })
      .expect(201);
    const convId = grp.body.conversation.id as string;

    // Member posts before restriction -> allowed
    const firstMsg = await request(app)
      .post(`/api/v1/conversations/${convId}/messages`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ body: 'First check-in message' })
      .expect(201);

    // Restrict group to ADMINS_ONLY and disable membersCanInvite
    const patched = await request(app)
      .patch(`/api/v1/conversations/${convId}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ postingPolicy: 'ADMINS_ONLY', membersCanInvite: false })
      .expect(200);
    expect(patched.body.conversation.postingPolicy).toBe('ADMINS_ONLY');
    expect(patched.body.conversation.membersCanInvite).toBe(false);

    // Member cannot invite or post
    await request(app)
      .post(`/api/v1/conversations/${convId}/invites`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({})
      .expect(403);

    await request(app)
      .post(`/api/v1/conversations/${convId}/messages`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ body: 'Should be blocked' })
      .expect(403);

    // Owner CAN still post in ADMINS_ONLY group
    const ownerMsg = await request(app)
      .post(`/api/v1/conversations/${convId}/messages`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ body: 'Admin announcement inside group' })
      .expect(201);

    // Initial GET /messages returns full conversation metadata for chat headers
    const initialList = await request(app)
      .get(`/api/v1/conversations/${convId}/messages`)
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);
    expect(initialList.body.conversation?.id).toBe(convId);
    expect(initialList.body.conversation?.title).toBe('Placement Announcements');
    expect(initialList.body.conversation?.postingPolicy).toBe('ADMINS_ONLY');

    // Delta sync ?after= returns only messages newer than cursor
    const msgList = await request(app)
      .get(`/api/v1/conversations/${convId}/messages?after=${encodeURIComponent(firstMsg.body.message.createdAt)}`)
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);

    expect(msgList.body.messages.some((m: { id: string }) => m.id === ownerMsg.body.message.id)).toBe(true);
    expect(msgList.body.messages.some((m: { id: string }) => m.id === firstMsg.body.message.id)).toBe(false);
  });
});
