import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BookOpen,
  Calendar,
  CheckCheck,
  ChevronDown,
  FileText,
  FolderKanban,
  GraduationCap,
  Lock,
  Menu,
  MessageSquare,
  Moon,
  Search,
  ShieldCheck,
  Sparkles,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { CampusChatLogo } from '../components/ui';
import { useAppStore } from '../stores/useAppStore';

const FAQ_ITEMS = [
  {
    q: 'Do I need a university administrator or college approval to use CampusChat?',
    a: 'No. Anyone can sign up with an email address and phone number, start personal or group chats, create private or shared subjects, and organize their own study library immediately.',
  },
  {
    q: 'How is my account protected?',
    a: 'New accounts verify their email address with a six-digit code before activation. Passwords are stored securely encrypted, sessions stay protected across tabs, and you can review or sign out linked devices anytime.',
  },
  {
    q: 'How do Subjects work alongside regular Chats and Library?',
    a: 'Subjects bring one dedicated group conversation, organized unit materials, deadline updates, and searchable Q&A doubts together for a class or study circle—while your personal Library stays completely private.',
  },
  {
    q: 'Can I download PDFs and study notes to read offline?',
    a: 'Yes. Materials and attachments downloaded inside Chats, Subjects, or Library save directly to your device downloads so you can open them reliably offline or remove them anytime without deleting the original shared file.',
  },
];

