-- Homework (שיעורי בית / الواجبات): a coach or admin assigns something to
-- practise at home to a team, and each child's family (or the player) ticks
-- it off.

-- CreateTable
CREATE TABLE "Homework" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "dueDate" TIMESTAMP(3),
    "linkUrl" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Homework_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HomeworkCompletion" (
    "id" TEXT NOT NULL,
    "homeworkId" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "doneAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HomeworkCompletion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Homework_groupId_dueDate_idx" ON "Homework"("groupId", "dueDate");

-- CreateIndex
CREATE INDEX "HomeworkCompletion_childId_idx" ON "HomeworkCompletion"("childId");

-- CreateIndex
CREATE UNIQUE INDEX "HomeworkCompletion_homeworkId_childId_key" ON "HomeworkCompletion"("homeworkId", "childId");

-- AddForeignKey
ALTER TABLE "Homework" ADD CONSTRAINT "Homework_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "Group"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Homework" ADD CONSTRAINT "Homework_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HomeworkCompletion" ADD CONSTRAINT "HomeworkCompletion_homeworkId_fkey" FOREIGN KEY ("homeworkId") REFERENCES "Homework"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HomeworkCompletion" ADD CONSTRAINT "HomeworkCompletion_childId_fkey" FOREIGN KEY ("childId") REFERENCES "Child"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Keep the public API locked down, as the earlier migrations do for every table.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'ALTER TABLE public."Homework" ENABLE ROW LEVEL SECURITY';
    EXECUTE 'REVOKE ALL ON public."Homework" FROM anon, authenticated';
    EXECUTE 'ALTER TABLE public."HomeworkCompletion" ENABLE ROW LEVEL SECURITY';
    EXECUTE 'REVOKE ALL ON public."HomeworkCompletion" FROM anon, authenticated';
  END IF;
END $$;
