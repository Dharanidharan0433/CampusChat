import { describe, expect, it } from 'vitest';
import {
  CreateCommunitySchema,
  PresignUploadSchema,
  RecoverWithOtpSchema,
  RegisterSchema,
  ResetPasswordSchema,
  SendMessageSchema,
  SetCredentialSchema,
  computePasswordStrength,
  formatAttachmentMetadata,
  formatFileSizeLabel,
  formatFileTypeLabel,
  normalizePhoneNumber,
  resolveAttachmentDisplayName,
  sha256HexSync,
} from './index.js';

describe('@mca/shared schemas & password policy', () => {
  it('validates registration payloads with optional uppercase/numbers/symbols when length >= 8 and unique', () => {
    const lowercasePassphrase = RegisterSchema.safeParse({
      email: 'Student@University.EDU',
      password: 'myquietriver',
      confirmPassword: 'myquietriver',
      displayName: 'Aarav Mehta',
      username: 'aarav_m',
      academicRole: 'STUDENT',
    });
    expect(lowercasePassphrase.success).toBe(true);
    if (lowercasePassphrase.success) {
      expect(lowercasePassphrase.data.email).toBe('student@university.edu');
    }

    const uppercaseOnly = RegisterSchema.safeParse({
      email: 's2@university.edu',
      password: 'CAMPUSNOTESHUB',
      displayName: 'Meera Iyer',
    });
    expect(uppercaseOnly.success).toBe(true);

    const digitsOnly = RegisterSchema.safeParse({
      email: 's3@university.edu',
      password: '49207185',
      displayName: 'Rohan Nair',
    });
    expect(digitsOnly.success).toBe(true);
  });

  it('rejects short, mismatched, personal-match, and common/compromised passwords consistently across auth schemas', () => {
    expect(sha256HexSync('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );

    for (const bad of ['weak', '        ', 'password', 'password123', '12345678', 'qwerty123', 'aaaaaaaa']) {
      const reg = RegisterSchema.safeParse({ email: 'u@u.edu', password: bad, displayName: 'Student One' });
      expect(reg.success).toBe(false);
      const rst = ResetPasswordSchema.safeParse({ token: 'a'.repeat(24), password: bad });
      expect(rst.success).toBe(false);
      const set = SetCredentialSchema.safeParse({ password: bad });
      expect(set.success).toBe(false);
      const rec = RecoverWithOtpSchema.safeParse({ phoneNumber: '+919876543210', code: '123456', password: bad });
      expect(rec.success).toBe(false);
    }

    const mismatch = RegisterSchema.safeParse({
      email: 'a@b.edu',
      password: 'coffee-notebook-lake',
      confirmPassword: 'coffee-notebook-rain',
      displayName: 'Student One',
    });
    expect(mismatch.success).toBe(false);
    if (!mismatch.success) {
      expect(mismatch.error.flatten().fieldErrors.confirmPassword).toContain('Passwords do not match');
    }

    const personal = RegisterSchema.safeParse({
      email: 'quietstudy@u.edu',
      password: 'quietstudy',
      displayName: 'Quiet Study',
    });
    expect(personal.success).toBe(false);

    expect(computePasswordStrength('short').label).toBe('Too short');
    expect(computePasswordStrength('password123').label).toBe('Weak');
    expect(computePasswordStrength('blue-lake-study-2026').label).toBe('Strong');
  });

  it('blocks dangerous MIME types such as SVG or HTML in uploads', () => {
    const svg = PresignUploadSchema.safeParse({
      fileName: 'xss.svg',
      mimeType: 'image/svg+xml',
      sizeBytes: 512,
    });
    const html = PresignUploadSchema.safeParse({
      fileName: 'evil.html',
      mimeType: 'text/html',
      sizeBytes: 512,
    });
    const pdf = PresignUploadSchema.safeParse({
      fileName: 'lecture1.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 102400,
    });
    expect(svg.success).toBe(false);
    expect(html.success).toBe(false);
    expect(pdf.success).toBe(true);
  });

  it('rejects empty messages without attachments', () => {
    expect(SendMessageSchema.safeParse({ body: '   ', attachmentIds: [] }).success).toBe(false);
    expect(SendMessageSchema.safeParse({ body: 'Hello class', attachmentIds: [] }).success).toBe(true);
  });

  it('validates community creation categories', () => {
    expect(
      CreateCommunitySchema.safeParse({
        name: 'AI Research Club',
        category: 'CLUB',
        visibility: 'PUBLIC',
      }).success,
    ).toBe(true);
  });

  it('normalizes domestic/international phones cleanly and formats file types & sizes', () => {
    expect(normalizePhoneNumber('98765 43210')).toBe('+919876543210');
    expect(normalizePhoneNumber('09876543210')).toBe('+919876543210');
    expect(normalizePhoneNumber('+91 (987) 654-3210')).toBe('+919876543210');
    expect(normalizePhoneNumber('+1 (415) 555-0199')).toBe('+14155550199');
    expect(normalizePhoneNumber('0044 7700 900077')).toBe('+447700900077');
    expect(normalizePhoneNumber('1234')).toBeNull();

    expect(formatFileTypeLabel('application/pdf', 'notes.pdf')).toBe('PDF');
    expect(
      formatFileTypeLabel(
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'lab.docx',
      ),
    ).toBe('DOCX');
    expect(formatFileTypeLabel('application/octet-stream', 'slides.pptx')).toBe('PPTX');
    expect(formatFileSizeLabel(231 * 1024)).toBe('231 KB');
    expect(formatFileSizeLabel(1.5 * 1024 * 1024)).toBe('1.5 MB');

    expect(resolveAttachmentDisplayName('', '/api/v1/uploads/files/u1%2F00000000-0000-0000-0000-000000000000-Syllabus.pdf')).toBe('Syllabus.pdf');
    expect(formatAttachmentMetadata('application/pdf', 'Syllabus.pdf', 0)).toBe('PDF');
    expect(formatAttachmentMetadata('application/pdf', 'Syllabus.pdf', 231 * 1024)).toBe('PDF · 231 KB');
    expect(formatAttachmentMetadata('application/octet-stream', 'Slides.ppt', null)).toBe('PPT');
  });
});
