import { expect, test } from '@playwright/test';
import { completeEmailOtpVerification, getE2eApiBase } from './helpers';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2Z0AAAAASUVORK5CYII=',
  'base64',
);

const OGG_SAMPLE = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(64, 0x22)]);

test.describe('CampusChat V8 Parity & Messaging Regression Suite', () => {
  test('verifies clickable header group info, admin-only posting permission, image lightbox, audio inline playback, categorized shared tabs, and mobile responsive composer', async ({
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

    const email1 = `v8e2e_a_${suffix}@gmail.com`;
    const email2 = `v8e2e_b_${suffix}@gmail.com`;

    await page1.goto('/register');
    await page1.getByLabel('Full Name').fill(`V8 Owner ${suffix}`);
    await page1.getByLabel('Email Address').fill(email1);
    await page1.getByLabel('Phone Number').fill(`4153${ph}`);
    await page1.getByLabel(/^Password$/i).fill('alpinemeadow9');
    await page1.getByLabel(/Confirm Password/i).fill('alpinemeadow9');
    await page1.getByRole('button', { name: /Create Account/i }).click();
    await completeEmailOtpVerification(page1, email1, apiBase);

    await page2.goto('/register');
    await page2.getByLabel('Full Name').fill(`V8 Member ${suffix}`);
    await page2.getByLabel('Email Address').fill(email2);
    await page2.getByLabel('Phone Number').fill(`4154${ph}`);
    await page2.getByLabel(/^Password$/i).fill('alpinemeadow9');
    await page2.getByLabel(/Confirm Password/i).fill('alpinemeadow9');
    await page2.getByRole('button', { name: /Create Account/i }).click();
    await completeEmailOtpVerification(page2, email2, apiBase);

    // Owner adds Member as contact and creates a group
    await page1.goto('/contacts');
    await page1.getByRole('button', { name: 'Add Contact' }).first().click();
    await page1.getByLabel('Full Name').fill(`V8 Member ${suffix}`);
    await page1.getByLabel('Email Address').fill(email2);
    await page1.getByRole('button', { name: 'Save Contact' }).click();
    await expect(page1.getByRole('button', { name: 'Start Chat' }).first()).toBeVisible({ timeout: 10_000 });

    await page1.goto('/chats');
    await page1.getByRole('button', { name: /New Chat/i }).click();
    await page1.getByRole('button', { name: 'New Group' }).click();
    const grpDialog = page1.getByRole('dialog', { name: 'Create group chat' });
    await grpDialog.getByLabel('Group Name').fill(`V8 Group ${suffix}`);
    await grpDialog.locator(`label:has-text("V8 Member ${suffix}") input[type="checkbox"]`).check();
    await grpDialog.getByRole('button', { name: 'Create Group' }).click();
    await expect(page1.getByRole('heading', { name: `V8 Group ${suffix}` })).toBeVisible({ timeout: 10_000 });

    // Owner clicks header to open Group Info drawer & toggles "Restrict messaging to admins"
    await page1.getByRole('heading', { name: `V8 Group ${suffix}` }).click();
    const details = page1.getByRole('complementary', { name: 'Conversation details' });
    await expect(details).toBeVisible();
    await expect(details.getByText('Group Permissions')).toBeVisible();
    await details.getByLabel('Restrict messaging to admins').check();
    await expect(details.getByText('Group posting permission updated.')).toBeVisible({ timeout: 8000 });

    // Member opens group on 390px mobile viewport & sees admin-only posting banner + no horizontal overflow
    await page2.goto('/chats');
    await page2.getByText(`V8 Group ${suffix}`).first().click();
    await expect(page2.getByText('Only group administrators can send messages in this group.')).toBeVisible({
      timeout: 10_000,
    });
    const hasOverflow = await page2.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(hasOverflow).toBe(false);

    // Owner restores ALL_MEMBERS posting -> Member sees composer with mobile Emoji & Voice Mic buttons
    await details.getByLabel('Restrict messaging to admins').uncheck();
    await expect(page2.getByLabel('Message input')).toBeVisible({ timeout: 10_000 });
    await expect(page2.getByLabel('Open emoji picker')).toBeVisible();
    await expect(page2.getByLabel('Record voice message')).toBeVisible();

    // Owner uploads PNG + OGG audio with a link in message body
    const fileInput = page1.locator('footer input[type="file"]');
    await fileInput.setInputFiles([
      { name: 'campus-v8.png', mimeType: 'image/png', buffer: PNG_1X1 },
      { name: 'voice-v8.ogg', mimeType: 'audio/ogg', buffer: OGG_SAMPLE },
    ]);
    await expect(page1.getByText('campus-v8.png')).toBeVisible({ timeout: 10_000 });
    await page1.getByLabel('Message input').fill(`Check this V8 note https://campuschat-app.onrender.com ${suffix}`);
    await page1.getByRole('button', { name: 'Send message' }).click();

    await expect(page1.locator('img[alt="campus-v8.png"]')).toBeVisible({ timeout: 10_000 });
    await expect(page1.locator('audio')).toBeVisible({ timeout: 10_000 });

    // Click image -> Image Lightbox opens and closes cleanly on close button
    await page1.locator('img[alt="campus-v8.png"]').click();
    const lightbox = page1.getByRole('dialog', { name: 'campus-v8.png' });
    await expect(lightbox).toBeVisible();
    await lightbox.getByLabel('Close image viewer').click();
    await expect(lightbox).toHaveCount(0);

    // Check categorized Shared tabs (Media, Audio, Docs, Links) in DetailsDrawer
    await details.getByRole('button', { name: /Shared/i }).click();
    await expect(details.getByRole('button', { name: /Media \(1\)/i })).toBeVisible({ timeout: 8000 });
    await details.getByRole('button', { name: /Audio \(1\)/i }).click();
    await expect(details.getByText('voice-v8.ogg')).toBeVisible();
    await details.getByRole('button', { name: /Links \(1\)/i }).click();
    await expect(details.getByText('https://campuschat-app.onrender.com')).toBeVisible();

    await ctx1.close();
    await ctx2.close();
  });
});
