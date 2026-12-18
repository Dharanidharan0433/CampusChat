import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';

const app = createApp();

async function createVerifiedUser(suffix: string) {
  const email = `v9-${suffix}@campuschat.example`;
  await request(app)
    .post('/api/v1/auth/register')
    .set('X-Auth-Mode', 'bearer')
    .send({
      email,
      displayName: `V9 User ${suffix}`,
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
    refreshToken: verifyRes.body.refreshToken as string,
    user: verifyRes.body.user as { id: string; displayName: string; email: string },
  };
}

describe('V9 Security, Subject Folders, Synced Updates & Safe Legacy Export', () => {
  it('enforces CSRF strictly without bare X-Auth-Mode bypass and supports verified Bearer + refresh', async () => {
    const suffix = crypto.randomBytes(4).toString('hex');
    const alice = await createVerifiedUser(`csrf-${suffix}`);

    // Forged X-Auth-Mode header without valid Bearer JWT must fail with 401
    await request(app)
      .post('/api/v1/communities')
      .set('X-Auth-Mode', 'bearer')
      .send({ name: 'Should Fail', subjectKind: 'PEER_STUDY', visibility: 'PRIVATE' })
      .expect(401);

    // Invalid Bearer token must fail with 401 TOKEN_EXPIRED
    await request(app)
      .post('/api/v1/communities')
      .set('Authorization', 'Bearer invalid.jwt.token')
      .send({ name: 'Should Fail', subjectKind: 'PEER_STUDY', visibility: 'PRIVATE' })
      .expect(401);

    // Cookie login + missing CSRF header must reject with 403 CSRF_TOKEN_INVALID
    const cookieAgent = request.agent(app);
    await cookieAgent
      .post('/api/v1/auth/login')
      .send({ identifier: alice.user.email, password: 'CampusStudy!2026' })
      .expect(200);

    const csrfErr = await cookieAgent
      .post('/api/v1/communities')
      .send({ name: 'No CSRF Header' })
      .expect(403);
    expect(csrfErr.body.error.code).toBe('CSRF_TOKEN_INVALID');

    // Cookie-less refresh with valid refreshToken rotates session without cookies/CSRF
    const refreshed = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: alice.refreshToken })
      .expect(200);
    expect(refreshed.body.accessToken).toBeTruthy();
    expect(refreshed.body.refreshToken).toBeTruthy();
  });

  it('supports Subject Materials folders, subfolders, move, rename, safe folder delete, and member isolation', async () => {
    const suffix = crypto.randomBytes(4).toString('hex');
    const owner = await createVerifiedUser(`owner-${suffix}`);
    const outsider = await createVerifiedUser(`outsider-${suffix}`);

    const commRes = await request(app)
      .post('/api/v1/communities')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: `Algorithms ${suffix}`, subjectKind: 'PEER_STUDY', visibility: 'PRIVATE' })
      .expect(201);
    const subjectId = commRes.body.community.id as string;

    // Create root folder + subfolder
    const rootFolderRes = await request(app)
      .post('/api/v1/resources/folders')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Week 1', communityId: subjectId })
      .expect(201);
    const rootFolderId = rootFolderRes.body.folder.id as string;

    const subFolderRes = await request(app)
      .post('/api/v1/resources/folders')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Lecture Slides', communityId: subjectId, parentId: rootFolderId })
      .expect(201);
    const subFolderId = subFolderRes.body.folder.id as string;

    // Outsider cannot read or create folders in private subject
    await request(app)
      .get(`/api/v1/resources/folders?communityId=${subjectId}`)
      .set('Authorization', `Bearer ${outsider.token}`)
      .expect(403);
    await request(app)
      .post('/api/v1/resources/folders')
      .set('Authorization', `Bearer ${outsider.token}`)
      .send({ name: 'Hacked', communityId: subjectId })
      .expect(403);

    // Upload valid PDF into subfolder
    const pdfBytes = Buffer.from('%PDF-1.4\n%CampusChat V9 folder file\n%%EOF');
    const presign = await request(app)
      .post('/api/v1/uploads/presign')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ fileName: 'week1-slides.pdf', mimeType: 'application/pdf', sizeBytes: pdfBytes.length })
      .expect(201);
    await request(app)
      .put(`/api/v1/uploads/relay/${presign.body.attachment.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .set('Content-Type', 'application/pdf')
      .send(pdfBytes)
      .expect(200);

    const matRes = await request(app)
      .post('/api/v1/resources')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        title: 'Intro Slides',
        category: 'SLIDES',
        communityId: subjectId,
        folderId: subFolderId,
        attachmentId: presign.body.attachment.id,
      })
      .expect(201);
    const resourceId = matRes.body.resource.id as string;
    expect(matRes.body.resource.folderId).toBe(subFolderId);

    // Rename subfolder
    const renamed = await request(app)
      .patch(`/api/v1/resources/folders/${subFolderId}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Slides & Decks' })
      .expect(200);
    expect(renamed.body.folder.name).toBe('Slides & Decks');

    // Deleting subfolder moves files safely up to parent folder (rootFolderId) without losing resource
    await request(app)
      .delete(`/api/v1/resources/folders/${subFolderId}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);

    const listAfterDel = await request(app)
      .get(`/api/v1/resources?communityId=${subjectId}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    const foundRes = (listAfterDel.body.resources as Array<{ id: string; folderId: string | null }>).find(
      (r) => r.id === resourceId,
    );
    expect(foundRes?.folderId).toBe(rootFolderId);

    // Move resource to root (null) & rename title
    const moved = await request(app)
      .patch(`/api/v1/resources/${resourceId}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: 'Intro Slides Updated', folderId: null })
      .expect(200);
    expect(moved.body.resource.title).toBe('Intro Slides Updated');
    expect(moved.body.resource.folderId).toBeNull();
  });

  it('synchronizes Main Updates feed and Subject Updates feed from a single source of truth plus legacy export', async () => {
    const suffix = crypto.randomBytes(4).toString('hex');
    const owner = await createVerifiedUser(`upd-own-${suffix}`);
    const student = await createVerifiedUser(`upd-stu-${suffix}`);
    const outsider = await createVerifiedUser(`upd-out-${suffix}`);

    const commRes = await request(app)
      .post('/api/v1/communities')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: `DBMS ${suffix}`, subjectKind: 'PEER_STUDY', visibility: 'PRIVATE' })
      .expect(201);
    const subjectId = commRes.body.community.id as string;

    await request(app)
      .post(`/api/v1/communities/${subjectId}/enrollments`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ userIds: [student.user.id], role: 'MEMBER' })
      .expect(201);

    const created = await request(app)
      .post(`/api/v1/announcements/subjects/${subjectId}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        title: `Midterm Quiz ${suffix}`,
        content: 'Chapters 1 to 3.',
        announcementType: 'EXAM',
      })
      .expect(201);
    const annId = created.body.announcement.id as string;

    // Student sees update in both Main Updates feed & Subject Updates feed
    const mainUnread = await request(app)
      .get('/api/v1/announcements?filter=unread')
      .set('Authorization', `Bearer ${student.token}`)
      .expect(200);
    expect(mainUnread.body.unreadCount).toBe(1);
    expect((mainUnread.body.announcements as Array<{ id: string }>).some((a) => a.id === annId)).toBe(true);

    // Outsider cannot see unjoined subject updates
    const outsiderFeed = await request(app)
      .get('/api/v1/announcements')
      .set('Authorization', `Bearer ${outsider.token}`)
      .expect(200);
    expect((outsiderFeed.body.announcements as Array<{ id: string }>).some((a) => a.id === annId)).toBe(false);

    // Mark read -> disappears from unread filter in Main Updates and shows isRead=true in Subject Updates
    await request(app)
      .post(`/api/v1/announcements/${annId}/read`)
      .set('Authorization', `Bearer ${student.token}`)
      .send({})
      .expect(200);

    const subjFeedAfterRead = await request(app)
      .get(`/api/v1/announcements?communityId=${subjectId}`)
      .set('Authorization', `Bearer ${student.token}`)
      .expect(200);
    expect(subjFeedAfterRead.body.announcements[0].isRead).toBe(true);

    const mainUnreadAfterRead = await request(app)
      .get('/api/v1/announcements?filter=unread')
      .set('Authorization', `Bearer ${student.token}`)
      .expect(200);
    expect(mainUnreadAfterRead.body.unreadCount).toBe(0);

    // Mark unread via DELETE /:id/read -> appears again
    await request(app)
      .delete(`/api/v1/announcements/${annId}/read`)
      .set('Authorization', `Bearer ${student.token}`)
      .expect(200);
    const mainUnreadAfterReset = await request(app)
      .get('/api/v1/announcements?filter=unread')
      .set('Authorization', `Bearer ${student.token}`)
      .expect(200);
    expect(mainUnreadAfterReset.body.unreadCount).toBe(1);

    // Safe personal archive JSON export works without destructively removing user data
    const exportRes = await request(app)
      .get('/api/v1/library/export')
      .set('Authorization', `Bearer ${student.token}`)
      .expect(200);
    expect(exportRes.body.exportedAt).toBeTruthy();
    expect(Array.isArray(exportRes.body.personalNotes)).toBe(true);
  });
});
