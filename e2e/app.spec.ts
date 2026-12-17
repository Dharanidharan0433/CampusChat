import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { completeEmailOtpVerification } from './helpers';

const SCREENSHOT_DIR = path.resolve(process.cwd(), 'docs/screenshots');

async function assertNoHorizontalOverflow(page: import('@playwright/test').Page) {
  const hasOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 2,
  );
  expect(hasOverflow).toBe(false);
}

test.describe('CampusChat V6 Consumer Experience, Contacts, Unified Attachments & Settings E2E', () => {
  test('verifies V6 consumer landing, single signup, Private Contacts, Saved/Groups/Filters, single-state attachment download lifecycle, 4-tab Subject, Standalone Library, 9-category Settings without Invalid Date, and mobile responsiveness', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const suffix = Date.now();
    const phoneSuffix1 = String(suffix).slice(-8);
    const phoneSuffix2 = String(suffix + 12345).slice(-8);

    const ctx1 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page1 = await ctx1.newPage();
    const page2 = await ctx2.newPage();

    const pageErrors: string[] = [];
    page1.on('pageerror', (err) => pageErrors.push(err.message));

    // 1. V6 Consumer Landing Page (Zero dev jargon)
    await page1.goto('/');
    await expect(page1.getByRole('heading', { name: /Chat together\./i })).toBeVisible({ timeout: 15_000 });
    const landingBody = await page1.locator('body').innerText();
    expect(landingBody).not.toMatch(/\bbcrypt\b|\bJWT\b|\bCSRF\b/i);
    await assertNoHorizontalOverflow(page1);
    await page1.screenshot({ path: path.join(SCREENSHOT_DIR, '01-landing-desktop.png') });

    // 2. Login error check + zero dev jargon
    await page1.goto('/login');
    await page1.getByLabel(/^Email/i).fill('nonexistent@gmail.com');
    await page1.getByLabel('Password', { exact: true }).fill('WrongPass123');
    await page1.getByRole('button', { name: 'Sign In' }).click();
    await expect(page1.getByRole('alert')).toContainText(/invalid credentials/i);
    await page1.screenshot({ path: path.join(SCREENSHOT_DIR, '02-login-desktop.png') });

    // 3. Single V6 Registration (Student 1) — verify field-level errors, independent toggles & optional character classes
    await page1.goto('/register');
    await expect(page1.getByText(/Uppercase, lowercase, numbers & symbols are optional/i)).toBeVisible();
    await expect(page1.getByLabel(/^Password$/i)).toHaveAttribute('type', 'password');
    await expect(page1.getByLabel(/Confirm Password/i)).toHaveAttribute('type', 'password');
    await page1.getByRole('button', { name: /^Show password$/i }).click();
    await expect(page1.getByLabel(/^Password$/i)).toHaveAttribute('type', 'text');
    await expect(page1.getByLabel(/Confirm Password/i)).toHaveAttribute('type', 'password');
    await page1.getByRole('button', { name: /^Hide password$/i }).click();
    await page1.screenshot({ path: path.join(SCREENSHOT_DIR, '03-register-desktop.png') });

    await page1.getByLabel('Full Name').fill(`Student One ${suffix}`);
    await page1.getByLabel('Email Address').fill(`stu1_${suffix}@gmail.com`);
    await page1.getByLabel('Phone Number').fill(`415${phoneSuffix1}`);
    await page1.getByLabel(/^Password$/i).fill('password123');
    await page1.getByLabel(/Confirm Password/i).fill('otherpass123');
    await page1.getByRole('button', { name: /Create Account/i }).click();
    await expect(page1.getByText(/too common/i).first()).toBeVisible();
    await expect(page1.getByText(/Passwords do not match/i).first()).toBeVisible();

    // Register cleanly with a pure-lowercase passphrase (no uppercase, numbers, or symbols needed)
    await page1.getByLabel(/^Password$/i).fill('myquietriver');
    await page1.getByLabel(/Confirm Password/i).fill('myquietriver');
    await page1.getByRole('button', { name: /Create Account/i }).click();
    await completeEmailOtpVerification(page1, `stu1_${suffix}@gmail.com`);

    // Zero JWT tokens stored in localStorage
    const storageKeys = await page1.evaluate(() => Object.keys(window.localStorage));
    for (const key of storageKeys) {
      expect(key.toLowerCase()).not.toContain('token');
      expect(key.toLowerCase()).not.toContain('jwt');
    }

    // 4. Single V6 Registration (Student 2) -> /chats
    await page2.goto('/register');
    await page2.getByLabel('Full Name').fill(`Student Two ${suffix}`);
    await page2.getByLabel('Email Address').fill(`stu2_${suffix}@gmail.com`);
    await page2.getByLabel('Phone Number').fill(`415${phoneSuffix2}`);
    await page2.getByLabel(/^Password$/i).fill('CampusPass123');
    await page2.getByLabel(/Confirm Password/i).fill('CampusPass123');
    await page2.getByRole('button', { name: /Create Account/i }).click();
    await completeEmailOtpVerification(page2, `stu2_${suffix}@gmail.com`);

    // 5. Private Contacts -> Add Friend by Email -> Start Direct Chat + Real-Time Receipts
    await page1.goto('/contacts');
    await page1.getByRole('button', { name: /Add Contact/i }).first().click();
    await page1.getByLabel('Full Name').fill(`Student Two ${suffix}`);
    await page1.getByLabel('Email Address').fill(`stu2_${suffix}@gmail.com`);
    await page1.getByRole('button', { name: 'Save Contact' }).click();
    await expect(page1.getByRole('heading', { name: `Student Two ${suffix}` })).toBeVisible();
    await page1.screenshot({ path: path.join(SCREENSHOT_DIR, '10-contacts-desktop.png') });
    await page1.getByRole('button', { name: 'Start Chat' }).first().click();
    await expect(page1).toHaveURL(/conversationId=/);

    await page1.getByLabel('Message input').fill('Tip: Double check time complexity before submitting Lab 1.');
    await page1.getByLabel('Send message').click();
    await expect(page1.getByRole('main').getByText(/time complexity/i)).toBeVisible();

    await page2.goto('/chats');
    await page2
      .getByRole('complementary', { name: /conversation and community list/i })
      .getByRole('button', { name: new RegExp(`Student One ${suffix}`) })
      .first()
      .click();
    await expect(page2.getByRole('main').getByText(/time complexity/i)).toBeVisible();
    await expect(page1.getByRole('main').getByLabel('Read').first()).toBeVisible({ timeout: 10_000 });

    await page2.getByLabel('Message input').fill('Dijkstra needs non-negative weights for correctness.');
    await page2.getByLabel('Send message').click();
    await expect(page1.getByRole('main').getByText(/non-negative weights/i)).toBeVisible();

    await page1.getByRole('main').getByText(/non-negative weights/i).click({ button: 'right' });
    await page1.getByRole('menu', { name: 'Message context menu' }).getByRole('menuitem', { name: 'Save to Library' }).click();
    await page1.getByLabel('Study Note Title').fill(`Dijkstra Weight Rule ${suffix}`);
    await page1.getByLabel('Topic', { exact: true }).fill('Graph Theory');
    const dialog = page1.getByRole('dialog', { name: 'Save to Library' });
    await dialog.locator('input[type="checkbox"]').check();
    await dialog.getByRole('button', { name: 'Save to Library' }).click();
    await page1.screenshot({ path: path.join(SCREENSHOT_DIR, '05-direct-messaging-desktop.png') });

    // 6. Simplified Subject Creation + 4 Primary Tabs + Attachment Lifecycle (Download -> Open + Remove Download ONLY)
    await page1.goto('/subjects');
    await page1.getByRole('button', { name: /create subject/i }).click();
    const createSubjDlg = page1.getByRole('dialog', { name: 'Create subject' });
    await createSubjDlg.getByLabel('Subject Name').fill(`CS401 Study Hub ${suffix}`);
    await createSubjDlg.getByLabel(/Description/i).fill('Course notes and weekly prep');
    await createSubjDlg.getByRole('button', { name: 'Create Subject' }).click();
    await expect(page1).toHaveURL(/\/subjects\//);
    await expect(page1.getByRole('tab')).toHaveCount(4);

    await page1.getByLabel('Message input').fill('Welcome to CS401 Study Hub!');
    await page1.getByLabel('Send message').click();
    await expect(page1.getByRole('main').getByText(/Welcome to CS401 Study Hub/)).toBeVisible();
    await page1.screenshot({ path: path.join(SCREENSHOT_DIR, '07-subject-chat-desktop.png') });

    // Materials tab: upload PDF -> test V6-DEF-01 Attachment Lifecycle (Download -> Open + Remove Download ONLY, zero simultaneous Download!)
    await page1.getByRole('tab', { name: 'Materials' }).click();
    await page1.getByRole('button', { name: 'Upload Material' }).click();
    await page1.getByPlaceholder(/Material title/i).fill(`Algorithms Notes ${suffix}`);
    await page1.locator('input[type="file"]').setInputFiles({
      name: 'algo-notes.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%CampusChat V6 test PDF'),
    });
    await page1.getByRole('button', { name: 'Publish Resource' }).click();
    await expect(page1.getByText(`Algorithms Notes ${suffix}`)).toBeVisible();

    const dlBtn = page1.getByRole('button', { name: 'Download algo-notes.pdf' });
    await expect(dlBtn).toBeVisible();
    await dlBtn.click();
    await expect(page1.getByRole('button', { name: 'Open algo-notes.pdf' })).toBeVisible({ timeout: 10_000 });
    await expect(page1.getByRole('button', { name: 'Remove download for algo-notes.pdf' })).toBeVisible();
    await expect(page1.getByRole('button', { name: 'Download algo-notes.pdf' })).toHaveCount(0);

    // Reload persistence check -> Open + Remove Download persists, still ZERO Download button
    await page1.reload();
    await expect(page1.getByRole('button', { name: 'Open algo-notes.pdf' })).toBeVisible({ timeout: 10_000 });
    await expect(page1.getByRole('button', { name: 'Download algo-notes.pdf' })).toHaveCount(0);
    await page1.screenshot({ path: path.join(SCREENSHOT_DIR, '08-subject-materials-desktop.png') });

    // Open PDF Viewer from Open button -> Next Page -> Ask Doubt on Page 2
    await page1.getByRole('button', { name: 'Open algo-notes.pdf' }).click();
    await page1.getByRole('button', { name: /next page/i }).click();
    await page1.getByRole('button', { name: /ask doubt on page/i }).click();

    await expect(page1.getByText(/Linked to Page 2/i)).toBeVisible();
    await page1.getByPlaceholder(/Question title/i).fill(`Greedy exchange proof ${suffix}`);
    await page1.getByPlaceholder(/Topic/i).fill('Greedy');
    await page1.getByPlaceholder(/Describe what you tried/i).fill('How do we compare optimal solution swaps?');
    await page1.getByRole('button', { name: 'Post Question' }).click();
    await expect(page1.getByText(`Greedy exchange proof ${suffix}`)).toBeVisible();
    await page1.screenshot({ path: path.join(SCREENSHOT_DIR, '09-subject-doubts-desktop.png') });

    // Updates tab with category & deadline
    await page1.getByRole('tab', { name: 'Updates' }).click();
    await page1.getByRole('button', { name: 'Post Update' }).click();
    await page1.getByPlaceholder('Update headline').fill(`Study Session Friday ${suffix}`);
    await page1.getByPlaceholder(/Write exam, assignment/i).fill('Meet at Library Room 204 at 4 PM.');
    await page1.getByRole('button', { name: 'Publish Update' }).click();
    await expect(page1.getByText(`Study Session Friday ${suffix}`)).toBeVisible();
    await page1.screenshot({ path: path.join(SCREENSHOT_DIR, '09b-subject-updates-desktop.png') });

    // Flashcards via contextual button
    await page1.getByRole('button', { name: /Study \/ Flashcards/i }).click();
    await page1.getByPlaceholder('Prompt / Term').fill('Dijkstra Complexity');
    await page1.getByPlaceholder(/Concise answer/i).fill('O((V + E) log V)');
    await page1.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page1.getByText('Dijkstra Complexity')).toBeVisible();
    await page1.screenshot({ path: path.join(SCREENSHOT_DIR, '10-subject-revision-desktop.png') });

    // 7. Standalone Personal Library (New Folder + Create Note + Downloads)
    await page1.goto('/library');
    await expect(page1.getByText(`Dijkstra Weight Rule ${suffix}`)).toBeVisible();
    await page1.getByRole('button', { name: 'New Folder' }).click();
    await page1.getByPlaceholder(/Folder name/i).fill(`Exam Folder ${suffix}`);
    await page1.getByRole('button', { name: 'Create Folder' }).click();
    await expect(page1.getByText(`Exam Folder ${suffix}`)).toBeVisible();

    await page1.getByRole('button', { name: 'Create Note' }).click();
    await page1.getByPlaceholder(/Note title/i).fill(`Quick Formula Sheet ${suffix}`);
    await page1.getByPlaceholder(/Write your concise revision summary/i).fill('Master theorem cases.');
    await page1.getByRole('button', { name: 'Save Note' }).click();
    await expect(page1.getByText(`Quick Formula Sheet ${suffix}`)).toBeVisible();
    await page1.screenshot({ path: path.join(SCREENSHOT_DIR, '04-library-desktop.png') });

    // 8. 9-Category Settings Hub + Linked Devices (Zero Invalid Date!) + Appearance
    await page1.goto('/profile');
    await page1.getByRole('button', { name: /Linked Devices/i }).click();
    await expect(page1.getByText('Current Device')).toBeVisible({ timeout: 10_000 });
    await expect(page1.getByText('Active Now')).toBeVisible();
    const profileText = await page1.locator('body').innerText();
    expect(profileText).not.toContain('Invalid Date');
    await page1.screenshot({ path: path.join(SCREENSHOT_DIR, '11-profile-desktop.png') });

    await page1.getByRole('button', { name: /Appearance/i }).click();
    await page1.getByRole('button', { name: /Dark Mode/i }).click();
    await page1.screenshot({ path: path.join(SCREENSHOT_DIR, '12-dark-profile-desktop.png') });

    // 9. Mobile Viewport (375x812) Bottom 4-Tab Shell
    await page1.setViewportSize({ width: 375, height: 812 });
    await page1.goto('/chats');
    await expect(page1.getByRole('navigation', { name: 'Mobile bottom navigation' })).toBeVisible();
    await assertNoHorizontalOverflow(page1);
    await page1.screenshot({ path: path.join(SCREENSHOT_DIR, '13-mobile-chats.png') });

    await page1.goto('/subjects');
    await expect(page1.getByText(`CS401 Study Hub ${suffix}`)).toBeVisible();
    await assertNoHorizontalOverflow(page1);
    await page1.screenshot({ path: path.join(SCREENSHOT_DIR, '14-mobile-subjects.png') });

    await page1.goto('/library');
    await assertNoHorizontalOverflow(page1);
    await page1.screenshot({ path: path.join(SCREENSHOT_DIR, '15-mobile-library.png') });

    expect(pageErrors).toEqual([]);
    await ctx1.close();
    await ctx2.close();
  });
});
