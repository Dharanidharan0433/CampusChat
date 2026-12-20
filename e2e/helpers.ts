import { expect, type Page } from '@playwright/test';

export function getE2eApiBase(): string {
  return process.env.E2E_API_URL || `http://localhost:${process.env.E2E_API_PORT || '4010'}`;
}

export async function fetchLastEmailOtp(email: string, apiBase = getE2eApiBase()): Promise<string> {
  const normalized = email.trim().toLowerCase();
  for (let attempt = 0; attempt < 20; attempt++) {
    const res = await fetch(
      `${apiBase}/api/v1/auth/__test/last-email-otp?email=${encodeURIComponent(normalized)}`,
    );
    if (res.ok) {
      const data = (await res.json()) as { code: string };
      if (data.code) return data.code;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for test email OTP for ${normalized}`);
}

export async function completeEmailOtpVerification(
  page: Page,
  email: string,
  apiBase = getE2eApiBase(),
): Promise<void> {
  await expect(page).toHaveURL(/\/verify-email/, { timeout: 10_000 });
  const code = await fetchLastEmailOtp(email, apiBase);
  await page.getByLabel(/6-digit Verification Code/i).fill(code);
  await page.getByRole('button', { name: /Verify & Activate Account/i }).click();
  await expect(page).toHaveURL(/\/chats/, { timeout: 15_000 });
}

export async function apiRegisterAndVerify(
  payload: {
    email: string;
    username: string;
    displayName: string;
    password: string;
    phoneNumber?: string;
    institutionId?: string;
  },
  apiBase = getE2eApiBase(),
): Promise<{ user: { id: string; email?: string | null }; accessToken: string }> {
  const regRes = await fetch(`${apiBase}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Auth-Mode': 'bearer' },
    body: JSON.stringify(payload),
  });
  expect(regRes.status).toBe(201);
  const regData = (await regRes.json()) as {
    user: { id: string };
    accessToken?: string;
    requiresEmailVerification?: boolean;
  };
  if (regData.accessToken) {
    return { user: regData.user, accessToken: regData.accessToken };
  }

  const code = await fetchLastEmailOtp(payload.email, apiBase);
  const verRes = await fetch(`${apiBase}/api/v1/auth/email/verify-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Auth-Mode': 'bearer' },
    body: JSON.stringify({
      email: payload.email.trim().toLowerCase(),
      code,
      purpose: 'VERIFY_EMAIL',
    }),
  });
  expect(verRes.status).toBe(200);
  const verData = (await verRes.json()) as {
    user: { id: string; email?: string | null };
    accessToken: string;
  };
  return { user: verData.user, accessToken: verData.accessToken };
}
