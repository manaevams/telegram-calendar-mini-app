ALTER TABLE "MeetingRequest"
ADD COLUMN "clientActionId" TEXT;

CREATE UNIQUE INDEX "MeetingRequest_userId_clientActionId_key"
ON "MeetingRequest"("userId", "clientActionId");
