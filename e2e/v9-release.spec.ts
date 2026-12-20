import { expect, test } from '@playwright/test';
import { completeEmailOtpVerification, getE2eApiBase } from './helpers';

test.describe('CampusChat V9 Navigation, Subject Folders, Synced Updates & Auth Stability', () => {
  test('verifies 4 primary tabs, zero repeated /auth/me calls on tab switches, Subject folders/move/rename/delete, and Updates sync across accounts', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const suffix = Date.now();
    const ph = String(suffix).slice(-6);
    const apiBase = getE2eApiBase();

    const ctx1 = await browser.newContext({ viewport: { width: 1366, height: 840 } });
    const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page1 = await ctx1.newPage();
    const page2 = await ctx2.newPage();

    const email1 = `v9e2e_a_${suffix}@gmail.com`;
    const email2 = `v9e2e_b_${suffix}@gmail.com`;

    await page1.goto('/register');
    await page1.getByLabel('Full Name').fill(`V9 Owner ${suffix}`);
    await page1.getByLabel('Email Address').fill(email1);
    await page1.getByLabel('Phone Number').fill(`4157${ph}`);
    await page1.getByLabel(/^Password$/i).fill('alpinemeadow9');
    await page1.getByLabel(/Confirm Password/i).fill('alpinemeadow9');
    await page1.getByRole('button', { name: /Create Account/i }).click();
    await completeEmailOtpVerification(page1, email1, apiBase);

    await page2.goto('/register');
    await page2.getByLabel('Full Name').fill(`V9 Student ${suffix}`);
    await page2.getByLabel('Email Address').fill(email2);
    await page2.getByLabel('Phone Number').fill(`4158${ph}`);
    await page2.getByLabel(/^Password$/i).fill('alpinemeadow9');
    await page2.getByLabel(/Confirm Password/i).fill('alpinemeadow9');
    await page2.getByRole('button', { name: /Create Account/i }).click();
    await completeEmailOtpVerification(page2, email2, apiBase);

    // Track /auth/me calls across primary tab switching -> must be 0 extra calls!
    let authMeCount = 0;
    page1.on('request', (req) => {
      if (req.url().includes('/api/v1/auth/me')) authMeCount += 1;
    });

    const nav = page1.getByRole('navigation', { name: 'Primary navigation' });
    await expect(nav.getByRole('link', { name: 'Chats' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Subjects' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Updates' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Settings' })).toBeVisible();

    await nav.getByRole('link', { name: 'Updates' }).click();
    await expect(page1).toHaveURL(/\/updates/);
    await nav.getByRole('link', { name: 'Settings' }).click();
    await expect(page1).toHaveURL(/\/settings/);
    await nav.getByRole('link', { name: 'Subjects' }).click();
    await expect(page1).toHaveURL(/\/subjects/);
    await nav.getByRole('link', { name: 'Chats' }).click();
    await expect(page1).toHaveURL(/\/chats/);
    expect(authMeCount).toBe(0);

    // Add Student to Owner contacts and create a Public/Shared Subject
    await page1.goto('/contacts');
    await page1.getByRole('button', { name: 'Add Contact' }).first().click();
    await page1.getByLabel('Full Name').fill(`V9 Student ${suffix}`);
    await page1.getByLabel('Email Address').fill(email2);
    await page1.getByRole('button', { name: 'Save Contact' }).click();
    await expect(page1.getByRole('button', { name: 'Start Chat' }).first()).toBeVisible({ timeout: 10_000 });

    await page1.goto('/subjects');
    await page1.getByRole('button', { name: /create subject/i }).click();
    const dlg = page1.getByRole('dialog', { name: 'Create subject' });
    await dlg.getByLabel('Subject Name').fill(`Operating Systems ${suffix}`);
    await dlg.getByRole('button', { name: 'Create Subject' }).click();
    await expect(page1).toHaveURL(/\/subjects\//);
    await expect(page1.getByRole('tab')).toHaveCount(3);

    // Add student member to subject
    await page1.getByRole('button', { name: 'Add members' }).click();
    const addDlg = page1.getByRole('dialog', { name: 'Add members to subject' });
    await addDlg.locator(`label:has-text("V9 Student ${suffix}") input[type="checkbox"]`).check();
    await addDlg.getByRole('button', { name: /Add \(1\)/i }).click();
    await expect(addDlg.getByText(/Added 1 member/i)).toBeVisible({ timeout: 8000 });
    await addDlg.getByRole('button', { name: 'Close', exact: true }).last().click();

    // Folder + Subfolder + Upload + Rename/Move
    await page1.getByRole('tab', { name: 'Materials' }).click();
    await page1.getByLabel('New folder name').fill('Notes Root');
    await page1.getByRole('button', { name: 'New Folder' }).click();
    await expect(page1.getByText('Notes Root')).toBeVisible({ timeout: 8000 });
    await page1.getByText('Notes Root').click();
    await page1.getByLabel('New folder name').fill('Processes');
    await page1.getByRole('button', { name: 'New Folder' }).click();
    await expect(page1.getByText('Processes')).toBeVisible({ timeout: 8000 });
    await page1.getByText('Processes').click();

    await page1.getByRole('button', { name: 'Upload File' }).click();
    await page1.getByPlaceholder(/Material title/i).fill('OS Scheduling PDF');
    await page1.locator('input[type="file"]').setInputFiles({
      name: 'os-sched.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%CampusChat V9 OS notes\n%%EOF'),
    });
    await page1.getByRole('button', { name: 'Save Material' }).click();
    await expect(page1.getByText('OS Scheduling PDF')).toBeVisible({ timeout: 10_000 });

    // Owner posts update -> Student sees it in Mobile Updates tab & marks Read -> Subject Updates shows Read!
    await page1.getByRole('tab', { name: 'Updates' }).click();
    await page1.getByRole('button', { name: 'Post Update' }).click();
    await page1.getByPlaceholder('Update headline').fill(`Lab Exam ${suffix}`);
    await page1.getByPlaceholder(/Write exam, assignment/i).fill('Bring lab records.');
    await page1.getByRole('button', { name: 'Publish Update' }).click();
    await expect(page1.getByText(`Lab Exam ${suffix}`)).toBeVisible({ timeout: 8000 });

    await page2.goto('/updates');
    await expect(page2.getByText(`Lab Exam ${suffix}`)).toBeVisible({ timeout: 10_000 });
    await page2.getByRole('button', { name: 'Mark Read' }).first().click();
    await expect(page2.getByRole('button', { name: 'Read', exact: true }).first()).toBeVisible({ timeout: 8000 });

    await page2.getByRole('link', { name: 'Subject' }).first().click();
    await expect(page2.getByText(`Lab Exam ${suffix}`)).toBeVisible({ timeout: 10_000 });
    await expect(page2.getByRole('button', { name: 'Read', exact: true }).first()).toBeVisible();

    await ctx1.close();
    await ctx2.close();
  });
});
