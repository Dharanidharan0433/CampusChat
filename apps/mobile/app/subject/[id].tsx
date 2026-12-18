import { useState } from 'react';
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
  AcademicQuestionDTO,
  AnnouncementCategory,
  CommunityDTO,
  CommunityInviteDTO,
  CommunityRole,
  ContactDTO,
  FlashcardDTO,
  FlashcardRating,
  PublicUserDTO,
  StudyResourceDTO,
  SubjectAnnouncementDTO,
  SubjectUnitDTO,
} from '@mca/shared';
import { MobileAttachmentCard } from '../../src/components/MobileAttachmentCard';
import { mobileFetch, MobileApiError, resolveMobileFileUrl, uploadMobileFile } from '../../src/lib/api';
import { getVerifiedOfflineResource, openOfflineFileRecord } from '../../src/lib/offlineDb';
import { useMobileStore } from '../../src/stores/useMobileStore';

type SubjectTab = 'chat' | 'resources' | 'updates' | 'doubts' | 'revision';

interface RevisionPayload {
  units: SubjectUnitDTO[];
  progressSummary: { completedUnits: number; totalUnits: number; percentComplete: number };
  flashcards: FlashcardDTO[];
}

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
  { id: 'CLASS_REMINDER', label: 'Reminder' },
];

