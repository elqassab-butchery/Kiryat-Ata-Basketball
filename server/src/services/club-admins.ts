import { rawPrisma } from '../prisma';
import { normalizePhone } from '../lib/phone';

/**
 * The club's named admins — full admins, with every permission the main
 * admin has (no sport of their own, so salaries, site texts and staff too).
 *
 * Ensured on every server start, so they exist on the live database without
 * anyone running the seed against it. Missing accounts are created; a number
 * already on file with another role (say, a parent who signed up first) is
 * made an admin. Names, emails and anything else edited later in the admin
 * panel are left alone. To remove someone's admin rights for good, take them
 * off this list as well as off their account.
 */
export const CLUB_ADMINS: { phone: string; fullName: string }[] = [
  { phone: '0526595877', fullName: 'אבי נניקשוילי' },
  { phone: '0523301367', fullName: 'גל קסטיאל' },
];

export async function ensureClubAdmins(): Promise<void> {
  for (const admin of CLUB_ADMINS) {
    const phone = normalizePhone(admin.phone);
    const existing = await rawPrisma.user.findUnique({ where: { phone }, select: { id: true, role: true, sportId: true } });

    if (!existing) {
      await rawPrisma.user.create({
        data: {
          phone,
          fullName: admin.fullName,
          role: 'ADMIN',
          sportId: null,
          locale: 'he',
          approval: 'APPROVED',
          approvedAt: new Date(),
        },
      });
      console.log(`[admins] created ${admin.fullName} ${admin.phone}`);
      continue;
    }

    if (existing.role !== 'ADMIN' || existing.sportId !== null) {
      await rawPrisma.user.update({
        where: { id: existing.id },
        data: { role: 'ADMIN', sportId: null, isActive: true, deletedAt: null, approval: 'APPROVED' },
      });
      console.log(`[admins] made ${admin.fullName} ${admin.phone} an admin`);
    }
  }
}
