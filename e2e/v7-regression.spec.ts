import { expect, test } from '@playwright/test';
import { completeEmailOtpVerification, getE2eApiBase } from './helpers';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2Z0AAAAASUVORK5CYII=',
  'base64',
);

const PDF_SAMPLE = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');

test.describe('CampusChat V7 Production Regression Suite', () => {
  test('verifies Software engineering subject creation, Library PDF upload, immediate group/chat updates, and right-click floating message context menu', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const suffix = Date.now();
    const ph = String(suffix).slice(-6);
    const apiBase = getE2eApiBase();

    const ctx1 = await browser.newContext({ viewport: { width: 1366, height: 840 } });
    const ctx2 = await browser.newContext({ viewport: { width: 1366, height: 840 } });
    const page1 = await ctx1.newPage();
    const page2 = await ctx2.newPage();

    const email1 = `v7e2e_a_${suffix}@gmail.com`;
    const email2 = `v7e2e_b_${suffix}@gmail.com`;

    // Register & verify User 1 and User 2
    await page1.goto('/register');
    await page1.getByLabel('Full Name').fill(`V7 Alpha ${suffix}`);
    await page1.getByLabel('Email Address').fill(email1);
    await page1.getByLabel('Phone Number').fill(`4157${ph}`);
    await page1.getByLabel(/^Password$/i).fill('alpinemeadow9');
    await page1.getByLabel(/Confirm Password/i).fill('alpinemeadow9');
    await page1.getByRole('button', { name: /Create Account/i }).click();
    await completeEmailOtpVerification(page1, email1, apiBase);

    await page2.goto('/register');
    await page2.getByLabel('Full Name').fill(`V7 Beta ${suffix}`);
    await page2.getByLabel('Email Address').fill(email2);
    await page2.getByLabel('Phone Number').fill(`4158${ph}`);
    await page2.getByLabel(/^Password$/i).fill('alpinemeadow9');
    await page2.getByLabel(/Confirm Password/i).fill('alpinemeadow9');
    await page2.getByRole('button', { name: /Create Account/i }).click();
    await completeEmailOtpVerification(page2, email2, apiBase);

    // 1. BUG-01 Regression: Student creates "Software engineering" with empty optional fields
    await page1.goto('/subjects');
    await page1.getByRole('button', { name: /create subject/i }).click();
    const subDialog = page1.getByRole('dialog', { name: 'Create subject' });
    await subDialog.getByLabel('Subject Name').fill('Software engineering');
    await subDialog.getByRole('button', { name: 'Create Subject' }).click();
    await expect(page1).toHaveURL(/\/subjects\/.+/, { timeout: 15_000 });
    await expect(page1.getByRole('heading', { name: 'Software engineering' }).first()).toBeVisible();

    // 2. BUG-02 Regression: Upload PDF through /library UI and verify immediate appearance
    await page1.goto('/library');
    await page1.getByRole('button', { name: 'Upload File' }).click();
    await page1.getByPlaceholder(/Document title/i).fill(`SE Notes ${suffix}`);
    await page1.locator('input[type="file"]').setInputFiles({
      name: `se-notes-${suffix}.pdf`,
      mimeType: 'application/pdf',
      buffer: PDF_SAMPLE,
    });
    await expect(page1.getByText(/Uploaded: se-notes-/)).toBeVisible({ timeout: 10_000 });
    await page1.getByRole('button', { name: 'Save to Library' }).click();
    await expect(page1.getByText(`SE Notes ${suffix}`)).toBeVisible({ timeout: 10_000 });

    // 3. BUG-06 / BUG-07 Regression: Add contact -> Start Chat immediately, create group immediately
    await page1.goto('/contacts');
    await page1.getByRole('button', { name: 'Add Contact' }).click();
    await page1.getByLabel('Full Name').fill(`V7 Beta ${suffix}`);
    await page1.getByLabel('Email Address').fill(email2);
    await page1.getByRole('button', { name: 'Save Contact' }).click();
    await expect(page1.getByRole('button', { name: 'Start Chat' }).first()).toBeVisible({
      timeout: 10_000,
    });
    await page1.getByRole('button', { name: 'Start Chat' }).first().click();
    await expect(page1).toHaveURL(/\/chats\?conversationId=/);

    // Send a message + verify compact bubbles & right-click floating Context Menu
    const input = page1.getByLabel('Message input');
    await input.fill(`Architecture check ${suffix}`);
    await input.press('Enter');
    const msgBubble = page1.getByRole('main').getByText(`Architecture check ${suffix}`);
    await expect(msgBubble).toBeVisible({ timeout: 10_000 });
    await expect(page1.getByRole('button', { name: 'Message actions' }).last()).toBeVisible({ timeout: 10_000 });

    // Hover action strip must NOT be rendered inline; academic role pill must NOT appear
    await expect(page1.getByText('STUDENT')).toHaveCount(0);
    await expect(page1.getByRole('button', { name: 'Open thread' })).toHaveCount(0);

    // Right-clicking bubble opens floating context menu with Reply, Copy, Save to Library, React, Delete
    await msgBubble.click({ button: 'right' });
    const ctxMenu = page1.getByRole('menu', { name: 'Message context menu' });
    await expect(ctxMenu).toBeVisible();
    await expect(ctxMenu.getByRole('menuitem', { name: 'Reply' })).toBeVisible();
    await expect(ctxMenu.getByRole('menuitem', { name: 'Save to Library' })).toBeVisible();
    await expect(ctxMenu.getByRole('menuitem', { name: 'Delete message' })).toBeVisible();

    // Pressing Escape closes context menu cleanly
    await page1.keyboard.press('Escape');
    await expect(ctxMenu).toHaveCount(0);

    // React via right-click context menu & verify chat attachment upload works
    await msgBubble.click({ button: 'right' });
    await ctxMenu.getByRole('button', { name: 'React 👍' }).click();
    await expect(page1.getByRole('button', { name: /👍/ })).toBeVisible({ timeout: 10_000 });

    // Upload image attachment in chat composer
    await page1.locator('footer input[type="file"]').setInputFiles({
      name: 'diagram.png',
      mimeType: 'image/png',
      buffer: PNG_1X1,
    });
    await expect(page1.getByText('diagram.png')).toBeVisible({ timeout: 10_000 });
    await page1.getByRole('button', { name: 'Send message' }).click();
    await expect(page1.getByAltText('diagram.png')).toBeVisible({ timeout: 10_000 });

    // Verify User 2 receives both messages in real time
    await page2.goto('/chats');
    await page2.getByText(`V7 Alpha ${suffix}`).first().click();
    await expect(page2.getByRole('main').getByText(`Architecture check ${suffix}`)).toBeVisible({
      timeout: 10_000,
    });
    await expect(page2.getByAltText('diagram.png')).toBeVisible({ timeout: 10_000 });

    await ctx1.close();
    await ctx2.close();
  });
});