export default function SubjectWorkspaceScreen() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { colors, user } = useMobileStore();

  const [tab, setTab] = useState<SubjectTab>('chat');
  const [showLegacyChannels, setShowLegacyChannels] = useState(false);
  const [viewerResource, setViewerResource] = useState<StudyResourceDTO | null>(null);
  const [viewerSignedUrl, setViewerSignedUrl] = useState<string | null>(null);
  const [viewerPage, setViewerPage] = useState(1);

  const [editingResId, setEditingResId] = useState<string | null>(null);
  const [editResTitle, setEditResTitle] = useState('');

  const [doubtTitle, setDoubtTitle] = useState('');
  const [doubtTopic, setDoubtTopic] = useState('');
  const [doubtBody, setDoubtBody] = useState('');
  const [doubtResourceId, setDoubtResourceId] = useState<string | null>(null);
  const [doubtPage, setDoubtPage] = useState<string>('');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});

  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annType, setAnnType] = useState<AnnouncementCategory>('GENERAL');
  const [annDeadline, setAnnDeadline] = useState('');
  const [annReplies, setAnnReplies] = useState<Record<string, string>>({});

  const [flippedCards, setFlippedCards] = useState<Record<string, boolean>>({});
  const [fcFront, setFcFront] = useState('');
  const [fcBack, setFcBack] = useState('');

  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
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
      mobileFetch<{ resources: StudyResourceDTO[] }>(
        `/api/v1/resources?communityId=${encodeURIComponent(id)}`,
      ),
    enabled: Boolean(id) && (tab === 'resources' || tab === 'doubts'),
  });

  const doubtsQuery = useQuery({
    queryKey: ['mobile-doubts', id],
    queryFn: () =>
      mobileFetch<{ questions: AcademicQuestionDTO[] }>(
        `/api/v1/doubts?communityId=${encodeURIComponent(id)}`,
      ),
    enabled: Boolean(id) && tab === 'doubts',
  });

  const revisionQuery = useQuery({
    queryKey: ['mobile-revision', id],
    queryFn: () => mobileFetch<RevisionPayload>(`/api/v1/communities/${id}/revision`),
    enabled: Boolean(id) && tab === 'revision',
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

  async function saveReadingProgress(resId: string, page: number) {
    try {
      await mobileFetch(`/api/v1/resources/${resId}/progress`, {
        method: 'PUT',
        body: JSON.stringify({ lastPage: page }),
      });
      await queryClient.invalidateQueries({ queryKey: ['mobile-resources', id] });
    } catch {
      // Non-fatal
    }
  }

  async function openReader(res: StudyResourceDTO) {
    setErrorBanner(null);
    setViewerPage(res.lastPage ?? 1);
    setViewerResource(res);
    void saveReadingProgress(res.id, res.lastPage ?? 1);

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

  async function handleUploadResource() {
    setErrorBanner(null);
    try {
      const pick = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
      if (pick.canceled || !pick.assets?.[0]) return;
      const asset = pick.assets[0];
      setUploadProgress(5);
      const uploaded = await uploadMobileFile({
        uri: asset.uri,
        fileName: asset.name,
        mimeType: asset.mimeType ?? 'application/pdf',
        sizeBytes: asset.size ?? 1024,
        onProgress: setUploadProgress,
      });
      await mobileFetch('/api/v1/resources', {
        method: 'POST',
        body: JSON.stringify({
          title: asset.name.replace(/\.[^.]+$/, ''),
          category: 'NOTES',
          communityId: id,
          attachmentId: uploaded.id,
        }),
      });
      setStatusBanner(`Uploaded "${asset.name}".`);
      await queryClient.invalidateQueries({ queryKey: ['mobile-resources', id] });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploadProgress(null);
    }
  }

  async function handleAskDoubt() {
    if (!doubtTitle.trim() || !doubtBody.trim()) return;
    setErrorBanner(null);
    try {
      await mobileFetch('/api/v1/doubts', {
        method: 'POST',
        body: JSON.stringify({
          communityId: id,
          topic: doubtTopic.trim() || 'General',
          title: doubtTitle.trim(),
          body: doubtBody.trim(),
          resourceId: doubtResourceId,
          pdfPage: doubtPage ? Number(doubtPage) : null,
        }),
      });
      setDoubtTitle('');
      setDoubtTopic('');
      setDoubtBody('');
      setDoubtResourceId(null);
      setDoubtPage('');
      await queryClient.invalidateQueries({ queryKey: ['mobile-doubts', id] });
    } catch (err) {
      setErrorBanner(err instanceof MobileApiError ? err.message : 'Could not post doubt');
    }
  }

  async function handleRateFlashcard(fcId: string, rating: FlashcardRating) {
    try {
      await mobileFetch(`/api/v1/communities/${id}/flashcards/${fcId}/rate`, {
        method: 'POST',
        body: JSON.stringify({ rating }),
      });
      await queryClient.invalidateQueries({ queryKey: ['mobile-revision', id] });
    } catch (err) {
      setErrorBanner(err instanceof MobileApiError ? err.message : 'Could not save review rating');
    }
  }

  const channels = subject?.channels ?? [];
  const primaryChannel = channels.find((c) => c.title === 'general') ?? channels[0] ?? null;
  const legacyChannels = primaryChannel ? channels.filter((c) => c.id !== primaryChannel.id) : [];

  return (
    <SafeAreaView edges={['bottom']} style={[styles.container, { backgroundColor: colors.background }]}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <Stack.Screen
          options={{
            headerShown: true,
            title: subject?.name ?? name ?? 'Subject',
            headerRight: () => (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                {isManager && (
                  <Pressable
                    onPress={() => {
                      setMemberSearch('');
                      setShowAddMembers(true);
                    }}
                    accessibilityLabel="Add Members"
                    style={{ paddingHorizontal: 6, paddingVertical: 6 }}
                  >
                    <Ionicons name="person-add-outline" size={21} color={colors.primary} />
                  </Pressable>
                )}
                {subject?.inviteCode && (
                  <Pressable
                    onPress={() => void Share.share({ message: `Join ${subject.name} on CampusChat with code: ${subject.inviteCode}` })}
                    accessibilityLabel="Invite Link"
                    style={{ paddingHorizontal: 6, paddingVertical: 6 }}
                  >
                    <Ionicons name="share-outline" size={21} color={colors.text} />
                  </Pressable>
                )}
                <Pressable
                  onPress={() => setTab(tab === 'revision' ? 'chat' : 'revision')}
                  accessibilityLabel="Study Flashcards"
                  style={{ paddingHorizontal: 6, paddingVertical: 6 }}
                >
                  <Ionicons
                    name="layers-outline"
                    size={21}
                    color={tab === 'revision' ? colors.primary : colors.text}
                  />
                </Pressable>
                <Pressable
                  onPress={() => {
                    setSubjectNameEdit(subject?.name ?? '');
                    setSubjectDescEdit(subject?.description ?? '');
                    setShowManage(true);
                  }}
                  style={{ paddingHorizontal: 6, paddingVertical: 6 }}
                  accessibilityLabel="Subject Info"
                >
                  <Ionicons name="information-circle-outline" size={23} color={colors.text} />
                </Pressable>
              </View>
            ),
          }}
        />

        {/* 4 Primary Subject Tabs */}
        <View style={[styles.tabRow, { backgroundColor: colors.surface, borderBottomColor: colors.border }]}>
          {(
            [
              { id: 'chat', label: 'Chat' },
              { id: 'resources', label: 'Materials' },
              { id: 'updates', label: 'Updates' },
              { id: 'doubts', label: 'Doubts' },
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

        <ScrollView contentContainerStyle={{ padding: 14, gap: 12 }}>
          {tab === 'chat' && (
            <>
              {primaryChannel ? (
                <Pressable
                  onPress={() =>
                    router.push({
                      pathname: '/chat/[id]',
                      params: { id: primaryChannel.id, title: subject?.name ?? `#${primaryChannel.title ?? 'general'}`, communityId: subject?.id },
                    })
                  }
                  style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}
                >
                  <Text style={{ color: colors.text, fontWeight: '800', fontSize: 17 }}>
                    Open Subject Chat
                  </Text>
                  <Text style={{ color: colors.muted, fontSize: 14 }}>
                    {primaryChannel.description || 'Message classmates, ask quick questions, and share study files.'}
                  </Text>
                </Pressable>
              ) : null}

              {legacyChannels.length > 0 && (
                <>
                  <Pressable
                    onPress={() => setShowLegacyChannels((v) => !v)}
                    style={{ paddingVertical: 6 }}
                  >
                    <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 14 }}>
                      {showLegacyChannels ? 'Hide additional channels' : `Show ${legacyChannels.length} more channel(s)`}
                    </Text>
                  </Pressable>
                  {showLegacyChannels &&
                    legacyChannels.map((ch) => (
                      <Pressable
                        key={ch.id}
                        onPress={() =>
                          router.push({
                            pathname: '/chat/[id]',
                            params: { id: ch.id, title: `#${ch.title ?? 'channel'}`, communityId: subject?.id },
                          })
                        }
                        style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}
                      >
                        <Text style={{ color: colors.text, fontWeight: '700', fontSize: 15 }}>#{ch.title}</Text>
                        <Text style={{ color: colors.muted, fontSize: 13 }}>
                          {ch.description || (ch.isAnnouncementOnly ? 'Moderator notices' : 'Discussion channel')}
                        </Text>
                      </Pressable>
                    ))}
                </>
              )}
            </>
          )}

          {tab === 'updates' && (
            <>
              {isManager && (
                <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>Post Subject Update</Text>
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
                      if (!annTitle.trim() || !annBody.trim()) return;
                      setErrorBanner(null);
                      try {
                        let isoDeadline: string | null = null;
                        if (annDeadline.trim()) {
                          const d = new Date(annDeadline.trim().replace(' ', 'T'));
                          if (!Number.isNaN(d.getTime())) isoDeadline = d.toISOString();
                        }
                        await mobileFetch(`/api/v1/announcements/subjects/${id}`, {
                          method: 'POST',
                          body: JSON.stringify({
                            title: annTitle.trim(),
                            content: annBody.trim(),
                            announcementType: annType,
                            deadlineAt: isoDeadline,
                            addToCalendar: Boolean(isoDeadline),
                            allowReplies: true,
                          }),
                        });
                        setAnnTitle('');
                        setAnnBody('');
                        setAnnDeadline('');
                        await queryClient.invalidateQueries({ queryKey: ['mobile-announcements', id] });
                      } catch (err) {
                        setErrorBanner(err instanceof MobileApiError ? err.message : 'Failed to publish update');
                      }
                    }}
                    style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
                  >
                    <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 15 }}>Post Update</Text>
                  </Pressable>
                </View>
              )}

              {announcementsQuery.isLoading ? (
                <ActivityIndicator color={colors.primary} />
              ) : (announcementsQuery.data?.announcements ?? []).length === 0 ? (
                <Text style={{ color: colors.muted, fontSize: 14, textAlign: 'center', paddingVertical: 16 }}>
                  No updates posted in this subject yet.
                </Text>
              ) : (
                (announcementsQuery.data?.announcements ?? []).map((ann) => (
                  <View key={ann.id} style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Text style={{ color: colors.primary, fontWeight: '800', fontSize: 12 }}>
                        {(ann.announcementType ?? 'GENERAL').replace('_', ' ')}
                        {ann.deadlineAt ? ` · Due ${new Date(ann.deadlineAt).toLocaleDateString()}` : ''}
                      </Text>
                      <Pressable
                        onPress={async () => {
                          await mobileFetch(`/api/v1/announcements/${ann.id}/read`, { method: 'POST' });
                          await queryClient.invalidateQueries({ queryKey: ['mobile-announcements', id] });
                        }}
                      >
                        <Text style={{ color: ann.isRead ? colors.success : colors.primary, fontSize: 12, fontWeight: '700' }}>
                          {ann.isRead ? 'Acknowledged' : 'Mark Read'}
                        </Text>
                      </Pressable>
                    </View>
                    <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>{ann.title}</Text>
                    <Text style={{ color: colors.text, fontSize: 14 }}>{ann.content}</Text>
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
                            await queryClient.invalidateQueries({ queryKey: ['mobile-announcements', id] });
                          }}
                          style={[styles.smallBtn, { backgroundColor: colors.primary }]}
                        >
                          <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 13 }}>Send</Text>
                        </Pressable>
                      </View>
                    )}
                  </View>
                ))
              )}
            </>
          )}

          {tab === 'resources' && (
            <>
              <Pressable
                onPress={() => void handleUploadResource()}
                disabled={uploadProgress !== null}
                style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
              >
                <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 15 }}>
                  {uploadProgress !== null ? `Uploading ${uploadProgress}%...` : '+ Upload Study Material'}
                </Text>
              </Pressable>

              {(resourcesQuery.data?.resources ?? []).map((res) => (
                <View key={res.id} style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '700' }}>
                    {res.category} · v{res.versionNumber}
                    {res.lastPage && res.lastPage > 1 ? ` · Resume p.${res.lastPage}` : ''}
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

                  {/* Strictly enforced single-action attachment lifecycle */}
                  <MobileAttachmentCard
                    attachment={res.attachment}
                    title={res.title}
                    communityId={id}
                    category={res.category}
                    onOpenRecord={() => void openReader(res)}
                  />

                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 2, flexWrap: 'wrap' }}>
                    <Pressable
                      onPress={async () => {
                        await mobileFetch(`/api/v1/resources/${res.id}/feedback`, {
                          method: 'POST',
                          body: JSON.stringify({ isHelpful: true }),
                        });
                        await queryClient.invalidateQueries({ queryKey: ['mobile-resources', id] });
                      }}
                      style={[styles.smallBtn, { borderColor: colors.border, borderWidth: 1 }]}
                    >
                      <Text style={{ color: colors.text, fontWeight: '600', fontSize: 13 }}>
                        Helpful ({res.helpfulCount})
                      </Text>
                    </Pressable>

                    <Pressable
                      onPress={async () => {
                        await mobileFetch(`/api/v1/resources/${res.id}/bookmark`, {
                          method: res.isBookmarked ? 'DELETE' : 'POST',
                          ...(res.isBookmarked ? {} : { body: JSON.stringify({}) }),
                        });
                        await queryClient.invalidateQueries({ queryKey: ['mobile-resources', id] });
                      }}
                      style={[styles.smallBtn, { borderColor: colors.border, borderWidth: 1 }]}
                    >
                      <Text style={{ color: colors.primary, fontWeight: '600', fontSize: 13 }}>
                        {res.isBookmarked ? 'Bookmarked' : 'Bookmark'}
                      </Text>
                    </Pressable>

                    {(res.uploader.id === user?.id || isManager) && (
                      <Pressable
                        onPress={() => {
                          setEditingResId(res.id);
                          setEditResTitle(res.title);
                        }}
                        style={[styles.smallBtn, { borderColor: colors.border, borderWidth: 1 }]}
                      >
                        <Text style={{ color: colors.text, fontWeight: '600', fontSize: 13 }}>Rename</Text>
                      </Pressable>
                    )}
                  </View>
                </View>
              ))}
            </>
          )}

          {tab === 'doubts' && (
            <>
              <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>Ask a Doubt</Text>
                <TextInput
                  value={doubtTitle}
                  onChangeText={setDoubtTitle}
                  placeholder="Question title..."
                  placeholderTextColor={colors.muted}
                  style={[styles.input, { color: colors.text, borderColor: colors.border }]}
                />
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TextInput
                    value={doubtTopic}
                    onChangeText={setDoubtTopic}
                    placeholder="Topic"
                    placeholderTextColor={colors.muted}
                    style={[styles.input, { flex: 1, color: colors.text, borderColor: colors.border }]}
                  />
                  <TextInput
                    value={doubtPage}
                    onChangeText={setDoubtPage}
                    keyboardType="numeric"
                    placeholder="Page #"
                    placeholderTextColor={colors.muted}
                    style={[styles.input, { width: 90, color: colors.text, borderColor: colors.border }]}
                  />
                </View>
                <TextInput
                  value={doubtBody}
                  onChangeText={setDoubtBody}
                  multiline
                  placeholder="Explain your question..."
                  placeholderTextColor={colors.muted}
                  style={[styles.input, { color: colors.text, borderColor: colors.border, minHeight: 72 }]}
                />
                <Pressable onPress={() => void handleAskDoubt()} style={[styles.primaryBtn, { backgroundColor: colors.primary }]}>
                  <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 15 }}>Post Doubt</Text>
                </Pressable>
              </View>

              {(doubtsQuery.data?.questions ?? []).map((q) => (
                <View key={q.id} style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text style={{ color: q.status === 'RESOLVED' ? colors.success : colors.warning, fontWeight: '700', fontSize: 13 }}>
                      {q.status} · {q.topic} {q.pdfPage ? `· p.${q.pdfPage}` : ''}
                    </Text>
                    <Pressable
                      onPress={async () => {
                        await mobileFetch(`/api/v1/doubts/${q.id}/vote`, { method: 'POST' });
                        await queryClient.invalidateQueries({ queryKey: ['mobile-doubts', id] });
                      }}
                    >
                      <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 14 }}>▲ {q.votesCount}</Text>
                    </Pressable>
                  </View>
                  <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>{q.title}</Text>
                  <Text style={{ color: colors.muted, fontSize: 14 }}>{q.body}</Text>

                  {q.answers.map((ans) => (
                    <View key={ans.id} style={{ backgroundColor: colors.subtle, borderRadius: 10, padding: 10, gap: 4 }}>
                      <Text style={{ color: colors.text, fontWeight: '700', fontSize: 13 }}>
                        {ans.author.displayName} {ans.isFacultyReviewed ? '· ★ Reviewed' : ''}
                      </Text>
                      <Text style={{ color: colors.text, fontSize: 14 }}>{ans.body}</Text>
                      <View style={{ flexDirection: 'row', gap: 14, marginTop: 2 }}>
                        {q.author.id === user?.id && !q.acceptedAnswerId && (
                          <Pressable
                            onPress={async () => {
                              await mobileFetch(`/api/v1/doubts/${q.id}/accept/${ans.id}`, { method: 'POST' });
                              await queryClient.invalidateQueries({ queryKey: ['mobile-doubts', id] });
                            }}
                          >
                            <Text style={{ color: colors.success, fontSize: 13, fontWeight: '700' }}>Accept</Text>
                          </Pressable>
                        )}
                        <Pressable
                          onPress={async () => {
                            await mobileFetch(`/api/v1/doubts/answers/${ans.id}/to-knowledge`, { method: 'POST' });
                            setStatusBanner('Saved explanation to Personal Library.');
                          }}
                        >
                          <Text style={{ color: colors.primary, fontSize: 13, fontWeight: '700' }}>Save to Library</Text>
                        </Pressable>
                      </View>
                    </View>
                  ))}

                  <View style={{ flexDirection: 'row', gap: 6, marginTop: 4 }}>
                    <TextInput
                      value={replyDrafts[q.id] ?? ''}
                      onChangeText={(txt) => setReplyDrafts((p) => ({ ...p, [q.id]: txt }))}
                      placeholder="Write an answer..."
                      placeholderTextColor={colors.muted}
                      style={[styles.input, { flex: 1, color: colors.text, borderColor: colors.border }]}
                    />
                    <Pressable
                      onPress={async () => {
                        const body = (replyDrafts[q.id] ?? '').trim();
                        if (!body) return;
                        await mobileFetch(`/api/v1/doubts/${q.id}/answers`, {
                          method: 'POST',
                          body: JSON.stringify({ body }),
                        });
                        setReplyDrafts((p) => ({ ...p, [q.id]: '' }));
                        await queryClient.invalidateQueries({ queryKey: ['mobile-doubts', id] });
                      }}
                      style={[styles.smallBtn, { backgroundColor: colors.primary }]}
                    >
                      <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 13 }}>Reply</Text>
                    </Pressable>
                  </View>
                </View>
              ))}
            </>
          )}

          {tab === 'revision' && revisionQuery.data && (
            <>
              <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>
                  Study Progress: {revisionQuery.data.progressSummary.percentComplete}%
                </Text>
                {revisionQuery.data.units.map((u) => (
                  <Pressable
                    key={u.id}
                    onPress={async () => {
                      await mobileFetch(`/api/v1/communities/${id}/units/${u.id}/revision`, {
                        method: 'PUT',
                        body: JSON.stringify({ completed: !u.completed }),
                      });
                      await queryClient.invalidateQueries({ queryKey: ['mobile-revision', id] });
                    }}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 46 }}
                  >
                    <Ionicons
                      name={u.completed ? 'checkbox' : 'square-outline'}
                      size={24}
                      color={u.completed ? colors.primary : colors.muted}
                    />
                    <Text style={{ color: colors.text, fontSize: 15, flex: 1 }}>{u.title}</Text>
                  </Pressable>
                ))}
              </View>

              <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>Flashcards</Text>
                <TextInput
                  value={fcFront}
                  onChangeText={setFcFront}
                  placeholder="Question / Term"
                  placeholderTextColor={colors.muted}
                  style={[styles.input, { color: colors.text, borderColor: colors.border }]}
                />
                <TextInput
                  value={fcBack}
                  onChangeText={setFcBack}
                  placeholder="Answer / Formula"
                  placeholderTextColor={colors.muted}
                  style={[styles.input, { color: colors.text, borderColor: colors.border }]}
                />
                <Pressable
                  onPress={async () => {
                    if (!fcFront.trim() || !fcBack.trim()) return;
                    await mobileFetch(`/api/v1/communities/${id}/flashcards`, {
                      method: 'POST',
                      body: JSON.stringify({ front: fcFront.trim(), back: fcBack.trim() }),
                    });
                    setFcFront('');
                    setFcBack('');
                    await queryClient.invalidateQueries({ queryKey: ['mobile-revision', id] });
                  }}
                  style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
                >
                  <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 15 }}>Add Flashcard</Text>
                </Pressable>

                {revisionQuery.data.flashcards.map((fc) => {
                  const flipped = Boolean(flippedCards[fc.id]);
                  return (
                    <View key={fc.id} style={{ backgroundColor: colors.subtle, borderRadius: 12, padding: 12, gap: 8 }}>
                      <Pressable onPress={() => setFlippedCards((p) => ({ ...p, [fc.id]: !p[fc.id] }))}>
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                          <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '700' }}>
                            {flipped ? 'ANSWER (TAP TO FLIP)' : 'QUESTION (TAP TO REVEAL)'}
                          </Text>
                          {fc.myRating && (
                            <Text style={{ color: colors.muted, fontSize: 12, fontWeight: '600' }}>
                              Rated: {fc.myRating}
                            </Text>
                          )}
                        </View>
                        <Text style={{ color: colors.text, fontSize: 15, marginTop: 4 }}>
                          {flipped ? fc.back : fc.front}
                        </Text>
                      </Pressable>

                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        {(['REPEAT', 'HARD', 'OKAY', 'EASY'] as const).map((r) => (
                          <Pressable
                            key={r}
                            onPress={() => void handleRateFlashcard(fc.id, r)}
                            style={{
                              flex: 1,
                              minHeight: 38,
                              borderRadius: 8,
                              borderWidth: 1,
                              borderColor: fc.myRating === r ? colors.primary : colors.border,
                              backgroundColor: fc.myRating === r ? colors.primarySoft : colors.surface,
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}
                          >
                            <Text style={{ color: fc.myRating === r ? colors.primary : colors.text, fontSize: 12, fontWeight: '700' }}>
                              {r[0] + r.slice(1).toLowerCase()}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    </View>
                  );
                })}
              </View>
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Signed-URL / Local File Viewer Modal */}
      <Modal visible={Boolean(viewerResource)} animationType="slide" onRequestClose={() => setViewerResource(null)}>
        <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
          <View style={[styles.tabRow, { backgroundColor: colors.surface, borderBottomColor: colors.border, justifyContent: 'space-between', paddingHorizontal: 12, alignItems: 'center' }]}>
            <Pressable onPress={() => setViewerResource(null)} style={{ paddingVertical: 12 }}>
              <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 15 }}>Close</Text>
            </Pressable>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Pressable
                onPress={() => {
                  const next = Math.max(1, viewerPage - 1);
                  setViewerPage(next);
                  if (viewerResource) void saveReadingProgress(viewerResource.id, next);
                }}
              >
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}>Prev</Text>
              </Pressable>
              <Text style={{ color: colors.text, fontSize: 14, fontWeight: '700' }}>Page {viewerPage}</Text>
              <Pressable
                onPress={() => {
                  const next = viewerPage + 1;
                  setViewerPage(next);
                  if (viewerResource) void saveReadingProgress(viewerResource.id, next);
                }}
              >
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}>Next</Text>
              </Pressable>
            </View>
            <Pressable
              onPress={() => {
                if (!viewerResource) return;
                setDoubtResourceId(viewerResource.id);
                setDoubtPage(String(viewerPage));
                setViewerResource(null);
                setTab('doubts');
              }}
              style={[styles.smallBtn, { backgroundColor: colors.warning }]}
            >
              <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 13 }}>Ask Doubt</Text>
            </Pressable>
          </View>

          {viewerSignedUrl && (
            <View style={{ paddingHorizontal: 12, paddingVertical: 8, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.border, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ color: colors.muted, fontSize: 12, flex: 1 }}>Tap Open Externally if inline PDF preview does not load.</Text>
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
                style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, backgroundColor: colors.primary }}
              >
                <Text style={{ color: '#FFF', fontSize: 12, fontWeight: '700' }}>Open Externally</Text>
              </Pressable>
            </View>
          )}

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
              {(subject?.myRole === 'OWNER' || subject?.myRole === 'ADMIN') && (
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
                        sizeBytes: asset.size ?? 1024,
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
              <Text style={{ color: colors.muted, fontSize: 14 }}>
                Invite Code: <Text style={{ color: colors.primary, fontWeight: '800' }}>{invitesQuery.data?.primaryInviteCode ?? subject?.inviteCode ?? '—'}</Text>
              </Text>
              {(subject?.myRole === 'OWNER' || subject?.myRole === 'ADMIN') && (
                <Pressable
                  onPress={async () => {
                    await mobileFetch(`/api/v1/communities/${id}/invite-code/rotate`, { method: 'POST', body: JSON.stringify({}) });
                    await queryClient.invalidateQueries({ queryKey: ['mobile-community-invites', id] });
                    await queryClient.invalidateQueries({ queryKey: ['mobile-communities'] });
                  }}
                  style={[styles.smallBtn, { borderColor: colors.border, borderWidth: 1, alignSelf: 'flex-start' }]}
                >
                  <Text style={{ color: colors.text, fontWeight: '600', fontSize: 13 }}>Reset Invite Code</Text>
                </Pressable>
              )}
            </View>

            {isManager && (membersQuery.data?.members ?? []).some((m) => m.status === 'PENDING') && (
              <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>Pending Join Requests</Text>
                {(membersQuery.data?.members ?? [])
                  .filter((m) => m.status === 'PENDING')
                  .map((m) => (
                    <View key={m.userId} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6 }}>
                      <Text style={{ color: colors.text, fontSize: 15, flex: 1 }}>
                        {m.user.displayName} (@{m.user.username})
                      </Text>
                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        <Pressable
                          onPress={async () => {
                            await mobileFetch(`/api/v1/communities/${id}/members/${m.userId}/enrollment`, {
                              method: 'PATCH',
                              body: JSON.stringify({ status: 'ACTIVE' }),
                            });
                            await queryClient.invalidateQueries({ queryKey: ['mobile-community-members', id] });
                          }}
                          style={[styles.smallBtn, { backgroundColor: colors.primary }]}
                        >
                          <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 13 }}>Approve</Text>
                        </Pressable>
                        <Pressable
                          onPress={async () => {
                            await mobileFetch(`/api/v1/communities/${id}/members/${m.userId}/enrollment`, {
                              method: 'PATCH',
                              body: JSON.stringify({ status: 'REMOVED' }),
                            });
                            await queryClient.invalidateQueries({ queryKey: ['mobile-community-members', id] });
                          }}
                          style={[styles.smallBtn, { borderColor: colors.danger, borderWidth: 1 }]}
                        >
                          <Text style={{ color: colors.danger, fontWeight: '700', fontSize: 13 }}>Reject</Text>
                        </Pressable>
                      </View>
                    </View>
                  ))}
              </View>
            )}

            <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>
                Members ({(membersQuery.data?.members ?? []).filter((m) => m.status === 'ACTIVE').length || subject?.memberCount || 0})
              </Text>
              {(membersQuery.data?.members ?? [])
                .filter((m) => m.status === 'ACTIVE')
                .map((m) => (
                  <View key={m.userId} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6 }}>
                    <Text style={{ color: colors.text, fontSize: 14, flex: 1 }}>
                      {m.user.displayName} ({m.role})
                    </Text>
                    {subject?.myRole === 'OWNER' && m.userId !== user?.id && (
                      <Pressable
                        onPress={async () => {
                          await mobileFetch(`/api/v1/communities/${id}/transfer-ownership`, {
                            method: 'POST',
                            body: JSON.stringify({ newOwnerId: m.userId }),
                          });
                          setShowManage(false);
                          await queryClient.invalidateQueries({ queryKey: ['mobile-communities'] });
                        }}
                        style={[styles.smallBtn, { borderColor: colors.border, borderWidth: 1 }]}
                      >
                        <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 12 }}>Make Owner</Text>
                      </Pressable>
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
  card: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 10 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, minHeight: 48, fontSize: 16 },
  primaryBtn: { borderRadius: 12, minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  smallBtn: { borderRadius: 10, paddingHorizontal: 12, minHeight: 40, justifyContent: 'center', alignItems: 'center' },
});
