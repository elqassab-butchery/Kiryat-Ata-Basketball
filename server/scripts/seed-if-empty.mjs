/**
 * Seeds the demo data (admins, teams, players, payments, games, camps) on a
 * deploy — but only into an empty database.
 *
 * Runs at the end of the Render build. "Empty" means no season at all — not
 * no users: in DEMO_MODE the server makes a test coach and player on every
 * start, so a fresh database already has users before it has any teams. A
 * database with a season is left exactly as it is, so real data and an
 * admin's edits are never touched. Set SEED_ON_DEPLOY=false
 * to skip it entirely.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';

if (process.env.SEED_ON_DEPLOY === 'false') {
  console.log('[seed-if-empty] SEED_ON_DEPLOY=false — skipped.');
  process.exit(0);
}

const prisma = new PrismaClient();
let seasons;
try {
  seasons = await prisma.season.count();
} finally {
  await prisma.$disconnect();
}

if (seasons > 0) {
  console.log(`[seed-if-empty] database already has ${seasons} season(s) — left untouched.`);
  process.exit(0);
}

console.log('[seed-if-empty] empty database — seeding demo data...');
const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const result = spawnSync('npx', ['tsx', 'prisma/seed.ts'], { cwd: serverDir, stdio: 'inherit', shell: true });
process.exit(result.status ?? 1);
