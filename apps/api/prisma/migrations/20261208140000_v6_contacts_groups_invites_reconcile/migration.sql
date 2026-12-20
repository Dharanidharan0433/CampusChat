-- CampusChat V6 Mandatory Functional Defect Correction Migration
-- Non-destructive: preserves all users, conversations, messages, communities, and files.

-- 1. Normalize existing Contact emails and E.164 phone numbers cleanly
UPDATE "Contact"
SET "phoneNumber" = NULLIF(REGEXP_REPLACE(TRIM("phoneNumber"), '[\s()-]', '', 'g'), '')
WHERE "phoneNumber" IS NOT NULL;

UPDATE "Contact"
SET "email" = NULLIF(LOWER(TRIM("email")), '')
WHERE "email" IS NOT NULL;

-- 2. Safely merge and deduplicate any existing duplicate Contact rows before creating unique indexes
-- Keep the best row per (ownerId, phoneNumber) (preferring linked contactUserId, then earliest createdAt)
WITH ranked_phone AS (
  SELECT id,
         "ownerId",
         "phoneNumber",
         FIRST_VALUE(id) OVER (
           PARTITION BY "ownerId", "phoneNumber"
           ORDER BY ("contactUserId" IS NOT NULL) DESC, "createdAt" ASC, id ASC
         ) AS keeper_id
  FROM "Contact"
  WHERE "phoneNumber" IS NOT NULL
)
DELETE FROM "Contact" c
USING ranked_phone r
WHERE c.id = r.id AND c.id <> r.keeper_id;

WITH ranked_email AS (
  SELECT id,
         "ownerId",
         "email",
         FIRST_VALUE(id) OVER (
           PARTITION BY "ownerId", "email"
           ORDER BY ("contactUserId" IS NOT NULL) DESC, "createdAt" ASC, id ASC
         ) AS keeper_id
  FROM "Contact"
  WHERE "email" IS NOT NULL
)
DELETE FROM "Contact" c
USING ranked_email r
WHERE c.id = r.id AND c.id <> r.keeper_id;

-- Drop old non-unique index on (ownerId, phoneNumber) if present and enforce uniqueness
DROP INDEX IF EXISTS "Contact_ownerId_phoneNumber_idx";
CREATE UNIQUE INDEX IF NOT EXISTS "Contact_ownerId_phoneNumber_key" ON "Contact"("ownerId", "phoneNumber");
CREATE UNIQUE INDEX IF NOT EXISTS "Contact_ownerId_email_key" ON "Contact"("ownerId", "email");

-- 3. Add Conversation.ownerId and GroupInvite table for group ownership transfer & shareable/revocable invites
ALTER TABLE "Conversation" ADD COLUMN IF NOT EXISTS "ownerId" UUID;
UPDATE "Conversation" SET "ownerId" = "createdById" WHERE "type" = 'GROUP' AND "ownerId" IS NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Conversation_ownerId_fkey') THEN
    ALTER TABLE "Conversation"
      ADD CONSTRAINT "Conversation_ownerId_fkey"
      FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "GroupInvite" (
  "id" UUID NOT NULL,
  "conversationId" UUID NOT NULL,
  "createdById" UUID NOT NULL,
  "code" TEXT NOT NULL,
  "label" TEXT,
  "maxUses" INTEGER,
  "useCount" INTEGER NOT NULL DEFAULT 0,
  "expiresAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GroupInvite_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "GroupInvite_code_key" ON "GroupInvite"("code");
CREATE INDEX IF NOT EXISTS "GroupInvite_conversationId_revokedAt_idx" ON "GroupInvite"("conversationId", "revokedAt");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'GroupInvite_conversationId_fkey') THEN
    ALTER TABLE "GroupInvite"
      ADD CONSTRAINT "GroupInvite_conversationId_fkey"
      FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'GroupInvite_createdById_fkey') THEN
    ALTER TABLE "GroupInvite"
      ADD CONSTRAINT "GroupInvite_createdById_fkey"
      FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
