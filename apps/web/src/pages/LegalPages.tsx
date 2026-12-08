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
          CampusChat stores account registration details (name, username, academic email, academic role, optional institution, department, and graduation year), messages, attachments, study resources, and session metadata required to deliver secure real-time collaboration.
        </p>
      </section>
      <section>
        <h2 className="font-semibold text-base text-[var(--text-main)] mb-1">2. Cookies &amp; Session Security</h2>
        <p>
          Your sign-in stays protected with secure browser cookies so your account remains safe across sessions without exposing credentials in page scripts.
        </p>
      </section>
      <section>
        <h2 className="font-semibold text-base text-[var(--text-main)] mb-1">3. Privacy Controls</h2>
        <p>
          You can disable online status broadcasting, restrict direct messages, block specific users, revoke individual active sessions, or log out across all devices from Settings.
        </p>
      </section>
    </LegalShell>
  );
}

export function TermsOfServicePage() {
  return (
    <LegalShell title="Terms of Service" updated="December 2026">
      <section>
        <h2 className="font-semibold text-base text-[var(--text-main)] mb-1">1. Academic Conduct</h2>
        <p>
          CampusChat is intended for legitimate academic communication, coursework collaboration, and campus organization. Harassment, impersonation, spam, and distribution of malicious files are strictly prohibited.
        </p>
      </section>
      <section>
        <h2 className="font-semibold text-base text-[var(--text-main)] mb-1">2. Uploaded Study Materials</h2>
        <p>
          Uploaders remain responsible for ensuring they have rights to share lecture notes, slides, and documents. Unsupported executable or active web formats are restricted for platform safety.
        </p>
      </section>
      <section>
        <h2 className="font-semibold text-base text-[var(--text-main)] mb-1">3. Community Moderation</h2>
        <p>
          Community owners, admins, and moderators may mute, remove members, or delete messages that violate course or campus guidelines.
        </p>
      </section>
    </LegalShell>
  );
}
