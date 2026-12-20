import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import type { PublicUserDTO } from '@mca/shared';
import { AppShell } from './components/AppShell';
import { CampusChatLogo } from './components/ui';
import { ApiError, apiFetch } from './lib/api';
import { subscribeAuthChange } from './lib/authSync';
import { disconnectSocket } from './lib/socket';
import { useAppStore } from './stores/useAppStore';

const AdminPage = lazy(() => import('./pages/AdminPage').then((m) => ({ default: m.AdminPage })));
const AuthPage = lazy(() => import('./pages/AuthPage').then((m) => ({ default: m.AuthPage })));
const CalendarPage = lazy(() => import('./pages/CalendarPage').then((m) => ({ default: m.CalendarPage })));
const LandingPage = lazy(() => import('./pages/LandingPage').then((m) => ({ default: m.LandingPage })));
const PrivacyPolicyPage = lazy(() =>
  import('./pages/LegalPages').then((m) => ({ default: m.PrivacyPolicyPage })),
);
const TermsOfServicePage = lazy(() =>
  import('./pages/LegalPages').then((m) => ({ default: m.TermsOfServicePage })),
);
const LibraryPage = lazy(() => import('./pages/LibraryPage').then((m) => ({ default: m.LibraryPage })));
const MessagesWorkspace = lazy(() =>
  import('./pages/MessagesWorkspace').then((m) => ({ default: m.MessagesWorkspace })),
);
const ProfilePage = lazy(() => import('./pages/ProfilePage').then((m) => ({ default: m.ProfilePage })));
const ResourcesPage = lazy(() => import('./pages/ResourcesPage').then((m) => ({ default: m.ResourcesPage })));
const SubjectsPage = lazy(() => import('./pages/SubjectsPage').then((m) => ({ default: m.SubjectsPage })));
const UpdatesPage = lazy(() => import('./pages/UpdatesPage').then((m) => ({ default: m.UpdatesPage })));
const BookmarksPage = lazy(() =>
  import('./pages/WorkspaceUtilityPages').then((m) => ({ default: m.BookmarksPage })),
);
const ContactsPage = lazy(() =>
  import('./pages/WorkspaceUtilityPages').then((m) => ({ default: m.ContactsPage })),
);
const NotificationsPage = lazy(() =>
  import('./pages/WorkspaceUtilityPages').then((m) => ({ default: m.NotificationsPage })),
);

function RouteFallback() {
  return (
    <div className="flex-1 min-h-[240px] flex items-center justify-center text-xs text-[var(--text-muted)]">
      Loading view...
    </div>
  );
}

function ProtectedRoute({
  children,
  pendingVerifyEmail,
}: {
  children: ReactNode;
  pendingVerifyEmail: string | null;
}) {
  const { user } = useAppStore();
  if (!user) {
    if (pendingVerifyEmail) {
      return <Navigate to={`/verify-email?email=${encodeURIComponent(pendingVerifyEmail)}`} replace />;
    }
    return <Navigate to="/login" replace />;
  }
  if (user.email && !user.emailVerifiedAt) {
    return <Navigate to={`/verify-email?email=${encodeURIComponent(user.email)}`} replace />;
  }
  return <AppShell key={user.id}>{children}</AppShell>;
}

