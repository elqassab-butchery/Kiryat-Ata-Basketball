-- CreateTable
CREATE TABLE "Hall" (
    "id" TEXT NOT NULL,
    "sportId" TEXT NOT NULL,
    "nameHe" TEXT NOT NULL,
    "addressHe" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Hall_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Hall_sportId_nameHe_key" ON "Hall"("sportId", "nameHe");

-- AddForeignKey
ALTER TABLE "Hall" ADD CONSTRAINT "Hall_sportId_fkey" FOREIGN KEY ("sportId") REFERENCES "Sport"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Every place a sport already trains becomes one of its halls, so nothing has
-- to be typed in again.
INSERT INTO "Hall" ("id", "sportId", "nameHe", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, s."sportId", btrim(p."locationHe"), CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "PracticeSlot" p
JOIN "Group" g ON g."id" = p."groupId"
JOIN "Season" s ON s."id" = g."seasonId"
WHERE btrim(p."locationHe") <> ''
GROUP BY s."sportId", btrim(p."locationHe")
ON CONFLICT ("sportId", "nameHe") DO NOTHING;
