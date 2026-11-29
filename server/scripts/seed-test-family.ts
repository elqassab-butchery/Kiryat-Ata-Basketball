/**
 * Creates the club's test family, so WhatsApp can be exercised end to end
 * without messaging a real parent.
 *
 *   npm run seed:test -w server                 create or update
 *   npm run seed:test -w server -- --force      rename an account that already exists
 *   npm run seed:test -w server -- --remove     take the test data back out
 *
 * Safe to run twice: everything is matched on a natural key and updated rather
 * than duplicated.
 *
 * The test group is created with isActive: false. The admin screens list groups
 * regardless of that flag, so it stays selectable when sending a practice
 * change, while the public site filters on it — which keeps a group called
 * "test" off the club's homepage.
 *
 * Two guards, both learned the hard way: the phone number wanted for testing
 * turned out to already belong to a real account with a login history, a child
 * and a subscription, and this script renamed it without asking. So it now
 * refuses to rename a used account unless told twice, and --remove will not
 * delete a parent row at all — only the child, enrolment and group it created
 * itself. Getting rid of a real family is the admin panel's job, where there is
 * a confirmation and a restore.
 */
import { prisma } from '../src/prisma';
import { normalizePhone } from '../src/lib/phone';
import { getActiveSeason } from '../src/services/season';

const TEST_PHONE_LOCAL = '0528184457';
const PARENT_NAME = 'azmi test';
const CHILD_FIRST = 'sama';
const CHILD_LAST = 'test';
const GROUP_NAME_HE = 'בדיקה (test)';

/// Marks a parent row this script created, so --remove knows what is safe.
const CREATED_BY_MARKER = 'Test account for WhatsApp delivery checks. Safe to delete.';

async function remove(phone: string) {
  const parent = await prisma.user.findFirst({
    where: { phone },
    include: { children: { select: { id: true, firstName: true, lastName: true } } },
  });

  if (!parent) {
    console.log('  no account on that number');
  } else {
    const testChild = parent.children.find(
      (c) => c.firstName === CHILD_FIRST && c.lastName === CHILD_LAST
    );

    if (testChild) {
      // Enrolments and subscriptions cascade from the child row.
      await prisma.child.delete({ where: { id: testChild.id } });
      console.log(`  removed child ${CHILD_FIRST} ${CHILD_LAST}`);
    } else {
      console.log('  no test child on that account');
    }

    const others = parent.children.filter((c) => c.id !== testChild?.id);

    if (parent.notes === CREATED_BY_MARKER && others.length === 0) {
      await prisma.user.delete({ where: { id: parent.id } });
      console.log(`  removed the parent row this script created`);
    } else {
      // Never delete an account this script did not create. It may hold
      // payment history, and the admin panel is where removals belong.
      console.log(`  left the parent row alone: "${parent.fullName}"`);
      if (others.length > 0) {
        console.log(`    it has ${others.length} other child(ren) — not this script's to remove`);
      }
      if (parent.notes !== CREATED_BY_MARKER) {
        console.log('    it existed before this script ran');
      }
    }
  }

  const group = await prisma.group.findFirst({
    where: { nameHe: GROUP_NAME_HE },
    include: { _count: { select: { enrollments: true } } },
  });

  if (!group) {
    console.log('  no test group');
  } else if (group._count.enrollments > 0) {
    console.log(`  left group ${GROUP_NAME_HE} — it still has ${group._count.enrollments} enrolment(s)`);
  } else {
    await prisma.group.delete({ where: { id: group.id } });
    console.log(`  removed group ${GROUP_NAME_HE}`);
  }

  // Message history for that number is left alone on purpose: it is the record
  // of what the testing actually did, and it is what the inbox reads.
  const logs = await prisma.notificationLog.count({ where: { toPhone: phone } });
  if (logs > 0) console.log(`  left ${logs} message log rows in place`);
}

