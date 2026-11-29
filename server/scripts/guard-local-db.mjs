/**
 * Refuses to go on unless DATABASE_URL points at a local database.
 *
 * Runs in front of every command that can drop, reset or rewrite data
 * (db:reset, db:migrate, db:push, db:seed, seed:test). The club's real data
 * sits in a hosted database, and server/.env has pointed a laptop at it — one
 * `npm run db:reset` from there would have wiped every family.
 *
 * Deploys are unaffected: `db:deploy` only applies migrations and is not
 * guarded. To run a guarded command against a hosted database on purpose, set
 * I_KNOW_THIS_IS_A_REMOTE_DB=yes for that one command.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, '..', '.env') });

const url = process.env.DATABASE_URL ?? '';
const local = /@(localhost|127\.0\.0\.1|\[::1\]|postgres|db)(:\d+)?\//.test(url);

if (!local && process.env.I_KNOW_THIS_IS_A_REMOTE_DB !== 'yes') {
  const host = url.replace(/^.*@/, '').replace(/[/?].*$/, '') || '(unset)';
  console.error(`\nRefusing: DATABASE_URL points at ${host}, not a local database.`);
  console.error('This command can delete or overwrite data. Point server/.env at a local database,');
  console.error('or run it with I_KNOW_THIS_IS_A_REMOTE_DB=yes if you really mean the hosted one.\n');
  process.exit(1);
}
