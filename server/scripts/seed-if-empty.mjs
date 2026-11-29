/**
 * Seeds the demo data (admins, teams, players, payments, games, camps) on a
 * deploy — but only into an empty database.
 *
 * Runs at the end of the Render build. A database with even one user is left
 * exactly as it is, so real families and an admin's edits are never touched;
 * a brand-new database comes up with the full demo. Set SEED_ON_DEPLOY=false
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
let users;
try {
  users = await prisma.user.count();
} finally {
  await prisma.$disconnect();
}

if (users > 0) {
  console.log(`[seed-if-empty] database already has ${users} users — left untouched.`);
  process.exit(0);
}

console.log('[seed-if-empty] empty database — seeding demo data...');
const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const result = spawnSync('npx', ['tsx', 'prisma/seed.ts'], { cwd: serverDir, stdio: 'inherit', shell: true });
process.exit(result.status ?? 1);