export default function App() {
  const queryClient = useQueryClient();
  const { user, setUser, resetSessionState, theme } = useAppStore();
  const [bootstrapping, setBootstrapping] = useState(true);
  const [pendingVerifyEmail, setPendingVerifyEmail] = useState<string | null>(null);
  const lastSyncRef = useRef(0);
  const syncInFlightRef = useRef<Promise<void> | null>(null);
  const location = useLocation();
  const effectivePendingVerifyEmail =
    location.pathname === '/login' || location.pathname === '/register'
      ? null
      : pendingVerifyEmail;

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  const syncSessionFromCookie = useCallback(async () => {
    if (syncInFlightRef.current) return syncInFlightRef.current;
    syncInFlightRef.current = (async () => {
      lastSyncRef.current = Date.now();
      const previousUserId = useAppStore.getState().user?.id ?? null;
      try {
        const res = await apiFetch<{ user: PublicUserDTO }>('/api/v1/auth/me');
        setPendingVerifyEmail(null);
        if (previousUserId !== res.user.id) {
          disconnectSocket();
          queryClient.clear();
          resetSessionState();
        }
        setUser(res.user);
      } catch (err) {
        if (err instanceof ApiError && err.code === 'EMAIL_NOT_VERIFIED') {
          const unverifiedEmail =
            typeof err.details?.email === 'string' ? err.details.email : null;
          if (unverifiedEmail) {
            setPendingVerifyEmail(unverifiedEmail);
          }
        }
        if (previousUserId !== null) {
          disconnectSocket();
          queryClient.clear();
          resetSessionState();
        } else {
          disconnectSocket();
          setUser(null);
        }
      } finally {
        syncInFlightRef.current = null;
      }
    })();
    return syncInFlightRef.current;
  }, [queryClient, resetSessionState, setUser]);

  useEffect(() => {
    let active = true;
    (async () => {
      await syncSessionFromCookie();
      if (active) setBootstrapping(false);
    })();

    const unsubscribe = subscribeAuthChange(() => {
      void syncSessionFromCookie();
    });
    const onFocus = () => {
      if (useAppStore.getState().user && Date.now() - lastSyncRef.current > 300_000) {
        void syncSessionFromCookie();
      }
    };
    const onVisibility = () => {
      if (
        document.visibilityState === 'visible' &&
        useAppStore.getState().user &&
        Date.now() - lastSyncRef.current > 300_000
      ) {
        void syncSessionFromCookie();
      }
    };

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [syncSessionFromCookie]);

  if (bootstrapping) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-[var(--bg-canvas)]">
        <CampusChatLogo size="lg" />
        <div className="text-xs text-slate-500">Connecting workspace...</div>
      </div>
    );
  }

  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
      {/* Public Marketing & Legal Routes */}
      <Route path="/" element={<LandingPage />} />
      <Route path="/privacy" element={<PrivacyPolicyPage />} />
      <Route path="/terms" element={<TermsOfServicePage />} />

      {/* Authentication Routes */}
      <Route path="/login" element={user ? <Navigate to="/chats" replace /> : <AuthPage key="login" initialMode="login" />} />
      <Route path="/register" element={user ? <Navigate to="/chats" replace /> : <AuthPage key="register" initialMode="register" />} />
      <Route path="/forgot-password" element={<AuthPage key="forgot" initialMode="forgot" />} />
      <Route path="/reset-password" element={<AuthPage key="reset" initialMode="reset" />} />
      <Route path="/verify-email" element={<AuthPage key="verify" initialMode="verify" />} />

      {/* Mobile-First 4-Tab Application Shell */}
      <Route path="/app" element={<Navigate to="/chats" replace />} />
      <Route path="/dashboard" element={<Navigate to="/chats" replace />} />
      <Route path="/chats" element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><MessagesWorkspace mode="messages" /></ProtectedRoute>} />
      <Route path="/subjects" element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><SubjectsPage /></ProtectedRoute>} />
      <Route path="/subjects/:subjectId" element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><SubjectsPage /></ProtectedRoute>} />
      <Route path="/updates" element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><UpdatesPage /></ProtectedRoute>} />
      <Route path="/library" element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><LibraryPage /></ProtectedRoute>} />
      <Route path="/profile" element={<Navigate to="/settings" replace />} />

      {/* Deep-Link & Utility Routes */}
      <Route path="/messages" element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><MessagesWorkspace mode="messages" /></ProtectedRoute>} />
      <Route path="/groups" element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><MessagesWorkspace mode="groups" /></ProtectedRoute>} />
      <Route path="/communities" element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><MessagesWorkspace mode="communities" /></ProtectedRoute>} />
      <Route
        path="/communities/:communityId/channels/:channelId"
        element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><MessagesWorkspace mode="communities" /></ProtectedRoute>}
      />
      <Route path="/resources" element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><ResourcesPage /></ProtectedRoute>} />
      <Route path="/announcements" element={<Navigate to="/updates" replace />} />
      <Route path="/calendar" element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><CalendarPage /></ProtectedRoute>} />
      <Route path="/contacts" element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><ContactsPage /></ProtectedRoute>} />
      <Route path="/people" element={<Navigate to="/contacts" replace />} />
      <Route path="/bookmarks" element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><BookmarksPage /></ProtectedRoute>} />
      <Route path="/notifications" element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><NotificationsPage /></ProtectedRoute>} />
      <Route path="/admin" element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><AdminPage /></ProtectedRoute>} />
      <Route path="/settings" element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><ProfilePage /></ProtectedRoute>} />
      <Route path="*" element={<Navigate to={user ? '/chats' : '/'} replace />} />
      </Routes>
    </Suspense>
  );
}
