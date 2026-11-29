-- Games copied from a team's league page carry the association's game id.
ALTER TABLE "Event" ADD COLUMN "externalId" TEXT;

CREATE UNIQUE INDEX "Event_groupId_externalId_key" ON "Event"("groupId", "externalId");
