import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { ServiceUnavailableError } from './errors.js';

export interface OutboundEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
}

// In-memory capture strictly isolated to NODE_ENV === 'test'
export const capturedTestEmails: OutboundEmail[] = [];

export async function sendEmail(email: OutboundEmail): Promise<void> {
  if (env.NODE_ENV === 'test') {
    capturedTestEmails.push(email);
    return;
  }

  if (env.EMAIL_DRIVER === 'console') {
    throw new ServiceUnavailableError(
      'Email verification delivery is not configured on this server (EMAIL_DRIVER=console cannot deliver inbox codes). Configure EMAIL_DRIVER=brevo, resend, or smtp with valid credentials.',
      'EMAIL_PROVIDER_UNAVAILABLE',
    );
  }

  if (env.EMAIL_DRIVER === 'brevo') {
    if (!env.BREVO_API_KEY) {
      throw new ServiceUnavailableError(
        'Email delivery is not configured (BREVO_API_KEY is missing).',
        'EMAIL_PROVIDER_UNAVAILABLE',
      );
    }
    const fromMatch = env.EMAIL_FROM.match(/^(.*?)<([^>]+)>$/);
    const sender =
      fromMatch && fromMatch[2]
        ? { name: (fromMatch[1] ?? '').trim() || 'CampusChat', email: fromMatch[2].trim() }
        : { name: 'CampusChat', email: env.EMAIL_FROM.trim() };
    try {
      const response = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': env.BREVO_API_KEY,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          sender,
          to: [{ email: email.to }],
          subject: email.subject,
          htmlContent: email.html,
          textContent: email.text,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        const body = await response.text();
        throw new ServiceUnavailableError(
          `Email delivery failed (${response.status}): ${body.slice(0, 140)}`,
          'EMAIL_DELIVERY_FAILED',
        );
      }
    } catch (err) {
      if (err instanceof ServiceUnavailableError) throw err;
      throw new ServiceUnavailableError(
        'Could not deliver verification email via Brevo. Check configuration and try again.',
        'EMAIL_DELIVERY_FAILED',
      );
    }
    return;
  }

  if (env.EMAIL_DRIVER === 'resend') {
    if (!env.RESEND_API_KEY) {
      throw new ServiceUnavailableError(
        'Email delivery is not configured (RESEND_API_KEY is missing).',
        'EMAIL_PROVIDER_UNAVAILABLE',
      );
    }
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: env.EMAIL_FROM,
          to: email.to,
          subject: email.subject,
          html: email.html,
          text: email.text,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        const body = await response.text();
        throw new ServiceUnavailableError(
          `Email delivery failed (${response.status}): ${body.slice(0, 140)}`,
          'EMAIL_DELIVERY_FAILED',
        );
      }
    } catch (err) {
      if (err instanceof ServiceUnavailableError) throw err;
      throw new ServiceUnavailableError(
        'Could not deliver verification email via Resend. Check configuration and try again.',
        'EMAIL_DELIVERY_FAILED',
      );
    }
    return;
  }

  if (env.EMAIL_DRIVER === 'smtp') {
    if (!env.SMTP_HOST) {
      throw new ServiceUnavailableError(
        'Email delivery is not configured (SMTP_HOST is missing).',
        'EMAIL_PROVIDER_UNAVAILABLE',
      );
    }
    try {
      const transporter = nodemailer.createTransport({
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        secure: env.SMTP_PORT === 465,
        auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
      });
      await transporter.sendMail({
        from: env.EMAIL_FROM,
        to: email.to,
        subject: email.subject,
        html: email.html,
        text: email.text,
      });
    } catch {
      throw new ServiceUnavailableError(
        'Could not deliver verification email via SMTP. Check your SMTP credentials and network connection.',
        'EMAIL_DELIVERY_FAILED',
      );
    }
  }
}
