import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { completeEmailOtpVerification, getE2eApiBase } from './helpers';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2Z0AAAAASUVORK5CYII=',
  'base64',
);

const SCREENSHOT_DIR = path.resolve(process.cwd(), 'docs/screenshots/after');

test.describe('CampusChat V6 Mandatory 3-Session Verification Suite', () => {
  test('verifies mandatory Email OTP block, contact matching/dedup/reconcile, 0-member groups, header Subject Add Members + student->faculty role isolation, avatar upload/auth, and Library privacy across 3 sessions', async ({
    browser,
  }) => {
    test.setTimeout(150_000);
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const apiBase = getE2eApiBase();
    const suffix = Date.now();
    const phBase = String(suffix).slice(-6);

    const ctx1 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const ctx3 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page1 = await ctx1.newPage();
    const page2 = await ctx2.newPage();
    const page3 = await ctx3.newPage();

    const email1 = `session1_${suffix}@gmail.com`;
    const email2 = `session2_${suffix}@gmail.com`;
    const email3 = `session3_${suffix}@gmail.com`;
    const phone2 = `+14155${phBase}`;
    const phone3 = `+14156${phBase}`;

    // 1. Register Session 2 BEFORE verifying to test unverified enforcement + contact "Not available"
    await page2.goto('/register');
    await page2.getByLabel('Full Name').fill(`Member Two ${suffix}`);
    await page2.getByLabel('Email Address').fill(email2);
    await page2.getByLabel('Phone Number').fill(`4155${phBase}`);
    await page2.getByLabel(/^Password$/i).fill('calmmeadows');
    await page2.getByLabel(/Confirm Password/i).fill('calmmeadows');
    await page2.getByRole('button', { name: /Create Account/i }).click();
    await expect(page2).toHaveURL(/\/verify-email/);

    // Verify unverified user cannot access protected routes in browser or protected API
    await page2.goto('/chats');
    await expect(page2).toHaveURL(/\/(login|verify-email)/);
    const unverifiedLoginRes = await fetch(`${apiBase}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Auth-Mode': 'bearer' },
      body: JSON.stringify({ identifier: email2, password: 'calmmeadows' }),
    });
    expect(unverifiedLoginRes.status).toBe(401);
    const unverifiedLoginJson = (await unverifiedLoginRes.json()) as {
      error?: { code?: string };
    };
    expect(unverifiedLoginJson.error?.code).toBe('EMAIL_NOT_VERIFIED');

    // Register & verify Session 1
    await page1.goto('/register');
    await page1.getByLabel('Full Name').fill(`Student Host ${suffix}`);
    await page1.getByLabel('Email Address').fill(email1);
    await page1.getByLabel('Phone Number').fill(`4154${phBase}`);
    await page1.getByLabel(/^Password$/i).fill('blueoceans');
    await page1.getByLabel(/Confirm Password/i).fill('blueoceans');
    await page1.getByRole('button', { name: /Create Account/i }).click();
    await completeEmailOtpVerification(page1, email1, apiBase);

    // Register & verify Session 3 (Faculty Peer for Subject promotion isolation check)
    await page3.goto('/register');
    await page3.getByLabel('Full Name').fill(`Faculty Peer ${suffix}`);
    await page3.getByLabel('Email Address').fill(email3);
    await page3.getByLabel('Phone Number').fill(`4156${phBase}`);
    await page3.getByLabel(/^Password$/i).fill('greenforest');
    await page3.getByLabel(/Confirm Password/i).fill('greenforest');
    await page3.getByRole('button', { name: /Create Account/i }).click();
    await completeEmailOtpVerification(page3, email3, apiBase);

    // 2. Contact discovery before Session 2 verifies -> "Not available" + Duplicate prevention
    await page1.goto('/contacts');
    await page1.getByRole('button', { name: /Add Contact/i }).first().click();
    await page1.getByLabel('Full Name').fill(`Member Two ${suffix}`);
    await page1.getByLabel('Phone Number').fill(phone2);
    await page1.getByLabel('Email Address').fill(email2);
    await page1.getByRole('button', { name: 'Save Contact' }).click();
    await expect(page1.getByText('Not available', { exact: true })).toBeVisible();

    // Duplicate add must be rejected cleanly without creating a second entry
    await page1.getByRole('button', { name: /Add Contact/i }).first().click();
    await page1.getByLabel('Full Name').fill(`Member Two ${suffix}`);
    await page1.getByLabel('Phone Number').fill(phone2);
    await page1.getByLabel('Email Address').fill(email2);
    await page1.getByRole('button', { name: 'Save Contact' }).click();
    await expect(page1.getByText(/already saved/i)).toBeVisible();
    await expect(page1.getByRole('heading', { name: `Member Two ${suffix}` })).toHaveCount(1);

    // Add Session 3 cleanly as contact too (for Subject Add Members later)
    await page1.getByLabel('Full Name').fill(`Faculty Peer ${suffix}`);
    await page1.getByLabel('Phone Number').fill(phone3);
    await page1.getByLabel('Email Address').fill(email3);
    await page1.getByRole('button', { name: 'Save Contact' }).click();
    await expect(page1.getByRole('heading', { name: `Faculty Peer ${suffix}` })).toBeVisible();

    // Now Session 2 verifies Email OTP -> Session 1 Contacts automatically reconciles to "On CampusChat"!
    await page2.goto('/login');
    await page2.getByLabel(/^Email/i).fill(email2);
    await page2.getByLabel('Password', { exact: true }).fill('calmmeadows');
    await page2.getByRole('button', { name: 'Sign In' }).click();
    await completeEmailOtpVerification(page2, email2, apiBase);

    await page1.reload();
    await expect(page1.getByText('On CampusChat').first()).toBeVisible({ timeout: 10_000 });
    await page1.screenshot({ path: path.join(SCREENSHOT_DIR, 'v6-contacts-reconciled.png') });

    // 3. Group Chat with 0 initial members + Invite Code Join + Role + Transfer Ownership + Leave + Delete
    await page1.goto('/chats');
    await page1.getByRole('button', { name: /New Chat/i }).click();
    await page1.getByRole('button', { name: 'New Group' }).click();
    const grpModal = page1.getByRole('dialog', { name: 'Create group chat' });
    await grpModal.getByLabel('Group Name').fill(`Solo Research ${suffix}`);
    // Submit directly with 0 members!
    await grpModal.getByRole('button', { name: 'Create Group' }).click();
    await expect(page1.getByRole('heading', { name: `Solo Research ${suffix}` })).toBeVisible({
      timeout: 10_000,
    });

    await page1.getByRole('button', { name: 'Toggle conversation details' }).click();
    const drawer = page1.getByRole('complementary', { name: 'Conversation details' });
    await drawer.getByRole('button', { name: /New Link/i }).click();
    const groupCodeEl = drawer.locator('div.font-mono.font-semibold').first();
    await expect(groupCodeEl).toBeVisible();
    const inviteCode = (await groupCodeEl.innerText()).trim();
    expect(inviteCode).toMatch(/^CC-GRP-/);

    // Session 2 joins via group invite code API (New Chat keeps only contacts, exact phone lookup, New Group & Add Contact)
    await page2.goto('/chats');
    const joinStatus = await page2.evaluate(async (code) => {
      const csrfMatch = document.cookie.match(/(?:^|;\s*)mca_csrf=([^;]+)/);
      const csrf = csrfMatch ? decodeURIComponent(csrfMatch[1]) : '';
      const res = await fetch('/api/v1/conversations/join-by-code', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(csrf ? { 'X-CSRF-Token': csrf } : {}),
        },
        body: JSON.stringify({ code }),
      });
      return res.status;
    }, inviteCode);
    expect(joinStatus).toBe(200);
    await page2.reload();
    await page2
      .getByRole('complementary', { name: /conversation and community list/i })
      .getByRole('button', { name: new RegExp(`Solo Research ${suffix}`) })
      .first()
      .click();
    await expect(page2.getByRole('heading', { name: `Solo Research ${suffix}` })).toBeVisible({
      timeout: 10_000,
    });

    // Session 1 sees 2 members, promotes Session 2, transfers ownership, leaves, Session 2 deletes group
    await expect(drawer.getByText('Members (2)')).toBeVisible({ timeout: 10_000 });
    await drawer.getByLabel(`Group role for Member Two ${suffix}`).selectOption('ADMIN');
    await drawer.getByLabel('Select new group owner').selectOption({ index: 1 });
    await drawer.getByRole('button', { name: 'Transfer Ownership' }).click();
    await expect(drawer.getByText(/Group ownership transferred/i)).toBeVisible();
    await drawer.getByRole('button', { name: 'Leave Group' }).click();
    await page1.screenshot({ path: path.join(SCREENSHOT_DIR, 'v6-group-managed.png') });

    await page2.getByRole('button', { name: 'Toggle conversation details' }).click();
    const drawer2 = page2.getByRole('complementary', { name: 'Conversation details' });
    await drawer2.getByRole('button', { name: 'Delete Group' }).click();
    await drawer2.getByRole('button', { name: 'Confirm Delete' }).click();
    await expect(page2.getByRole('heading', { name: `Solo Research ${suffix}` })).toHaveCount(0);

    // 4. Subject Header: NO #general / + Channel sidebar; Header "Add Members" contact picker; student promotes inside Subject only
    await page1.goto('/subjects');
    await page1.getByRole('button', { name: /create subject/i }).click();
    const subDlg = page1.getByRole('dialog', { name: 'Create subject' });
    await subDlg.getByLabel('Subject Name').fill(`Distributed Algorithms ${suffix}`);
    await subDlg.getByRole('button', { name: 'Create Subject' }).click();
    await expect(page1).toHaveURL(/\/subjects\//);

    // Redundant #general sidebar must NOT render
    await expect(page1.getByText('#general')).toHaveCount(0);
    await expect(page1.getByPlaceholder('Filter subjects...')).toHaveCount(0);
    await expect(page1.getByRole('button', { name: 'Add members' })).toBeVisible();

    // Add Faculty Peer via Subject header Add Members as subject ADMIN
    await page1.getByRole('button', { name: 'Add members' }).click();
    const addSubDlg = page1.getByRole('dialog', { name: 'Add members to subject' });
    await addSubDlg.getByLabel('Role in this subject').selectOption('ADMIN');
    await addSubDlg.locator(`label:has-text("Faculty Peer ${suffix}") input[type="checkbox"]`).check();
    await addSubDlg.getByRole('button', { name: /Add \(1\)/ }).click();
    await expect(addSubDlg.getByText(/Added 1 member/i)).toBeVisible();
    await addSubDlg.getByRole('button', { name: 'Close', exact: true }).last().click();
    await page1.screenshot({ path: path.join(SCREENSHOT_DIR, 'v6-subject-header-clean.png') });

    // Confirm Session 3 did NOT receive global isVerifiedFaculty or platform admin rights
    await page3.goto('/profile');
    await expect(page3.getByText('Verified Faculty')).toHaveCount(0);

    // 5. Real Profile Photo Upload + Private Library Isolation
    await page1.goto('/profile');
    await page1.locator('#prof-avatar-file').setInputFiles({
      name: 'avatar.png',
      mimeType: 'image/png',
      buffer: PNG_1X1,
    });
    await expect(page1.getByText('Profile photo updated.')).toBeVisible({ timeout: 10_000 });
    await page1.screenshot({ path: path.join(SCREENSHOT_DIR, 'v6-profile-photo-upload.png') });

    const avatarSrc = await page1.locator('img').first().getAttribute('src');
    expect(avatarSrc).toBeTruthy();
    const unauthImgRes = await fetch(avatarSrc!);
    expect(unauthImgRes.status).toBe(401);
    const authAvatarStatus = await page2.evaluate(async (url) => {
      const res = await fetch(url, { credentials: 'include' });
      return res.status;
    }, avatarSrc!);
    expect(authAvatarStatus).toBe(200);

    // Personal Library isolation check
    await page1.goto('/library');
    await page1.getByRole('button', { name: 'Create Note' }).click();
    await page1.getByPlaceholder(/Note title/i).fill(`Private Vault Note ${suffix}`);
    await page1.getByPlaceholder(/Write your concise revision summary/i).fill('Private only to Session 1.');
    await page1.getByRole('button', { name: 'Save Note' }).click();
    await expect(page1.getByText(`Private Vault Note ${suffix}`)).toBeVisible();

    await page2.goto('/library');
    await expect(page2.getByText(`Private Vault Note ${suffix}`)).toHaveCount(0);

    await ctx1.close();
    await ctx2.close();
    await ctx3.close();
  });
});
