import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as DocumentPicker from 'expo-document-picker';
import { Ionicons } from '@expo/vector-icons';
import type {
  CommunityDTO,
  KnowledgeCardDTO,
  MessageBookmarkDTO,
  PersonalFolderDTO,
  PersonalNoteDTO,
  RevisionChecklistDTO,
  StudyResourceDTO,
} from '@mca/shared';
import { MobileAttachmentCard } from '../../src/components/MobileAttachmentCard';
import { mobileFetch, MobileApiError, uploadMobileFile } from '../../src/lib/api';
import {
  cacheSentAttachmentLocally,
  clearAllOfflineUserData,
  listOfflineResources,
  openOfflineFileRecord,
  removeOfflineResource,
  subscribeOfflineDb,
  type OfflineResourceRecord,
} from '../../src/lib/offlineDb';
import { useMobileStore } from '../../src/stores/useMobileStore';

interface LibraryPayload {
  knowledgeCards: KnowledgeCardDTO[];
  bookmarkedResources: StudyResourceDTO[];
  recentResources: StudyResourceDTO[];
  personalResources: StudyResourceDTO[];
  folders: PersonalFolderDTO[];
  checklists: RevisionChecklistDTO[];
  bookmarkedMessages: MessageBookmarkDTO[];
  personalNotes: PersonalNoteDTO[];
}

