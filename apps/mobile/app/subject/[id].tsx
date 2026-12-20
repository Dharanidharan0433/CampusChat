import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { WebView } from 'react-native-webview';
import * as DocumentPicker from 'expo-document-picker';
import { Ionicons } from '@expo/vector-icons';
import type {
  AnnouncementCategory,
  CommunityDTO,
  CommunityInviteDTO,
  CommunityRole,
  ContactDTO,
  PersonalFolderDTO,
  PublicUserDTO,
  StudyResourceDTO,
  SubjectAnnouncementDTO,
} from '@mca/shared';
import { UserAvatar } from '../../src/components/BrandHeader';
import { MobileAttachmentCard } from '../../src/components/MobileAttachmentCard';
import { MobileChatConversation } from '../../src/components/MobileChatConversation';
import { mobileFetch, MobileApiError, resolveMobileFileUrl, uploadMobileFile } from '../../src/lib/api';
import {
  cacheSentAttachmentLocally,
  getVerifiedOfflineResource,
  openOfflineFileRecord,
} from '../../src/lib/offlineDb';
import { useMobileStore } from '../../src/stores/useMobileStore';

type SubjectTab = 'chat' | 'resources' | 'updates';

interface MemberRow {
  id: string;
  userId: string;
  role: CommunityRole;
  status: 'ACTIVE' | 'PENDING';
  user: PublicUserDTO;
}

