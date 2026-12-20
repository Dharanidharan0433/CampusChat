-- V8 Messaging, Media (Audio/Voice & Video), Group Permissions & Latency Indexes (100% additive/non-destructive)
ALTER TABLE "Conversation"
  ADD COLUMN IF NOT EXISTS "postingPolicy" TEXT NOT NULL DEFAULT 'ALL_MEMBERS',
  ADD COLUMN IF NOT EXISTS "membersCanInvite" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Attachment"
  ADD COLUMN IF NOT EXISTS "durationMs" INTEGER,
  ADD COLUMN IF NOT EXISTS "isVoiceNote" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS "ConversationParticipant_userId_deletedAt_archivedAt_idx"
  ON "ConversationParticipant"("userId", "deletedAt", "archivedAt");

CREATE INDEX IF NOT EXISTS "Message_conversationId_deletedAt_createdAt_idx"
  ON "Message"("conversationId", "deletedAt", "createdAt" DESC);

CREATE INDEX IF NOT EXISTS "Contact_contactUserId_idx" ON "Contact"("contactUserId");
CREATE INDEX IF NOT EXISTS "Contact_phoneNumber_idx" ON "Contact"("phoneNumber");
CREATE INDEX IF NOT EXISTS "Contact_email_idx" ON "Contact"("email");
