import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { CampusChatLogo } from '../components/ui';

function LegalShell({ title, updated, children }: { title: string; updated: string; children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-main)]">
      <header className="border-b border-[var(--border-color)] bg-[var(--bg-surface)]">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <Link to="/"><CampusChatLogo /></Link>
          <Link to="/" className="inline-flex items-center gap-1.5 text-sm font-medium text-[#2563EB] dark:text-blue-400 hover:underline">
            <ArrowLeft className="w-4 h-4" /> Back to Home
          </Link>
        </div>
      </header>
      <main className="max-w-3xl mx-auto px-4 sm:px-6 py-12">
        <div className="surface-panel rounded-2xl p-6 sm:p-10 space-y-6">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold">{title}</h1>
            <p className="text-xs text-slate-500 mt-1">Last updated: {updated}</p>
          </div>
          <div className="space-y-4 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            {children}
          </div>
        </div>
      </main>
    </div>
  );
}

export function PrivacyPolicyPage() {
  return (
    <LegalShell title="Privacy Policy" updated="December 2026">
      <section>
        <h2 className="font-semibold text-base text-[var(--text-main)] mb-1">1. Information We Collect</h2>
        <p>
          CampusChat stores the minimum account details needed to operate messaging and academic collaboration: full name, username, verified email address, optional phone number (normalized to E.164 for contacts when discoverable), profile photo, personal library items, messages, attachments, device push notification tokens, and session security logs (IP address and device summary).
        </p>
      </section>
      <section>
        <h2 className="font-semibold text-base text-[var(--text-main)] mb-1">2. Cookies, Native Storage &amp; Password Checks</h2>
        <p>
          Web sign-ins use HTTP-only security cookies and CSRF protection. Mobile sessions use platform SecureStore encrypted storage. Passwords are hashed with bcrypt, and leaked-password screening checks only an anonymous SHA-1 prefix when enabled, never exposing your plaintext password.
        </p>
      </section>
      <section>
        <h2 className="font-semibold text-base text-[var(--text-main)] mb-1">3. Service Providers &amp; Private Storage</h2>
        <p>
          Depending on deployment configuration, CampusChat processes data through cloud hosting, managed PostgreSQL, private S3/R2 object storage (with authorized access checks, never public bucket URLs), transactional email delivery for OTPs, and push notification relays. Private Library notes, flashcards, and bookmarks remain accessible only to your account.
        </p>
      </section>
      <section>
        <h2 className="font-semibold text-base text-[var(--text-main)] mb-1">4. Privacy Controls &amp; Account Deletion</h2>
        <p>
          You can control phone discoverability, online status visibility, read receipts, notification previews, blocked users, and active device sessions from Profile Settings. Deleting your account permanently removes your profile, personal data, sessions, and hosted uploads.
        </p>
      </section>
    </LegalShell>
  );
}

export function TermsOfServicePage() {
  return (
    <LegalShell title="Terms of Service" updated="December 2026">
      <section>
        <h2 className="font-semibold text-base text-[var(--text-main)] mb-1">1. Academic Conduct &amp; Safety</h2>
        <p>
          CampusChat is built for personal and academic collaboration. Harassment, impersonation of faculty or institutions, unauthorized scraping, spam, and malware uploads are strictly prohibited and may result in account suspension.
        </p>
      </section>
      <section>
        <h2 className="font-semibold text-base text-[var(--text-main)] mb-1">2. Shared Study Materials &amp; Copyright</h2>
        <p>
          Uploaders remain responsible for holding permission to share uploaded PDFs, notes, slides, and documents. Executable binaries and unsafe active scripts are rejected. Suspected copyright violations or harmful content can be flagged via in-app reporting for administrator review and removal.
        </p>
      </section>
      <section>
        <h2 className="font-semibold text-base text-[var(--text-main)] mb-1">3. Subject Governance &amp; Account Responsibility</h2>
        <p>
          Subject owners and administrators may manage members, approve or remove shared materials, and moderate discussions within their subjects. You remain responsible for safeguarding your password and active sessions.
        </p>
      </section>
    </LegalShell>
  );
}
