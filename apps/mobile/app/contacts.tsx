import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Contacts from 'expo-contacts';
import { Ionicons } from '@expo/vector-icons';
import type { ContactDTO, ContactInviteDTO, ContactRequestDTO, ConversationDTO } from '@mca/shared';
import { UserAvatar } from '../src/components/BrandHeader';
import { mobileFetch, MobileApiError } from '../src/lib/api';
import { useMobileStore } from '../src/stores/useMobileStore';

function normalizePhoneForSync(raw: string): string | null {
  const trimmed = raw.trim();
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  if (hasPlus) return `+${digits}`;
  if (digits.length === 10) return `+91${digits}`;
  return `+${digits}`;
}

export default function ContactsScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { colors } = useMobileStore();

  const [search, setSearch] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [nameInput, setNameInput] = useState('');
  const [phoneInput, setPhoneInput] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [redeemCode, setRedeemCode] = useState('');
  const [showPermissionPrompt, setShowPermissionPrompt] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [unmatchedFriends, setUnmatchedFriends] = useState<Array<{ displayName: string; phoneNumber: string }>>([]);
  const [syncing, setSyncing] = useState(false);
  const [editingContact, setEditingContact] = useState<ContactDTO | null>(null);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const contactsQuery = useQuery({
    queryKey: ['mobile-contacts'],
    queryFn: () => mobileFetch<{ contacts: ContactDTO[] }>('/api/v1/contacts'),
  });

  useFocusEffect(
    useCallback(() => {
      void queryClient.invalidateQueries({ queryKey: ['mobile-contacts'] });
    }, [queryClient]),
  );

  const requestsQuery = useQuery({
    queryKey: ['mobile-contact-requests'],
    queryFn: () => mobileFetch<{ requests: ContactRequestDTO[] }>('/api/v1/contacts/requests'),
  });

  const invitesQuery = useQuery({
    queryKey: ['mobile-contact-invites'],
    queryFn: () => mobileFetch<{ invites: ContactInviteDTO[] }>('/api/v1/contacts/invites'),
  });

  async function refreshAll() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['mobile-contacts'] }),
      queryClient.invalidateQueries({ queryKey: ['mobile-contact-requests'] }),
      queryClient.invalidateQueries({ queryKey: ['mobile-contact-invites'] }),
    ]);
  }

  async function runDeviceContactSync() {
    setShowPermissionPrompt(false);
    setErrorMsg(null);
    setStatusMsg(null);
    setSyncing(true);
    try {
      const { status } = await Contacts.requestPermissionsAsync();
      if (status !== 'granted') {
        setPermissionDenied(true);
        setStatusMsg('Contacts access was not granted. You can add friends manually or invite with a link.');
        return;
      }
      setPermissionDenied(false);

      const { data } = await Contacts.getContactsAsync({
        fields: [Contacts.Fields.Name, Contacts.Fields.PhoneNumbers],
      });

      const batch: Array<{ displayName: string; phoneNumber: string }> = [];
      const seenPhones = new Set<string>();
      for (const person of data) {
        const displayName = (person.name ?? 'Friend').trim().slice(0, 80) || 'Friend';
        for (const ph of person.phoneNumbers ?? []) {
          const e164 = normalizePhoneForSync(ph.number ?? '');
          if (e164 && !seenPhones.has(e164)) {
            seenPhones.add(e164);
            batch.push({ displayName, phoneNumber: e164 });
          }
        }
      }

      if (batch.length === 0) {
        setStatusMsg('No valid phone numbers found in your device contacts.');
        return;
      }

      const res = await mobileFetch<{ matched: ContactDTO[]; unmatchedPhones: string[] }>(
        '/api/v1/contacts/sync',
        {
          method: 'POST',
          body: JSON.stringify({ contacts: batch.slice(0, 500) }),
        },
      );

      const unmatchedSet = new Set(res.unmatchedPhones);
      setUnmatchedFriends(batch.filter((b) => unmatchedSet.has(b.phoneNumber)).slice(0, 20));
      setStatusMsg(`Synced contacts: ${res.matched.length} found on CampusChat.`);
      await refreshAll();
    } catch (err) {
      setErrorMsg(err instanceof MobileApiError ? err.message : 'Could not sync contacts');
    } finally {
      setSyncing(false);
    }
  }

  async function handleAddManual() {
    setErrorMsg(null);
    setStatusMsg(null);
    if (!phoneInput.trim() && !emailInput.trim()) {
      setErrorMsg('Enter a phone number with country code or an email address.');
      return;
    }
    try {
      const res = await mobileFetch<{ contact: ContactDTO }>('/api/v1/contacts', {
        method: 'POST',
        body: JSON.stringify({
          displayName: nameInput.trim(),
          ...(phoneInput.trim() ? { phoneNumber: phoneInput.trim() } : {}),
          ...(emailInput.trim() ? { email: emailInput.trim().toLowerCase() } : {}),
        }),
      });
      setNameInput('');
      setPhoneInput('');
      setEmailInput('');
      setShowAdd(false);
      setStatusMsg(
        res.contact.isRegistered
          ? `${res.contact.displayName} saved and available on CampusChat.`
          : `${res.contact.displayName} saved. Send them an invite to join CampusChat.`,
      );
      await refreshAll();
    } catch (err) {
      setErrorMsg(err instanceof MobileApiError ? err.message : 'Could not add contact');
    }
  }

  async function handleSaveEdit() {
    if (!editingContact || !editName.trim() || savingEdit) return;
    setErrorMsg(null);
    setSavingEdit(true);
    try {
      await mobileFetch(`/api/v1/contacts/${editingContact.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          displayName: editName.trim(),
          ...(editPhone.trim() ? { phoneNumber: editPhone.trim() } : { phoneNumber: null }),
        }),
      });
      setEditingContact(null);
      setStatusMsg('Contact updated.');
      await refreshAll();
    } catch (err) {
      setErrorMsg(err instanceof MobileApiError ? err.message : 'Could not update contact');
    } finally {
      setSavingEdit(false);
    }
  }

  async function startChat(userId: string, name: string) {
    const res = await mobileFetch<{ conversation: ConversationDTO }>('/api/v1/conversations/direct', {
      method: 'POST',
      body: JSON.stringify({ targetUserId: userId }),
    });
    await queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] });
    router.push({ pathname: '/chat/[id]', params: { id: res.conversation.id, title: name } });
  }

  const contacts = (contactsQuery.data?.contacts ?? []).filter((c) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      c.displayName.toLowerCase().includes(q) ||
      (c.phoneNumber ?? '').toLowerCase().includes(q) ||
      (c.email ?? '').toLowerCase().includes(q)
    );
  });

  const pendingRequests = requestsQuery.data?.requests ?? [];
  const activeInvites = (invitesQuery.data?.invites ?? []).filter((i) => !i.revokedAt);

  return (
    <SafeAreaView edges={['bottom']} style={[styles.container, { backgroundColor: colors.background }]}>
      <Stack.Screen options={{ headerShown: true, title: 'Contacts' }} />
      <ScrollView contentContainerStyle={{ padding: 14, gap: 14 }}>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Pressable
            onPress={() => setShowPermissionPrompt(true)}
            disabled={syncing}
            style={[styles.primaryBtn, { flex: 1, backgroundColor: colors.primary }]}
          >
            <Ionicons name="sync-outline" size={18} color="#FFF" />
            <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 14 }}>
              {syncing ? 'Syncing...' : 'Sync Contacts'}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setShowAdd((v) => !v)}
            style={[styles.primaryBtn, { flex: 1, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }]}
          >
            <Ionicons name="person-add-outline" size={18} color={colors.text} />
            <Text style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}>Add Contact</Text>
          </Pressable>
        </View>

        {statusMsg && (
          <View style={{ backgroundColor: colors.primarySoft, borderRadius: 12, padding: 12 }}>
            <Text style={{ color: colors.primary, fontSize: 13, fontWeight: '600' }}>{statusMsg}</Text>
          </View>
        )}
        {errorMsg && (
          <View style={{ backgroundColor: colors.danger, borderRadius: 12, padding: 12 }}>
            <Text style={{ color: '#FFF', fontSize: 13, fontWeight: '600' }}>{errorMsg}</Text>
          </View>
        )}

        {permissionDenied && (
          <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={{ color: colors.text, fontWeight: '700', fontSize: 15 }}>Device Contacts Permission Declined</Text>
            <Text style={{ color: colors.muted, fontSize: 13 }}>
              Add friends manually by phone/email below or share an invite link instead.
            </Text>
          </View>
        )}

        {showAdd && (
          <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>Add Private Contact</Text>
            <TextInput
              value={nameInput}
              onChangeText={setNameInput}
              placeholder="Full Name"
              placeholderTextColor={colors.muted}
              style={[styles.input, { color: colors.text, borderColor: colors.border }]}
            />
            <TextInput
              value={phoneInput}
              onChangeText={setPhoneInput}
              keyboardType="phone-pad"
              placeholder="Phone (+14155550199)"
              placeholderTextColor={colors.muted}
              style={[styles.input, { color: colors.text, borderColor: colors.border }]}
            />
            <TextInput
              value={emailInput}
              onChangeText={setEmailInput}
              keyboardType="email-address"
              autoCapitalize="none"
              placeholder="Email (optional)"
              placeholderTextColor={colors.muted}
              style={[styles.input, { color: colors.text, borderColor: colors.border }]}
            />
            <Pressable onPress={() => void handleAddManual()} style={[styles.primaryBtn, { backgroundColor: colors.primary }]}>
              <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 15 }}>Save Contact</Text>
            </Pressable>
          </View>
        )}

        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search saved contacts..."
          placeholderTextColor={colors.muted}
          style={[styles.input, { color: colors.text, backgroundColor: colors.surface, borderColor: colors.border }]}
        />

        {/* Saved Contacts */}
        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>
            Saved Contacts ({contacts.length})
          </Text>
          {contactsQuery.isLoading ? (
            <ActivityIndicator color={colors.primary} />
          ) : contacts.length === 0 ? (
            <Text style={{ color: colors.muted, fontSize: 14 }}>
              No contacts saved yet. Sync contacts or add someone by phone or email.
            </Text>
          ) : (
            contacts.map((c) => (
              <View key={c.id} style={[styles.row, { borderBottomColor: colors.border }]}>
                <UserAvatar
                  name={c.displayName}
                  uri={c.contactUser?.avatarUrl}
                  size={40}
                  online={Boolean(c.contactUser?.isOnline)}
                />
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>{c.displayName}</Text>
                  <Text style={{ color: colors.muted, fontSize: 13 }}>
                    {c.phoneNumber || c.email || 'Saved'} · {c.isRegistered ? 'On CampusChat' : 'Not available'}
                  </Text>
                  {!c.isRegistered && (
                    <Text style={{ color: colors.muted, fontSize: 11 }}>
                      Not verified or discovery off — use an invite link
                    </Text>
                  )}
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  {c.isRegistered && c.contactUser ? (
                    <Pressable
                      onPress={() => void startChat(c.contactUser!.id, c.displayName)}
                      style={[styles.smallBtn, { backgroundColor: colors.primary }]}
                    >
                      <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 13 }}>Message</Text>
                    </Pressable>
                  ) : (
                    <Pressable
                      onPress={() =>
                        void Share.share({
                          message: `Hey ${c.displayName}, join me on CampusChat so we can chat and share study notes!`,
                        })
                      }
                      style={[styles.smallBtn, { borderColor: colors.border, borderWidth: 1 }]}
                    >
                      <Text style={{ color: colors.text, fontWeight: '600', fontSize: 13 }}>Invite</Text>
                    </Pressable>
                  )}
                  <Pressable
                    onPress={() => {
                      setEditingContact(c);
                      setEditName(c.displayName);
                      setEditPhone(c.phoneNumber ?? '');
                    }}
                    accessibilityLabel={`Edit ${c.displayName}`}
                    style={{ padding: 6 }}
                  >
                    <Ionicons name="create-outline" size={18} color={colors.muted} />
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      Alert.alert('Remove Contact', `Delete ${c.displayName} from your contacts?`, [
                        { text: 'Cancel', style: 'cancel' },
                        {
                          text: 'Remove',
                          style: 'destructive',
                          onPress: () => {
                            void mobileFetch(`/api/v1/contacts/${c.id}`, { method: 'DELETE' }).then(() =>
                              refreshAll(),
                            );
                          },
                        },
                      ]);
                    }}
                    accessibilityLabel={`Remove ${c.displayName}`}
                    style={{ padding: 6 }}
                  >
                    <Ionicons name="trash-outline" size={18} color={colors.muted} />
                  </Pressable>
                </View>
              </View>
            ))
          )}
        </View>

        {/* Unregistered Phone Friends Ready to Invite */}
        {unmatchedFriends.length > 0 && (
          <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>
              Invite Friends from Contacts
            </Text>
            {unmatchedFriends.map((f) => (
              <View key={f.phoneNumber} style={[styles.row, { borderBottomColor: colors.border }]}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.text, fontWeight: '600', fontSize: 15 }}>{f.displayName}</Text>
                  <Text style={{ color: colors.muted, fontSize: 12 }}>{f.phoneNumber}</Text>
                </View>
                <Pressable
                  onPress={() =>
                    void Share.share({
                      message: `Join me on CampusChat! We can message and organize study materials together.`,
                    })
                  }
                  style={[styles.smallBtn, { borderColor: colors.border, borderWidth: 1 }]}
                >
                  <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 13 }}>Invite</Text>
                </Pressable>
              </View>
            ))}
          </View>
        )}

        {/* Pending Contact Requests */}
        {pendingRequests.length > 0 && (
          <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>Contact Requests</Text>
            {pendingRequests.map((r) => (
              <View key={r.id} style={[styles.row, { borderBottomColor: colors.border }]}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.text, fontWeight: '700', fontSize: 15 }}>{r.sender.displayName}</Text>
                  <Text style={{ color: colors.muted, fontSize: 12 }}>@{r.sender.username}</Text>
                </View>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  <Pressable
                    onPress={async () => {
                      await mobileFetch(`/api/v1/contacts/requests/${r.id}`, {
                        method: 'PATCH',
                        body: JSON.stringify({ status: 'ACCEPTED' }),
                      });
                      await refreshAll();
                    }}
                    style={[styles.smallBtn, { backgroundColor: colors.primary }]}
                  >
                    <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 12 }}>Accept</Text>
                  </Pressable>
                  <Pressable
                    onPress={async () => {
                      await mobileFetch(`/api/v1/contacts/requests/${r.id}`, {
                        method: 'PATCH',
                        body: JSON.stringify({ status: 'DECLINED' }),
                      });
                      await refreshAll();
                    }}
                    style={[styles.smallBtn, { borderColor: colors.border, borderWidth: 1 }]}
                  >
                    <Text style={{ color: colors.text, fontWeight: '600', fontSize: 12 }}>Decline</Text>
                  </Pressable>
                </View>
              </View>
            ))}
          </View>
        )}

        {/* Invite Links & Redeem */}
        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>Personal Invite Links</Text>
            <Pressable
              onPress={async () => {
                await mobileFetch('/api/v1/contacts/invites', {
                  method: 'POST',
                  body: JSON.stringify({ label: 'Mobile invite', expiresInHours: 168 }),
                });
                await refreshAll();
              }}
              style={[styles.smallBtn, { backgroundColor: colors.primary }]}
            >
              <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 12 }}>Create Link</Text>
            </Pressable>
          </View>
          {activeInvites.map((inv) => (
            <View key={inv.id} style={[styles.row, { borderBottomColor: colors.border }]}>
              <Text style={{ color: colors.text, fontWeight: '700', fontSize: 14, flex: 1 }}>{inv.code}</Text>
              <Pressable
                onPress={() => void Share.share({ message: `Add me on CampusChat using invite code ${inv.code}` })}
                style={[styles.smallBtn, { borderColor: colors.border, borderWidth: 1 }]}
              >
                <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 12 }}>Share</Text>
              </Pressable>
            </View>
          ))}
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
            <TextInput
              value={redeemCode}
              onChangeText={setRedeemCode}
              placeholder="Enter invite code..."
              placeholderTextColor={colors.muted}
              style={[styles.input, { flex: 1, color: colors.text, borderColor: colors.border }]}
            />
            <Pressable
              onPress={async () => {
                if (!redeemCode.trim()) return;
                setErrorMsg(null);
                try {
                  await mobileFetch('/api/v1/contacts/invites/redeem', {
                    method: 'POST',
                    body: JSON.stringify({ code: redeemCode.trim() }),
                  });
                  setRedeemCode('');
                  setStatusMsg('Contact connected!');
                  await refreshAll();
                } catch (err) {
                  setErrorMsg(err instanceof MobileApiError ? err.message : 'Invalid invite code');
                }
              }}
              style={[styles.smallBtn, { backgroundColor: colors.text, minHeight: 48 }]}
            >
              <Text style={{ color: colors.surface, fontWeight: '700', fontSize: 13 }}>Connect</Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>

      {/* Edit Contact Modal */}
      <Modal
        visible={Boolean(editingContact)}
        transparent
        animationType="fade"
        onRequestClose={() => setEditingContact(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={{ color: colors.text, fontWeight: '800', fontSize: 18 }}>Edit Contact</Text>
            <TextInput
              value={editName}
              onChangeText={setEditName}
              placeholder="Contact Name"
              placeholderTextColor={colors.muted}
              style={[styles.input, { color: colors.text, borderColor: colors.border }]}
            />
            <TextInput
              value={editPhone}
              onChangeText={setEditPhone}
              keyboardType="phone-pad"
              placeholder="Phone (+91 98765 43210)"
              placeholderTextColor={colors.muted}
              style={[styles.input, { color: colors.text, borderColor: colors.border }]}
            />
            <View style={{ flexDirection: 'row', gap: 10, justifyContent: 'flex-end' }}>
              <Pressable onPress={() => setEditingContact(null)} style={[styles.smallBtn, { borderColor: colors.border, borderWidth: 1 }]}>
                <Text style={{ color: colors.text, fontWeight: '600', fontSize: 14 }}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={() => void handleSaveEdit()}
                disabled={savingEdit || !editName.trim()}
                style={[styles.smallBtn, { backgroundColor: colors.primary, opacity: savingEdit ? 0.6 : 1 }]}
              >
                <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 14 }}>
                  {savingEdit ? 'Saving...' : 'Save'}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Permission Explanation Modal */}
      <Modal
        visible={showPermissionPrompt}
        transparent
        animationType="fade"
        onRequestClose={() => setShowPermissionPrompt(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={{ color: colors.text, fontWeight: '800', fontSize: 18 }}>Find Friends on CampusChat</Text>
            <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 20 }}>
              CampusChat can check your address book to show which of your contacts already have accounts. Phone numbers are never posted publicly.
            </Text>
            <View style={{ flexDirection: 'row', gap: 10, justifyContent: 'flex-end' }}>
              <Pressable onPress={() => setShowPermissionPrompt(false)} style={[styles.smallBtn, { borderColor: colors.border, borderWidth: 1 }]}>
                <Text style={{ color: colors.text, fontWeight: '600', fontSize: 14 }}>Not Now</Text>
              </Pressable>
              <Pressable onPress={() => void runDeviceContactSync()} style={[styles.smallBtn, { backgroundColor: colors.primary }]}>
                <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 14 }}>Continue</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  card: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: 1, minHeight: 54 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, minHeight: 48, fontSize: 16 },
  primaryBtn: { borderRadius: 12, minHeight: 48, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  smallBtn: { borderRadius: 10, paddingHorizontal: 14, minHeight: 40, alignItems: 'center', justifyContent: 'center' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(24,24,27,0.6)', justifyContent: 'center', padding: 20 },
});
