import { useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { CommunityDTO, KnowledgeScope, MessageDTO } from '@mca/shared';
import { mobileFetch, MobileApiError } from '../lib/api';
import { useMobileStore } from '../stores/useMobileStore';

export function SaveKnowledgeSheet({
  visible,
  message,
  communities,
  defaultCommunityId,
  defaultConversationId,
  isPrivateSource,
  onClose,
  onSaved,
}: {
  visible: boolean;
  message: MessageDTO | null;
  communities: CommunityDTO[];
  defaultCommunityId?: string | null;
  defaultConversationId?: string | null;
  isPrivateSource: boolean;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const { colors } = useMobileStore();
  const [title, setTitle] = useState('');
  const [topic, setTopic] = useState('');
  const [explanation, setExplanation] = useState(message?.body ?? '');
  const [scope, setScope] = useState<KnowledgeScope>(
    isPrivateSource || !defaultCommunityId ? 'PERSONAL' : 'SUBJECT',
  );
  const [communityId, setCommunityId] = useState(defaultCommunityId ?? '');
  const [consentChecked, setConsentChecked] = useState(!isPrivateSource);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const joinedSubjects = communities.filter((c) => Boolean(c.myRole));

  async function handleSave() {
    if (!message) return;
    setError(null);
    if (isPrivateSource && !consentChecked) {
      setError('Please confirm consent to save this private message to your library.');
      return;
    }
    setSaving(true);
    try {
      await mobileFetch('/api/v1/knowledge', {
        method: 'POST',
        body: JSON.stringify({
          title,
          topic: topic || 'Key Concept',
          explanation: explanation || message.body,
          tags: [],
          scope,
          communityId: communityId || null,
          sourceConversationId: defaultConversationId ?? message.conversationId,
          sourceMessageIds: [message.id],
          confirmPrivateConsent: !isPrivateSource || consentChecked,
        }),
      });
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err instanceof MobileApiError ? err.message : 'Failed to save knowledge card');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={[styles.heading, { color: colors.text }]}>Save to Library</Text>
          {error && <Text style={[styles.error, { color: colors.danger }]}>{error}</Text>}

          <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ gap: 10 }}>
            <TextInput
              value={title}
              onChangeText={setTitle}
              placeholder="Card title (e.g. Dijkstra Negative Weight Edge Case)"
              placeholderTextColor={colors.muted}
              style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.background }]}
            />
            <TextInput
              value={topic}
              onChangeText={setTopic}
              placeholder="Topic / Tag (e.g. Graph Theory)"
              placeholderTextColor={colors.muted}
              style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.background }]}
            />
            <TextInput
              value={explanation || message?.body || ''}
              onChangeText={setExplanation}
              multiline
              numberOfLines={4}
              placeholder="Structured explanation..."
              placeholderTextColor={colors.muted}
              style={[
                styles.input,
                { color: colors.text, borderColor: colors.border, backgroundColor: colors.background, minHeight: 90 },
              ]}
            />

            {!isPrivateSource && (
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {(['PERSONAL', 'SUBJECT'] as const).map((s) => (
                  <Pressable
                    key={s}
                    onPress={() => setScope(s)}
                    style={[
                      styles.pill,
                      {
                        borderColor: scope === s ? colors.primary : colors.border,
                        backgroundColor: scope === s ? colors.primarySoft : colors.background,
                      },
                    ]}
                  >
                    <Text style={{ color: scope === s ? colors.primary : colors.muted, fontWeight: '700', fontSize: 12 }}>
                      {s === 'PERSONAL' ? 'Personal Library' : 'Share in Subject'}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}

            {scope === 'SUBJECT' && joinedSubjects.length > 0 && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {joinedSubjects.map((subj) => (
                  <Pressable
                    key={subj.id}
                    onPress={() => setCommunityId(subj.id)}
                    style={[
                      styles.pill,
                      {
                        borderColor: communityId === subj.id ? colors.primary : colors.border,
                        backgroundColor: communityId === subj.id ? colors.primarySoft : colors.background,
                      },
                    ]}
                  >
                    <Text style={{ color: colors.text, fontSize: 12 }}>{subj.name}</Text>
                  </Pressable>
                ))}
              </View>
            )}

            {isPrivateSource && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Switch value={consentChecked} onValueChange={setConsentChecked} />
                <Text style={{ flex: 1, fontSize: 12, color: colors.muted }}>
                  Confirm personal-only save (private DM/group content is blocked from shared subjects).
                </Text>
              </View>
            )}
          </ScrollView>

          <View style={styles.actions}>
            <Pressable onPress={onClose} style={[styles.btnOutline, { borderColor: colors.border }]}>
              <Text style={{ color: colors.text, fontWeight: '600' }}>Cancel</Text>
            </Pressable>
            <Pressable
              disabled={saving || !title.trim()}
              onPress={() => void handleSave()}
              style={[styles.btnPrimary, { backgroundColor: colors.primary, opacity: saving || !title.trim() ? 0.5 : 1 }]}
            >
              <Text style={{ color: '#FFF', fontWeight: '700' }}>{saving ? 'Saving...' : 'Save Card'}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    padding: 20,
    gap: 12,
  },
  heading: { fontSize: 17, fontWeight: '700' },
  error: { fontSize: 12, fontWeight: '600' },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  pill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 4,
  },
  btnOutline: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  btnPrimary: {
    borderRadius: 12,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
});