async function main() {
  const phone = normalizePhone(TEST_PHONE_LOCAL);
  const removing = process.argv.includes('--remove');
  const force = process.argv.includes('--force');

  console.log('');
  console.log(removing ? 'Removing the test family' : 'Seeding the test family');
  console.log(`  phone: ${phone}`);

  if (removing) {
    await remove(phone);
    console.log('');
    return;
  }

  const season = await getActiveSeason();
  if (!season) {
    console.error('  no active season — create one in the admin panel first.');
    process.exit(1);
  }
  console.log(`  season: ${season.nameHe}`);

  const existing = await prisma.user.findFirst({
    where: { phone },
    include: {
      children: { select: { id: true, firstName: true, lastName: true, deletedAt: true } },
      _count: { select: { children: true } },
    },
  });

  // An account someone has actually used is not ours to rename on a whim.
  const inUse = Boolean(existing && (existing.lastLogin || existing.email || existing._count.children > 0));

  if (existing && inUse && !force) {
    console.error('');
    console.error(`  STOP: ${phone} already belongs to an account that has been used.`);
    console.error(`    name:      ${existing.fullName}`);
    console.error(`    email:     ${existing.email ?? '(none)'}`);
    console.error(`    lastLogin: ${existing.lastLogin?.toISOString() ?? '(never)'}`);
    console.error(`    children:  ${existing.children.map((c) => `${c.firstName} ${c.lastName}`).join(', ') || '(none)'}`);
    console.error('');
    console.error('  Renaming it to "azmi test" would lose that name for good — it is not');
    console.error('  recorded anywhere else. Either pick an unused number, or re-run with');
    console.error('  --force if this really is the account you want to use for testing.');
    console.error('');
    process.exit(1);
  }

  const parent = existing
    ? await prisma.user.update({
        where: { id: existing.id },
        data: { fullName: PARENT_NAME, isActive: true },
      })
    : await prisma.user.create({
        data: {
          phone,
          fullName: PARENT_NAME,
          role: 'PARENT',
          locale: 'he',
          approval: 'APPROVED',
          approvedAt: new Date(),
          notes: CREATED_BY_MARKER,
        },
      });

  console.log(`  parent: ${parent.fullName} (${parent.id})${existing ? ' — existing account, renamed' : ' — created'}`);

  const existingGroup = await prisma.group.findFirst({
    where: { seasonId: season.id, nameHe: GROUP_NAME_HE },
  });

  const group = existingGroup
    ? await prisma.group.update({ where: { id: existingGroup.id }, data: { isActive: false } })
    : await prisma.group.create({
        data: {
          seasonId: season.id,
          nameAr: GROUP_NAME_HE,
          nameHe: GROUP_NAME_HE,
          descriptionAr: 'קבוצת בדיקה בלבד — אינה מוצגת באתר.',
          descriptionHe: 'קבוצת בדיקה בלבד — אינה מוצגת באתר.',
          grades: ['G4'],
          gender: 'MIXED',
          capacity: 5,
          sortOrder: 999,
          // Hidden from the public site, still selectable in the admin screens.
          isActive: false,
        },
      });
  console.log(`  group:  ${group.nameHe} (${group.id})`);

  const existingChild = await prisma.child.findFirst({
    where: { parentId: parent.id, firstName: CHILD_FIRST, lastName: CHILD_LAST },
  });

  const child = existingChild
    ? await prisma.child.update({
        where: { id: existingChild.id },
        data: { isActive: true, deletedAt: null },
      })
    : await prisma.child.create({
        data: {
          parentId: parent.id,
          firstName: CHILD_FIRST,
          lastName: CHILD_LAST,
          gender: 'FEMALE',
          grade: 'G4',
        },
      });
  console.log(`  child:  ${child.firstName} ${child.lastName} (${child.id})`);

  const enrollment = await prisma.enrollment.upsert({
    where: { childId_groupId_seasonId: { childId: child.id, groupId: group.id, seasonId: season.id } },
    update: { status: 'ACTIVE', leftAt: null },
    create: { childId: child.id, groupId: group.id, seasonId: season.id, status: 'ACTIVE' },
  });
  console.log(`  enrolled: ${enrollment.status}`);

  console.log('');
  console.log('  A practice change on this group now messages only this family.');
  console.log('');
}

void main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => void prisma.$disconnect());
