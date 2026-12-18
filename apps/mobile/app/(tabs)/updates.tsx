import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import type { CommunityDTO, SubjectAnnouncementDTO } from '@mca/shared';
import { MobileAttachmentCard } from '../../src/components/MobileAttachmentCard';
import { mobileFetch, MobileApiError } from '../../src/lib/api';
import { useMobileStore } from '../../src/stores/useMobileStore';

export default function UpdatesScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { colors } = useMobileStore();

  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const communitiesQuery = useQuery({
    queryKey: ['mobile-communities'],
    queryFn: () => mobileFetch<{ communities: CommunityDTO[] }>('/api/v1/communities'),
  });

  const updatesQuery = useQuery({
    queryKey: ['mobile-updates', { filter, selectedSubjectId }],
    queryFn: () => {
      const params = new URLSearchParams();
      if (filter === 'unread') params.set('filter', 'unread');
      if (selectedSubjectId) params.set('communityId', selectedSubjectId);
      return mobileFetch<{ announcements: SubjectAnnouncementDTO[]; unreadCount: number }>(
        `/api/v1/announcements?${params.toString()}`,
      );
    },
    placeholderData: (prev) => prev,
  });

  const joinedSubjects = useMemo(
    () => (communitiesQuery.data?.communities ?? []).filter((c) => Boolean(c.myRole)),
    [communitiesQuery.data],
  );
  const items = updatesQuery.data?.announcements ?? [];
  const unreadCount = updatesQuery.data?.unreadCount ?? 0;

  async function toggleRead(ann: SubjectAnnouncementDTO) {
    setErrorMsg(null);
    const nextIsRead = !ann.isRead;
    const patchList = (list: SubjectAnnouncementDTO[]) =>
      list.map((item) =>
        item.id === ann.id
          ? {
              ...item,
              isRead: nextIsRead,
              readCount: Math.max(0, item.readCount + (nextIsRead ? 1 : -1)),
            }
          : item,
      );

    queryClient.setQueriesData<{ announcements: SubjectAnnouncementDTO[]; unreadCount?: number }>(
      { queryKey: ['mobile-updates'] },
      (prev) => {
        if (!prev) return prev;
        const nextList = patchList(prev.announcements);
        return {
          announcements: filter === 'unread' ? nextList.filter((i) => !i.isRead) : nextList,
          unreadCount: Math.max(0, (prev.unreadCount ?? 0) + (nextIsRead ? -1 : 1)),
        };
      },
    );
    queryClient.setQueryData<{ announcements: SubjectAnnouncementDTO[] }>(
      ['mobile-announcements', ann.communityId],
      (prev) => (prev ? { announcements: patchList(prev.announcements) } : prev),
    );

    try {
      await mobileFetch(`/api/v1/announcements/${ann.id}/read`, {
        method: nextIsRead ? 'POST' : 'DELETE',
        ...(nextIsRead ? { body: JSON.stringify({}) } : {}),
      });
      void queryClient.invalidateQueries({ queryKey: ['mobile-updates'] });
      void queryClient.invalidateQueries({ queryKey: ['mobile-announcements', ann.communityId] });
    } catch (err) {
      setErrorMsg(err instanceof MobileApiError ? err.message : 'Could not update read state');
      void queryClient.invalidateQueries({ queryKey: ['mobile-updates'] });
      void queryClient.invalidateQueries({ queryKey: ['mobile-announcements', ann.communityId] });
    }
  }

  return (
    <SafeAreaView edges={['bottom']} style={[styles.container, { backgroundColor: colors.background }]}>
      {/* All / Unread + Subject Filter Bar */}
      <View style={[styles.filterHeader, { backgroundColor: colors.surface, borderBottomColor: colors.border }]}>
        <View style={styles.filterRow}>
          <Pressable
            onPress={() => setFilter('all')}
            style={[
              styles.chip,
              {
                borderColor: filter === 'all' ? colors.primary : colors.border,
                backgroundColor: filter === 'all' ? colors.primarySoft : colors.background,
              },
            ]}
          >
            <Text style={{ color: filter === 'all' ? colors.primary : colors.text, fontWeight: '700', fontSize: 13 }}>
              All Updates
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setFilter('unread')}
            style={[
              styles.chip,
              {
                borderColor: filter === 'unread' ? colors.primary : colors.border,
                backgroundColor: filter === 'unread' ? colors.primarySoft : colors.background,
              },
            ]}
          >
            <Text style={{ color: filter === 'unread' ? colors.primary : colors.text, fontWeight: '700', fontSize: 13 }}>
              Unread{unreadCount > 0 ? ` (${unreadCount})` : ''}
            </Text>
          </Pressable>
        </View>

        {joinedSubjects.length > 0 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
            <Pressable
              onPress={() => setSelectedSubjectId('')}
              style={[
                styles.subChip,
                {
                  borderColor: !selectedSubjectId ? colors.primary : colors.border,
                  backgroundColor: !selectedSubjectId ? colors.primarySoft : colors.subtle,
                },
              ]}
            >
              <Text style={{ color: !selectedSubjectId ? colors.primary : colors.muted, fontWeight: '600', fontSize: 12 }}>
                All Subjects
              </Text>
            </Pressable>
            {joinedSubjects.map((subj) => {
              const active = selectedSubjectId === subj.id;
              return (
                <Pressable
                  key={subj.id}
                  onPress={() => setSelectedSubjectId(subj.id)}
                  style={[
                    styles.subChip,
                    {
                      borderColor: active ? colors.primary : colors.border,
                      backgroundColor: active ? colors.primarySoft : colors.subtle,
                    },
                  ]}
                >
                  <Text style={{ color: active ? colors.primary : colors.muted, fontWeight: '600', fontSize: 12 }}>
                    {subj.name}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        )}
      </View>

      {errorMsg && (
        <View style={{ backgroundColor: colors.danger, paddingHorizontal: 14, paddingVertical: 8 }}>
          <Text style={{ color: '#FFF', fontSize: 13, fontWeight: '600' }}>{errorMsg}</Text>
        </View>
      )}

      {updatesQuery.isLoading && items.length === 0 ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : updatesQuery.isError && items.length === 0 ? (
        <View style={styles.center}>
          <Text style={{ color: colors.danger, fontSize: 14, marginBottom: 10 }}>Could not load updates.</Text>
          <Pressable
            onPress={() => void updatesQuery.refetch()}
            style={{ backgroundColor: colors.primary, paddingHorizontal: 18, paddingVertical: 10, borderRadius: 10 }}
          >
            <Text style={{ color: '#FFF', fontWeight: '700' }}>Retry</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ padding: 12, gap: 10, flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={updatesQuery.isRefetching} onRefresh={() => void updatesQuery.refetch()} />}
          ListEmptyComponent={
            <View style={styles.center}>
              <Ionicons name="megaphone-outline" size={40} color={colors.muted} />
              <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16, marginTop: 10 }}>
                {filter === 'unread' ? 'All caught up!' : 'No updates yet'}
              </Text>
              <Text style={{ color: colors.muted, fontSize: 13, textAlign: 'center', marginTop: 4 }}>
                {filter === 'unread'
                  ? 'Every announcement across your joined subjects has been read.'
                  : 'Announcements, assignments, exams, and schedules from your subjects appear here.'}
              </Text>
            </View>
          }
          renderItem={({ item }) => (
            <View
              style={[
                styles.card,
                {
                  backgroundColor: colors.surface,
                  borderColor: !item.isRead ? colors.primary : colors.border,
                },
              ]}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1, flexWrap: 'wrap' }}>
                  {!item.isRead && (
                    <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.primary }} />
                  )}
                  {item.communityName && (
                    <Text style={{ color: colors.primary, fontWeight: '800', fontSize: 12 }}>
                      {item.communityName}
                    </Text>
                  )}
                  <Text style={{ color: colors.muted, fontWeight: '700', fontSize: 11 }}>
                    · {(item.announcementType ?? 'GENERAL').replace('_', ' ')}
                  </Text>
                </View>

                <Pressable onPress={() => void toggleRead(item)} style={{ paddingVertical: 4, paddingHorizontal: 6 }}>
                  <Text style={{ color: item.isRead ? colors.success : colors.primary, fontWeight: '700', fontSize: 12 }}>
                    {item.isRead ? '✓ Read' : 'Mark Read'}
                  </Text>
                </Pressable>
              </View>

              <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>{item.title}</Text>
              <Text style={{ color: colors.text, fontSize: 14, lineHeight: 20 }}>{item.content}</Text>

              {item.deadlineAt && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  <Ionicons name="calendar-outline" size={14} color={colors.warning} />
                  <Text style={{ color: colors.warning, fontWeight: '700', fontSize: 12 }}>
                    Due {new Date(item.deadlineAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
                  </Text>
                </View>
              )}

              {item.attachment && (
                <MobileAttachmentCard
                  attachment={item.attachment}
                  communityId={item.communityId}
                />
              )}

              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 4 }}>
                <Text style={{ color: colors.muted, fontSize: 12 }}>
                  {item.author.displayName} · {new Date(item.publishedAt).toLocaleDateString()}
                </Text>
                <Pressable
                  onPress={() =>
                    router.push({
                      pathname: '/subject/[id]',
                      params: { id: item.communityId, name: item.communityName ?? 'Subject', initialTab: 'updates' },
                    })
                  }
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4 }}
                >
                  <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 13 }}>Open Subject</Text>
                  <Ionicons name="arrow-forward" size={14} color={colors.primary} />
                </Pressable>
              </View>
            </View>
          )}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  filterHeader: { padding: 12, borderBottomWidth: 1, gap: 10 },
  filterRow: { flexDirection: 'row', gap: 8 },
  chip: { paddingHorizontal: 14, minHeight: 36, borderRadius: 999, borderWidth: 1, justifyContent: 'center' },
  subChip: { paddingHorizontal: 12, minHeight: 32, borderRadius: 999, borderWidth: 1, justifyContent: 'center' },
  card: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 8 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28 },
});