export function LandingPage() {
  const { user, theme, toggleTheme } = useAppStore();
  const [mobileMenu, setMobileMenu] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [activeSolution, setActiveSolution] = useState<'friends' | 'subjects' | 'library'>('friends');

  const solutions = {
    friends: {
      title: 'Chat with friends and classmates',
      points: [
        'Start 1:1 chats from your saved contacts, create study groups, or keep Saved Messages for quick personal links',
        'Reply, forward, edit, react, run group polls, search shared media, and clear or delete conversations safely',
        'Stay in sync with live delivery and read indicators, typing activity, and reliable offline retries',
      ],
    },
    subjects: {
      title: 'Create subjects and study together',
      points: [
        'Spin up a subject workspace in seconds with just a name, photo, and invite link—zero approval gates',
        'Keep one clean chat conversation alongside organized Materials, Assignment & Exam Updates, and Doubts',
        'Transfer ownership cleanly, appoint trusted admins, and add deadlines directly to your calendar',
      ],
    },
    library: {
      title: 'Organize personal study materials',
      points: [
        'Build your private study desk with nested folders, direct PDF uploads, personal notes, and saved explanations',
        'Track exact reading pages across PDFs, review spaced-repetition flashcards, and check off revision goals',
        'Manage downloaded files cleanly offline with instant Open and Remove Download controls',
      ],
    },
  };

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-main)]">
      {/* Navbar */}
      <header className="sticky top-0 z-40 border-b border-[var(--border-color)] bg-[var(--bg-surface)]/95 backdrop-blur-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <Link to="/" aria-label="CampusChat Home">
            <CampusChatLogo />
          </Link>

          <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-300">
            <a href="#features" className="hover:text-[#2563EB] dark:hover:text-blue-400 transition">Features</a>
            <a href="#solutions" className="hover:text-[#2563EB] dark:hover:text-blue-400 transition">How It Helps</a>
            <a href="#security" className="hover:text-[#2563EB] dark:hover:text-blue-400 transition">Privacy</a>
            <a href="#faq" className="hover:text-[#2563EB] dark:hover:text-blue-400 transition">FAQ</a>
          </nav>

          <div className="hidden md:flex items-center gap-2.5">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-subtle)] transition"
            >
              {theme === 'dark' ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
            </button>
            {user ? (
              <Link
                to="/chats"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-[15px] font-semibold transition"
              >
                Open CampusChat <ArrowRight className="w-4 h-4" />
              </Link>
            ) : (
              <>
                <Link
                  to="/login"
                  className="px-4 py-2.5 rounded-lg text-[15px] font-semibold hover:bg-[var(--bg-subtle)] transition"
                >
                  Sign In
                </Link>
                <Link
                  to="/register"
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-[15px] font-semibold shadow-sm transition"
                >
                  Create Account <ArrowRight className="w-4 h-4" />
                </Link>
              </>
            )}
          </div>

          <div className="flex md:hidden items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg border border-[var(--border-color)]"
            >
              {theme === 'dark' ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
            </button>
            <button
              type="button"
              onClick={() => setMobileMenu((v) => !v)}
              aria-label="Toggle navigation menu"
              className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg border border-[var(--border-color)]"
            >
              {mobileMenu ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {mobileMenu && (
          <div className="md:hidden border-t border-[var(--border-color)] bg-[var(--bg-surface)] px-4 py-4 space-y-3 text-base">
            <a href="#features" onClick={() => setMobileMenu(false)} className="block py-1 font-medium">Features</a>
            <a href="#solutions" onClick={() => setMobileMenu(false)} className="block py-1 font-medium">How It Helps</a>
            <a href="#security" onClick={() => setMobileMenu(false)} className="block py-1 font-medium">Privacy</a>
            <a href="#faq" onClick={() => setMobileMenu(false)} className="block py-1 font-medium">FAQ</a>
            <div className="pt-2 flex gap-2 border-t border-[var(--border-color)]">
              {user ? (
                <Link to="/chats" className="flex-1 text-center py-3 rounded-lg bg-[#2563EB] text-white font-semibold">
                  Open CampusChat
                </Link>
              ) : (
                <>
                  <Link to="/login" className="flex-1 text-center py-3 rounded-lg border border-[var(--border-color)] font-semibold">
                    Sign In
                  </Link>
                  <Link to="/register" className="flex-1 text-center py-3 rounded-lg bg-[#2563EB] text-white font-semibold">
                    Create Account
                  </Link>
                </>
              )}
            </div>
          </div>
        )}
      </header>

      <main className="flex-1">
        {/* Hero Section */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-14 pb-16 lg:pt-20 lg:pb-24">
          <div className="max-w-3xl mx-auto text-center">
            <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-sm font-semibold bg-blue-50 dark:bg-blue-950/70 text-[#2563EB] dark:text-blue-300 border border-zinc-200 dark:border-blue-800/70 mb-5">
              <Sparkles className="w-4 h-4" /> Connect. Collaborate. Learn.
            </span>
            <h1 className="text-4xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight leading-[1.08]">
              Chat together.{' '}
              <span className="text-[#2563EB] dark:text-blue-400">Study better.</span>
            </h1>
            <p className="mt-5 text-base sm:text-lg text-slate-600 dark:text-slate-300 leading-relaxed">
              Message friends, organize shared subjects, and keep your private notes, PDFs, and flashcards in one calm place—ready on Android and Web without institutional barriers.
            </p>
            <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-3">
              <Link
                to={user ? '/chats' : '/register'}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white font-semibold text-base shadow-sm transition"
              >
                {user ? 'Open Chats' : 'Create Account'} <ArrowRight className="w-4 h-4" />
              </Link>
              <a
                href="#features"
                className="w-full sm:w-auto inline-flex items-center justify-center px-6 py-3.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] font-semibold text-base transition"
              >
                See How It Works
              </a>
            </div>
          </div>

          {/* Illustrative Product Preview */}
          <div className="mt-14 surface-panel rounded-2xl shadow-xl overflow-hidden max-w-5xl mx-auto">
            <div className="h-10 px-4 border-b border-[var(--border-color)] bg-[var(--bg-subtle)] flex items-center justify-between text-xs text-slate-500">
              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-400" />
                <span className="w-2.5 h-2.5 rounded-full bg-amber-400" />
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" />
              </div>
              <span className="font-medium truncate max-w-[200px] sm:max-w-none">Illustrative product preview · Data Structures Subject</span>
              <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400 shrink-0">Live Sync</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-12 min-h-[340px]">
              <div className="md:col-span-4 border-b md:border-b-0 md:border-r border-[var(--border-color)] bg-[var(--bg-subtle)]/50 p-4 space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold text-slate-600 dark:text-slate-300">Subject Sections</span>
                  <span className="text-xs px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950 text-[#2563EB] dark:text-blue-300 font-semibold">4 Tabs</span>
                </div>
                <div className="space-y-1.5 text-sm">
                  <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-[#2563EB] text-white font-semibold">
                    <span>Chat</span>
                    <span className="text-xs bg-white/20 px-2 py-0.5 rounded">Active</span>
                  </div>
                  <div className="flex items-center gap-2 px-3 py-2 rounded-lg text-slate-700 dark:text-slate-300">
                    <BookOpen className="w-4 h-4 text-[#2563EB]" /> Materials
                  </div>
                  <div className="flex items-center gap-2 px-3 py-2 rounded-lg text-slate-700 dark:text-slate-300">
                    <Calendar className="w-4 h-4 text-amber-500" /> Updates
                  </div>
                  <div className="flex items-center gap-2 px-3 py-2 rounded-lg text-slate-700 dark:text-slate-300">
                    <FolderKanban className="w-4 h-4 text-emerald-500" /> Doubts
                  </div>
                </div>
                <div className="pt-3 border-t border-[var(--border-color)] space-y-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-500">Upcoming Assignment</div>
                  <div className="surface-panel rounded-lg p-3 text-sm">
                    <div className="font-semibold">Graph Traversal Worksheet</div>
                    <div className="text-slate-500 text-xs flex items-center gap-1 mt-1"><Calendar className="w-3.5 h-3.5" /> Due Friday · 11:59 PM</div>
                  </div>
                </div>
              </div>

              <div className="md:col-span-8 p-5 flex flex-col justify-between bg-[var(--bg-surface)]">
                <div className="space-y-4">
                  <div className="flex items-start gap-3">
                    <span className="w-9 h-9 rounded-full bg-zinc-800 text-white text-sm font-bold flex items-center justify-center shrink-0">AR</span>
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex items-center gap-2 text-sm">
                        <span className="font-semibold">Aarav Mehta</span>
                        <span className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950 text-[#2563EB] dark:text-blue-300 text-xs font-semibold">Admin</span>
                        <span className="text-slate-400 text-xs">10:15 AM</span>
                      </div>
                      <p className="text-base text-slate-700 dark:text-slate-200">
                        Uploaded the Week 4 Dijkstra walkthrough notes. Ask any edge-case questions under Doubts!
                      </p>
                      <div className="inline-flex items-center gap-2.5 px-3 py-2 rounded-lg surface-subtle text-sm">
                        <FileText className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                        <span className="font-medium">Shortest_Paths_Guide.pdf</span>
                        <span className="text-slate-400 text-xs">2.4 MB · Open</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-start justify-end gap-3">
                    <div className="max-w-sm rounded-xl bg-[#2563EB] text-white px-4 py-2.5 text-base space-y-1">
                      <p>Saved it to my Library and checked off the unit!</p>
                      <div className="flex items-center justify-end gap-1 text-xs text-blue-100">
                        <span>10:18 AM</span>
                        <CheckCheck className="w-4 h-4" />
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-6 pt-3 border-t border-[var(--border-color)] flex items-center justify-between text-sm text-slate-400">
                  <span>Write a message...</span>
                  <span className="px-3.5 py-1.5 rounded-lg bg-[#2563EB] text-white font-semibold">Send</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Three Core Benefits */}
        <section className="border-y border-[var(--border-color)] bg-[var(--bg-subtle)]/60 py-14">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="text-center max-w-2xl mx-auto mb-10">
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">Built around how students actually learn</h2>
              <p className="mt-3 text-base text-slate-600 dark:text-slate-300">
                Simple messaging paired with calm workspaces and a private study desk—with zero setup friction.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              <div className="surface-panel rounded-xl p-6 space-y-2">
                <MessageSquare className="w-6 h-6 text-[#2563EB] dark:text-blue-400" />
                <h3 className="text-lg font-bold">Chat with friends and classmates</h3>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Private contact-based messaging, group chats, polls, Saved Messages, and reliable offline file downloads.
                </p>
              </div>
              <div className="surface-panel rounded-xl p-6 space-y-2">
                <GraduationCap className="w-6 h-6 text-[#2563EB] dark:text-blue-400" />
                <h3 className="text-lg font-bold">Create subjects and study together</h3>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  One group chat, unit-organized materials, typed assignment/exam deadlines, and page-linked Q&amp;A doubts.
                </p>
              </div>
              <div className="surface-panel rounded-xl p-6 space-y-2">
                <BookOpen className="w-6 h-6 text-[#2563EB] dark:text-blue-400" />
                <h3 className="text-lg font-bold">Organize personal study materials</h3>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Nested personal folders, private PDF uploads, notes, flashcards, checklists, and downloaded files in one place.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Feature Grid */}
        <section id="features" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-20">
          <div className="max-w-2xl mb-10">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">Everything you need for daily focus</h2>
            <p className="mt-2 text-base text-slate-600 dark:text-slate-400">
              Cleanly separates personal messages, shared subjects, and your private study archive.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-6 gap-4">
            <div className="md:col-span-3 surface-panel rounded-xl p-6">
              <MessageSquare className="w-6 h-6 text-[#2563EB] dark:text-blue-400 mb-3" />
              <h3 className="font-bold text-lg">Fast Personal &amp; Group Messaging</h3>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5">
                Instant delivery and read receipts, live typing indicators, replies, forwarding, group polls, reactions, and Saved Messages.
              </p>
            </div>
            <div className="md:col-span-3 surface-panel rounded-xl p-6">
              <Users className="w-6 h-6 text-[#2563EB] dark:text-blue-400 mb-3" />
              <h3 className="font-bold text-lg">Private Contacts &amp; Invite Links</h3>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5">
                Add trusted contacts by phone number or invite link—never browse random strangers—with clear message request and block controls.
              </p>
            </div>
            <div className="md:col-span-2 surface-panel rounded-xl p-6">
              <BookOpen className="w-6 h-6 text-[#2563EB] dark:text-blue-400 mb-3" />
              <h3 className="font-bold text-lg">Personal Library Workspace</h3>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5">
                Create folders, upload private PDFs, write revision notes, practice flashcards, and resume where you stopped reading.
              </p>
            </div>
            <div className="md:col-span-2 surface-panel rounded-xl p-6">
              <Calendar className="w-6 h-6 text-[#2563EB] dark:text-blue-400 mb-3" />
              <h3 className="font-bold text-lg">Deadlines &amp; Study Calendar</h3>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5">
                Track assignments, tests, exam schedules, and class reminders with one-tap calendar alerts tied to your subjects.
              </p>
            </div>
            <div className="md:col-span-2 surface-panel rounded-xl p-6">
              <Search className="w-6 h-6 text-[#2563EB] dark:text-blue-400 mb-3" />
              <h3 className="font-bold text-lg">Offline Downloads Manager</h3>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5">
                Download notes once, see real progress, open files reliably offline, and remove local copies without losing server files.
              </p>
            </div>
          </div>
        </section>

        {/* Solutions */}
        <section id="solutions" className="border-t border-[var(--border-color)] bg-[var(--bg-subtle)]/40 py-16">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
              <div>
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">Three connected spaces</h2>
                <p className="mt-1.5 text-base text-slate-600 dark:text-slate-400">
                  Switch views to see how Chats, Subjects, and Library work together.
                </p>
              </div>
              <div className="inline-flex flex-wrap gap-1.5 surface-panel p-1.5 rounded-xl">
                {(
                  [
                    ['friends', 'Chats'],
                    ['subjects', 'Subjects'],
                    ['library', 'Library'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setActiveSolution(key)}
                    className={`px-4 py-2 rounded-lg text-sm font-semibold transition ${
                      activeSolution === key
                        ? 'bg-[#2563EB] text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="surface-panel rounded-2xl p-6 sm:p-8 grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
              <div className="md:col-span-7 space-y-4">
                <h3 className="text-xl font-bold">{solutions[activeSolution].title}</h3>
                <ul className="space-y-2.5 text-base text-slate-600 dark:text-slate-300">
                  {solutions[activeSolution].points.map((pt) => (
                    <li key={pt} className="flex items-start gap-2.5">
                      <CheckCheck className="w-5 h-5 text-[#2563EB] dark:text-blue-400 shrink-0 mt-0.5" />
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="md:col-span-5 surface-subtle rounded-xl p-5 space-y-3 text-sm">
                <div className="flex items-center gap-2 font-semibold text-[#2563EB] dark:text-blue-400">
                  <FolderKanban className="w-4 h-4" /> Getting Started
                </div>
                <ol className="space-y-2 text-slate-600 dark:text-slate-300 list-decimal list-inside">
                  <li>Create your account with your name, email, and phone number.</li>
                  <li>Verify your email with the six-digit code sent to your inbox.</li>
                  <li>Add contacts, create subjects, and organize your private Library.</li>
                </ol>
              </div>
            </div>
          </div>
        </section>

        {/* Privacy & Trust */}
        <section id="security" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
          <div className="surface-panel rounded-2xl p-6 sm:p-10 grid grid-cols-1 md:grid-cols-3 gap-6">
            <div>
              <ShieldCheck className="w-7 h-7 text-emerald-600 dark:text-emerald-400 mb-3" />
              <h2 className="text-xl font-bold">Private &amp; Reliable by Design</h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-2">
                Your personal Library and saved contacts belong to you—never shared publicly or sold.
              </p>
            </div>
            <div className="space-y-2 text-sm">
              <div className="font-semibold flex items-center gap-2"><Lock className="w-4 h-4 text-[#2563EB]" /> Account &amp; Device Controls</div>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Verified email activation protects signups, while Linked Devices lets you review active browsers and sign out remotely anytime.
              </p>
            </div>
            <div className="space-y-2 text-sm">
              <div className="font-semibold flex items-center gap-2"><Users className="w-4 h-4 text-[#2563EB]" /> Personal Privacy Preferences</div>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Control who finds you by phone number, manage read receipts, restrict group invites, turn on Exam Focus Mode, and block unwanted accounts.
              </p>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 pb-16">
          <h2 className="text-2xl font-bold text-center mb-8">Frequently Asked Questions</h2>
          <div className="space-y-2.5">
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div key={item.q} className="surface-panel rounded-xl overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setOpenFaq(isOpen ? null : idx)}
                    aria-expanded={isOpen}
                    className="w-full px-5 py-4 text-left flex items-center justify-between gap-4 text-base font-semibold"
                  >
                    <span>{item.q}</span>
                    <ChevronDown className={`w-4 h-4 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                  </button>
                  {isOpen && (
                    <div className="px-5 pb-4 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                      {item.a}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Final CTA */}
        <section className="border-t border-[var(--border-color)] bg-[#2563EB] text-white py-14">
          <div className="max-w-4xl mx-auto px-4 text-center">
            <h2 className="text-2xl sm:text-3xl font-bold">Ready to chat and study with less clutter?</h2>
            <p className="mt-2 text-base text-blue-100">
              Create your CampusChat account in seconds and start organizing your conversations and notes.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <Link
                to={user ? '/chats' : '/register'}
                className="px-6 py-3 rounded-lg bg-white text-[#2563EB] font-semibold text-base hover:bg-blue-50 transition"
              >
                {user ? 'Open Chats' : 'Create Account'}
              </Link>
              {!user && (
                <Link
                  to="/login"
                  className="px-6 py-3 rounded-lg border border-blue-400 text-white font-semibold text-base hover:bg-blue-700 transition"
                >
                  Sign In
                </Link>
              )}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--border-color)] bg-[var(--bg-surface)] py-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-sm text-slate-500">
          <CampusChatLogo size="sm" />
          <div className="flex items-center gap-5">
            <Link to="/privacy" className="hover:text-[#2563EB] dark:hover:text-blue-400">Privacy Policy</Link>
            <Link to="/terms" className="hover:text-[#2563EB] dark:hover:text-blue-400">Terms of Service</Link>
            <Link to="/login" className="hover:text-[#2563EB] dark:hover:text-blue-400">Sign In</Link>
          </div>
          <span>© {new Date().getFullYear()} CampusChat.</span>
        </div>
      </footer>
    </div>
  );
}
