-- AlterTable
ALTER TABLE "PersonalFolder" ADD COLUMN "communityId" UUID;

-- CreateIndex
CREATE INDEX "PersonalFolder_communityId_parentId_idx" ON "PersonalFolder"("communityId", "parentId");

-- AddForeignKey
ALTER TABLE "PersonalFolder" ADD CONSTRAINT "PersonalFolder_communityId_fkey" FOREIGN KEY ("communityId") REFERENCES "Community"("id") ON DELETE CASCADE ON UPDATE CASCADE;
