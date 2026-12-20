import { beforeAll, describe, expect, it } from 'vitest';

beforeAll(() => {
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL ??= 'postgresql://postgres:postgres@localhost:5432/modern_chat_test';
  process.env.JWT_ACCESS_SECRET ??= 'test-access-secret-at-least-32-characters';
  process.env.JWT_REFRESH_SECRET ??= 'test-refresh-secret-at-least-32-characters';
});

describe('Security primitives', () => {
  it('hashes and verifies passwords with bcrypt ($2b$/$2a$)', async () => {
    const { hashPassword, verifyPassword } = await import('../../src/lib/password.js');
    const hash = await hashPassword('CampusPass123');
    expect(hash).toMatch(/^\$2[aby]\$/);
    expect(await verifyPassword('CampusPass123', hash)).toBe(true);
    expect(await verifyPassword('WrongPass123', hash)).toBe(false);
  });

  it('signs and verifies short-lived access and refresh JWTs', async () => {
    const {
      signAccessToken,
      verifyAccessToken,
      signRefreshToken,
      verifyRefreshToken,
      hashToken,
    } = await import('../../src/lib/jwt.js');

    const access = signAccessToken({ sub: 'u1', sessionId: 's1', role: 'STUDENT' });
    const decodedAccess = verifyAccessToken(access);
    expect(decodedAccess.sub).toBe('u1');
    expect(decodedAccess.type).toBe('access');

    const refresh = signRefreshToken({ sub: 'u1', sessionId: 's1', familyId: 'f1', jti: 'j1' });
    const decodedRefresh = verifyRefreshToken(refresh);
    expect(decodedRefresh.familyId).toBe('f1');
    expect(hashToken(refresh)).toHaveLength(64);
  });

  it('sanitizes uploaded filenames against path traversal and validates file magic bytes', async () => {
    const { sanitizeFilename, validateFileSignature } = await import('../../src/services/storage.js');
    expect(sanitizeFilename('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFilename('notes <script>.pdf')).toBe('notes__script_.pdf');

    expect(await validateFileSignature('application/pdf', Buffer.from('%PDF-1.4\n'))).toBe(true);
    expect(await validateFileSignature('image/png', Buffer.from('<html>evil</html>'))).toBe(false);
    expect(
      await validateFileSignature('image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    ).toBe(true);
  });

  it('rejects compromised passwords via privacy-preserving 5-char SHA-1 k-Anonymity check without leaking plaintext', async () => {
    const http = await import('node:http');
    const crypto = await import('node:crypto');
    const { checkPasswordNotCompromised } = await import('../../src/lib/password.js');

    const breached = 'autumn-river-notebook';
    const breachedHash = crypto.createHash('sha1').update(breached).digest('hex').toUpperCase();
    const expectedPrefix = breachedHash.slice(0, 5);
    const expectedSuffix = breachedHash.slice(5);
    let requestedPath = '';

    const srv = http.createServer((req, res) => {
      requestedPath = req.url || '';
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(`${expectedSuffix}:142\n00000000000000000000000000000000000:2\n`);
    });
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const port = (srv.address() as import('node:net').AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}/range`;

    try {
      await expect(
        checkPasswordNotCompromised('quietlowercasenote', { email: 'stu@campus.edu' }, baseUrl),
      ).resolves.toBeUndefined();

      await expect(
        checkPasswordNotCompromised(breached, { email: 'stu@campus.edu' }, baseUrl),
      ).rejects.toThrow(/data breach/i);

      // Verify only 5-char SHA-1 prefix crossed the wire (never plaintext or suffix)
      expect(requestedPath).toBe(`/range/${expectedPrefix}`);
      expect(requestedPath).not.toContain(expectedSuffix);
      expect(requestedPath).not.toContain(breached);
    } finally {
      srv.close();
    }
  });

  it('dispatches transactional OTP email via Brevo HTTPS API without SMTP ports', async () => {
    const { sendEmail } = await import('../../src/lib/email.js');
    const { env } = await import('../../src/config/env.js');

    const prevEnv = env.NODE_ENV;
    const prevDriver = env.EMAIL_DRIVER;
    const prevKey = env.BREVO_API_KEY;
    const prevFrom = env.EMAIL_FROM;
    const prevFetch = globalThis.fetch;

    let capturedUrl = '';
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, unknown> = {};

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedHeaders = (init?.headers as Record<string, string>) ?? {};
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ messageId: '<test-brevo-id>' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      env.NODE_ENV = 'development';
      env.EMAIL_DRIVER = 'brevo';
      env.BREVO_API_KEY = 'xkeysib-test-placeholder-key';
      env.EMAIL_FROM = 'CampusChat <alerts@example.edu>';

      await sendEmail({
        to: 'student@example.com',
        subject: 'Your OTP',
        text: 'Code: 123456',
        html: '<p>Code: 123456</p>',
      });

      expect(capturedUrl).toBe('https://api.brevo.com/v3/smtp/email');
      expect(capturedHeaders['api-key']).toBe('xkeysib-test-placeholder-key');
      expect(capturedBody.sender).toEqual({ name: 'CampusChat', email: 'alerts@example.edu' });
      expect(capturedBody.to).toEqual([{ email: 'student@example.com' }]);
      expect(capturedBody.subject).toBe('Your OTP');
    } finally {
      globalThis.fetch = prevFetch;
      env.NODE_ENV = prevEnv;
      env.EMAIL_DRIVER = prevDriver;
      env.BREVO_API_KEY = prevKey;
      env.EMAIL_FROM = prevFrom;
    }
  });
});
