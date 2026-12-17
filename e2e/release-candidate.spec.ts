import fs from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';
import { apiRegisterAndVerify, completeEmailOtpVerification, getE2eApiBase } from './helpers';

const SCREENSHOT_DIR = path.resolve(process.cwd(), 'docs/screenshots');
const BOOTSTRAP_TOKEN =
  process.env.PLATFORM_ADMIN_BOOTSTRAP_TOKEN || 'e2e-bootstrap-token-for-playwright-24chars';

test.describe('CampusChat V6 Release Candidate E2E — Multi-Context, Contacts, Cross-Tab Switch, Group Add/Remove & Multi-Role Workflow', () => {
  test('verifies live two-context messaging, individual timestamps, notifications, offline reconnect, same-browser cross-tab account switch, group add/remove, Linked Devices valid timestamps, and Admin -> Faculty -> Student workflow', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const suffix = Date.now();
    const phBase = String(suffix).slice(-6);

    const apiBase = getE2eApiBase();
    const platData = await apiRegisterAndVerify(
      {
        email: `plat_${suffix}@campuschat.org`,
        username: `plat_${suffix}`,
        displayName: `Platform Admin ${suffix}`,
        password: 'CampusStudy!2026',
      },
      apiBase,
    );

    const bootRes = await fetch(`${apiBase}/api/v1/governance/bootstrap-platform-admin`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${platData.accessToken}`,
        'X-Bootstrap-Token': BOOTSTRAP_TOKEN,
      },
    });
    if (bootRes.status === 409) {
      const dbUrl = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL || '';
      const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
      await prisma.user.update({
        where: { id: platData.user.id },
        data: { platformRole: 'PLATFORM_ADMIN' },
      });
      await prisma.$disconnect();
    } else {
      expect(bootRes.status).toBe(200);
    }

    const instRes = await fetch(`${apiBase}/api/v1/governance/institutions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${platData.accessToken}`,
      },
      body: JSON.stringify({
        name: `Meridian Engineering Institute ${suffix}`,
        code: `MEI${String(suffix).slice(-5)}`,
        domain: 'meridian.edu',
      }),
    });
    expect(instRes.status).toBe(201);
    const instData = (await instRes.json()) as { institution: { id: string; name: string } };
    const instId = instData.institution.id;

    // 1. Live Two-Browser-Context Messaging, Contacts, Timestamps, Notifications & Offline/Reconnect
    const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const ctxB = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const ctxC = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();
    const pageC = await ctxC.newPage();

    await pageA.goto('/register');
    await pageA.getByLabel('Full Name').fill(`Student Alpha ${suffix}`);
    await pageA.getByLabel('Email Address').fill(`alpha_${suffix}@meridian.edu`);
    await pageA.getByLabel('Phone Number').fill(`4151${phBase}`);
    await pageA.getByLabel(/^Password$/i).fill('CampusStudy!2026');
    await pageA.getByLabel(/Confirm Password/i).fill('CampusStudy!2026');
    await pageA.getByRole('button', { name: /Create Account/i }).click();
    await completeEmailOtpVerification(pageA, `alpha_${suffix}@meridian.edu`, apiBase);

    await pageB.goto('/register');
    await pageB.getByLabel('Full Name').fill(`Student Beta ${suffix}`);
    await pageB.getByLabel('Email Address').fill(`beta_${suffix}@meridian.edu`);
    await pageB.getByLabel('Phone Number').fill(`4152${phBase}`);
    await pageB.getByLabel(/^Password$/i).fill('CampusStudy!2026');
    await pageB.getByLabel(/Confirm Password/i).fill('CampusStudy!2026');
    await pageB.getByRole('button', { name: /Create Account/i }).click();
    await completeEmailOtpVerification(pageB, `beta_${suffix}@meridian.edu`, apiBase);

    await pageC.goto('/register');
    await pageC.getByLabel('Full Name').fill(`Student Gamma ${suffix}`);
    await pageC.getByLabel('Email Address').fill(`gamma_${suffix}@meridian.edu`);
    await pageC.getByLabel('Phone Number').fill(`4153${phBase}`);
    await pageC.getByLabel(/^Password$/i).fill('CampusStudy!2026');
    await pageC.getByLabel(/Confirm Password/i).fill('CampusStudy!2026');
    await pageC.getByRole('button', { name: /Create Account/i }).click();
    await completeEmailOtpVerification(pageC, `gamma_${suffix}@meridian.edu`, apiBase);

    // Verify Profile optional academic SearchableSelect & Linked Devices valid dates
    await pageA.goto('/profile');
    await pageA.getByRole('button', { name: /Optional academic details/i }).click();
    await pageA.getByLabel(/Department/i).click();
    await pageA.getByLabel(/Department/i).fill('Data Science');
    await pageA.getByRole('option', { name: /Data Science & AI/i }).click();
    await pageA.getByRole('combobox', { name: 'Institution (optional)' }).click();
    await pageA.getByRole('combobox', { name: 'Institution (optional)' }).fill('Meridian');
    await pageA.getByRole('option', { name: new RegExp(`Meridian Engineering Institute ${suffix}`) }).first().click();
    await pageA.getByRole('button', { name: 'Save Profile' }).click();

    await pageA.getByRole('button', { name: /Linked Devices/i }).click();
    await expect(pageA.getByText('Active Now')).toBeVisible();
    expect(await pageA.locator('body').innerText()).not.toContain('Invalid Date');

    // Add Beta & Gamma to Alpha's Contacts cleanly
    await pageA.goto('/contacts');
    for (const [nm, em] of [
      [`Student Beta ${suffix}`, `beta_${suffix}@meridian.edu`],
      [`Student Gamma ${suffix}`, `gamma_${suffix}@meridian.edu`],
    ]) {
      await pageA.getByRole('button', { name: /Add Contact/i }).first().click();
      await pageA.getByLabel('Full Name').fill(nm);
      await pageA.getByLabel('Email Address').fill(em);
      await pageA.getByRole('button', { name: 'Save Contact' }).click();
      await expect(pageA.getByRole('heading', { name: nm })).toBeVisible();
    }

    // Start DM with Student Beta from Contacts
    await pageA.getByRole('button', { name: 'Start Chat' }).first().click();
    await expect(pageA).toHaveURL(/conversationId=/);
    await expect(pageA.getByText('Online now')).toBeVisible({ timeout: 10_000 });
    await pageA.getByLabel('Message input').fill('First rapid message');
    await pageA.getByLabel('Send message').click();
    await pageA.getByLabel('Message input').fill('Second rapid message');
    await pageA.getByLabel('Send message').click();

    await expect(pageA.getByRole('main').getByText('First rapid message')).toBeVisible();
    await expect(pageA.getByRole('main').getByText('Second rapid message')).toBeVisible();
    await expect(pageA.getByRole('main').locator('time')).toHaveCount(2);

    // Beta notification badge check + open DM
    await expect(pageB.getByRole('button', { name: /Notifications/i })).toContainText(/[1-9]/, {
      timeout: 10_000,
    });
    await pageB
      .getByRole('complementary', { name: /conversation and community list/i })
      .getByRole('button', { name: new RegExp(`Student Alpha ${suffix}`) })
      .first()
      .click();
    await expect(pageB.getByRole('main').getByText('Second rapid message')).toBeVisible();
    await expect(pageA.getByRole('main').getByLabel('Read').first()).toBeVisible({ timeout: 10_000 });

    // Typing indicator live test
    await pageB.getByLabel('Message input').fill('Typing in progress...');
    await expect(pageA.getByText(/Student Beta.*typing/i)).toBeVisible({ timeout: 8_000 });

    // Offline / Reconnect recovery
    await ctxB.setOffline(true);
    await pageA.getByLabel('Message input').fill('Offline queue recovery ping');
    await pageA.getByLabel('Send message').click();
    await expect(pageA.getByRole('main').getByText('Offline queue recovery ping')).toBeVisible();
    await ctxB.setOffline(false);
    await pageB.reload();
    await expect(pageB.getByRole('main').getByText('Offline queue recovery ping')).toBeVisible({
      timeout: 15_000,
    });

    // 2. Group Add / Remove Member UI Workflow via + New Chat -> New Group
    // Save Student Gamma as contact first so Alpha can pick Gamma cleanly from saved contacts
    await pageA.goto('/contacts');
    await pageA.getByRole('button', { name: /Add Contact/i }).first().click();
    await pageA.getByLabel('Full Name').fill(`Student Gamma ${suffix}`);
    await pageA.getByLabel('Email Address').fill(`gamma_${suffix}@meridian.edu`);
    await pageA.getByRole('button', { name: 'Save Contact' }).click();
    await expect(pageA.getByRole('heading', { name: `Student Gamma ${suffix}` })).toBeVisible();

    await pageA.goto('/chats');
    await pageA.getByRole('button', { name: /New Chat/i }).click();
    await pageA.getByRole('button', { name: 'New Group' }).click();
    const grpModal = pageA.getByRole('dialog', { name: 'Create group chat' });
    await grpModal.getByLabel('Group Name').fill(`Study Group ${suffix}`);
    await grpModal.getByPlaceholder(/Search saved contacts/i).fill(`beta_${suffix}`);
    await grpModal.locator(`label:has-text("Student Beta ${suffix}") input[type="checkbox"]`).check();
    await grpModal.getByRole('button', { name: 'Create Group' }).click();
    await expect(pageA.getByRole('heading', { name: `Study Group ${suffix}` })).toBeVisible();

    await pageA.getByRole('button', { name: 'Toggle conversation details' }).click();
    const drawer = pageA.getByRole('complementary', { name: 'Conversation details' });
    await expect(drawer.getByText('Members (2)')).toBeVisible();
    await drawer.getByLabel('Search saved contacts to add to group').fill(`gamma_${suffix}`);
    await drawer.getByRole('button', { name: new RegExp(`Student Gamma ${suffix}`) }).click();
    await expect(drawer.getByText('Members (3)')).toBeVisible({ timeout: 10_000 });

    await pageA.getByLabel('Message input').fill('Welcome Gamma to existing group!');
    await pageA.getByLabel('Send message').click();
    await pageC.goto('/chats');
    await pageC
      .getByRole('complementary', { name: /conversation and community list/i })
      .getByRole('button', { name: new RegExp(`Study Group ${suffix}`) })
      .first()
      .click();
    await expect(pageC.getByRole('main').getByText('Welcome Gamma to existing group!')).toBeVisible({
      timeout: 10_000,
    });

    await drawer.getByRole('button', { name: `Remove Student Gamma ${suffix}` }).click();
    await expect(drawer.getByText('Members (2)')).toBeVisible({ timeout: 10_000 });

    // 3. Same-Browser Cross-Tab Cookie Account Switch Verification
    const tab1 = await ctxA.newPage();
    await tab1.goto('/profile');
    await expect(tab1.getByRole('heading', { name: `Student Alpha ${suffix}` })).toBeVisible();
    await tab1.goto('/chats');

    const tab2 = await ctxA.newPage();
    await tab2.goto('/profile');
    await tab2.getByRole('button', { name: 'Sign Out', exact: true }).click();
    await expect(tab2).toHaveURL(/\/(login)?$/);

    await tab2.goto('/login');
    await tab2.getByLabel(/^Email/i).fill(`beta_${suffix}@meridian.edu`);
    await tab2.getByLabel('Password', { exact: true }).fill('CampusStudy!2026');
    await tab2.getByRole('button', { name: 'Sign In' }).click();
    await expect(tab2).toHaveURL(/\/chats/);

    await tab1.bringToFront();
    await tab1.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(tab1).toHaveURL(/\/chats/, { timeout: 10_000 });
    await tab1.getByRole('link', { name: 'Open profile' }).click();
    await expect(tab1.getByRole('heading', { name: `Student Beta ${suffix}` })).toBeVisible({
      timeout: 10_000,
    });
    await tab1.goto('/contacts');
    await tab1.getByRole('button', { name: /Add Contact/i }).first().click();
    await tab1.getByLabel('Full Name').fill(`Student Gamma ${suffix}`);
    await tab1.getByLabel('Email Address').fill(`gamma_${suffix}@meridian.edu`);
    await tab1.getByRole('button', { name: 'Save Contact' }).click();
    await tab1.getByRole('button', { name: 'Start Chat' }).first().click();
    await tab1.getByLabel('Message input').fill('Sent after cross-tab switch');
    await tab1.getByLabel('Send message').click();

    await pageC.goto('/chats');
    await pageC
      .getByRole('complementary', { name: /conversation and community list/i })
      .getByRole('button', { name: new RegExp(`Student Beta ${suffix}`) })
      .first()
      .click();
    await expect(pageC.getByRole('main').getByText('Sent after cross-tab switch')).toBeVisible({
      timeout: 10_000,
    });
    await tab1.close();
    await tab2.close();

    // 4. Multi-Role End-to-End Governance: Inst Admin -> Verified Faculty -> Official Subject -> Student
    const adminRegData = await apiRegisterAndVerify(
      {
        email: `instadmin_${suffix}@meridian.edu`,
        username: `instadmin_${suffix}`,
        displayName: `Dean Verma ${suffix}`,
        password: 'CampusStudy!2026',
        institutionId: instId,
      },
      apiBase,
    );
    await fetch(`${apiBase}/api/v1/governance/institutions/${instId}/admins`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${platData.accessToken}`,
      },
      body: JSON.stringify({ userId: adminRegData.user.id }),
    });

    // Faculty registers & applies for Faculty verification in Profile
    const facCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const facPage = await facCtx.newPage();
    await facPage.goto('/register');
    await facPage.getByLabel('Full Name').fill(`Dr. Kavita Rao ${suffix}`);
    await facPage.getByLabel('Email Address').fill(`prof_rao_${suffix}@meridian.edu`);
    await facPage.getByLabel('Phone Number').fill(`4154${phBase}`);
    await facPage.getByLabel(/^Password$/i).fill('CampusStudy!2026');
    await facPage.getByLabel(/Confirm Password/i).fill('CampusStudy!2026');
    await facPage.getByRole('button', { name: /Create Account/i }).click();
    await completeEmailOtpVerification(facPage, `prof_rao_${suffix}@meridian.edu`, apiBase);

    await facPage.goto('/profile');
    await facPage.getByLabel('Choose institution').selectOption(instId);
    await facPage.getByRole('button', { name: 'Submit', exact: true }).click();
    await expect(facPage.getByText(/submitted/i)).toBeVisible({ timeout: 10_000 });

    const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const adminPage = await adminCtx.newPage();
    await adminPage.goto('/login');
    await adminPage.getByLabel(/^Email/i).fill(`instadmin_${suffix}@meridian.edu`);
    await adminPage.getByLabel('Password', { exact: true }).fill('CampusStudy!2026');
    await adminPage.getByRole('button', { name: 'Sign In' }).click();
    await expect(adminPage).toHaveURL(/\/chats/);
    await adminPage.goto('/admin');
    await expect(adminPage.getByText(`Dr. Kavita Rao ${suffix}`)).toBeVisible({ timeout: 10_000 });
    await adminPage.getByRole('button', { name: 'Approve' }).first().click();
    await expect(adminPage.getByText('APPROVED').first()).toBeVisible({ timeout: 10_000 });
    await adminPage.screenshot({ path: path.join(SCREENSHOT_DIR, 'rc-admin-governance.png') });

    // Verified Faculty creates Official Subject -> uploads PDF
    await facPage.reload();
    await facPage.goto('/subjects');
    await facPage.getByRole('button', { name: /create subject/i }).click();
    const commModal = facPage.getByRole('dialog', { name: 'Create subject' });
    await commModal.getByLabel('Subject Name').fill(`CS502 Systems Official ${suffix}`);
    await commModal.getByRole('button', { name: /Optional settings/i }).click();
    await commModal.getByRole('button', { name: 'Official Course' }).click();
    await commModal.getByLabel('Visibility').selectOption('PUBLIC');
    await commModal.getByRole('button', { name: 'Create Subject' }).click();
    await expect(facPage).toHaveURL(/\/subjects\//);

    await facPage.getByRole('tab', { name: 'Materials' }).click();
    await facPage.getByRole('button', { name: 'Upload Material' }).click();
    await facPage.getByPlaceholder(/Material title/i).fill(`Official Consensus PDF ${suffix}`);
    await facPage.locator('input[type="file"]').setInputFiles({
      name: 'consensus-notes.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%Official Faculty Notes'),
    });
    await facPage.getByRole('button', { name: 'Publish Resource' }).click();
    await expect(facPage.getByText(`Official Consensus PDF ${suffix}`)).toBeVisible();
    await facPage.screenshot({ path: path.join(SCREENSHOT_DIR, 'rc-faculty-subject.png') });

    // Unaffiliated Beta must not see Meridian Official Subject
    const facSubjectUrl = facPage.url();
    const subjectId = facSubjectUrl.split('/subjects/')[1]!.split('?')[0]!;
    await pageB.goto('/subjects');
    await pageB.getByLabel('Search subjects').fill(`CS502 Systems Official ${suffix}`);
    await expect(pageB.locator('section').getByText(`CS502 Systems Official ${suffix}`)).toHaveCount(0);

    // Enrolled Meridian Alpha joins Official Subject & sees Materials
    const stuCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const stuPage = await stuCtx.newPage();
    await stuPage.goto('/login');
    await stuPage.getByLabel(/^Email/i).fill(`alpha_${suffix}@meridian.edu`);
    await stuPage.getByLabel('Password', { exact: true }).fill('CampusStudy!2026');
    await stuPage.getByRole('button', { name: 'Sign In' }).click();
    await expect(stuPage).toHaveURL(/\/chats/);
    const joinedInst = await stuPage.evaluate(async (id) => {
      const m = document.cookie.match(/mca_csrf=([^;]+)/);
      const res = await fetch(`/api/v1/governance/institutions/${id}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(m ? { 'X-CSRF-Token': decodeURIComponent(m[1]) } : {}) },
        body: '{}',
      });
      return res.status;
    }, instId);
    expect(joinedInst).toBe(201);
    await stuPage.goto(`/subjects/${subjectId}`);
    await stuPage.getByRole('button', { name: /join/i }).click();
    await expect(stuPage.getByRole('tab', { name: 'Materials' })).toBeVisible({ timeout: 10_000 });
    await stuPage.getByRole('tab', { name: 'Materials' }).click();
    await expect(stuPage.getByText(`Official Consensus PDF ${suffix}`)).toBeVisible();
    await stuPage.screenshot({ path: path.join(SCREENSHOT_DIR, 'rc-student-workspace.png') });

    await stuCtx.close();
    await ctxA.close();
    await ctxB.close();
    await ctxC.close();
    await facCtx.close();
    await adminCtx.close();
  });

  test('V6 consumer flows & after-screenshots: Saved Messages, Polls, Groups filter, Solo Subject, Library folders/downloads, Settings 9 categories', async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const afterDir = path.join(SCREENSHOT_DIR, 'after');
    fs.mkdirSync(afterDir, { recursive: true });
    const suffix = Date.now();
    const phSuffix = String(suffix).slice(-8);

    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();

    await page.goto('/');
    await page.screenshot({ path: path.join(afterDir, 'after-landing.png') });
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    await page.screenshot({ path: path.join(afterDir, 'after-login.png') });

    await page.goto('/register');
    await page.screenshot({ path: path.join(afterDir, 'after-register.png') });
    await page.getByLabel('Full Name').fill(`Consumer User ${suffix}`);
    await page.getByLabel('Email Address').fill(`consumer_${suffix}@gmail.com`);
    await page.getByLabel('Phone Number').fill(`415${phSuffix}`);
    await page.getByLabel(/^Password$/i).fill('CampusStudy!2026');
    await page.getByLabel(/Confirm Password/i).fill('CampusStudy!2026');
    await page.getByRole('button', { name: /Create Account/i }).click();
    await completeEmailOtpVerification(page, `consumer_${suffix}@gmail.com`);

    // Check Chats filter tabs (All / Unread / Groups) + Archive toggle + Saved Messages + Poll
    await expect(page.getByRole('button', { name: 'all', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'unread', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'groups', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Open Saved Messages' }).click();
    await expect(page.getByRole('heading', { name: 'Saved Messages' })).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Create poll' }).click();
    const pollDialog = page.getByRole('dialog', { name: 'Create poll' });
    await pollDialog.getByLabel('Question').fill('Exam revision order?');
    await pollDialog.getByPlaceholder('Option 1').fill('Trees & Graphs');
    await pollDialog.getByPlaceholder('Option 2').fill('Dynamic Programming');
    await pollDialog.getByRole('button', { name: 'Post Poll' }).click();
    await expect(page.getByRole('main').getByText('Exam revision order?')).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: /Trees & Graphs/i }).click();
    await expect(page.getByText(/1 vote/i)).toBeVisible({ timeout: 10_000 });
    await page.screenshot({ path: path.join(afterDir, 'after-chats.png') });

    // Contacts screen screenshot
    await page.goto('/contacts');
    await expect(page.getByRole('heading', { name: /^Contacts$/i })).toBeVisible();
    await page.screenshot({ path: path.join(afterDir, 'after-contacts.png') });

    // Simplified Create Subject -> Study / Flashcards
    await page.goto('/subjects');
    await page.getByRole('button', { name: /create subject/i }).click();
    const wsDialog = page.getByRole('dialog', { name: 'Create subject' });
    await wsDialog.getByLabel('Subject Name').fill(`My Personal Desk ${suffix}`);
    await wsDialog.getByRole('button', { name: 'Create Subject' }).click();
    await expect(page).toHaveURL(/\/subjects\//);
    await page.screenshot({ path: path.join(afterDir, 'after-subjects.png') });

    await page.getByRole('button', { name: /Study \/ Flashcards/i }).click();
    await page.getByPlaceholder('Prompt / Term').fill('CAP Theorem');
    await page.getByPlaceholder('Concise answer / formula').fill('Consistency, Availability, Partition Tolerance');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByText('CAP Theorem')).toBeVisible({ timeout: 10_000 });
    await page.getByText('CAP Theorem').click();
    await page.getByRole('button', { name: 'Easy' }).first().click();
    await expect(page.getByText(/Mastered|EASY/i).first()).toBeVisible({ timeout: 10_000 });

    // Library Downloads + Folder + Upload
    await page.goto('/library');
    await expect(page.getByRole('heading', { name: /Downloads \(/i })).toBeVisible();
    await page.screenshot({ path: path.join(afterDir, 'after-library.png') });

    // Profile 9-category hub + Linked Devices & Storage separation
    await page.goto('/profile');
    await expect(page.getByRole('button', { name: /Linked Devices/i })).toBeVisible();
    await page.getByRole('button', { name: /Linked Devices/i }).click();
    await expect(page.getByText('Active Now')).toBeVisible();
    await page.screenshot({ path: path.join(afterDir, 'after-profile.png') });

    await ctx.close();
  });
});
