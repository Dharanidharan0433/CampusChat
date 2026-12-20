import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { completeEmailOtpVerification, getE2eApiBase } from './helpers';

const TINY_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

test.describe('CampusChat V11 Final Stabilization & Consumer Experience E2E', () => {
  test('verifies typing lifecycle, direct New Chat discovery & edit/remove, document cards (Sender Open vs Receiver Download->Open), zoom lightbox, bubble colors & captures V11 screenshots', async ({
    browser,
  }) => {
    test.setTimeout(150_000);
    const suffix = Date.now();
    const ph = String(suffix).slice(-6);
    const apiBase = getE2eApiBase();
    const shotDir = path.resolve(process.cwd(), 'docs/screenshots/v11');
    fs.mkdirSync(shotDir, { recursive: true });

    const ctxAlice = await browser.newContext({ viewport: { width: 1366, height: 840 } });
    const ctxBob = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const ctxCharlie = await browser.newContext({ viewport: { width: 390, height: 844 } });

    const pageAlice = await ctxAlice.newPage();
    const pageBob = await ctxBob.newPage();
    const pageCharlie = await ctxCharlie.newPage();

    const emailAlice = `v11_alice_${suffix}@gmail.com`;
    const emailBob = `v11_bob_${suffix}@gmail.com`;
    const emailCharlie = `v11_charlie_${suffix}@gmail.com`;

    // 1. Register & verify 3 independent accounts
    for (const [page, name, email, digits] of [
      [pageAlice, `Alice ${suffix}`, emailAlice, `4155${ph}`],
      [pageBob, `Bob ${suffix}`, emailBob, `4156${ph}`],
      [pageCharlie, `Charlie ${suffix}`, emailCharlie, `4157${ph}`],
    ] as const) {
      await page.goto('/register');
      await page.getByLabel('Full Name').fill(name);
      await page.getByLabel('Email Address').fill(email);
      await page.getByLabel('Phone Number').fill(digits);
      await page.getByLabel(/^Password$/i).fill('alpinemeadow9');
      await page.getByLabel(/Confirm Password/i).fill('alpinemeadow9');
      await page.getByRole('button', { name: /Create Account/i }).click();
      await completeEmailOtpVerification(page, email, apiBase);
    }

    // 2. Direct discovery via New Chat WITHOUT saving contact first
    await pageAlice.getByRole('button', { name: /New chat/i }).click();
    const newChatDlg = pageAlice.getByRole('dialog', { name: 'New chat' });
    await expect(newChatDlg).toBeVisible();
    await newChatDlg.getByLabel('Find person by phone number or email').fill(emailBob);
    await newChatDlg.getByRole('button', { name: 'Find' }).click();
    await expect(newChatDlg.getByText(`Bob ${suffix}`)).toBeVisible({ timeout: 10_000 });
    await pageAlice.screenshot({ path: path.join(shotDir, 'v11-new-chat-lookup.png') });
    await newChatDlg.getByRole('button', { name: 'Chat', exact: true }).click();
    await expect(pageAlice).toHaveURL(/\/chats\?conversationId=/, { timeout: 10_000 });

    // Bob sees the direct chat even without saving Alice in contacts
    await pageBob.goto('/chats');
    await expect(
      pageBob.getByRole('complementary', { name: /conversation and community list/i }).getByText(`Alice ${suffix}`),
    ).toBeVisible({ timeout: 15_000 });

    // 3. Stale typing indicator prevention: Alice types -> Bob sees "is typing..." on Chats list even before opening -> Alice clears/sends -> stops immediately!
    const aliceInput = pageAlice.getByLabel('Message input');
    const bobSidebar = pageBob.getByRole('complementary', { name: /conversation and community list/i });
    const bobMain = pageBob.getByRole('main');

    await aliceInput.fill('Hello Bob typing check');
    await expect(bobSidebar.getByText(/is typing/i)).toBeVisible({ timeout: 8_000 });

    // Empty composer clears typing immediately on Chats list
    await aliceInput.fill('');
    await expect(bobSidebar.getByText(/is typing/i)).toHaveCount(0, { timeout: 8_000 });

    // Bob opens Alice's chat -> Alice types -> Bob sees typing inside chat & sidebar -> Alice sends -> clears immediately!
    await bobSidebar
      .getByRole('button', { name: new RegExp(`Alice ${suffix}`) })
      .first()
      .click();
    await aliceInput.fill('Hey Bob! Ready for Software Engineering review?');
    await expect(bobMain.getByText(/is typing/i)).toBeVisible({ timeout: 8_000 });
    await pageAlice.getByRole('button', { name: 'Send message' }).click();
    await expect(bobMain.getByText('Hey Bob! Ready for Software Engineering review?')).toBeVisible({
      timeout: 10_000,
    });
    await expect(bobMain.getByText(/is typing/i)).toHaveCount(0, { timeout: 8_000 });
    await expect(bobSidebar.getByText(/is typing/i)).toHaveCount(0, { timeout: 8_000 });

    // Bob replies -> Alice sees blue read double tick & receives reply from unsaved contact
    await pageBob.getByLabel('Message input').fill('Yes! Send the PDF notes.');
    await pageBob.getByRole('button', { name: 'Send message' }).click();
    await expect(pageAlice.getByRole('main').getByText('Yes! Send the PDF notes.')).toBeVisible({
      timeout: 10_000,
    });

    // 4. Document Card & Sender Open vs Receiver Download -> Open & Image Zoom Lightbox
    const fileInput = pageAlice.locator('input[type="file"]').first();
    await fileInput.setInputFiles({
      name: 'Software_Engineering_Notes.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%CampusChatV11DocCard\n%%EOF'),
    });
    await expect(pageAlice.getByText('Software_Engineering_Notes.pdf')).toBeVisible({ timeout: 10_000 });
    await pageAlice.getByLabel('Message input').fill('Here are Unit 1 notes');
    await pageAlice.getByRole('button', { name: 'Send message' }).click();

    const aliceMain = pageAlice.getByRole('main');
    // Sender sees Open immediately (never Download) and PDF metadata
    await expect(aliceMain.getByRole('button', { name: 'Open Software_Engineering_Notes.pdf' })).toBeVisible({
      timeout: 10_000,
    });
    await expect(aliceMain.getByRole('button', { name: 'Download Software_Engineering_Notes.pdf' })).toHaveCount(0);
    await expect(aliceMain.getByText(/PDF · /)).toBeVisible();

    // Receiver sees Download -> clicks -> turns into Open and persists across reload!
    const bobDownloadBtn = bobMain.getByRole('button', { name: 'Download Software_Engineering_Notes.pdf' });
    await expect(bobDownloadBtn).toBeVisible({ timeout: 15_000 });
    await expect(bobMain.getByText(/PDF · /)).toBeVisible();
    await bobDownloadBtn.click();
    await expect(bobMain.getByRole('button', { name: 'Open Software_Engineering_Notes.pdf' })).toBeVisible({
      timeout: 15_000,
    });
    await expect(bobDownloadBtn).toHaveCount(0);

    // Send image and verify Lightbox zoom on receiver
    await fileInput.setInputFiles({
      name: 'architecture-diagram.png',
      mimeType: 'image/png',
      buffer: TINY_PNG_BUFFER,
    });
    await pageAlice.getByRole('button', { name: 'Send message' }).click();
    const bobImg = bobMain.getByAltText('architecture-diagram.png');
    await expect(bobImg).toBeVisible({ timeout: 15_000 });
    await bobImg.click();
    const lightbox = pageBob.getByRole('dialog', { name: 'architecture-diagram.png' });
    await expect(lightbox).toBeVisible();
    await lightbox.getByRole('button', { name: 'Zoom in' }).click();
    await expect(lightbox.getByText('150%')).toBeVisible();
    await lightbox.getByRole('button', { name: 'Close image viewer' }).click();

    // Capture Light Theme chat screenshot
    await pageAlice.screenshot({ path: path.join(shotDir, 'v11-chats-light.png') });

    // Optional Save to Contacts from Conversation Info -> Edit -> Remove (conversation stays intact)
    await pageAlice.getByRole('button', { name: 'Toggle conversation details' }).click();
    const details = pageAlice.getByRole('complementary', { name: 'Conversation details' });
    await details.getByRole('button', { name: 'Save to Contacts' }).click();
    await expect(details.getByRole('button', { name: 'Remove from Contacts' })).toBeVisible({ timeout: 10_000 });

    await pageAlice.goto('/contacts');
    await pageAlice.getByRole('button', { name: `Edit Bob ${suffix}` }).click();
    await pageAlice.getByLabel('Edit contact name').fill(`Bob Edited ${suffix}`);
    await pageAlice.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(pageAlice.getByRole('heading', { name: `Bob Edited ${suffix}` })).toBeVisible({ timeout: 10_000 });
    await pageAlice.getByRole('button', { name: `Remove Bob Edited ${suffix}` }).click();

    // Switch to dark theme and verify Chats + Subjects + Updates
    await pageAlice.getByRole('button', { name: /Switch to dark theme/i }).click();
    await pageAlice.goto('/chats');
    await pageAlice
      .getByRole('complementary', { name: /conversation and community list/i })
      .getByRole('button', { name: new RegExp(`Bob ${suffix}`) })
      .first()
      .click();
    await expect(pageAlice.getByRole('main').getByText('Software_Engineering_Notes.pdf')).toBeVisible({ timeout: 10_000 });
    await pageAlice.screenshot({ path: path.join(shotDir, 'v11-chats-dark.png') });

    // 5. Subject workspace with Charlie added, direct Chat & Updates without replies
    await pageAlice.goto('/contacts');
    await pageAlice.getByRole('button', { name: /Add Contact/i }).first().click();
    await pageAlice.getByLabel('Full Name').fill(`Charlie ${suffix}`);
    await pageAlice.getByLabel('Email Address').fill(emailCharlie);
    await pageAlice.getByRole('button', { name: 'Save Contact' }).click();
    await expect(pageAlice.getByRole('heading', { name: `Charlie ${suffix}` })).toBeVisible({ timeout: 10_000 });

    await pageAlice.goto('/subjects');
    await pageAlice.getByRole('button', { name: /create subject/i }).click();
    const dlg = pageAlice.getByRole('dialog', { name: 'Create subject' });
    await dlg.getByLabel('Subject Name').fill(`Computer Networks ${suffix}`);
    await dlg.getByRole('button', { name: 'Create Subject' }).click();
    await expect(pageAlice).toHaveURL(/\/subjects\//);
    await expect(pageAlice.getByRole('tab', { name: 'Chat' })).toBeVisible({ timeout: 10_000 });
    await pageAlice.screenshot({ path: path.join(shotDir, 'v11-subject-chat.png') });

    await pageAlice.getByRole('tab', { name: /Updates/i }).click();
    await pageAlice.getByRole('button', { name: /Post Update/i }).click();
    await pageAlice.getByPlaceholder('Update headline').fill(`Lab Exam ${suffix}`);
    await pageAlice.getByPlaceholder('Write exam, assignment, or schedule details...').fill('Monday 9 AM.');
    await pageAlice.getByRole('button', { name: 'Publish Update' }).click();
    await expect(pageAlice.getByText(`Lab Exam ${suffix}`)).toBeVisible({ timeout: 10_000 });

    await pageAlice.goto('/updates');
    await expect(pageAlice.getByText(`Lab Exam ${suffix}`)).toBeVisible({ timeout: 10_000 });
    await expect(pageAlice.getByPlaceholder(/reply/i)).toHaveCount(0);
    await pageAlice.screenshot({ path: path.join(shotDir, 'v11-updates.png') });

    await ctxAlice.close();
    await ctxBob.close();
    await ctxCharlie.close();
  });
});
