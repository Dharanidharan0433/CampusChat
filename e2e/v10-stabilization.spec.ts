import { expect, test } from '@playwright/test';
import { completeEmailOtpVerification, getE2eApiBase } from './helpers';

const TINY_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

test.describe('CampusChat V10 Stabilization (No Duplicates, Attachment Preview, Updates Without Replies)', () => {
  test('verifies rapid messaging with zero duplicates, staged attachment cancel/send, image display, and simplified Updates', async ({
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

    const email1 = `v10_a_${suffix}@gmail.com`;
    const email2 = `v10_b_${suffix}@gmail.com`;

    await page1.goto('/register');
    await page1.getByLabel('Full Name').fill(`V10 Alice ${suffix}`);
    await page1.getByLabel('Email Address').fill(email1);
    await page1.getByLabel('Phone Number').fill(`4153${ph}`);
    await page1.getByLabel(/^Password$/i).fill('alpinemeadow9');
    await page1.getByLabel(/Confirm Password/i).fill('alpinemeadow9');
    await page1.getByRole('button', { name: /Create Account/i }).click();
    await completeEmailOtpVerification(page1, email1, apiBase);

    await page2.goto('/register');
    await page2.getByLabel('Full Name').fill(`V10 Bob ${suffix}`);
    await page2.getByLabel('Email Address').fill(email2);
    await page2.getByLabel('Phone Number').fill(`4154${ph}`);
    await page2.getByLabel(/^Password$/i).fill('alpinemeadow9');
    await page2.getByLabel(/Confirm Password/i).fill('alpinemeadow9');
    await page2.getByRole('button', { name: /Create Account/i }).click();
    await completeEmailOtpVerification(page2, email2, apiBase);

    // Connect Alice -> Bob and start direct chat
    await page1.goto('/contacts');
    await page1.getByRole('button', { name: 'Add Contact' }).first().click();
    await page1.getByLabel('Full Name').fill(`V10 Bob ${suffix}`);
    await page1.getByLabel('Email Address').fill(email2);
    await page1.getByRole('button', { name: 'Save Contact' }).click();
    await expect(page1.getByRole('button', { name: 'Start Chat' }).first()).toBeVisible({ timeout: 10_000 });
    await page1.getByRole('button', { name: 'Start Chat' }).first().click();
    await expect(page1).toHaveURL(/\/chats\?conversationId=/, { timeout: 10_000 });

    // Bob opens chat list and enters Alice's conversation
    await page2.goto('/chats');
    await page2.getByText(`V10 Alice ${suffix}`).first().click();

    // Send 5 rapid messages (including 2 identical "Echo test") and confirm exact bubble count with zero lingering pending duplicates
    const input = page1.getByLabel('Message input');
    const messages = ['Echo test', 'Echo test', `Fast-3-${suffix}`, `Fast-4-${suffix}`, `Fast-5-${suffix}`];
    for (const msg of messages) {
      await input.fill(msg);
      await page1.getByRole('button', { name: 'Send message' }).click();
    }

    const main1 = page1.getByRole('main');
    const main2 = page2.getByRole('main');
    await expect(main1.getByText(`Fast-5-${suffix}`)).toBeVisible({ timeout: 15_000 });
    await expect(main2.getByText(`Fast-5-${suffix}`)).toBeVisible({ timeout: 15_000 });
    await expect(main1.getByText('Sending...')).toHaveCount(0, { timeout: 10_000 });
    expect(await main1.getByText(`Fast-4-${suffix}`).count()).toBe(1);
    expect(await main1.getByText('Echo test').count()).toBe(2);

    // Stage an attachment, cancel it -> no message sent; stage again and click Send -> 1 image sent
    const fileInput = page1.locator('input[type="file"]').first();
    await fileInput.setInputFiles({
      name: 'diagram.png',
      mimeType: 'image/png',
      buffer: TINY_PNG_BUFFER,
    });
    await expect(page1.getByText('diagram.png')).toBeVisible({ timeout: 10_000 });
    await page1.getByRole('button', { name: 'Remove attachment' }).first().click();
    await expect(page1.getByAltText('diagram.png')).toHaveCount(0);

    await fileInput.setInputFiles({
      name: 'chart.png',
      mimeType: 'image/png',
      buffer: TINY_PNG_BUFFER,
    });
    await expect(page1.getByText('chart.png')).toBeVisible({ timeout: 10_000 });
    await page1.getByRole('button', { name: 'Send message' }).click();
    await expect(page2.getByAltText('chart.png')).toBeVisible({ timeout: 15_000 });

    // Send a PDF: Sender sees Open immediately (cached local sent reference), Receiver sees Download
    await fileInput.setInputFiles({
      name: 'notes-v10.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%CampusChatV10Test\n%%EOF'),
    });
    await expect(page1.getByText('notes-v10.pdf')).toBeVisible({ timeout: 10_000 });
    await page1.getByRole('button', { name: 'Send message' }).click();
    await expect(page1.getByRole('button', { name: 'Open notes-v10.pdf' })).toBeVisible({ timeout: 10_000 });
    await expect(page2.getByRole('button', { name: 'Download notes-v10.pdf' })).toBeVisible({ timeout: 15_000 });

    // Create a subject + publish an Update -> confirm ZERO reply inputs / Reply buttons on Subject Updates & Global Updates
    await page1.goto('/subjects');
    await page1.getByRole('button', { name: /create subject/i }).click();
    const dlg = page1.getByRole('dialog', { name: 'Create subject' });
    await dlg.getByLabel('Subject Name').fill(`Systems V10 ${suffix}`);
    await dlg.getByRole('button', { name: 'Create Subject' }).click();
    await expect(page1).toHaveURL(/\/subjects\//);

    await page1.getByRole('tab', { name: /Updates/i }).click();
    await page1.getByRole('button', { name: /Post Update/i }).click();
    await page1.getByPlaceholder('Update headline').fill(`Midterm Room ${suffix}`);
    await page1.getByPlaceholder('Write exam, assignment, or schedule details...').fill('Hall 302 at 10 AM.');
    await expect(page1.getByText('Allow replies')).toHaveCount(0);
    await page1.getByRole('button', { name: 'Publish Update' }).click();
    await expect(page1.getByText(`Midterm Room ${suffix}`)).toBeVisible({ timeout: 10_000 });
    await expect(page1.getByPlaceholder('Write a reply...')).toHaveCount(0);

    await page1.goto('/updates');
    await expect(page1.getByText(`Midterm Room ${suffix}`)).toBeVisible({ timeout: 10_000 });
    await expect(page1.getByPlaceholder('Reply to update...')).toHaveCount(0);

    await ctx1.close();
    await ctx2.close();
  });
});