const UPDATE_CATEGORIES: Array<{ id: AnnouncementCategory; label: string }> = [
  { id: 'GENERAL', label: 'General' },
  { id: 'ASSIGNMENT', label: 'Assignment' },
  { id: 'TEST', label: 'Test' },
  { id: 'EXAM', label: 'Exam' },
  { id: 'CLASS_REMINDER', label: 'Schedule' },
  { id: 'STUDY_UPDATE', label: 'Important' },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function SubjectWorkspaceScreen() {
  const { id, name, initialTab } = useLocalSearchParams<{
    id: string;
    name?: string;
    initialTab?: string;
  }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { colors, user } = useMobileStore();

  const resolvedInitialTab: SubjectTab =
    initialTab === 'resources'
      ? 'resources'
      : initialTab === 'updates' || initialTab === 'announcements'
        ? 'updates'
        : 'chat';
  const [tab, setTab] = useState<SubjectTab>(resolvedInitialTab);

  // Materials & Folder state
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);
  const [matSearch, setMatSearch] = useState('');
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editFolderName, setEditFolderName] = useState('');
  const [movingResource, setMovingResource] = useState<StudyResourceDTO | null>(null);
  const [editingResId, setEditingResId] = useState<string | null>(null);
  const [editResTitle, setEditResTitle] = useState('');
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const materialAbortRef = useRef<AbortController | null>(null);
  const [pendingMaterialUpload, setPendingMaterialUpload] = useState<{
    uri: string;
    fileName: string;
    mimeType: string;
    sizeBytes?: number;
    folderId: string | null;
    status: 'uploading' | 'failed';
    progress: number;
    error?: string | null;
    errorCode?: string | null;
  } | null>(null);
  const [viewerResource, setViewerResource] = useState<StudyResourceDTO | null>(null);
  const [viewerSignedUrl, setViewerSignedUrl] = useState<string | null>(null);

  // Updates state
  const [editingAnnId, setEditingAnnId] = useState<string | null>(null);
  const [showUpdateForm, setShowUpdateForm] = useState(false);
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annType, setAnnType] = useState<AnnouncementCategory>('GENERAL');
  const [annDeadline, setAnnDeadline] = useState('');
  const [annAttachmentId, setAnnAttachmentId] = useState<string | null>(null);
  const [annAttachmentName, setAnnAttachmentName] = useState<string | null>(null);
  const [savingUpdate, setSavingUpdate] = useState(false);
  const [annReplies, setAnnReplies] = useState<Record<string, string>>({});

  // Subject Info & Members state
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [showManage, setShowManage] = useState(false);
  const [showAddMembers, setShowAddMembers] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');
  const [subjectNameEdit, setSubjectNameEdit] = useState('');
  const [subjectDescEdit, setSubjectDescEdit] = useState('');

  const commQuery = useQuery({
    queryKey: ['mobile-communities'],
    queryFn: () => mobileFetch<{ communities: CommunityDTO[] }>('/api/v1/communities'),
  });

  const announcementsQuery = useQuery({
    queryKey: ['mobile-announcements', id],
    queryFn: () =>
      mobileFetch<{ announcements: SubjectAnnouncementDTO[] }>(
        `/api/v1/announcements?communityId=${encodeURIComponent(id)}`,
      ),
    enabled: Boolean(id) && tab === 'updates',
  });

  const resourcesQuery = useQuery({
    queryKey: ['mobile-resources', id],
    queryFn: () =>
      mobileFetch<{ resources: StudyResourceDTO[]; folders?: PersonalFolderDTO[] }>(
        `/api/v1/resources?communityId=${encodeURIComponent(id)}`,
      ),
    enabled: Boolean(id) && tab === 'resources',
  });

  const membersQuery = useQuery({
    queryKey: ['mobile-community-members', id],
    queryFn: () => mobileFetch<{ members: MemberRow[] }>(`/api/v1/communities/${id}/members`),
    enabled: Boolean(id) && (showManage || showAddMembers),
  });

  const contactsQuery = useQuery({
    queryKey: ['mobile-contacts'],
    queryFn: () => mobileFetch<{ contacts: ContactDTO[] }>('/api/v1/contacts'),
    enabled: showAddMembers,
  });

  const invitesQuery = useQuery({
    queryKey: ['mobile-community-invites', id],
    queryFn: () =>
      mobileFetch<{ invites: CommunityInviteDTO[]; primaryInviteCode: string | null }>(
        `/api/v1/communities/${id}/invites`,
      ),
    enabled: Boolean(id) && showManage,
  });

  const subject = commQuery.data?.communities.find((c) => c.id === id);
  const isManager =
    subject?.myRole === 'OWNER' || subject?.myRole === 'ADMIN' || subject?.myRole === 'MODERATOR';
  const isAdmin = subject?.myRole === 'OWNER' || subject?.myRole === 'ADMIN';

  const channels = subject?.channels ?? [];
  const primaryChannel = channels.find((c) => c.title === 'general') ?? channels[0] ?? null;

  const folders = resourcesQuery.data?.folders ?? [];
  const folderById = new Map(folders.map((f) => [f.id, f]));
  const breadcrumbs: PersonalFolderDTO[] = [];
  let crumbCursor: string | null = activeFolderId;
  while (crumbCursor) {
    const f = folderById.get(crumbCursor);
    if (!f) break;
    breadcrumbs.unshift(f);
    crumbCursor = f.parentId ?? null;
  }

  const q = matSearch.trim().toLowerCase();
  const visibleFolders = folders.filter((f) =>
    q ? f.name.toLowerCase().includes(q) : (f.parentId ?? null) === activeFolderId,
  );
  const visibleResources = (resourcesQuery.data?.resources ?? []).filter((r) => {
    if (!q) return (r.folderId ?? null) === activeFolderId;
    return (
      r.title.toLowerCase().includes(q) ||
      r.attachment.originalName.toLowerCase().includes(q) ||
      (r.description ?? '').toLowerCase().includes(q)
    );
  });

  async function openReader(res: StudyResourceDTO) {
    setErrorBanner(null);
    setViewerResource(res);
    const localRec = await getVerifiedOfflineResource(res.attachment.id).catch(() => null);
    if (localRec && res.attachment.mimeType.startsWith('image/')) {
      setViewerSignedUrl(localRec.localUri);
      return;
    }
    try {
      const signed = await mobileFetch<{ signedUrl: string }>(
        `/api/v1/uploads/signed-url/${res.attachment.id}`,
      );
      setViewerSignedUrl(resolveMobileFileUrl(signed.signedUrl));
    } catch {
      setViewerSignedUrl(resolveMobileFileUrl(res.attachment.url));
    }
  }

  async function handleCreateFolder() {
    if (!newFolderName.trim() || creatingFolder) return;
    setErrorBanner(null);
    setCreatingFolder(true);
    try {
      await mobileFetch('/api/v1/resources/folders', {
        method: 'POST',
        body: JSON.stringify({
          name: newFolderName.trim(),
          communityId: id,
          parentId: activeFolderId,
        }),
      });
      setNewFolderName('');
      await queryClient.invalidateQueries({ queryKey: ['mobile-resources', id] });
    } catch (err) {
      setErrorBanner(err instanceof MobileApiError ? err.message : 'Could not create folder');
    } finally {
      setCreatingFolder(false);
    }
  }

  async function startSubjectMaterialUpload(target: {
    uri: string;
    fileName: string;
    mimeType: string;
    sizeBytes?: number;
    folderId: string | null;
  }) {
    setErrorBanner(null);
    const controller = new AbortController();
    materialAbortRef.current = controller;
    setUploadProgress(5);
    setPendingMaterialUpload({
      ...target,
      status: 'uploading',
      progress: 5,
      error: null,
      errorCode: null,
    });
    try {
      const uploaded = await uploadMobileFile({
        uri: target.uri,
        fileName: target.fileName,
        mimeType: target.mimeType,
        sizeBytes: target.sizeBytes,
        onProgress: (pct) => {
          setUploadProgress(pct);
          setPendingMaterialUpload((prev) => (prev ? { ...prev, progress: pct } : prev));
        },
        signal: controller.signal,
      });
      await cacheSentAttachmentLocally({
        id: uploaded.id,
        title: target.fileName.replace(/\.[^.]+$/, '') || uploaded.originalName,
        sourceUri: target.uri,
        originalName: uploaded.originalName,
        mimeType: uploaded.mimeType,
        sizeBytes: uploaded.sizeBytes,
        communityId: id,
        category: 'NOTES',
      });
      await mobileFetch('/api/v1/resources', {
        method: 'POST',
        body: JSON.stringify({
          title: target.fileName.replace(/\.[^.]+$/, '') || uploaded.originalName,
          category: 'NOTES',
          communityId: id,
          folderId: target.folderId,
          attachmentId: uploaded.id,
        }),
      });
      setPendingMaterialUpload(null);
      setStatusBanner(`Uploaded "${target.fileName}".`);
      await queryClient.invalidateQueries({ queryKey: ['mobile-resources', id] });
    } catch (err) {
      if (err instanceof MobileApiError && err.code === 'UPLOAD_CANCELLED') {
        setPendingMaterialUpload(null);
      } else {
        const msg = err instanceof MobileApiError ? err.message : 'Upload failed. Tap Retry.';
        setPendingMaterialUpload((prev) =>
          prev
            ? {
                ...prev,
                status: 'failed',
                error: msg,
                errorCode: err instanceof MobileApiError ? err.code : 'UPLOAD_FAILED',
              }
            : prev,
        );
      }
    } finally {
      materialAbortRef.current = null;
      setUploadProgress(null);
    }
  }

  async function handleUploadResource() {
    setErrorBanner(null);
    const pick = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
    if (pick.canceled || !pick.assets?.[0]) return;
    const asset = pick.assets[0];
    await startSubjectMaterialUpload({
      uri: asset.uri,
      fileName: asset.name,
      mimeType: asset.mimeType ?? 'application/octet-stream',
      ...(typeof asset.size === 'number' && asset.size > 0 ? { sizeBytes: asset.size } : {}),
      folderId: activeFolderId,
    });
  }

  async function handleSaveUpdate() {
    if (!annTitle.trim() || !annBody.trim() || savingUpdate) return;
    setErrorBanner(null);
    setSavingUpdate(true);
    try {
      let isoDeadline: string | null = null;
      if (annDeadline.trim()) {
        const d = new Date(annDeadline.trim().replace(' ', 'T'));
        if (!Number.isNaN(d.getTime())) isoDeadline = d.toISOString();
      }
      const payload = {
        title: annTitle.trim(),
        content: annBody.trim(),
        announcementType: annType,
        attachmentId: annAttachmentId,
        deadlineAt: isoDeadline,
        addToCalendar: Boolean(isoDeadline),
        allowReplies: true,
      };
      if (editingAnnId) {
        await mobileFetch(`/api/v1/announcements/${editingAnnId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      } else {
        await mobileFetch(`/api/v1/announcements/subjects/${id}`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      setEditingAnnId(null);
      setShowUpdateForm(false);
      setAnnTitle('');
      setAnnBody('');
      setAnnDeadline('');
      setAnnAttachmentId(null);
      setAnnAttachmentName(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['mobile-announcements', id] }),
        queryClient.invalidateQueries({ queryKey: ['mobile-updates'] }),
      ]);
    } catch (err) {
      setErrorBanner(err instanceof MobileApiError ? err.message : 'Failed to save update');
    } finally {
      setSavingUpdate(false);
    }
  }

  function openSubjectInfo() {
    setSubjectNameEdit(subject?.name ?? '');
    setSubjectDescEdit(subject?.description ?? '');
    setShowManage(true);
  }

  return (
    <SafeAreaView edges={['bottom']} style={[styles.container, { backgroundColor: colors.background }]}>
      <Stack.Screen
        options={{
          headerShown: true,
          headerTitle: () => (
            <Pressable
              onPress={openSubjectInfo}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 }}
            >
              <UserAvatar
                name={subject?.name ?? name ?? 'Subject'}
                uri={subject?.iconUrl}
                size={34}
                isGroup
              />
              <View style={{ maxWidth: 200 }}>
                <Text numberOfLines={1} style={{ color: colors.text, fontWeight: '800', fontSize: 16 }}>
                  {subject?.name ?? name ?? 'Subject'}
                </Text>
                {subject?.memberCount ? (
                  <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 11 }}>
                    {subject.memberCount} members · Tap for info
                  </Text>
                ) : null}
              </View>
            </Pressable>
          ),
          headerRight: () => (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
              {isManager && (
                <Pressable
                  onPress={() => {
                    setMemberSearch('');
                    setShowAddMembers(true);
                  }}
                  accessibilityLabel="Add Members"
                  style={{ paddingHorizontal: 8, paddingVertical: 6 }}
                >
                  <Ionicons name="person-add-outline" size={21} color={colors.primary} />
                </Pressable>
              )}
              <Pressable
                onPress={openSubjectInfo}
                style={{ paddingHorizontal: 8, paddingVertical: 6 }}
                accessibilityLabel="Subject Info"
              >
                <Ionicons name="information-circle-outline" size={23} color={colors.text} />
              </Pressable>
            </View>
          ),
        }}
      />

      {/* 3 Primary Subject Tabs: Chat | Materials | Updates */}
      <View style={[styles.tabRow, { backgroundColor: colors.surface, borderBottomColor: colors.border }]}>
        {(
          [
            { id: 'chat', label: 'Chat' },
            { id: 'resources', label: 'Materials' },
            { id: 'updates', label: 'Updates' },
          ] as const
        ).map((t) => {
          const active = tab === t.id;
          return (
            <Pressable
              key={t.id}
              onPress={() => setTab(t.id)}
              style={[styles.tabBtn, { flex: 1 }, active && { borderBottomWidth: 2, borderBottomColor: colors.primary }]}
            >
              <Text style={{ color: active ? colors.primary : colors.muted, fontWeight: active ? '700' : '600', fontSize: 14 }}>
                {t.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {statusBanner && (
        <View style={{ padding: 12, backgroundColor: colors.primarySoft, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text style={{ color: colors.primary, fontSize: 13, fontWeight: '600', flex: 1 }}>{statusBanner}</Text>
          <Pressable onPress={() => setStatusBanner(null)}><Text style={{ color: colors.primary, fontWeight: '700' }}>Dismiss</Text></Pressable>
        </View>
      )}
      {errorBanner && (
        <View style={{ padding: 12, backgroundColor: colors.danger, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text style={{ color: '#FFF', fontSize: 13, fontWeight: '600', flex: 1 }}>{errorBanner}</Text>
          <Pressable onPress={() => setErrorBanner(null)}><Text style={{ color: '#FFF', fontWeight: '700' }}>Dismiss</Text></Pressable>
        </View>
      )}

      {/* Embedded Subject Chat Directly (No redirect button) */}
      {tab === 'chat' && (
        primaryChannel ? (
          <MobileChatConversation
            id={primaryChannel.id}
            title={subject?.name ?? name}
            communityId={subject?.id}
            embedded
          />
        ) : commQuery.isLoading ? (
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
            <ActivityIndicator size="large" color={colors.primary} />
          </View>
        ) : (
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 }}>
            <Text style={{ color: colors.muted, fontSize: 14 }}>Subject chat is loading...</Text>
          </View>
        )
      )}

      {/* Materials Tab with Real Folders & Subfolders */}
      {tab === 'resources' && (
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
          <ScrollView contentContainerStyle={{ padding: 14, gap: 12 }}>
            {/* Breadcrumb Header */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, alignItems: 'center' }}>
              <Pressable
                onPress={() => setActiveFolderId(null)}
                style={[styles.crumbBtn, { backgroundColor: activeFolderId === null ? colors.primarySoft : colors.surface, borderColor: colors.border }]}
              >
                <Text style={{ color: activeFolderId === null ? colors.primary : colors.text, fontWeight: '700', fontSize: 12 }}>
                  Materials
                </Text>
              </Pressable>
              {breadcrumbs.map((crumb) => (
                <View key={crumb.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Ionicons name="chevron-forward" size={14} color={colors.muted} />
                  <Pressable
                    onPress={() => setActiveFolderId(crumb.id)}
                    style={[styles.crumbBtn, { backgroundColor: activeFolderId === crumb.id ? colors.primarySoft : colors.surface, borderColor: colors.border }]}
                  >
                    <Text style={{ color: activeFolderId === crumb.id ? colors.primary : colors.text, fontWeight: '700', fontSize: 12 }}>
                      {crumb.name}
                    </Text>
                  </Pressable>
                </View>
              ))}
            </ScrollView>

            <TextInput
              value={matSearch}
              onChangeText={setMatSearch}
              placeholder="Search folders or files..."
              placeholderTextColor={colors.muted}
              style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.surface }]}
            />

            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TextInput
                value={newFolderName}
                onChangeText={setNewFolderName}
                placeholder={activeFolderId ? 'New subfolder name...' : 'New folder name...'}
                placeholderTextColor={colors.muted}
                style={[styles.input, { flex: 1, color: colors.text, borderColor: colors.border, backgroundColor: colors.surface }]}
              />
              <Pressable
                onPress={() => void handleCreateFolder()}
                disabled={!newFolderName.trim() || creatingFolder}
                style={[styles.smallBtn, { borderColor: colors.border, borderWidth: 1, backgroundColor: colors.surface }]}
              >
                <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 13 }}>
                  {creatingFolder ? 'Adding...' : '+ Folder'}
                </Text>
              </Pressable>
            </View>

            <Pressable
              onPress={() => void handleUploadResource()}
              disabled={uploadProgress !== null}
              style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
            >
              <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 15 }}>
                {uploadProgress !== null
                  ? `Uploading ${uploadProgress}%...`
                  : activeFolderId
                    ? '+ Upload File to Folder'
                    : '+ Upload File'}
              </Text>
            </Pressable>

            {pendingMaterialUpload && (
              <View
                style={[
                  styles.card,
                  {
                    backgroundColor: colors.surface,
                    borderColor: pendingMaterialUpload.status === 'failed' ? colors.danger : colors.primary,
                    gap: 8,
                  },
                ]}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={2} style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}>
                      {pendingMaterialUpload.fileName}
                    </Text>
                    <Text
                      style={{
                        color: pendingMaterialUpload.status === 'failed' ? colors.danger : colors.muted,
                        fontSize: 12,
                        marginTop: 2,
                      }}
                    >
                      {pendingMaterialUpload.status === 'uploading'
                        ? `Uploading ${pendingMaterialUpload.progress}%...`
                        : pendingMaterialUpload.error ?? 'Upload failed'}
                    </Text>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    {pendingMaterialUpload.status === 'uploading' ? (
                      <Pressable
                        onPress={() => materialAbortRef.current?.abort()}
                        style={[styles.smallBtn, { borderColor: colors.border, borderWidth: 1 }]}
                      >
                        <Text style={{ color: colors.danger, fontWeight: '700', fontSize: 12 }}>Cancel</Text>
                      </Pressable>
                    ) : (
                      <>
                        {pendingMaterialUpload.errorCode !== 'UNSUPPORTED_FILE_TYPE' &&
                          pendingMaterialUpload.errorCode !== 'FILE_TOO_LARGE' &&
                          pendingMaterialUpload.errorCode !== 'EMPTY_FILE' && (
                            <Pressable
                              onPress={() => void startSubjectMaterialUpload(pendingMaterialUpload)}
                              style={[styles.smallBtn, { backgroundColor: colors.primary }]}
                            >
                              <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 12 }}>Retry</Text>
                            </Pressable>
                          )}
                        <Pressable
                          onPress={() => setPendingMaterialUpload(null)}
                          style={[styles.smallBtn, { borderColor: colors.border, borderWidth: 1 }]}
                        >
                          <Text style={{ color: colors.muted, fontWeight: '700', fontSize: 12 }}>Dismiss</Text>
                        </Pressable>
                      </>
                    )}
                  </View>
                </View>
                {pendingMaterialUpload.status === 'uploading' && (
                  <View style={{ height: 3, borderRadius: 999, backgroundColor: colors.border, overflow: 'hidden' }}>
                    <View
                      style={{ height: 3, width: `${pendingMaterialUpload.progress}%`, backgroundColor: colors.primary }}
                    />
                  </View>
                )}
              </View>
            )}

            {/* Folders List */}
            {visibleFolders.map((folder) => (
              <View key={folder.id} style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                {editingFolderId === folder.id ? (
                  <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                    <TextInput
                      value={editFolderName}
                      onChangeText={setEditFolderName}
                      style={[styles.input, { flex: 1, color: colors.text, borderColor: colors.border }]}
                    />
                    <Pressable
                      onPress={async () => {
                        if (!editFolderName.trim()) return;
                        await mobileFetch(`/api/v1/resources/folders/${folder.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ name: editFolderName.trim() }),
                        });
                        setEditingFolderId(null);
                        await queryClient.invalidateQueries({ queryKey: ['mobile-resources', id] });
                      }}
                      style={[styles.smallBtn, { backgroundColor: colors.primary }]}
                    >
                      <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 12 }}>Save</Text>
                    </Pressable>
                  </View>
                ) : (
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                    <Pressable
                      onPress={() => {
                        setMatSearch('');
                        setActiveFolderId(folder.id);
                      }}
                      style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}
                    >
                      <Ionicons name="folder" size={24} color={colors.primary} />
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: colors.text, fontWeight: '700', fontSize: 15 }}>{folder.name}</Text>
                        <Text style={{ color: colors.muted, fontSize: 12 }}>{folder.itemCount ?? 0} item(s)</Text>
                      </View>
                    </Pressable>
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <Pressable
                        onPress={() => {
                          setEditingFolderId(folder.id);
                          setEditFolderName(folder.name);
                        }}
                        style={{ padding: 6 }}
                        accessibilityLabel={`Rename ${folder.name}`}
                      >
                        <Ionicons name="pencil-outline" size={18} color={colors.muted} />
                      </Pressable>
                      <Pressable
                        onPress={() => {
                          Alert.alert('Delete Folder', `Delete folder "${folder.name}"? Files inside move safely to parent.`, [
                            { text: 'Cancel', style: 'cancel' },
                            {
                              text: 'Delete',
                              style: 'destructive',
                              onPress: () => {
                                void mobileFetch(`/api/v1/resources/folders/${folder.id}`, { method: 'DELETE' }).then(async () => {
                                  if (activeFolderId === folder.id) setActiveFolderId(folder.parentId ?? null);
                                  await queryClient.invalidateQueries({ queryKey: ['mobile-resources', id] });
                                });
                              },
                            },
                          ]);
                        }}
                        style={{ padding: 6 }}
                        accessibilityLabel={`Delete ${folder.name}`}
                      >
                        <Ionicons name="trash-outline" size={18} color={colors.danger} />
                      </Pressable>
                    </View>
                  </View>
                )}
              </View>
            ))}

            {/* Files List */}
            {resourcesQuery.isLoading ? (
              <ActivityIndicator color={colors.primary} />
            ) : visibleFolders.length === 0 && visibleResources.length === 0 ? (
              <Text style={{ color: colors.muted, fontSize: 14, textAlign: 'center', paddingVertical: 16 }}>
                {activeFolderId ? 'This folder is empty.' : 'No materials yet. Create a folder or upload files.'}
              </Text>
            ) : (
              visibleResources.map((res) => (
                <View key={res.id} style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  <Text style={{ color: colors.muted, fontSize: 12, fontWeight: '600' }}>
                    {res.uploader.displayName} · {formatBytes(res.attachment.sizeBytes)} · {new Date(res.createdAt).toLocaleDateString()}
                  </Text>

                  {editingResId === res.id ? (
                    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                      <TextInput
                        value={editResTitle}
                        onChangeText={setEditResTitle}
                        style={[styles.input, { flex: 1, color: colors.text, borderColor: colors.border }]}
                      />
                      <Pressable
                        onPress={async () => {
                          await mobileFetch(`/api/v1/resources/${res.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ title: editResTitle.trim() }),
                          });
                          setEditingResId(null);
                          await queryClient.invalidateQueries({ queryKey: ['mobile-resources', id] });
                        }}
                        style={[styles.smallBtn, { backgroundColor: colors.primary }]}
                      >
                        <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 12 }}>Save</Text>
                      </Pressable>
                    </View>
                  ) : (
                    <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>{res.title}</Text>
                  )}

                  <MobileAttachmentCard
                    attachment={res.attachment}
                    title={res.title}
                    communityId={id}
                    category={res.category}
                    isSender={res.uploader.id === user?.id}
                    onOpenRecord={() => void openReader(res)}
                  />

                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 2, flexWrap: 'wrap' }}>
                    {(res.uploader.id === user?.id || isManager) && (
                      <>
                        <Pressable
                          onPress={() => {
                            setEditingResId(res.id);
                            setEditResTitle(res.title);
                          }}
                          style={[styles.smallBtn, { borderColor: colors.border, borderWidth: 1 }]}
                        >
                          <Text style={{ color: colors.text, fontWeight: '600', fontSize: 13 }}>Rename</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => setMovingResource(res)}
                          style={[styles.smallBtn, { borderColor: colors.border, borderWidth: 1 }]}
                        >
                          <Text style={{ color: colors.primary, fontWeight: '600', fontSize: 13 }}>Move</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => {
                            Alert.alert('Delete File', `Delete "${res.title}"?`, [
                              { text: 'Cancel', style: 'cancel' },
                              {
                                text: 'Delete',
                                style: 'destructive',
                                onPress: () => {
                                  void mobileFetch(`/api/v1/resources/${res.id}`, { method: 'DELETE' }).then(() =>
                                    queryClient.invalidateQueries({ queryKey: ['mobile-resources', id] }),
                                  );
                                },
                              },
                            ]);
                          }}
                          style={[styles.smallBtn, { borderColor: colors.danger, borderWidth: 1 }]}
                        >
                          <Text style={{ color: colors.danger, fontWeight: '600', fontSize: 13 }}>Delete</Text>
                        </Pressable>
                      </>
                    )}
                  </View>
                </View>
              ))
            )}
          </ScrollView>
        </KeyboardAvoidingView>
      )}

      {/* Synced Subject Updates Tab */}
      {tab === 'updates' && (
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
          <ScrollView contentContainerStyle={{ padding: 14, gap: 12 }}>
            {isManager && (
              <>
                <Pressable
                  onPress={() => {
                    if (showUpdateForm) {
                      setEditingAnnId(null);
                      setAnnTitle('');
                      setAnnBody('');
                      setAnnDeadline('');
                      setAnnAttachmentId(null);
                      setAnnAttachmentName(null);
                    }
                    setShowUpdateForm((v) => !v);
                  }}
                  style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
                >
                  <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 15 }}>
                    {showUpdateForm ? 'Close Form' : '+ Post Update'}
                  </Text>
                </Pressable>

                {showUpdateForm && (
                  <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                    <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>
                      {editingAnnId ? 'Edit Subject Update' : 'Post Subject Update'}
                    </Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                      {UPDATE_CATEGORIES.map((cat) => (
                        <Pressable
                          key={cat.id}
                          onPress={() => setAnnType(cat.id)}
                          style={{
                            paddingHorizontal: 12,
                            minHeight: 36,
                            borderRadius: 999,
                            borderWidth: 1,
                            borderColor: annType === cat.id ? colors.primary : colors.border,
                            backgroundColor: annType === cat.id ? colors.primarySoft : 'transparent',
                            justifyContent: 'center',
                          }}
                        >
                          <Text style={{ color: annType === cat.id ? colors.primary : colors.text, fontSize: 12, fontWeight: '700' }}>
                            {cat.label}
                          </Text>
                        </Pressable>
                      ))}
                    </ScrollView>
                    <TextInput
                      value={annTitle}
                      onChangeText={setAnnTitle}
                      placeholder="Update title..."
                      placeholderTextColor={colors.muted}
                      style={[styles.input, { color: colors.text, borderColor: colors.border }]}
                    />
                    <TextInput
                      value={annDeadline}
                      onChangeText={setAnnDeadline}
                      placeholder="Optional deadline (YYYY-MM-DD HH:MM)"
                      placeholderTextColor={colors.muted}
                      style={[styles.input, { color: colors.text, borderColor: colors.border }]}
                    />
                    <TextInput
                      value={annBody}
                      onChangeText={setAnnBody}
                      multiline
                      placeholder="Details, deadlines, or instructions..."
                      placeholderTextColor={colors.muted}
                      style={[styles.input, { color: colors.text, borderColor: colors.border, minHeight: 72 }]}
                    />
                    <Pressable
                      onPress={async () => {
                        const pick = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
                        if (pick.canceled || !pick.assets?.[0]) return;
                        const asset = pick.assets[0];
                        const up = await uploadMobileFile({
                          uri: asset.uri,
                          fileName: asset.name,
                          mimeType: asset.mimeType ?? 'application/pdf',
                          ...(typeof asset.size === 'number' && asset.size > 0 ? { sizeBytes: asset.size } : {}),
                        });
                        setAnnAttachmentId(up.id);
                        setAnnAttachmentName(up.originalName);
                      }}
                      style={[styles.smallBtn, { borderColor: colors.border, borderWidth: 1, alignSelf: 'flex-start' }]}
                    >
                      <Text style={{ color: colors.primary, fontWeight: '600', fontSize: 13 }}>
                        {annAttachmentName ? `Attached: ${annAttachmentName}` : '+ Attach Optional File'}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => void handleSaveUpdate()}
                      disabled={savingUpdate || !annTitle.trim() || !annBody.trim()}
                      style={[styles.primaryBtn, { backgroundColor: colors.primary, opacity: savingUpdate ? 0.6 : 1 }]}
                    >
                      <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 15 }}>
                        {savingUpdate ? 'Saving...' : editingAnnId ? 'Save Changes' : 'Publish Update'}
                      </Text>
                    </Pressable>
                  </View>
                )}
              </>
            )}

            {announcementsQuery.isLoading ? (
              <ActivityIndicator color={colors.primary} />
            ) : (announcementsQuery.data?.announcements ?? []).length === 0 ? (
              <Text style={{ color: colors.muted, fontSize: 14, textAlign: 'center', paddingVertical: 16 }}>
                No updates posted in this subject yet.
              </Text>
            ) : (
              (announcementsQuery.data?.announcements ?? []).map((ann) => {
                const canEdit = ann.author.id === user?.id || isAdmin;
                return (
                  <View key={ann.id} style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <Text style={{ color: colors.primary, fontWeight: '800', fontSize: 12, flex: 1 }}>
                        {(ann.announcementType ?? 'GENERAL').replace('_', ' ')}
                        {ann.deadlineAt ? ` · Due ${new Date(ann.deadlineAt).toLocaleDateString()}` : ''}
                      </Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                        <Pressable
                          onPress={async () => {
                            await mobileFetch(`/api/v1/announcements/${ann.id}/read`, {
                              method: ann.isRead ? 'DELETE' : 'POST',
                              ...(ann.isRead ? {} : { body: JSON.stringify({}) }),
                            });
                            await Promise.all([
                              queryClient.invalidateQueries({ queryKey: ['mobile-announcements', id] }),
                              queryClient.invalidateQueries({ queryKey: ['mobile-updates'] }),
                            ]);
                          }}
                        >
                          <Text style={{ color: ann.isRead ? colors.success : colors.primary, fontSize: 12, fontWeight: '700' }}>
                            {ann.isRead ? '✓ Read' : 'Mark Read'}
                          </Text>
                        </Pressable>
                        {canEdit && (
                          <>
                            <Pressable
                              onPress={() => {
                                setEditingAnnId(ann.id);
                                setAnnTitle(ann.title);
                                setAnnBody(ann.content);
                                setAnnType(ann.announcementType ?? 'GENERAL');
                                setAnnDeadline(
                                  ann.deadlineAt ? new Date(ann.deadlineAt).toISOString().slice(0, 16) : '',
                                );
                                setAnnAttachmentId(ann.attachment?.id ?? null);
                                setAnnAttachmentName(ann.attachment?.originalName ?? null);
                                setShowUpdateForm(true);
                              }}
                            >
                              <Ionicons name="pencil-outline" size={17} color={colors.muted} />
                            </Pressable>
                            <Pressable
                              onPress={() => {
                                Alert.alert('Delete Update', `Delete "${ann.title}"?`, [
                                  { text: 'Cancel', style: 'cancel' },
                                  {
                                    text: 'Delete',
                                    style: 'destructive',
                                    onPress: () => {
                                      void mobileFetch(`/api/v1/announcements/${ann.id}`, { method: 'DELETE' }).then(async () => {
                                        await Promise.all([
                                          queryClient.invalidateQueries({ queryKey: ['mobile-announcements', id] }),
                                          queryClient.invalidateQueries({ queryKey: ['mobile-updates'] }),
                                        ]);
                                      });
                                    },
                                  },
                                ]);
                              }}
                            >
                              <Ionicons name="trash-outline" size={17} color={colors.danger} />
                            </Pressable>
                          </>
                        )}
                      </View>
                    </View>
                    <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>{ann.title}</Text>
                    <Text style={{ color: colors.text, fontSize: 14 }}>{ann.content}</Text>
                    {ann.attachment && (
                      <MobileAttachmentCard attachment={ann.attachment} communityId={id} />
                    )}
                    <Text style={{ color: colors.muted, fontSize: 12 }}>
                      {ann.author.displayName} · {new Date(ann.publishedAt).toLocaleString()}
                    </Text>

                    {ann.replies.map((rep) => (
                      <View key={rep.id} style={{ backgroundColor: colors.subtle, borderRadius: 10, padding: 10 }}>
                        <Text style={{ color: colors.text, fontWeight: '700', fontSize: 12 }}>{rep.author.displayName}</Text>
                        <Text style={{ color: colors.text, fontSize: 13 }}>{rep.body}</Text>
                      </View>
                    ))}

                    {ann.allowReplies && (
                      <View style={{ flexDirection: 'row', gap: 6, marginTop: 4 }}>
                        <TextInput
                          value={annReplies[ann.id] ?? ''}
                          onChangeText={(txt) => setAnnReplies((p) => ({ ...p, [ann.id]: txt }))}
                          placeholder="Reply..."
                          placeholderTextColor={colors.muted}
                          style={[styles.input, { flex: 1, color: colors.text, borderColor: colors.border }]}
                        />
                        <Pressable
                          onPress={async () => {
                            const body = (annReplies[ann.id] ?? '').trim();
                            if (!body) return;
                            await mobileFetch(`/api/v1/announcements/${ann.id}/replies`, {
                              method: 'POST',
                              body: JSON.stringify({ body }),
                            });
                            setAnnReplies((p) => ({ ...p, [ann.id]: '' }));
                            await Promise.all([
                              queryClient.invalidateQueries({ queryKey: ['mobile-announcements', id] }),
                              queryClient.invalidateQueries({ queryKey: ['mobile-updates'] }),
                            ]);
                          }}
                          style={[styles.smallBtn, { backgroundColor: colors.primary }]}
                        >
                          <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 13 }}>Send</Text>
                        </Pressable>
                      </View>
                    )}
                  </View>
                );
              })
            )}
          </ScrollView>
        </KeyboardAvoidingView>
      )}

      {/* Move Material to Folder Modal */}
      <Modal visible={Boolean(movingResource)} transparent animationType="fade" onRequestClose={() => setMovingResource(null)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'center', padding: 20 }}>
          <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={{ color: colors.text, fontWeight: '800', fontSize: 17 }}>
              Move &ldquo;{movingResource?.title}&rdquo;
            </Text>
            <ScrollView style={{ maxHeight: 280 }} contentContainerStyle={{ gap: 8 }}>
              <Pressable
                onPress={async () => {
                  if (!movingResource) return;
                  await mobileFetch(`/api/v1/resources/${movingResource.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ folderId: null }),
                  });
                  setMovingResource(null);
                  await queryClient.invalidateQueries({ queryKey: ['mobile-resources', id] });
                }}
                style={[styles.smallBtn, { borderColor: colors.border, borderWidth: 1, alignItems: 'flex-start' }]}
              >
                <Text style={{ color: colors.text, fontWeight: '700' }}>Materials Root</Text>
              </Pressable>
              {folders.map((f) => (
                <Pressable
                  key={f.id}
                  onPress={async () => {
                    if (!movingResource) return;
                    await mobileFetch(`/api/v1/resources/${movingResource.id}`, {
                      method: 'PATCH',
                      body: JSON.stringify({ folderId: f.id }),
                    });
                    setMovingResource(null);
                    await queryClient.invalidateQueries({ queryKey: ['mobile-resources', id] });
                  }}
                  style={[styles.smallBtn, { borderColor: colors.border, borderWidth: 1, alignItems: 'flex-start' }]}
                >
                  <Text style={{ color: colors.text, fontWeight: '600' }}>📁 {f.name}</Text>
                </Pressable>
              ))}
            </ScrollView>
            <Pressable onPress={() => setMovingResource(null)} style={{ alignSelf: 'flex-end', padding: 8 }}>
              <Text style={{ color: colors.muted, fontWeight: '700' }}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* File Viewer Modal */}
      <Modal visible={Boolean(viewerResource)} animationType="slide" onRequestClose={() => setViewerResource(null)}>
        <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
          <View style={[styles.tabRow, { backgroundColor: colors.surface, borderBottomColor: colors.border, justifyContent: 'space-between', paddingHorizontal: 14, alignItems: 'center' }]}>
            <Pressable onPress={() => setViewerResource(null)} style={{ paddingVertical: 12 }}>
              <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 15 }}>Close</Text>
            </Pressable>
            <Text numberOfLines={1} style={{ color: colors.text, fontWeight: '700', fontSize: 15, flex: 1, textAlign: 'center', paddingHorizontal: 8 }}>
              {viewerResource?.title}
            </Text>
            {viewerSignedUrl ? (
              <Pressable
                onPress={async () => {
                  if (viewerResource) {
                    const local = await getVerifiedOfflineResource(viewerResource.attachment.id).catch(() => null);
                    if (local) {
                      await openOfflineFileRecord(local);
                      return;
                    }
                  }
                  if (viewerSignedUrl) await Linking.openURL(viewerSignedUrl);
                }}
                style={{ paddingVertical: 10 }}
              >
                <Text style={{ color: colors.primary, fontSize: 14, fontWeight: '700' }}>Open</Text>
              </Pressable>
            ) : (
              <View style={{ width: 40 }} />
            )}
          </View>
          {viewerSignedUrl && <WebView source={{ uri: viewerSignedUrl }} style={{ flex: 1 }} />}
        </SafeAreaView>
      </Modal>

      {/* Subject Info Modal */}
      <Modal visible={showManage} animationType="slide" onRequestClose={() => setShowManage(false)}>
        <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface }}>
            <Text style={{ color: colors.text, fontWeight: '800', fontSize: 20 }}>Subject Info</Text>
            <Pressable onPress={() => setShowManage(false)} style={{ padding: 10 }}>
              <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 15 }}>Done</Text>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }}>
            <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                {subject?.iconUrl ? (
                  <Image
                    source={{ uri: resolveMobileFileUrl(subject.iconUrl) }}
                    style={{ width: 52, height: 52, borderRadius: 14, backgroundColor: colors.subtle }}
                  />
                ) : null}
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.text, fontWeight: '800', fontSize: 18 }}>{subject?.name}</Text>
                  {subject?.description && <Text style={{ color: colors.muted, fontSize: 14 }}>{subject.description}</Text>}
                </View>
              </View>
              {isAdmin && (
                <View style={{ gap: 8 }}>
                  <Pressable
                    onPress={async () => {
                      const picked = await DocumentPicker.getDocumentAsync({
                        type: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
                        copyToCacheDirectory: true,
                      });
                      if (picked.canceled || !picked.assets?.[0]) return;
                      const asset = picked.assets[0];
                      const uploaded = await uploadMobileFile({
                        uri: asset.uri,
                        fileName: asset.name ?? 'subject.jpg',
                        mimeType: asset.mimeType ?? 'image/jpeg',
                        ...(typeof asset.size === 'number' && asset.size > 0 ? { sizeBytes: asset.size } : {}),
                      });
                      await mobileFetch(`/api/v1/communities/${id}`, {
                        method: 'PATCH',
                        body: JSON.stringify({ iconUrl: uploaded.url }),
                      });
                      await queryClient.invalidateQueries({ queryKey: ['mobile-communities'] });
                    }}
                    style={[styles.smallBtn, { borderColor: colors.border, borderWidth: 1, alignSelf: 'flex-start' }]}
                  >
                    <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 13 }}>
                      {subject?.iconUrl ? 'Change Subject Photo' : 'Upload Subject Photo'}
                    </Text>
                  </Pressable>
                  <TextInput
                    value={subjectNameEdit}
                    onChangeText={setSubjectNameEdit}
                    placeholder="Subject name"
                    placeholderTextColor={colors.muted}
                    style={[styles.input, { color: colors.text, borderColor: colors.border }]}
                  />
                  <TextInput
                    value={subjectDescEdit}
                    onChangeText={setSubjectDescEdit}
                    placeholder="Subject description"
                    placeholderTextColor={colors.muted}
                    style={[styles.input, { color: colors.text, borderColor: colors.border }]}
                  />
                  <Pressable
                    onPress={async () => {
                      await mobileFetch(`/api/v1/communities/${id}`, {
                        method: 'PATCH',
                        body: JSON.stringify({
                          name: subjectNameEdit.trim() || subject?.name,
                          description: subjectDescEdit.trim() || null,
                        }),
                      });
                      await queryClient.invalidateQueries({ queryKey: ['mobile-communities'] });
                      setStatusBanner('Subject details updated.');
                    }}
                    style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
                  >
                    <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 14 }}>Save Subject Details</Text>
                  </Pressable>
                </View>
              )}

              {(invitesQuery.data?.primaryInviteCode ?? subject?.inviteCode) && (
                <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <Pressable
                    onPress={() =>
                      void Share.share({
                        message: `Join ${subject?.name ?? 'Subject'} on CampusChat with invite code: ${invitesQuery.data?.primaryInviteCode ?? subject?.inviteCode}`,
                      })
                    }
                    style={[styles.smallBtn, { borderColor: colors.border, borderWidth: 1 }]}
                  >
                    <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 13 }}>Share Invite</Text>
                  </Pressable>
                  {isAdmin && (
                    <Pressable
                      onPress={async () => {
                        await mobileFetch(`/api/v1/communities/${id}/invite-code/rotate`, { method: 'POST', body: JSON.stringify({}) });
                        await queryClient.invalidateQueries({ queryKey: ['mobile-community-invites', id] });
                        await queryClient.invalidateQueries({ queryKey: ['mobile-communities'] });
                      }}
                      style={[styles.smallBtn, { borderColor: colors.border, borderWidth: 1 }]}
                    >
                      <Text style={{ color: colors.text, fontWeight: '600', fontSize: 13 }}>Reset Invite</Text>
                    </Pressable>
                  )}
                </View>
              )}
            </View>

            <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>
                  Members ({(membersQuery.data?.members ?? []).filter((m) => m.status === 'ACTIVE').length || subject?.memberCount || 0})
                </Text>
                {isManager && (
                  <Pressable
                    onPress={() => {
                      setShowManage(false);
                      setMemberSearch('');
                      setShowAddMembers(true);
                    }}
                  >
                    <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 14 }}>+ Add</Text>
                  </Pressable>
                )}
              </View>
              {(membersQuery.data?.members ?? [])
                .filter((m) => m.status === 'ACTIVE')
                .map((m) => (
                  <View key={m.userId} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6, gap: 6 }}>
                    <Text style={{ color: colors.text, fontSize: 14, flex: 1 }}>
                      {m.user.displayName} ({m.role})
                    </Text>
                    {isAdmin && m.userId !== user?.id && m.role !== 'OWNER' && (
                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        <Pressable
                          onPress={async () => {
                            const nextRole = m.role === 'ADMIN' ? 'MEMBER' : 'ADMIN';
                            await mobileFetch(`/api/v1/communities/${id}/members/${m.userId}/role`, {
                              method: 'PATCH',
                              body: JSON.stringify({ role: nextRole }),
                            });
                            await queryClient.invalidateQueries({ queryKey: ['mobile-community-members', id] });
                          }}
                          style={[styles.smallBtn, { borderColor: colors.border, borderWidth: 1 }]}
                        >
                          <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 12 }}>
                            {m.role === 'ADMIN' ? 'Demote' : 'Make Admin'}
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={async () => {
                            await mobileFetch(`/api/v1/communities/${id}/members/${m.userId}/enrollment`, {
                              method: 'PATCH',
                              body: JSON.stringify({ status: 'REMOVED' }),
                            });
                            await queryClient.invalidateQueries({ queryKey: ['mobile-community-members', id] });
                            await queryClient.invalidateQueries({ queryKey: ['mobile-communities'] });
                          }}
                          style={[styles.smallBtn, { borderColor: colors.danger, borderWidth: 1 }]}
                        >
                          <Text style={{ color: colors.danger, fontWeight: '700', fontSize: 12 }}>Remove</Text>
                        </Pressable>
                      </View>
                    )}
                  </View>
                ))}
            </View>

            {subject?.myRole === 'OWNER' ? (
              <Pressable
                onPress={() => {
                  Alert.alert('Delete Subject', `Permanently delete "${subject?.name ?? 'this subject'}" for all members?`, [
                    { text: 'Cancel', style: 'cancel' },
                    {
                      text: 'Delete Subject',
                      style: 'destructive',
                      onPress: () => {
                        void mobileFetch(`/api/v1/communities/${id}`, { method: 'DELETE' }).then(async () => {
                          setShowManage(false);
                          await queryClient.invalidateQueries({ queryKey: ['mobile-communities'] });
                          router.replace('/(tabs)/subjects');
                        });
                      },
                    },
                  ]);
                }}
                style={[styles.primaryBtn, { backgroundColor: colors.danger }]}
              >
                <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 15 }}>Delete Subject</Text>
              </Pressable>
            ) : (
              <Pressable
                onPress={() => {
                  Alert.alert('Leave Subject', `Leave "${subject?.name ?? 'this subject'}"?`, [
                    { text: 'Cancel', style: 'cancel' },
                    {
                      text: 'Leave',
                      style: 'destructive',
                      onPress: () => {
                        void mobileFetch(`/api/v1/communities/${id}/leave`, {
                          method: 'POST',
                          body: JSON.stringify({}),
                        }).then(async () => {
                          setShowManage(false);
                          await queryClient.invalidateQueries({ queryKey: ['mobile-communities'] });
                          router.replace('/(tabs)/subjects');
                        });
                      },
                    },
                  ]);
                }}
                style={[styles.primaryBtn, { backgroundColor: colors.danger }]}
              >
                <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 15 }}>Leave Subject</Text>
              </Pressable>
            )}
          </ScrollView>
        </SafeAreaView>
      </Modal>

      {/* Add Subject Members Modal */}
      <Modal visible={showAddMembers} animationType="slide" onRequestClose={() => setShowAddMembers(false)}>
        <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface }}>
            <Text style={{ color: colors.text, fontWeight: '800', fontSize: 20 }}>Add Subject Members</Text>
            <Pressable onPress={() => setShowAddMembers(false)} style={{ padding: 8 }}>
              <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 15 }}>Done</Text>
            </Pressable>
          </View>
          <View style={{ padding: 16, gap: 12, flex: 1 }}>
            <TextInput
              value={memberSearch}
              onChangeText={setMemberSearch}
              placeholder="Search saved contacts..."
              placeholderTextColor={colors.muted}
              style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.surface }]}
            />
            <ScrollView contentContainerStyle={{ gap: 8 }}>
              {(contactsQuery.data?.contacts ?? [])
                .filter(
                  (c) =>
                    c.isRegistered &&
                    c.contactUser &&
                    !(membersQuery.data?.members ?? []).some(
                      (m) => m.status === 'ACTIVE' && m.userId === c.contactUser!.id,
                    ) &&
                    (!memberSearch.trim() ||
                      c.displayName.toLowerCase().includes(memberSearch.trim().toLowerCase())),
                )
                .map((c) => (
                  <Pressable
                    key={c.id}
                    onPress={async () => {
                      try {
                        await mobileFetch(`/api/v1/communities/${id}/enrollments`, {
                          method: 'POST',
                          body: JSON.stringify({ userIds: [c.contactUser!.id], role: 'MEMBER' }),
                        });
                        setStatusBanner(`${c.displayName} added to ${subject?.name ?? 'subject'}.`);
                        await Promise.all([
                          queryClient.invalidateQueries({ queryKey: ['mobile-community-members', id] }),
                          queryClient.invalidateQueries({ queryKey: ['mobile-communities'] }),
                        ]);
                      } catch (err) {
                        setErrorBanner(err instanceof MobileApiError ? err.message : 'Unable to add member');
                      }
                    }}
                    style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }]}
                  >
                    <View>
                      <Text style={{ color: colors.text, fontWeight: '700', fontSize: 15 }}>{c.displayName}</Text>
                      <Text style={{ color: colors.muted, fontSize: 12 }}>@{c.contactUser!.username}</Text>
                    </View>
                    <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 14 }}>+ Add</Text>
                  </Pressable>
                ))}
            </ScrollView>
          </View>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  tabRow: { flexDirection: 'row', borderBottomWidth: 1 },
  tabBtn: { paddingHorizontal: 12, minHeight: 48, justifyContent: 'center', alignItems: 'center' },
  crumbBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1 },
  card: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 10 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, minHeight: 46, fontSize: 15 },
  primaryBtn: { borderRadius: 12, minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  smallBtn: { borderRadius: 10, paddingHorizontal: 12, minHeight: 38, justifyContent: 'center', alignItems: 'center' },
});
