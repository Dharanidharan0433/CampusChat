import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  Building2,
  Calendar,
  Eye,
  EyeOff,
  GraduationCap,
  HardDrive,
  HelpCircle,
  KeyRound,
  Laptop,
  Lock,
  LogOut,
  MessageSquare,
  Moon,
  Palette,
  Phone,
  Shield,
  Sun,
  Trash2,
  User,
  Users,
} from 'lucide-react';
import {
  SetCredentialSchema,
  type GroupInvitePolicy,
  type InstitutionDTO,
  type NotificationPreferences,
  type PublicUserDTO,
  type SessionDeviceDTO,
} from '@mca/shared';
import { PasswordFieldGroup } from '../components/PasswordFieldGroup';
import { ACADEMIC_DEPARTMENT_OPTIONS, SearchableSelect } from '../components/SearchableSelect';
import { Avatar, ErrorBanner } from '../components/ui';
import { apiFetch, ApiError, uploadFileAttachment } from '../lib/api';
import { broadcastAuthChange } from '../lib/authSync';
import {
  clearAllDownloadedFiles,
  subscribeOfflineFiles,
  verifyAllDownloadedFilesExist,
  type DownloadedFileRecord,
} from '../lib/offlineFiles';
import { formatSessionLastActive } from '../lib/sessionFormat';
import { disconnectSocket } from '../lib/socket';
import { useAppStore } from '../stores/useAppStore';

type SettingsSection =
  | 'profile'
  | 'account'
  | 'privacy'
  | 'notifications'
  | 'chats'
  | 'storage'
  | 'devices'
  | 'appearance'
  | 'help';