export default function LibraryScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { colors } = useMobileStore();

  const [search, setSearch] = useState('');
  const [activeFolderId, setActiveFolderId] = useState('');
  const [offlineFiles, setOfflineFiles] = useState<OfflineResourceRecord[]>([]);

  const [showFolderForm, setShowFolderForm] = useState(false);
  const [folderName, setFolderName] = useState('');

  const [uploading, setUploading] = useState(false);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const [pendingUpload, setPendingUpload] = useState<{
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
  const [editingResId, setEditingResId] = useState<string | null>(null);
  const [editResTitle, setEditResTitle] = useState('');

  const [showNoteForm, setShowNoteForm] = useState(false);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editBody, setEditBody] = useState('');

  const [checklistTitle, setChecklistTitle] = useState('');
  const [statusError, setStatusError] = useState<string | null>(null);

  const loadOffline = useCallback(async () => {
    const items = await listOfflineResources().catch(() => []);
    setOfflineFiles(items);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadOffline();
    }, [loadOffline]),
  );

  useEffect(() => {
    return subscribeOfflineDb(() => {
      void loadOffline();
    });
  }, [loadOffline]);

  const communitiesQuery = useQuery({
    queryKey: ['mobile-communities'],
    queryFn: () => mobileFetch<{ communities: CommunityDTO[] }>('/api/v1/communities'),
  });

  const libraryQuery = useQuery({
    queryKey: ['mobile-library', search],
    queryFn: () =>
      mobileFetch<LibraryPayload>(
        `/api/v1/library${search.trim() ? `?q=${encodeURIComponent(search.trim())}` : ''}`,
      ),
  });

  const data = libraryQuery.data;
  const folders = data?.folders ?? [];
  const visibleFolders = folders.filter((f) => (activeFolderId ? f.parentId === activeFolderId : !f.parentId));
  const currentFolder = folders.find((f) => f.id === activeFolderId) ?? null;
  const totalCachedKb = Math.round(offlineFiles.reduce((sum, f) => sum + f.sizeBytes, 0) / 1024);

  const personalResources = (data?.personalResources ?? []).filter((r) =>
    activeFolderId ? r.folderId === activeFolderId : true,
  );
  const personalNotes = (data?.personalNotes ?? []).filter((n) =>
    activeFolderId ? n.folderId === activeFolderId : true,
  );
  const checklists = (data?.checklists ?? []).filter((c) =>
    activeFolderId ? c.folderId === activeFolderId : true,
  );

  const firstSubject = (communitiesQuery.data?.communities ?? []).find((c) => Boolean(c.myRole));

  async function refreshLibrary() {
    await queryClient.invalidateQueries({ queryKey: ['mobile-library'] });
  }

  async function startPersonalUpload(target: {
    uri: string;
    fileName: string;
    mimeType: string;
    sizeBytes?: number;
    folderId: string | null;
  }) {
    setStatusError(null);
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    setUploading(true);
    setPendingUpload({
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
          setPendingUpload((prev) => (prev ? { ...prev, progress: pct } : prev));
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
        category: 'NOTES',
      });
      await mobileFetch('/api/v1/resources', {
        method: 'POST',
        body: JSON.stringify({
          title: target.fileName.replace(/\.[^.]+$/, '') || uploaded.originalName,
          category: 'NOTES',
          attachmentId: uploaded.id,
          folderId: target.folderId,
        }),
      });
      setPendingUpload(null);
      await refreshLibrary();
    } catch (err) {
      if (err instanceof MobileApiError && err.code === 'UPLOAD_CANCELLED') {
        setPendingUpload(null);
      } else {
        setPendingUpload((prev) =>
          prev
            ? {
                ...prev,
                status: 'failed',
                error: err instanceof MobileApiError ? err.message : 'Upload failed. Tap Retry.',
                errorCode: err instanceof MobileApiError ? err.code : 'UPLOAD_FAILED',
              }
            : prev,
        );
      }
    } finally {
      uploadAbortRef.current = null;
      setUploading(false);
    }
  }

  async function handleUploadPersonalFile() {
    setStatusError(null);
    const pick = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
    if (pick.canceled || !pick.assets?.[0]) return;
    const asset = pick.assets[0];
    await startPersonalUpload({
      uri: asset.uri,
      fileName: asset.name,
      mimeType: asset.mimeType ?? 'application/octet-stream',
      ...(typeof asset.size === 'number' && asset.size > 0 ? { sizeBytes: asset.size } : {}),
      folderId: activeFolderId || null,
    });
  }

  return (
    <SafeAreaView edges={['bottom']} style={[styles.container, { backgroundColor: colors.background }]}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 14, gap: 14 }}
        refreshControl={
          <RefreshControl
            refreshing={libraryQuery.isRefetching}
            onRefresh={() => {
              void loadOffline();
              void libraryQuery.refetch();
            }}
          />
        }
      >
        {/* Quick Actions: Upload File, New Folder, Create Note, Flashcards */}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Pressable
            disabled={uploading}
            onPress={() => void handleUploadPersonalFile()}
            style={[styles.actionBtn, { backgroundColor: colors.primary }]}
          >
            <Ionicons name="cloud-upload-outline" size={18} color="#FFF" />
            <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 13 }}>
              {uploading ? 'Uploading...' : 'Upload File'}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setShowFolderForm((v) => !v)}
            style={[styles.actionBtn, { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1 }]}
          >
            <Ionicons name="folder-outline" size={18} color={colors.primary} />
            <Text style={{ color: colors.text, fontWeight: '700', fontSize: 13 }}>New Folder</Text>
          </Pressable>
          <Pressable
            onPress={() => setShowNoteForm((v) => !v)}
            style={[styles.actionBtn, { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1 }]}
          >
            <Ionicons name="create-outline" size={18} color={colors.primary} />
            <Text style={{ color: colors.text, fontWeight: '700', fontSize: 13 }}>Create Note</Text>
          </Pressable>
          {firstSubject && (
            <Pressable
              onPress={() => router.push({ pathname: '/subject/[id]', params: { id: firstSubject.id, name: firstSubject.name } })}
              style={[styles.actionBtn, { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1 }]}
            >
              <Ionicons name="sparkles-outline" size={18} color={colors.primary} />
              <Text style={{ color: colors.text, fontWeight: '700', fontSize: 13 }}>Flashcards</Text>
            </Pressable>
          )}
        </View>

        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search files, notes, folders, PDFs..."
          placeholderTextColor={colors.muted}
          style={[styles.input, { color: colors.text, backgroundColor: colors.surface, borderColor: colors.border }]}
        />

        {pendingUpload && (
          <View
            style={[
              styles.card,
              {
                backgroundColor: colors.surface,
                borderColor: pendingUpload.status === 'failed' ? colors.danger : colors.primary,
                gap: 8,
              },
            ]}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={2} style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}>
                  {pendingUpload.fileName}
                </Text>
                <Text
                  style={{
                    color: pendingUpload.status === 'failed' ? colors.danger : colors.muted,
                    fontSize: 12,
                    marginTop: 2,
                  }}
                >
                  {pendingUpload.status === 'uploading'
                    ? `Uploading ${pendingUpload.progress}%...`
                    : pendingUpload.error ?? 'Upload failed'}
                </Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                {pendingUpload.status === 'uploading' ? (
                  <Pressable
                    onPress={() => uploadAbortRef.current?.abort()}
                    style={{
                      borderWidth: 1,
                      borderColor: colors.border,
                      borderRadius: 8,
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                    }}
                  >
                    <Text style={{ color: colors.danger, fontWeight: '700', fontSize: 12 }}>Cancel</Text>
                  </Pressable>
                ) : (
                  <>
                    {pendingUpload.errorCode !== 'UNSUPPORTED_FILE_TYPE' &&
                      pendingUpload.errorCode !== 'FILE_TOO_LARGE' &&
                      pendingUpload.errorCode !== 'EMPTY_FILE' && (
                        <Pressable
                          onPress={() => void startPersonalUpload(pendingUpload)}
                          style={{
                            backgroundColor: colors.primary,
                            borderRadius: 8,
                            paddingHorizontal: 10,
                            paddingVertical: 6,
                          }}
                        >
                          <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 12 }}>Retry</Text>
                        </Pressable>
                      )}
                    <Pressable
                      onPress={() => setPendingUpload(null)}
                      style={{
                        borderWidth: 1,
                        borderColor: colors.border,
                        borderRadius: 8,
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                      }}
                    >
                      <Text style={{ color: colors.muted, fontWeight: '700', fontSize: 12 }}>Dismiss</Text>
                    </Pressable>
                  </>
                )}
              </View>
            </View>
            {pendingUpload.status === 'uploading' && (
              <View style={{ height: 3, borderRadius: 999, backgroundColor: colors.border, overflow: 'hidden' }}>
                <View style={{ height: 3, width: `${pendingUpload.progress}%`, backgroundColor: colors.primary }} />
              </View>
            )}
          </View>
        )}

        {statusError && (
          <View style={{ backgroundColor: colors.danger, borderRadius: 12, padding: 12 }}>
            <Text style={{ color: '#FFF', fontSize: 13, fontWeight: '600' }}>{statusError}</Text>
          </View>
        )}

        {showFolderForm && (
          <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={{ color: colors.text, fontWeight: '700', fontSize: 15 }}>Create Library Folder</Text>
            <TextInput
              value={folderName}
              onChangeText={setFolderName}
              placeholder="Folder name..."
              placeholderTextColor={colors.muted}
              style={[styles.input, { color: colors.text, borderColor: colors.border }]}
            />
            <Pressable
              onPress={async () => {
                if (!folderName.trim()) return;
                setStatusError(null);
                try {
                  await mobileFetch('/api/v1/library/folders', {
                    method: 'POST',
                    body: JSON.stringify({ name: folderName.trim(), parentId: activeFolderId || null }),
                  });
                  setFolderName('');
                  setShowFolderForm(false);
                  await refreshLibrary();
                } catch (err) {
                  setStatusError(err instanceof MobileApiError ? err.message : 'Could not create folder');
                }
              }}
              style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
            >
              <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 14 }}>Create Folder</Text>
            </Pressable>
          </View>
        )}

        {showNoteForm && (
          <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={{ color: colors.text, fontWeight: '700', fontSize: 15 }}>New Personal Note</Text>
            <TextInput
              value={noteTitle}
              onChangeText={setNoteTitle}
              placeholder="Note title..."
              placeholderTextColor={colors.muted}
              style={[styles.input, { color: colors.text, borderColor: colors.border }]}
            />
            <TextInput
              value={noteBody}
              onChangeText={setNoteBody}
              multiline
              placeholder="Write your revision note..."
              placeholderTextColor={colors.muted}
              style={[styles.input, { color: colors.text, borderColor: colors.border, minHeight: 72 }]}
            />
            <Pressable
              onPress={async () => {
                if (!noteTitle.trim() || !noteBody.trim()) return;
                setStatusError(null);
                try {
                  await mobileFetch('/api/v1/notes', {
                    method: 'POST',
                    body: JSON.stringify({ title: noteTitle.trim(), body: noteBody.trim(), folderId: activeFolderId || null }),
                  });
                  setNoteTitle('');
                  setNoteBody('');
                  setShowNoteForm(false);
                  await refreshLibrary();
                } catch (err) {
                  setStatusError(err instanceof MobileApiError ? err.message : 'Could not save note');
                }
              }}
              style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
            >
              <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 14 }}>Save Note</Text>
            </Pressable>
          </View>
        )}

        {/* Folders */}
        {(folders.length > 0 || activeFolderId) && (
          <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Pressable onPress={() => setActiveFolderId('')}>
                <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 15 }}>
                  Folders {currentFolder ? `/ ${currentFolder.name}` : ''}
                </Text>
              </Pressable>
              {currentFolder && (
                <Pressable onPress={() => setActiveFolderId(currentFolder.parentId ?? '')}>
                  <Text style={{ color: colors.primary, fontWeight: '600', fontSize: 13 }}>Up</Text>
                </Pressable>
              )}
            </View>
            {visibleFolders.map((f) => (
              <View key={f.id} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 6 }}>
                <Pressable onPress={() => setActiveFolderId(f.id)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                  <Ionicons name="folder" size={20} color={colors.primary} />
                  <Text style={{ color: colors.text, fontWeight: '600', fontSize: 15 }}>{f.name}</Text>
                </Pressable>
                <Pressable
                  onPress={async () => {
                    await mobileFetch(`/api/v1/library/folders/${f.id}`, { method: 'DELETE' });
                    if (activeFolderId === f.id) setActiveFolderId('');
                    await refreshLibrary();
                  }}
                >
                  <Ionicons name="trash-outline" size={18} color={colors.danger} />
                </Pressable>
              </View>
            ))}
          </View>
        )}

        {/* Personal Uploaded Files */}
        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>
            My Library Files ({personalResources.length})
          </Text>
          {personalResources.length === 0 ? (
            <Text style={{ color: colors.muted, fontSize: 14 }}>
              Upload PDFs or study documents directly into your personal folders.
            </Text>
          ) : (
            personalResources.map((r) => (
              <View key={r.id} style={{ backgroundColor: colors.subtle, borderRadius: 12, padding: 12, gap: 8 }}>
                {editingResId === r.id ? (
                  <View style={{ flexDirection: 'row', gap: 6 }}>
                    <TextInput
                      value={editResTitle}
                      onChangeText={setEditResTitle}
                      style={[styles.input, { flex: 1, color: colors.text, borderColor: colors.border, backgroundColor: colors.surface }]}
                    />
                    <Pressable
                      onPress={async () => {
                        await mobileFetch(`/api/v1/resources/${r.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ title: editResTitle.trim() }),
                        });
                        setEditingResId(null);
                        await refreshLibrary();
                      }}
                      style={{ justifyContent: 'center', paddingHorizontal: 12 }}
                    >
                      <Text style={{ color: colors.primary, fontWeight: '700' }}>Save</Text>
                    </Pressable>
                  </View>
                ) : (
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={{ color: colors.text, fontWeight: '700', fontSize: 15, flex: 1 }}>{r.title}</Text>
                    <View style={{ flexDirection: 'row', gap: 12 }}>
                      <Pressable
                        onPress={() => {
                          setEditingResId(r.id);
                          setEditResTitle(r.title);
                        }}
                      >
                        <Text style={{ color: colors.primary, fontWeight: '600', fontSize: 13 }}>Rename</Text>
                      </Pressable>
                      <Pressable
                        onPress={async () => {
                          await mobileFetch(`/api/v1/resources/${r.id}`, { method: 'DELETE' });
                          await refreshLibrary();
                        }}
                      >
                        <Text style={{ color: colors.danger, fontWeight: '600', fontSize: 13 }}>Delete</Text>
                      </Pressable>
                    </View>
                  </View>
                )}
                <MobileAttachmentCard attachment={r.attachment} title={r.title} category={r.category} />
              </View>
            ))
          )}
        </View>

        {/* Revision Checklists */}
        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>
            Revision Checklists ({checklists.length})
          </Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TextInput
              value={checklistTitle}
              onChangeText={setChecklistTitle}
              placeholder="Add checklist item..."
              placeholderTextColor={colors.muted}
              style={[styles.input, { flex: 1, color: colors.text, borderColor: colors.border }]}
            />
            <Pressable
              onPress={async () => {
                if (!checklistTitle.trim()) return;
                await mobileFetch('/api/v1/library/checklists', {
                  method: 'POST',
                  body: JSON.stringify({ title: checklistTitle.trim(), folderId: activeFolderId || null }),
                });
                setChecklistTitle('');
                await refreshLibrary();
              }}
              style={{ backgroundColor: colors.primary, borderRadius: 12, paddingHorizontal: 14, justifyContent: 'center' }}
            >
              <Text style={{ color: '#FFF', fontWeight: '700' }}>Add</Text>
            </Pressable>
          </View>
          {checklists.map((item) => (
            <View key={item.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 }}>
              <Pressable
                onPress={async () => {
                  await mobileFetch(`/api/v1/library/checklists/${item.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ completed: !item.completed }),
                  });
                  await refreshLibrary();
                }}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}
              >
                <Ionicons
                  name={item.completed ? 'checkbox' : 'square-outline'}
                  size={22}
                  color={item.completed ? colors.primary : colors.muted}
                />
                <Text
                  style={{
                    color: item.completed ? colors.muted : colors.text,
                    fontSize: 15,
                    textDecorationLine: item.completed ? 'line-through' : 'none',
                  }}
                >
                  {item.title}
                </Text>
              </Pressable>
              <Pressable
                onPress={async () => {
                  await mobileFetch(`/api/v1/library/checklists/${item.id}`, { method: 'DELETE' });
                  await refreshLibrary();
                }}
              >
                <Ionicons name="trash-outline" size={18} color={colors.danger} />
              </Pressable>
            </View>
          ))}
        </View>

        {/* Device Downloads (Open + Remove ONLY) */}
        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>
              Downloads ({offlineFiles.length} · {totalCachedKb} KB)
            </Text>
            {offlineFiles.length > 0 && (
              <Pressable
                onPress={async () => {
                  await clearAllOfflineUserData();
                  await loadOffline();
                }}
              >
                <Text style={{ color: colors.danger, fontSize: 13, fontWeight: '700' }}>Remove All</Text>
              </Pressable>
            )}
          </View>

          {offlineFiles.length === 0 ? (
            <Text style={{ color: colors.muted, fontSize: 14 }}>
              Downloaded PDFs and attachments appear here for offline access.
            </Text>
          ) : (
            offlineFiles.map((file) => (
              <View
                key={file.id}
                style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 50, gap: 10 }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.text, fontWeight: '600', fontSize: 15 }}>{file.title}</Text>
                  <Text style={{ color: colors.muted, fontSize: 12 }}>
                    {file.category} · {Math.max(1, Math.round(file.sizeBytes / 1024))} KB
                  </Text>
                </View>
                <Pressable
                  onPress={async () => {
                    setStatusError(null);
                    try {
                      await openOfflineFileRecord(file);
                    } catch (err) {
                      setStatusError(err instanceof Error ? err.message : 'Unable to open file');
                      await loadOffline();
                    }
                  }}
                  style={{ backgroundColor: colors.primary, borderRadius: 10, paddingHorizontal: 14, minHeight: 38, justifyContent: 'center' }}
                >
                  <Text style={{ color: '#FFF', fontSize: 13, fontWeight: '700' }}>Open</Text>
                </Pressable>
                <Pressable
                  onPress={async () => {
                    await removeOfflineResource(file.id);
                    await loadOffline();
                  }}
                  style={{ padding: 8 }}
                >
                  <Text style={{ color: colors.danger, fontSize: 13, fontWeight: '600' }}>Remove</Text>
                </Pressable>
              </View>
            ))
          )}
        </View>

        {/* Bookmarked Subject Resources & Recently Studied */}
        {(data?.bookmarkedResources.length ?? 0) > 0 && (
          <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>
              Bookmarked Materials ({data?.bookmarkedResources.length ?? 0})
            </Text>
            {(data?.bookmarkedResources ?? []).map((r) => (
              <View key={r.id} style={{ gap: 6 }}>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 15 }}>{r.title}</Text>
                <MobileAttachmentCard attachment={r.attachment} title={r.title} communityId={r.communityId} category={r.category} />
              </View>
            ))}
          </View>
        )}

        {/* Personal Notes */}
        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>Personal Notes ({personalNotes.length})</Text>
          {libraryQuery.isLoading ? (
            <ActivityIndicator color={colors.primary} />
          ) : (
            personalNotes.map((n) => (
              <View key={n.id} style={{ backgroundColor: colors.subtle, borderRadius: 12, padding: 12, gap: 6 }}>
                {editingId === n.id ? (
                  <>
                    <TextInput
                      value={editTitle}
                      onChangeText={setEditTitle}
                      style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.surface }]}
                    />
                    <TextInput
                      value={editBody}
                      onChangeText={setEditBody}
                      multiline
                      style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.surface, minHeight: 60 }]}
                    />
                    <View style={{ flexDirection: 'row', gap: 12 }}>
                      <Pressable onPress={() => setEditingId(null)} style={{ paddingVertical: 6 }}>
                        <Text style={{ color: colors.muted, fontWeight: '600', fontSize: 14 }}>Cancel</Text>
                      </Pressable>
                      <Pressable
                        onPress={async () => {
                          await mobileFetch(`/api/v1/notes/${n.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ title: editTitle.trim(), body: editBody.trim() }),
                          });
                          setEditingId(null);
                          await refreshLibrary();
                        }}
                        style={{ paddingVertical: 6 }}
                      >
                        <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 14 }}>Save Changes</Text>
                      </Pressable>
                    </View>
                  </>
                ) : (
                  <>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Text style={{ color: colors.text, fontWeight: '700', fontSize: 15, flex: 1 }}>{n.title}</Text>
                      <View style={{ flexDirection: 'row', gap: 12 }}>
                        <Pressable
                          onPress={() => {
                            setEditingId(n.id);
                            setEditTitle(n.title);
                            setEditBody(n.body);
                          }}
                        >
                          <Text style={{ color: colors.primary, fontWeight: '600', fontSize: 13 }}>Edit</Text>
                        </Pressable>
                        <Pressable
                          onPress={async () => {
                            await mobileFetch(`/api/v1/notes/${n.id}`, { method: 'DELETE' });
                            await refreshLibrary();
                          }}
                        >
                          <Text style={{ color: colors.danger, fontWeight: '600', fontSize: 13 }}>Delete</Text>
                        </Pressable>
                      </View>
                    </View>
                    <Text style={{ color: colors.muted, fontSize: 14 }}>{n.body}</Text>
                  </>
                )}
              </View>
            ))
          )}
        </View>

        {/* Knowledge Cards */}
        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>
            Saved Explanations ({data?.knowledgeCards.length ?? 0})
          </Text>
          {(data?.knowledgeCards ?? []).map((card) => (
            <View key={card.id} style={{ backgroundColor: colors.subtle, borderRadius: 12, padding: 12, gap: 4 }}>
              <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '700' }}>
                {card.scope} · {card.topic}
              </Text>
              <Text style={{ color: colors.text, fontWeight: '700', fontSize: 15 }}>{card.title}</Text>
              <Text style={{ color: colors.text, fontSize: 14 }}>{card.explanation}</Text>
            </View>
          ))}
        </View>

        {/* Bookmarked Chats */}
        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>
            Bookmarked Chats ({data?.bookmarkedMessages.length ?? 0})
          </Text>
          {(data?.bookmarkedMessages ?? []).map((bm) => (
            <View key={bm.id} style={{ backgroundColor: colors.subtle, borderRadius: 12, padding: 12, gap: 4 }}>
              <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '700' }}>
                {bm.message.sender.displayName} · {new Date(bm.message.createdAt).toLocaleDateString()}
              </Text>
              <Text style={{ color: colors.text, fontSize: 14 }}>{bm.message.body}</Text>
            </View>
          ))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  card: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 10 },
  actionBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 12, minHeight: 44, paddingHorizontal: 14 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, minHeight: 48, fontSize: 16 },
  primaryBtn: { borderRadius: 12, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
});
