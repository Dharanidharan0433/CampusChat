import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import type { PublicUserDTO } from '@mca/shared';
import { AppShell } from './components/AppShell';
import { CampusChatLogo } from './components/ui';
import { ApiError, apiFetch } from './lib/api';
import { subscribeAuthChange } from './lib/authSync';
import { disconnectSocket } from './lib/socket';
import { AdminPage } from './pages/AdminPage';
import { AuthPage } from './pages/AuthPage';
import { CalendarPage } from './pages/CalendarPage';
import { LandingPage } from './pages/LandingPage';
import { PrivacyPolicyPage, TermsOfServicePage } from './pages/LegalPages';
import { LibraryPage } from './pages/LibraryPage';
import { MessagesWorkspace } from './pages/MessagesWorkspace';
import { ProfilePage } from './pages/ProfilePage';
import { ResourcesPage } from './pages/ResourcesPage';
import { SubjectsPage } from './pages/SubjectsPage';
import {
  AnnouncementsPage,
  BookmarksPage,
  ContactsPage,
  NotificationsPage,
} from './pages/WorkspaceUtilityPages';
import { useAppStore } from './stores/useAppStore';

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
  const location = useLocation();
  const effectivePendingVerifyEmail =
    location.pathname === '/login' || location.pathname === '/register'
      ? null
      : pendingVerifyEmail;

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  const syncSessionFromCookie = useCallback(async () => {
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
    }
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
      void syncSessionFromCookie();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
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
      <Route path="/library" element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><LibraryPage /></ProtectedRoute>} />
      <Route path="/profile" element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><ProfilePage /></ProtectedRoute>} />

      {/* Deep-Link & Utility Routes */}
      <Route path="/messages" element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><MessagesWorkspace mode="messages" /></ProtectedRoute>} />
      <Route path="/groups" element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><MessagesWorkspace mode="groups" /></ProtectedRoute>} />
      <Route path="/communities" element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><MessagesWorkspace mode="communities" /></ProtectedRoute>} />
      <Route
        path="/communities/:communityId/channels/:channelId"
        element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><MessagesWorkspace mode="communities" /></ProtectedRoute>}
      />
      <Route path="/resources" element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><ResourcesPage /></ProtectedRoute>} />
      <Route path="/announcements" element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><AnnouncementsPage /></ProtectedRoute>} />
      <Route path="/calendar" element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><CalendarPage /></ProtectedRoute>} />
      <Route path="/contacts" element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><ContactsPage /></ProtectedRoute>} />
      <Route path="/people" element={<Navigate to="/contacts" replace />} />
      <Route path="/bookmarks" element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><BookmarksPage /></ProtectedRoute>} />
      <Route path="/notifications" element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><NotificationsPage /></ProtectedRoute>} />
      <Route path="/admin" element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><AdminPage /></ProtectedRoute>} />
      <Route path="/settings" element={<ProtectedRoute pendingVerifyEmail={effectivePendingVerifyEmail}><ProfilePage /></ProtectedRoute>} />
      <Route path="*" element={<Navigate to={user ? '/chats' : '/'} replace />} />
    </Routes>
  );
}