const SETTINGS_CATEGORIES: Array<{
  id: SettingsSection;
  label: string;
  description: string;
  icon: typeof User;
}> = [
  { id: 'profile', label: 'Edit Profile', description: 'Name, photo, bio', icon: User },
  { id: 'account', label: 'Account', description: 'Email, phone, password', icon: KeyRound },
  { id: 'privacy', label: 'Privacy', description: 'Visibility, invites, blocks', icon: Lock },
  { id: 'notifications', label: 'Notifications', description: 'Focus mode, alerts', icon: Bell },
  { id: 'chats', label: 'Chats', description: 'Saved messages, receipts', icon: MessageSquare },
  { id: 'storage', label: 'Storage & Data', description: 'Cloud quota & downloads', icon: HardDrive },
  { id: 'devices', label: 'Linked Devices', description: 'Active browsers & apps', icon: Laptop },
  { id: 'appearance', label: 'Appearance', description: 'Light & dark theme', icon: Palette },
  { id: 'help', label: 'Help & Support', description: 'FAQ & policies', icon: HelpCircle },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ProfilePage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, setUser, resetSessionState, theme, toggleTheme } = useAppStore();

  const initialSection = (searchParams.get('section') as SettingsSection | null) ?? 'profile';
  const [activeSection, setActiveSection] = useState<SettingsSection>(initialSection);

  const selectSection = (sec: SettingsSection) => {
    setActiveSection(sec);
    setSearchParams({ section: sec }, { replace: true });
  };

  // Profile fields
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [avatarUrl, setAvatarUrl] = useState(user?.avatarUrl ?? '');
  const [bio, setBio] = useState(user?.bio ?? '');
  const [showAcademicOptional, setShowAcademicOptional] = useState(false);
  const [institution, setInstitution] = useState(user?.institution ?? '');
  const [department, setDepartment] = useState(user?.department ?? '');
  const [graduationYear, setGraduationYear] = useState(user?.graduationYear?.toString() ?? '');

  // Privacy & Notification preferences
  const [showOnlineStatus, setShowOnlineStatus] = useState(user?.showOnlineStatus ?? true);
  const [allowDirectMessages, setAllowDirectMessages] = useState(user?.allowDirectMessages ?? true);
  const [phoneDiscoverable, setPhoneDiscoverable] = useState(user?.phoneDiscoverable ?? false);
  const [readReceiptsEnabled, setReadReceiptsEnabled] = useState(user?.readReceiptsEnabled ?? true);
  const [groupInvitePolicy, setGroupInvitePolicy] = useState<GroupInvitePolicy>(
    user?.groupInvitePolicy ?? 'EVERYONE',
  );
  const [examModeEnabled, setExamModeEnabled] = useState(user?.examModeEnabled ?? false);
  const [hideNotificationPreviews, setHideNotificationPreviews] = useState(
    user?.hideNotificationPreviews ?? false,
  );
  const [notifPrefs, setNotifPrefs] = useState<NotificationPreferences>({
    directMessages: user?.notificationPreferences?.directMessages ?? true,
    groupMessages: user?.notificationPreferences?.groupMessages ?? true,
    announcements: user?.notificationPreferences?.announcements ?? true,
    resources: user?.notificationPreferences?.resources ?? true,
    doubts: user?.notificationPreferences?.doubts ?? true,
    deadlines: user?.notificationPreferences?.deadlines ?? true,
    examModeAllowOfficialOnly: user?.notificationPreferences?.examModeAllowOfficialOnly ?? true,
  });

  // Email change flow
  const [newEmail, setNewEmail] = useState('');
  const [emailChangePassword, setEmailChangePassword] = useState('');
  const [emailOtpSent, setEmailOtpSent] = useState(false);
  const [emailChangeCode, setEmailChangeCode] = useState('');
  const [emailMsg, setEmailMsg] = useState<string | null>(null);
  const [emailErr, setEmailErr] = useState<string | null>(null);

  // Set/change password flow
  const [currentPassword, setCurrentPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [newPasswordConfirm, setNewPasswordConfirm] = useState('');
  const [pwMsg, setPwMsg] = useState<string | null>(null);
  const [pwErr, setPwErr] = useState<string | null>(null);
  const [pwFieldErrors, setPwFieldErrors] = useState<Record<string, string[]>>({});

  // Phone verification & linking
  const [linkPhone, setLinkPhone] = useState(user?.phoneNumber ?? '+1');
  const [linkOtpSent, setLinkOtpSent] = useState(false);
  const [linkOtpCode, setLinkOtpCode] = useState('');
  const [phoneMsg, setPhoneMsg] = useState<string | null>(null);
  const [phoneErr, setPhoneErr] = useState<string | null>(null);

  // Local device downloads
  const [downloadedFiles, setDownloadedFiles] = useState<DownloadedFileRecord[]>([]);

  // Faculty application (optional)
  const [reqInstId, setReqInstId] = useState('');
  const [reqEmployeeId, setReqEmployeeId] = useState('');
  const [reqNote, setReqNote] = useState('');
  const [facMsg, setFacMsg] = useState<string | null>(null);

  // Feedback
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [verifyFeedback, setVerifyFeedback] = useState<string | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [resendingVerify, setResendingVerify] = useState(false);

  // Delete account modal
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteOtp, setDeleteOtp] = useState('');
  const [deleteOtpSent, setDeleteOtpSent] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    const refreshDownloads = () => {
      void verifyAllDownloadedFilesExist().then(setDownloadedFiles);
    };
    refreshDownloads();
    return subscribeOfflineFiles(refreshDownloads);
  }, [user?.id]);

  const institutionsQuery = useQuery({
    queryKey: ['institutions'],
    queryFn: () => apiFetch<{ institutions: InstitutionDTO[] }>('/api/v1/governance/institutions'),
  });

  const publicInstitutionsQuery = useQuery({
    queryKey: ['public-institutions'],
    queryFn: () =>
      apiFetch<{ institutions: Array<{ id: string; name: string; code: string }> }>(
        '/api/v1/governance/public-institutions',
      ),
  });

  const storageQuery = useQuery({
    queryKey: ['storage'],
    queryFn: () =>
      apiFetch<{ storageQuotaBytes: number; storageUsedBytes: number }>('/api/v1/users/me/storage'),
  });

  const sessionsQuery = useQuery({
    queryKey: ['sessions'],
    queryFn: () => apiFetch<{ sessions: SessionDeviceDTO[] }>('/api/v1/auth/sessions'),
  });

  const blocksQuery = useQuery({
    queryKey: ['blocks'],
    queryFn: () =>
      apiFetch<{ blocks: Array<{ id: string; user: PublicUserDTO }> }>('/api/v1/blocks'),
  });

  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  async function handleAvatarUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setSaveMessage(null);
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) {
      setError('Please select a JPG, PNG, WebP, or GIF image file.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Profile photo must be 5 MB or smaller.');
      return;
    }
    setUploadingAvatar(true);
    try {
      const uploaded = await uploadFileAttachment(file);
      const res = await apiFetch<{ user: PublicUserDTO }>('/api/v1/users/me', {
        method: 'PATCH',
        body: JSON.stringify({ avatarUrl: uploaded.url }),
      });
      setAvatarUrl(res.user.avatarUrl ?? uploaded.url);
      setUser(res.user);
      setSaveMessage('Profile photo updated.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to upload profile photo.');
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function handleRemoveAvatar() {
    setError(null);
    setSaveMessage(null);
    setUploadingAvatar(true);
    try {
      const res = await apiFetch<{ user: PublicUserDTO }>('/api/v1/users/me', {
        method: 'PATCH',
        body: JSON.stringify({ avatarUrl: null }),
      });
      setAvatarUrl('');
      setUser(res.user);
      setSaveMessage('Profile photo removed.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to remove profile photo.');
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function handleResendVerification() {
    setVerifyFeedback(null);
    setVerifyError(null);
    setResendingVerify(true);
    try {
      await apiFetch('/api/v1/auth/resend-verification', { method: 'POST' });
      setVerifyFeedback('Verification email sent. Check your inbox or spam folder.');
    } catch (err) {
      setVerifyError(err instanceof ApiError ? err.message : 'Could not send verification email');
    } finally {
      setResendingVerify(false);
    }
  }

  async function savePreferences(e?: FormEvent) {
    if (e) e.preventDefault();
    setSaveMessage(null);
    setError(null);
    try {
      const res = await apiFetch<{ user: PublicUserDTO }>('/api/v1/users/me', {
        method: 'PATCH',
        body: JSON.stringify({
          displayName: displayName.trim(),
          avatarUrl: avatarUrl.trim() || null,
          institution: institution.trim() || null,
          department: department.trim() || null,
          graduationYear: graduationYear ? Number(graduationYear) : null,
          bio: bio.trim() || null,
          showOnlineStatus,
          allowDirectMessages,
          phoneDiscoverable,
          readReceiptsEnabled,
          groupInvitePolicy,
          examModeEnabled,
          hideNotificationPreviews,
          notificationPreferences: notifPrefs,
        }),
      });
      setUser(res.user);
      setSaveMessage('Settings saved.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save settings');
    }
  }

  async function handleLogout(all = false) {
    await apiFetch(all ? '/api/v1/auth/logout-all' : '/api/v1/auth/logout', { method: 'POST' });
    disconnectSocket();
    queryClient.clear();
    resetSessionState();
    broadcastAuthChange(null);
    navigate('/');
  }

  async function handleDeleteAccount(e: FormEvent) {
    e.preventDefault();
    setDeleteError(null);
    try {
      await apiFetch('/api/v1/users/me', {
        method: 'DELETE',
        body: JSON.stringify(
          user?.hasPassword === false ? { otpCode: deleteOtp.trim() } : { password: deletePassword },
        ),
      });
      disconnectSocket();
      queryClient.clear();
      resetSessionState();
      broadcastAuthChange(null);
      navigate('/');
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : 'Could not delete account');
    }
  }

  const usedBytes = storageQuery.data?.storageUsedBytes ?? user?.storageUsedBytes ?? 0;
  const quotaBytes = storageQuery.data?.storageQuotaBytes ?? user?.storageQuotaBytes ?? 100 * 1024 * 1024;
  const pct = Math.min(100, Math.round((usedBytes / Math.max(1, quotaBytes)) * 100));
  const localDownloadBytes = downloadedFiles.reduce((acc, f) => acc + (f.sizeBytes || 0), 0);

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
      <div className="max-w-5xl mx-auto space-y-5">
        {/* Clean Identity Summary Card */}
        <section className="surface-panel rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <Avatar name={user?.displayName ?? 'User'} src={user?.avatarUrl} size="lg" />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="font-bold text-xl truncate">{user?.displayName}</h1>
                <span
                  className={
                    user?.emailVerifiedAt
                      ? 'text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                      : 'text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'
                  }
                >
                  {user?.emailVerifiedAt ? 'Verified Email' : 'Email Unverified'}
                </span>
              </div>
              <div className="text-sm text-[var(--text-muted)] truncate mt-0.5">
                {user?.email} {user?.phoneNumber ? `· ${user.phoneNumber}` : ''}
              </div>
              {!user?.emailVerifiedAt && (
                <div className="mt-1.5 flex items-center gap-3 flex-wrap">
                  <button
                    type="button"
                    disabled={resendingVerify}
                    onClick={() => void handleResendVerification()}
                    className="text-xs font-semibold text-[#2563EB] hover:underline disabled:opacity-50"
                  >
                    {resendingVerify ? 'Sending...' : 'Send verification email'}
                  </button>
                  <Link to="/verify-email" className="text-xs text-[var(--text-muted)] hover:underline">
                    Enter 6-digit code
                  </Link>
                </div>
              )}
              {verifyFeedback && <p className="text-xs text-emerald-600 dark:text-emerald-400 mt-1">{verifyFeedback}</p>}
              {verifyError && <p className="text-xs text-rose-600 mt-1">{verifyError}</p>}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {(user?.platformRole === 'PLATFORM_ADMIN' ||
              (institutionsQuery.data?.institutions ?? []).some((i) => i.myRole === 'INSTITUTION_ADMIN')) && (
              <Link
                to="/admin"
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#18181B] dark:bg-zinc-200 text-white dark:text-zinc-900 text-xs font-semibold"
              >
                <Building2 className="w-4 h-4" /> Institution Admin
              </Link>
            )}
            <button
              type="button"
              onClick={() => void handleLogout(false)}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[var(--border-color)] text-sm font-semibold hover:bg-[var(--bg-subtle)]"
            >
              <LogOut className="w-4 h-4" /> Sign Out
            </button>
          </div>
        </section>

        {saveMessage && (
          <div className="text-sm px-4 py-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
            {saveMessage}
          </div>
        )}
        {error && <ErrorBanner message={error} />}

        {/* 9-Category Settings Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-5 items-start">
          {/* Category Menu */}
          <nav
            aria-label="Settings categories"
            className="surface-panel rounded-2xl p-2 flex lg:flex-col gap-1 overflow-x-auto"
          >
            {SETTINGS_CATEGORIES.map(({ id, label, description, icon: Icon }) => {
              const active = activeSection === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => selectSection(id)}
                  className={`min-h-[48px] shrink-0 flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-left transition ${
                    active
                      ? 'bg-blue-50 dark:bg-blue-950/70 text-[#2563EB] dark:text-blue-300 font-semibold'
                      : 'hover:bg-[var(--bg-subtle)] text-[var(--text-main)]'
                  }`}
                >
                  <Icon className="w-5 h-5 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold leading-tight">{label}</div>
                    <div className="hidden lg:block text-xs text-[var(--text-muted)] truncate">{description}</div>
                  </div>
                </button>
              );
            })}
          </nav>

          {/* Active Category Panel */}
          <div className="space-y-5 min-w-0">
            {activeSection === 'profile' && (
              <form onSubmit={savePreferences} className="surface-panel rounded-2xl p-5 space-y-4">
                <h2 className="text-lg font-bold">Edit Profile</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="prof-name" className="block text-sm font-semibold mb-1">Full Name</label>
                    <input
                      id="prof-name"
                      required
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2.5 text-base"
                    />
                  </div>
                  <div>
                    <span className="block text-sm font-semibold mb-1.5">
                      Profile Photo <span className="text-xs font-normal text-[var(--text-muted)]">(optional)</span>
                    </span>
                    <div className="flex items-center gap-3 flex-wrap">
                      <Avatar name={displayName || user?.displayName || 'User'} src={avatarUrl || null} size="lg" />
                      <label className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[var(--border-color)] text-xs font-semibold cursor-pointer hover:bg-[var(--bg-subtle)]">
                        <input
                          id="prof-avatar-file"
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/gif"
                          onChange={handleAvatarUpload}
                          className="hidden"
                        />
                        {uploadingAvatar ? 'Uploading...' : avatarUrl ? 'Change Photo' : 'Upload Photo'}
                      </label>
                      {avatarUrl && (
                        <button
                          type="button"
                          disabled={uploadingAvatar}
                          onClick={() => void handleRemoveAvatar()}
                          className="min-h-[40px] inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-rose-500/40 text-rose-600 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Remove Photo
                        </button>
                      )}
                    </div>
                  </div>
                </div>
                <div>
                  <label htmlFor="prof-bio" className="block text-sm font-semibold mb-1">About / Bio</label>
                  <textarea
                    id="prof-bio"
                    rows={3}
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    placeholder="Share what you are studying or collaborating on..."
                    className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2.5 text-base"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => setShowAcademicOptional((v) => !v)}
                  className="text-sm font-semibold text-[#2563EB] hover:underline"
                >
                  {showAcademicOptional ? 'Hide optional academic details' : 'Optional academic details (institution, department)'}
                </button>

                {showAcademicOptional && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 surface-subtle rounded-xl p-3.5 border border-[var(--border-color)]">
                    <SearchableSelect
                      id="prof-inst"
                      label="Institution (optional)"
                      value={institution}
                      options={(publicInstitutionsQuery.data?.institutions?.length
                        ? publicInstitutionsQuery.data.institutions
                        : institutionsQuery.data?.institutions ?? []
                      ).map((i) => ({
                        value: i.name,
                        label: i.name,
                        meta: i.code,
                      }))}
                      placeholder="Search institution..."
                      onChange={(val) => setInstitution(val)}
                    />
                    <SearchableSelect
                      id="prof-dept"
                      label="Department (optional)"
                      value={department}
                      options={ACADEMIC_DEPARTMENT_OPTIONS}
                      placeholder="Search department..."
                      onChange={(val) => setDepartment(val)}
                    />
                    <div>
                      <label htmlFor="prof-year" className="block text-xs font-semibold mb-1">Graduation Year</label>
                      <input
                        id="prof-year"
                        type="number"
                        value={graduationYear}
                        onChange={(e) => setGraduationYear(e.target.value)}
                        placeholder="2027"
                        className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-base"
                      />
                    </div>
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#2563EB] text-white text-[15px] font-semibold"
                  >
                    Save Profile
                  </button>
                </div>

                {!user?.isVerifiedFaculty && (institutionsQuery.data?.institutions ?? []).length > 0 && (
                  <div className="pt-4 border-t border-[var(--border-color)] space-y-3">
                    <div className="flex items-center gap-2">
                      <GraduationCap className="w-4 h-4 text-[#2563EB]" />
                      <h3 className="font-bold text-sm">Instructor / Faculty Verification</h3>
                    </div>
                    {facMsg && <div className="text-xs px-3 py-2 rounded-xl surface-subtle">{facMsg}</div>}
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                      <select
                        aria-label="Choose institution"
                        value={reqInstId || institutionsQuery.data?.institutions[0]?.id || ''}
                        onChange={(e) => setReqInstId(e.target.value)}
                        className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2 text-xs"
                      >
                        {(institutionsQuery.data?.institutions ?? []).map((i) => (
                          <option key={i.id} value={i.id}>
                            {i.name} ({i.code})
                          </option>
                        ))}
                      </select>
                      <input
                        value={reqEmployeeId}
                        onChange={(e) => setReqEmployeeId(e.target.value)}
                        placeholder="Employee ID"
                        className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
                      />
                      <input
                        value={reqNote}
                        onChange={(e) => setReqNote(e.target.value)}
                        placeholder="Department"
                        className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          setFacMsg(null);
                          try {
                            const targetInst = reqInstId || institutionsQuery.data?.institutions[0]?.id || '';
                            await apiFetch('/api/v1/governance/faculty-requests', {
                              method: 'POST',
                              body: JSON.stringify({
                                institutionId: targetInst,
                                employeeId: reqEmployeeId.trim() || undefined,
                                note: reqNote.trim() || undefined,
                              }),
                            });
                            setFacMsg('Faculty verification request submitted.');
                            setReqEmployeeId('');
                            setReqNote('');
                          } catch (err) {
                            setFacMsg(err instanceof ApiError ? err.message : 'Unable to submit request');
                          }
                        }}
                        className="px-3.5 py-2 rounded-xl bg-[#18181B] dark:bg-zinc-200 text-white dark:text-zinc-900 text-xs font-semibold"
                      >
                        Submit
                      </button>
                    </div>
                  </div>
                )}
              </form>
            )}

            {activeSection === 'account' && (
              <div className="space-y-4">
                {/* Change Email */}
                <section className="surface-panel rounded-2xl p-5 space-y-3">
                  <h2 className="text-lg font-bold">Email Address</h2>
                  <p className="text-sm text-[var(--text-muted)]">
                    Current email: <strong>{user?.email}</strong>
                  </p>
                  {emailMsg && <div className="text-sm px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300">{emailMsg}</div>}
                  {emailErr && <ErrorBanner message={emailErr} />}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="email"
                      value={newEmail}
                      onChange={(e) => setNewEmail(e.target.value)}
                      placeholder="New email address"
                      className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2.5 text-base"
                    />
                    {user?.hasPassword !== false && (
                      <input
                        type="password"
                        value={emailChangePassword}
                        onChange={(e) => setEmailChangePassword(e.target.value)}
                        placeholder="Current password"
                        className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2.5 text-base"
                      />
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        setEmailErr(null);
                        setEmailMsg(null);
                        try {
                          await apiFetch('/api/v1/auth/email/change/request', {
                            method: 'POST',
                            body: JSON.stringify({
                              newEmail: newEmail.trim().toLowerCase(),
                              ...(user?.hasPassword !== false ? { password: emailChangePassword } : {}),
                            }),
                          });
                          setEmailOtpSent(true);
                          setEmailMsg('6-digit confirmation code sent to your new email.');
                        } catch (err) {
                          setEmailErr(err instanceof ApiError ? err.message : 'Unable to send code');
                        }
                      }}
                      className="min-h-[42px] px-4 py-2 rounded-xl border border-[var(--border-color)] text-sm font-semibold hover:bg-[var(--bg-subtle)]"
                    >
                      {emailOtpSent ? 'Resend Code' : 'Send Email Code'}
                    </button>
                  </div>
                  {emailOtpSent && (
                    <div className="flex gap-2 pt-1">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={emailChangeCode}
                        onChange={(e) => setEmailChangeCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="6-digit code"
                        className="w-40 rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-base font-mono"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          setEmailErr(null);
                          setEmailMsg(null);
                          try {
                            const res = await apiFetch<{ user: PublicUserDTO }>('/api/v1/auth/email/change/confirm', {
                              method: 'POST',
                              body: JSON.stringify({
                                newEmail: newEmail.trim().toLowerCase(),
                                code: emailChangeCode,
                              }),
                            });
                            setUser(res.user);
                            setEmailOtpSent(false);
                            setNewEmail('');
                            setEmailChangePassword('');
                            setEmailChangeCode('');
                            setEmailMsg('Email address updated and verified.');
                          } catch (err) {
                            setEmailErr(err instanceof ApiError ? err.message : 'Invalid code');
                          }
                        }}
                        className="min-h-[42px] px-4 py-2 rounded-xl bg-[#2563EB] text-white text-sm font-semibold"
                      >
                        Confirm Email Change
                      </button>
                    </div>
                  )}
                </section>

                {/* Phone Number Verification & Linking */}
                <section className="surface-panel rounded-2xl p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-bold text-lg inline-flex items-center gap-2">
                      <Phone className="w-5 h-5 text-[#2563EB]" /> Phone Number
                    </h2>
                    <span className="text-xs font-semibold px-2.5 py-1 rounded-full surface-subtle">
                      {user?.phoneVerifiedAt ? `Verified: ${user.phoneNumber}` : 'Not verified'}
                    </span>
                  </div>
                  {phoneMsg && <div className="text-sm px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300">{phoneMsg}</div>}
                  {phoneErr && <ErrorBanner message={phoneErr} />}
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="tel"
                      value={linkPhone}
                      onChange={(e) => setLinkPhone(e.target.value)}
                      placeholder="+14155551234"
                      aria-label="Phone number"
                      className="flex-1 min-w-[180px] rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2.5 text-base"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        setPhoneErr(null);
                        setPhoneMsg(null);
                        try {
                          await apiFetch('/api/v1/auth/phone/request-otp', {
                            method: 'POST',
                            body: JSON.stringify({
                              phoneNumber: linkPhone,
                              purpose: user?.phoneNumber ? 'CHANGE' : 'LINK',
                            }),
                          });
                          setLinkOtpSent(true);
                          setPhoneMsg('Verification code sent. Enter the 6-digit code below.');
                        } catch (err) {
                          setPhoneErr(err instanceof ApiError ? err.message : 'Unable to send code');
                        }
                      }}
                      className="min-h-[42px] px-4 py-2 rounded-xl border border-[var(--border-color)] text-sm font-semibold hover:bg-[var(--bg-subtle)]"
                    >
                      {linkOtpSent ? 'Resend Code' : user?.phoneNumber ? 'Update Phone' : 'Verify Phone'}
                    </button>
                  </div>
                  {linkOtpSent && (
                    <div className="flex gap-2">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={linkOtpCode}
                        onChange={(e) => setLinkOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="6-digit code"
                        className="w-40 rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2 text-base font-mono"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          setPhoneErr(null);
                          setPhoneMsg(null);
                          try {
                            const res = await apiFetch<{ user: PublicUserDTO }>('/api/v1/auth/phone/link', {
                              method: 'POST',
                              body: JSON.stringify({
                                phoneNumber: linkPhone,
                                code: linkOtpCode,
                                purpose: user?.phoneNumber ? 'CHANGE' : 'LINK',
                              }),
                            });
                            setUser(res.user);
                            setLinkOtpSent(false);
                            setLinkOtpCode('');
                            setPhoneMsg('Phone number verified.');
                          } catch (err) {
                            setPhoneErr(err instanceof ApiError ? err.message : 'Invalid code');
                          }
                        }}
                        className="min-h-[42px] px-4 py-2 rounded-xl bg-[#2563EB] text-white text-sm font-semibold"
                      >
                        Verify & Save
                      </button>
                    </div>
                  )}
                </section>

                {/* Password */}
                <section className="surface-panel rounded-2xl p-5 space-y-3">
                  <h2 className="text-lg font-bold">
                    {user?.hasPassword === false ? 'Set Password' : 'Change Password'}
                  </h2>
                  {pwMsg && <div className="text-sm px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300">{pwMsg}</div>}
                  {pwErr && <ErrorBanner message={pwErr} />}
                  <div className="space-y-3">
                    {user?.hasPassword !== false && (
                      <div>
                        <label htmlFor="profile-curr-password" className="block text-sm font-semibold mb-1.5">
                          Current Password
                        </label>
                        <div className="relative">
                          <input
                            id="profile-curr-password"
                            type={showCurrentPassword ? 'text' : 'password'}
                            value={currentPassword}
                            onChange={(e) => {
                              setCurrentPassword(e.target.value);
                              setPwFieldErrors((p) => {
                                const n = { ...p };
                                delete n.currentPassword;
                                return n;
                              });
                            }}
                            placeholder="Current password"
                            className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] pl-3.5 pr-11 py-2.5 text-base"
                          />
                          <button
                            type="button"
                            onClick={() => setShowCurrentPassword((v) => !v)}
                            aria-label={showCurrentPassword ? 'Hide current password' : 'Show current password'}
                            className="absolute right-2 top-1.5 min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-md text-[var(--text-muted)]"
                          >
                            {showCurrentPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                          </button>
                        </div>
                        {pwFieldErrors.currentPassword?.[0] && (
                          <p role="alert" className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                            {pwFieldErrors.currentPassword[0]}
                          </p>
                        )}
                      </div>
                    )}
                    <PasswordFieldGroup
                      passwordId="profile-new-password"
                      confirmId="profile-confirm-password"
                      passwordLabel="New Password"
                      confirmLabel="Confirm New Password"
                      password={newPassword}
                      onPasswordChange={(val) => {
                        setNewPassword(val);
                        setPwFieldErrors((p) => {
                          const n = { ...p };
                          delete n.password;
                          return n;
                        });
                      }}
                      confirmPassword={newPasswordConfirm}
                      onConfirmPasswordChange={(val) => {
                        setNewPasswordConfirm(val);
                        setPwFieldErrors((p) => {
                          const n = { ...p };
                          delete n.confirmPassword;
                          return n;
                        });
                      }}
                      passwordError={pwFieldErrors.password?.[0]}
                      confirmError={pwFieldErrors.confirmPassword?.[0]}
                      email={user?.email ?? undefined}
                      displayName={user?.displayName}
                      phoneNumber={user?.phoneNumber ?? undefined}
                      compact
                    />
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      setPwErr(null);
                      setPwMsg(null);
                      setPwFieldErrors({});
                      const payload = {
                        password: newPassword,
                        confirmPassword: newPasswordConfirm,
                        ...(user?.hasPassword !== false ? { currentPassword } : {}),
                      };
                      const parsed = SetCredentialSchema.safeParse(payload);
                      if (!parsed.success) {
                        const zFields = parsed.error.flatten().fieldErrors;
                        setPwFieldErrors(zFields as Record<string, string[]>);
                        setPwErr(Object.values(zFields).flat().find(Boolean) ?? 'Please fix the highlighted fields.');
                        return;
                      }
                      try {
                        const res = await apiFetch<{ user: PublicUserDTO }>('/api/v1/auth/credentials/set', {
                          method: 'POST',
                          body: JSON.stringify(payload),
                        });
                        setUser(res.user);
                        setCurrentPassword('');
                        setNewPassword('');
                        setNewPasswordConfirm('');
                        setPwMsg('Password updated.');
                      } catch (err) {
                        if (err instanceof ApiError) {
                          if (Object.keys(err.fieldErrors).length > 0) setPwFieldErrors(err.fieldErrors);
                          setPwErr(err.message);
                        } else {
                          setPwErr('Unable to update password');
                        }
                      }
                    }}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-[#2563EB] text-white text-sm font-semibold"
                  >
                    Update Password
                  </button>
                </section>

                {/* Danger Zone */}
                <section className="surface-panel rounded-2xl p-5 flex items-center justify-between gap-3 border border-rose-200 dark:border-rose-900">
                  <div>
                    <h2 className="text-base font-bold text-rose-600">Delete Account</h2>
                    <p className="text-sm text-[var(--text-muted)]">Permanently remove your profile, messages, and files.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowDeleteModal(true)}
                    className="min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 text-white text-sm font-semibold"
                  >
                    <Trash2 className="w-4 h-4" /> Delete Account
                  </button>
                </section>
              </div>
            )}

            {activeSection === 'privacy' && (
              <div className="space-y-4">
                <form onSubmit={savePreferences} className="surface-panel rounded-2xl p-5 space-y-4">
                  <h2 className="text-lg font-bold">Privacy Controls</h2>
                  <div>
                    <label htmlFor="grp-invite-policy" className="block text-sm font-semibold mb-1">
                      Who can add you to group chats
                    </label>
                    <select
                      id="grp-invite-policy"
                      value={groupInvitePolicy}
                      onChange={(e) => setGroupInvitePolicy(e.target.value as GroupInvitePolicy)}
                      className="w-full sm:w-64 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] px-3 py-2.5 text-sm"
                    >
                      <option value="EVERYONE">Everyone</option>
                      <option value="CONTACTS">My Contacts Only</option>
                      <option value="NOBODY">Nobody</option>
                    </select>
                  </div>
                  <div className="space-y-3 text-sm">
                    <label className="flex items-center gap-2.5 cursor-pointer">
                      <input type="checkbox" checked={showOnlineStatus} onChange={(e) => setShowOnlineStatus(e.target.checked)} />
                      Show my online status and last seen
                    </label>
                    <label className="flex items-center gap-2.5 cursor-pointer">
                      <input type="checkbox" checked={allowDirectMessages} onChange={(e) => setAllowDirectMessages(e.target.checked)} />
                      Allow direct messages from contacts and study peers
                    </label>
                    <label className="flex items-center gap-2.5 cursor-pointer">
                      <input type="checkbox" checked={phoneDiscoverable} onChange={(e) => setPhoneDiscoverable(e.target.checked)} />
                      Let friends find my account when they add my phone number
                    </label>
                    <label className="flex items-center gap-2.5 cursor-pointer">
                      <input type="checkbox" checked={readReceiptsEnabled} onChange={(e) => setReadReceiptsEnabled(e.target.checked)} />
                      Send read receipts
                    </label>
                  </div>
                  <div className="flex justify-end">
                    <button type="submit" className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#2563EB] text-white text-[15px] font-semibold">
                      Save Privacy Settings
                    </button>
                  </div>
                </form>

                <section className="surface-panel rounded-2xl p-5 space-y-3">
                  <h3 className="font-bold text-base">Blocked Accounts</h3>
                  {(blocksQuery.data?.blocks ?? []).length === 0 ? (
                    <p className="text-sm text-[var(--text-muted)]">You have not blocked anyone.</p>
                  ) : (
                    <ul className="space-y-2">
                      {blocksQuery.data?.blocks.map((b) => (
                        <li key={b.id} className="surface-subtle rounded-xl p-3 flex items-center justify-between text-sm">
                          <span className="font-semibold">{b.user.displayName}</span>
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/api/v1/blocks/${b.user.id}`, { method: 'DELETE' });
                              await queryClient.invalidateQueries({ queryKey: ['blocks'] });
                            }}
                            className="text-[#2563EB] font-semibold hover:underline"
                          >
                            Unblock
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            )}

            {activeSection === 'notifications' && (
              <form onSubmit={savePreferences} className="surface-panel rounded-2xl p-5 space-y-4">
                <h2 className="text-lg font-bold">Notifications & Focus Mode</h2>
                <div className="space-y-3 text-sm">
                  <label className="flex items-center gap-2.5 cursor-pointer font-semibold">
                    <input type="checkbox" checked={examModeEnabled} onChange={(e) => setExamModeEnabled(e.target.checked)} />
                    Focus / Exam Mode (silence non-essential notifications)
                  </label>
                  <label className="flex items-center gap-2.5 cursor-pointer pl-6">
                    <input
                      type="checkbox"
                      checked={notifPrefs.examModeAllowOfficialOnly}
                      onChange={(e) => setNotifPrefs((p) => ({ ...p, examModeAllowOfficialOnly: e.target.checked }))}
                    />
                    Still allow subject updates and deadline reminders during Focus Mode
                  </label>
                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input type="checkbox" checked={hideNotificationPreviews} onChange={(e) => setHideNotificationPreviews(e.target.checked)} />
                    Hide message preview text in notification alerts
                  </label>
                </div>

                <div className="pt-2 border-t border-[var(--border-color)] space-y-2.5 text-sm">
                  <div className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">Notify me for</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {([
                      ['directMessages', 'Direct chats'],
                      ['groupMessages', 'Group chats'],
                      ['announcements', 'Subject updates'],
                      ['resources', 'New study materials'],
                      ['doubts', 'Doubt replies'],
                      ['deadlines', 'Deadlines & calendar reminders'],
                    ] as const).map(([key, label]) => (
                      <label key={key} className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={notifPrefs[key]}
                          onChange={(e) => setNotifPrefs((p) => ({ ...p, [key]: e.target.checked }))}
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                </div>
                <div className="flex justify-end">
                  <button type="submit" className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#2563EB] text-white text-[15px] font-semibold">
                    Save Notification Settings
                  </button>
                </div>
              </form>
            )}

            {activeSection === 'chats' && (
              <section className="surface-panel rounded-2xl p-5 space-y-4">
                <h2 className="text-lg font-bold">Chats & Shortcuts</h2>
                <p className="text-sm text-[var(--text-muted)]">
                  Manage contacts, review saved messages, and check upcoming deadlines.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <Link to="/contacts" className="surface-subtle rounded-xl p-4 hover:border-[#2563EB] border border-transparent transition space-y-1">
                    <Users className="w-5 h-5 text-[#2563EB]" />
                    <div className="font-bold text-sm">Contacts</div>
                    <div className="text-xs text-[var(--text-muted)]">Add or invite classmates privately</div>
                  </Link>
                  <Link to="/bookmarks" className="surface-subtle rounded-xl p-4 hover:border-[#2563EB] border border-transparent transition space-y-1">
                    <MessageSquare className="w-5 h-5 text-[#2563EB]" />
                    <div className="font-bold text-sm">Bookmarked Messages</div>
                    <div className="text-xs text-[var(--text-muted)]">Review important starred replies</div>
                  </Link>
                  <Link to="/calendar" className="surface-subtle rounded-xl p-4 hover:border-[#2563EB] border border-transparent transition space-y-1">
                    <Calendar className="w-5 h-5 text-[#2563EB]" />
                    <div className="font-bold text-sm">Calendar & Deadlines</div>
                    <div className="text-xs text-[var(--text-muted)]">Track tests and reminders</div>
                  </Link>
                </div>
              </section>
            )}

            {activeSection === 'storage' && (
              <div className="space-y-4">
                <section className="surface-panel rounded-2xl p-5 space-y-3">
                  <h2 className="text-lg font-bold">Cloud Server Storage</h2>
                  <p className="text-sm text-[var(--text-muted)]">
                    Files uploaded across your chats, subjects, and personal library.
                  </p>
                  <div className="flex items-center justify-between text-sm font-semibold">
                    <span>Used Storage</span>
                    <span>{formatBytes(usedBytes)} / {formatBytes(quotaBytes)} ({pct}%)</span>
                  </div>
                  <div className="h-2.5 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                    <div className="h-full bg-[#2563EB] transition-all" style={{ width: `${pct}%` }} />
                  </div>
                </section>

                <section className="surface-panel rounded-2xl p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h2 className="text-lg font-bold">Device Downloads</h2>
                      <p className="text-sm text-[var(--text-muted)]">
                        Files saved locally on this browser ({downloadedFiles.length} files · {formatBytes(localDownloadBytes)}).
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-3">
                      <a
                        href="/api/v1/library/export"
                        download="campuschat-personal-archive.json"
                        className="text-sm font-semibold text-[#2563EB] hover:underline"
                      >
                        Export Personal Archive (JSON)
                      </a>
                      <Link to="/library" className="text-sm font-semibold text-[#2563EB] hover:underline">
                        View Archived Notes &amp; Downloads
                      </Link>
                    </div>
                  </div>
                  {downloadedFiles.length > 0 && (
                    <button
                      type="button"
                      onClick={async () => {
                        await clearAllDownloadedFiles();
                        setDownloadedFiles([]);
                      }}
                      className="min-h-[40px] px-4 py-2 rounded-xl border border-rose-300 dark:border-rose-800 text-rose-600 text-sm font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30"
                    >
                      Remove All Device Downloads
                    </button>
                  )}
                </section>
              </div>
            )}

            {activeSection === 'devices' && (
              <section className="surface-panel rounded-2xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-bold inline-flex items-center gap-2">
                      <Shield className="w-5 h-5 text-[#2563EB]" /> Linked Devices
                    </h2>
                    <p className="text-sm text-[var(--text-muted)]">
                      Browsers and mobile apps currently signed into your CampusChat account.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleLogout(true)}
                    className="min-h-[40px] px-3.5 py-2 rounded-xl border border-rose-300 dark:border-rose-800 text-sm font-semibold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                  >
                    Sign out all devices
                  </button>
                </div>
                {sessionsQuery.isLoading ? (
                  <p className="text-sm text-[var(--text-muted)]">Loading linked devices...</p>
                ) : !(sessionsQuery.data?.sessions.length) ? (
                  <p className="text-sm text-[var(--text-muted)]">No active sessions found.</p>
                ) : (
                  <ul className="space-y-2.5">
                    {sessionsQuery.data.sessions.map((s) => (
                      <li
                        key={s.id}
                        className="surface-subtle rounded-xl p-3.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold text-base truncate">{s.deviceName || 'Web Browser'}</span>
                            {s.isCurrent && (
                              <span className="px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-xs font-semibold">
                                Current Device
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-[var(--text-muted)]">
                            {s.browser} · {s.os} · {formatSessionLastActive(s.lastUsedAt, s.createdAt, s.isCurrent)}
                          </div>
                        </div>
                        {!s.isCurrent && (
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/api/v1/auth/sessions/${s.id}`, { method: 'DELETE' });
                              await queryClient.invalidateQueries({ queryKey: ['sessions'] });
                            }}
                            className="min-h-[38px] px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-rose-600 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30 shrink-0"
                          >
                            Log Out Device
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {activeSection === 'appearance' && (
              <section className="surface-panel rounded-2xl p-5 space-y-4">
                <h2 className="text-lg font-bold">Appearance</h2>
                <p className="text-sm text-[var(--text-muted)]">
                  Switch between clean Light mode and Dark mode.
                </p>
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      if (theme !== 'light') toggleTheme();
                    }}
                    className={`min-h-[48px] flex-1 inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl border text-sm font-semibold ${
                      theme === 'light'
                        ? 'bg-[#2563EB] text-white border-[#2563EB]'
                        : 'border-[var(--border-color)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <Sun className="w-4 h-4" /> Light Mode
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (theme !== 'dark') toggleTheme();
                    }}
                    className={`min-h-[48px] flex-1 inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl border text-sm font-semibold ${
                      theme === 'dark'
                        ? 'bg-[#2563EB] text-white border-[#2563EB]'
                        : 'border-[var(--border-color)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <Moon className="w-4 h-4" /> Dark Mode
                  </button>
                </div>
              </section>
            )}

            {activeSection === 'help' && (
              <section className="surface-panel rounded-2xl p-5 space-y-4">
                <h2 className="text-lg font-bold">Help & Support</h2>
                <div className="space-y-3 text-sm text-[var(--text-muted)]">
                  <div>
                    <div className="font-semibold text-[var(--text-main)]">How do I start a chat?</div>
                    <p>Open Chats and click New Chat, or add friends privately by phone number, email, or invite link in Contacts.</p>
                  </div>
                  <div>
                    <div className="font-semibold text-[var(--text-main)]">Where are my personal notes &amp; downloads?</div>
                    <p>Subject study materials are organized in folders inside each subject. Legacy personal notes, downloads, and full JSON export remain safely accessible in Settings under Storage &amp; Data.</p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-4 pt-2 border-t border-[var(--border-color)] text-sm font-semibold">
                  <Link to="/privacy" className="text-[#2563EB] hover:underline">Privacy Policy</Link>
                  <Link to="/terms" className="text-[#2563EB] hover:underline">Terms of Service</Link>
                </div>
              </section>
            )}
          </div>
        </div>
      </div>

      {showDeleteModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm account deletion"
        >
          <div className="w-full max-w-md surface-panel rounded-2xl p-5 space-y-4">
            <h2 className="font-bold text-lg text-rose-600">Delete CampusChat Account</h2>
            <p className="text-sm text-[var(--text-muted)]">
              {user?.hasPassword === false
                ? 'This permanently removes your profile, personal notes, active sessions, and uploaded attachments. Verify via OTP to confirm.'
                : 'This permanently removes your profile, personal notes, active sessions, and uploaded attachments. Enter your password to confirm.'}
            </p>
            {deleteError && <ErrorBanner message={deleteError} />}
            <form onSubmit={handleDeleteAccount} className="space-y-3">
              {user?.hasPassword === false ? (
                <div className="space-y-2">
                  {user.phoneNumber && (
                    <button
                      type="button"
                      onClick={async () => {
                        setDeleteError(null);
                        try {
                          await apiFetch('/api/v1/auth/phone/request-otp', {
                            method: 'POST',
                            body: JSON.stringify({ phoneNumber: user.phoneNumber, purpose: 'RECOVERY' }),
                          });
                          setDeleteOtpSent(true);
                        } catch (err) {
                          setDeleteError(err instanceof ApiError ? err.message : 'Could not send confirmation OTP');
                        }
                      }}
                      className="w-full min-h-[42px] py-2 rounded-xl border border-[var(--border-color)] text-sm font-semibold hover:bg-[var(--bg-subtle)]"
                    >
                      {deleteOtpSent ? `Resend OTP to ${user.phoneNumber}` : `Send Confirmation OTP to ${user.phoneNumber}`}
                    </button>
                  )}
                  <input
                    required
                    value={deleteOtp}
                    onChange={(e) => setDeleteOtp(e.target.value)}
                    placeholder="Enter 6-digit confirmation OTP"
                    aria-label="Confirm deletion OTP"
                    className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2.5 text-base"
                  />
                </div>
              ) : (
                <input
                  type="password"
                  required
                  value={deletePassword}
                  onChange={(e) => setDeletePassword(e.target.value)}
                  placeholder="Confirm your password"
                  aria-label="Confirm password for deletion"
                  className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3 py-2.5 text-base"
                />
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowDeleteModal(false)}
                  className="min-h-[42px] px-4 py-2 rounded-xl border border-[var(--border-color)] text-sm font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-rose-600 text-white text-sm font-semibold"
                >
                  Permanently Delete
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
