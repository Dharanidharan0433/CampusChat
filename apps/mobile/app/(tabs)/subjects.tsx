import { useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import type { CommunityDTO, SubjectKind } from '@mca/shared';
import { mobileFetch, MobileApiError } from '../../src/lib/api';
import { purgeRevokedSubjectOfflineData } from '../../src/lib/offlineDb';
import { useMobileStore } from '../../src/stores/useMobileStore';

const SUBJECT_KINDS: Array<{ id: SubjectKind; label: string; desc: string }> = [
  { id: 'PERSONAL', label: 'Solo Study', desc: 'Private workspace for your notes & PDFs' },
  { id: 'PEER_STUDY', label: 'Study Group', desc: 'Collaborate with classmates via invite link' },
  { id: 'OFFICIAL', label: 'Course / Club', desc: 'Structured units, doubts & updates' },
];

export default function SubjectsScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { colors } = useMobileStore();
  const [search, setSearch] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [joinErr, setJoinErr] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  const [newName, setNewName] = useState('');
  const [newPhoto, setNewPhoto] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newCode, setNewCode] = useState('');
  const [newKind, setNewKind] = useState<SubjectKind>('PEER_STUDY');
  const [inviteOnly, setInviteOnly] = useState(true);
  const [showAdvancedCreate, setShowAdvancedCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ['mobile-communities'],
    queryFn: async () => {
      const res = await mobileFetch<{ communities: CommunityDTO[] }>('/api/v1/communities');
      const activeIds = res.communities
        .filter((c) => Boolean(c.myRole) && c.myStatus !== 'PENDING')
        .map((c) => c.id);
      void purgeRevokedSubjectOfflineData(activeIds).catch(() => undefined);
      return res;
    },
  });

  async function handleJoinCode() {
    if (!inviteCode.trim()) return;
    setJoinErr(null);
    try {
      const res = await mobileFetch<{ community: CommunityDTO }>('/api/v1/communities/join-by-code', {
        method: 'POST',
        body: JSON.stringify({ inviteCode: inviteCode.trim() }),
      });
      setInviteCode('');
      await queryClient.invalidateQueries({ queryKey: ['mobile-communities'] });
      if (res.community.myStatus !== 'PENDING') {
        router.push({ pathname: '/subject/[id]', params: { id: res.community.id, name: res.community.name } });
      }
    } catch (err) {
      setJoinErr(err instanceof Error ? err.message : 'Invalid invite code');
    }
  }

  async function handleCreateSubject() {
    if (!newName.trim()) return;
    setCreateErr(null);
    setCreating(true);
    try {
      const res = await mobileFetch<{ community: CommunityDTO }>('/api/v1/communities', {
        method: 'POST',
        body: JSON.stringify({
          name: newName.trim(),
          avatarUrl: newPhoto.trim() || undefined,
          subjectCode: newCode.trim() || undefined,
          description: newDesc.trim() || undefined,
          subjectKind: newKind,
          visibility: newKind === 'PERSONAL' || inviteOnly ? 'PRIVATE' : 'PUBLIC',
        }),
      });
      setShowCreate(false);
      setNewName('');
      setNewPhoto('');
      setNewCode('');
      setNewDesc('');
      setShowAdvancedCreate(false);
      await queryClient.invalidateQueries({ queryKey: ['mobile-communities'] });
      router.push({ pathname: '/subject/[id]', params: { id: res.community.id, name: res.community.name } });
    } catch (err) {
      setCreateErr(err instanceof MobileApiError ? err.message : 'Could not create subject');
    } finally {
      setCreating(false);
    }
  }

  const filtered = (query.data?.communities ?? []).filter((c) => {
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (
      c.name.toLowerCase().includes(q) ||
      (c.subjectCode ?? '').toLowerCase().includes(q) ||
      c.category.toLowerCase().includes(q)
    );
  });

  return (
    <SafeAreaView edges={['bottom']} style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.topBar, { backgroundColor: colors.surface, borderBottomColor: colors.border }]}>
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search subjects or code..."
          placeholderTextColor={colors.muted}
          style={[styles.input, { color: colors.text, backgroundColor: colors.subtle }]}
        />
        <Pressable
          onPress={() => setShowCreate(true)}
          accessibilityLabel="Create Subject"
          style={[styles.createBtn, { backgroundColor: colors.primary }]}
        >
          <Ionicons name="add" size={20} color="#FFF" />
          <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 13 }}>New</Text>
        </Pressable>
      </View>

      <View style={[styles.joinBar, { backgroundColor: colors.surface, borderBottomColor: colors.border }]}>
        <TextInput
          value={inviteCode}
          onChangeText={setInviteCode}
          autoCapitalize="characters"
          placeholder="Enter invite code to join..."
          placeholderTextColor={colors.muted}
          style={[styles.input, { color: colors.text, backgroundColor: colors.subtle }]}
        />
        <Pressable onPress={() => void handleJoinCode()} style={[styles.joinBtn, { backgroundColor: colors.text }]}>
          <Text style={{ color: colors.surface, fontWeight: '700', fontSize: 13 }}>Join</Text>
        </Pressable>
      </View>

      {joinErr && <Text style={{ color: colors.danger, paddingHorizontal: 14, paddingTop: 6, fontSize: 13 }}>{joinErr}</Text>}

      {query.isError && (
        <View style={styles.empty}>
          <Text style={{ color: colors.danger, fontSize: 14, marginBottom: 8 }}>Could not load subjects.</Text>
          <Pressable onPress={() => void query.refetch()} style={[styles.joinBtn, { backgroundColor: colors.primary }]}>
            <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 13 }}>Retry</Text>
          </Pressable>
        </View>
      )}

      {query.isLoading ? (
        <View style={styles.empty}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(c) => c.id}
          contentContainerStyle={{ padding: 12, gap: 10 }}
          refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Text style={{ color: colors.muted, fontSize: 14, textAlign: 'center' }}>
                No subjects yet. Tap + New to create a Personal Study space or Study Group.
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            const isPending = item.myStatus === 'PENDING';
            const canOpen = Boolean(item.myRole) && !isPending;
            const kindLabel =
              item.subjectKind === 'PERSONAL'
                ? 'Personal Study'
                : item.subjectKind === 'OFFICIAL'
                  ? 'Official Subject'
                  : 'Study Group';

            return (
              <Pressable
                onPress={() => {
                  if (canOpen) {
                    router.push({ pathname: '/subject/[id]', params: { id: item.id, name: item.name } });
                  }
                }}
                style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 12 }}>
                    {item.subjectCode ?? item.category} · {kindLabel}
                  </Text>
                  <Text style={{ color: colors.muted, fontSize: 12 }}>
                    {item.units?.length ?? 0} units · {item.memberCount} members
                  </Text>
                </View>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>{item.name}</Text>
                {item.description && (
                  <Text numberOfLines={2} style={{ color: colors.muted, fontSize: 13 }}>
                    {item.description}
                  </Text>
                )}

                {isPending ? (
                  <Text style={{ color: colors.warning, fontWeight: '700', fontSize: 12, marginTop: 4 }}>
                    Pending Owner Approval
                  </Text>
                ) : !item.myRole ? (
                  <Pressable
                    onPress={async () => {
                      setJoinErr(null);
                      try {
                        const res = await mobileFetch<{ community: CommunityDTO }>(`/api/v1/communities/${item.id}/join`, {
                          method: 'POST',
                          body: JSON.stringify({}),
                        });
                        await queryClient.invalidateQueries({ queryKey: ['mobile-communities'] });
                        if (res.community.myStatus !== 'PENDING') {
                          router.push({ pathname: '/subject/[id]', params: { id: item.id, name: item.name } });
                        }
                      } catch (err) {
                        setJoinErr(err instanceof MobileApiError ? err.message : 'Unable to join subject');
                      }
                    }}
                    style={[styles.joinBtn, { backgroundColor: colors.primary, alignSelf: 'flex-start', marginTop: 4 }]}
                  >
                    <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 13 }}>
                      {item.requiresApprovalToJoin ? 'Request to Join' : 'Join Subject'}
                    </Text>
                  </Pressable>
                ) : (
                  <Text style={{ color: colors.primary, fontWeight: '600', fontSize: 13, marginTop: 4 }}>
                    Open Chat · Materials · Updates · Doubts →
                  </Text>
                )}
              </Pressable>
            );
          }}
        />
      )}

      <Modal visible={showCreate} animationType="slide" onRequestClose={() => setShowCreate(false)}>
        <SafeAreaView style={[styles.container, { backgroundColor: colors.background, padding: 18, gap: 12 }]}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ color: colors.text, fontWeight: '800', fontSize: 20 }}>Create Subject</Text>
            <Pressable onPress={() => setShowCreate(false)} style={{ padding: 10 }}>
              <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 15 }}>Close</Text>
            </Pressable>
          </View>

          {createErr && <Text style={{ color: colors.danger, fontSize: 14 }}>{createErr}</Text>}

          <TextInput
            value={newName}
            onChangeText={setNewName}
            placeholder="Subject Name (e.g. Organic Chemistry)"
            placeholderTextColor={colors.muted}
            style={[styles.modalInput, { color: colors.text, borderColor: colors.border, backgroundColor: colors.surface }]}
          />
          <TextInput
            value={newPhoto}
            onChangeText={setNewPhoto}
            autoCapitalize="none"
            placeholder="Photo URL (optional)"
            placeholderTextColor={colors.muted}
            style={[styles.modalInput, { color: colors.text, borderColor: colors.border, backgroundColor: colors.surface }]}
          />
          <TextInput
            value={newDesc}
            onChangeText={setNewDesc}
            multiline
            placeholder="Description (optional)"
            placeholderTextColor={colors.muted}
            style={[styles.modalInput, { color: colors.text, borderColor: colors.border, backgroundColor: colors.surface, minHeight: 80 }]}
          />

          <Pressable onPress={() => setShowAdvancedCreate((v) => !v)} style={{ paddingVertical: 6 }}>
            <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 14 }}>
              {showAdvancedCreate ? 'Hide optional settings' : 'Optional settings (study mode & privacy)'}
            </Text>
          </Pressable>

          {showAdvancedCreate && (
            <View style={{ gap: 8 }}>
              {SUBJECT_KINDS.map((k) => {
                const active = newKind === k.id;
                return (
                  <Pressable
                    key={k.id}
                    onPress={() => setNewKind(k.id)}
                    style={[
                      styles.kindCard,
                      {
                        borderColor: active ? colors.primary : colors.border,
                        backgroundColor: active ? colors.primarySoft : colors.surface,
                      },
                    ]}
                  >
                    <Text style={{ color: active ? colors.primary : colors.text, fontWeight: '700', fontSize: 14 }}>
                      {k.label}
                    </Text>
                    <Text style={{ color: colors.muted, fontSize: 12 }}>{k.desc}</Text>
                  </Pressable>
                );
              })}
              <TextInput
                value={newCode}
                onChangeText={setNewCode}
                placeholder="Code (optional, e.g. CS301)"
                placeholderTextColor={colors.muted}
                style={[styles.modalInput, { color: colors.text, borderColor: colors.border, backgroundColor: colors.surface }]}
              />
              {newKind !== 'PERSONAL' && (
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4 }}>
                  <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>Invite-only subject</Text>
                  <Switch
                    value={inviteOnly}
                    onValueChange={setInviteOnly}
                    trackColor={{ false: colors.border, true: colors.primary }}
                    thumbColor="#FFFFFF"
                  />
                </View>
              )}
            </View>
          )}

          <Pressable
            disabled={creating || !newName.trim()}
            onPress={() => void handleCreateSubject()}
            style={[styles.createSubmitBtn, { backgroundColor: colors.primary, opacity: creating || !newName.trim() ? 0.5 : 1 }]}
          >
            <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 15 }}>
              {creating ? 'Creating...' : 'Create Workspace'}
            </Text>
          </Pressable>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  topBar: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 6,
  },
  joinBar: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 12,
    paddingBottom: 10,
    borderBottomWidth: 1,
  },
  input: { flex: 1, borderRadius: 12, paddingHorizontal: 12, minHeight: 44, fontSize: 14 },
  joinBtn: { borderRadius: 12, paddingHorizontal: 16, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
  createBtn: {
    borderRadius: 12,
    paddingHorizontal: 14,
    minHeight: 44,
    flexDirection: 'row',
    gap: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 6 },
  empty: { padding: 32, alignItems: 'center', justifyContent: 'center' },
  kindCard: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 2 },
  modalInput: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, minHeight: 46, fontSize: 14 },
  createSubmitBtn: { borderRadius: 12, minHeight: 48, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
});
