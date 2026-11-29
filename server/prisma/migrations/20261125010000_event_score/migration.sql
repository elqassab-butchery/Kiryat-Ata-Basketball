-- A played game's final score: ours, then the opponent's.
ALTER TABLE "Event" ADD COLUMN "ourScore" INTEGER;
ALTER TABLE "Event" ADD COLUMN "theirScore" INTEGER;
