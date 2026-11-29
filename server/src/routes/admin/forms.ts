import type { Locale, Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../env';
import { prisma } from '../../prisma';
import { ApiError, asyncHandler } from '../../lib/http';
import { serialize } from '../../lib/serialize';
import { isPlaceholderPhone } from '../../lib/phone';
import { requireActiveSeason } from '../../services/season';
import { siteUrl } from '../../lib/sport-context';
import { directMessage, formReminderMessage } from '../../services/messages';
import { enqueueWhatsApp } from '../../services/outbox';
import type { SendMessageInput } from '../../services/whatsapp';

/**
 * The registration form from the club's side: who has signed it this season,
 * what they answered, and a WhatsApp nudge for whoever has not.
 *
 * The list covers every active child, as the parents' own Forms tab does — a
 * child with no team yet is still asked to sign, so is still counted here.
 */
export const adminFormsRouter = Router();

const FORM = 'REGISTRATION_FORM' as const;
const ACTIVE_ENROLMENT = { in: ['ACTIVE' as const, 'PENDING' as const] };
/// Template name in NotificationLog, which is also how "last reminded" is read back.
const REMINDER_TEMPLATE = 'form_reminder';

/// Same word-by-word match as the people screens: "נועה כהן" finds the child
/// whichever order the names are typed in.
function childNameMatch(search: string): Prisma.ChildWhereInput {
  const words = search.trim().split(/\s+/).filter(Boolean).slice(0, 4);
  return {
    AND: words.map((word) => ({
      OR: [
        { firstName: { contains: word, mode: 'insensitive' as const } },
        { lastName: { contains: word, mode: 'insensitive' as const } },
        { parent: { fullName: { contains: word, mode: 'insensitive' as const } } },
      ],
    })),
  };
}

/// What staff may know about photos, without reading the rest of the answers.
function mediaConsentOf(answers: Prisma.JsonValue | null): boolean | null {
  return answers && typeof answers === 'object' && !Array.isArray(answers) && 'mediaConsent' in answers
    ? Boolean(answers.mediaConsent)
    : null;
}

/// A parent the club can actually message: a real number on a live account.
function reachable(parent: { phone: string; isActive: boolean; deletedAt: Date | null }): boolean {
  return parent.isActive && !parent.deletedAt && !isPlaceholderPhone(parent.phone);
}

// ---------------------------------------------------------------------------
// GET /api/admin/forms?status=all|signed|unsigned&groupId=&search=
// ---------------------------------------------------------------------------
adminFormsRouter.get(
  '/forms',
  asyncHandler(async (req, res) => {
    const query = z
      .object({
        status: z.enum(['all', 'signed', 'unsigned']).default('all'),
        groupId: z.string().optional(),
        search: z.string().trim().optional(),
      })
      .parse(req.query);

    const season = await requireActiveSeason();
    const signedThisSeason = { some: { type: FORM, seasonId: season.id } };

    // The counts on the filter chips follow the team and the search, so they
    // always add up to what "all" shows.
    const base: Prisma.ChildWhereInput = {
      isActive: true,
      deletedAt: null,
      ...(query.groupId
        ? { enrollments: { some: { groupId: query.groupId, seasonId: season.id, status: ACTIVE_ENROLMENT } } }
        : {}),
      ...(query.search ? childNameMatch(query.search) : {}),
    };

    const where: Prisma.ChildWhereInput =
      query.status === 'signed'
        ? { ...base, consents: signedThisSeason }
        : query.status === 'unsigned'
          ? { ...base, consents: { none: { type: FORM, seasonId: season.id } } }
          : base;

    const [children, all, signed] = await Promise.all([
      prisma.child.findMany({
        where,
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
        take: 1000,
        select: {
          id: true,
          firstName: true,
          lastName: true,
          grade: true,
          gender: true,
          parent: { select: { id: true, fullName: true, phone: true, isActive: true, deletedAt: true } },
          enrollments: {
            where: { seasonId: season.id, status: ACTIVE_ENROLMENT },
            select: { group: { select: { id: true, nameAr: true, nameHe: true, color: true } } },
          },
          consents: {
            where: { type: FORM, seasonId: season.id },
            select: { acceptedAt: true, signedName: true, answers: true },
          },
        },
      }),
      prisma.child.count({ where: base }),
      prisma.child.count({ where: { ...base, consents: signedThisSeason } }),
    ]);

    // The last reminder each family got, so a second press is a decision
    // rather than an accident.
    const parentIds = [...new Set(children.map((c) => c.parent.id))];
    const reminders = await prisma.notificationLog.groupBy({
      by: ['userId'],
      where: { userId: { in: parentIds }, template: REMINDER_TEMPLATE, status: { not: 'FAILED' } },
      _max: { createdAt: true },
    });
    const lastReminded = new Map(reminders.map((r) => [r.userId, r._max.createdAt]));

    res.json(
      serialize({
        season: { id: season.id, nameAr: season.nameAr, nameHe: season.nameHe },
        counts: { all, signed, unsigned: all - signed },
        items: children.map((child) => {
          const form = child.consents[0];
          return {
            child: { id: child.id, firstName: child.firstName, lastName: child.lastName, grade: child.grade, gender: child.gender },
            parent: {
              id: child.parent.id,
              fullName: child.parent.fullName,
              phone: child.parent.phone,
              reachable: reachable(child.parent),
            },
            groups: child.enrollments.map((e) => e.group),
            form: form
              ? { acceptedAt: form.acceptedAt, signedName: form.signedName, mediaConsent: mediaConsentOf(form.answers) }
              : null,
            lastRemindedAt: lastReminded.get(child.parent.id) ?? null,
          };
        }),
      })
    );
  })
);

// ---------------------------------------------------------------------------
// GET /api/admin/forms/:childId — the signed form in full
// ---------------------------------------------------------------------------
adminFormsRouter.get(
  '/forms/:childId',
  asyncHandler(async (req, res) => {
    const season = await requireActiveSeason();

    const child = await prisma.child.findUnique({
      where: { id: req.params.childId },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        grade: true,
        gender: true,
        consents: {
          where: { type: FORM, seasonId: season.id },
          select: { acceptedAt: true, signedName: true, answers: true, user: { select: { fullName: true, phone: true } } },
        },
      },
    });

    if (!child) throw ApiError.notFound('child_not_found');
    const { consents, ...rest } = child;

    res.json(
      serialize({
        season: { nameAr: season.nameAr, nameHe: season.nameHe },
        child: rest,
        form: consents[0] ?? null,
      })
    );
  })
);

// ---------------------------------------------------------------------------
// POST /api/admin/forms/remind — WhatsApp the form's link to families
// ---------------------------------------------------------------------------
adminFormsRouter.post(
  '/forms/remind',
  asyncHandler(async (req, res) => {
    const body = z.object({ childIds: z.array(z.string()).min(1).max(1000) }).parse(req.body);
    const season = await requireActiveSeason();

    const children = await prisma.child.findMany({
      where: { id: { in: body.childIds }, isActive: true, deletedAt: null },
      select: {
        id: true,
        firstName: true,
        parent: { select: { id: true, fullName: true, phone: true, locale: true, isActive: true, deletedAt: true } },
        consents: { where: { type: FORM, seasonId: season.id }, select: { id: true } },
      },
    });

    // Checked again here rather than trusted from the screen: a form may have
    // been signed since the list was loaded, and that family should not be
    // chased for it.
    let alreadySigned = 0;
    let unreachable = 0;
    const families = new Map<string, { phone: string; fullName: string; locale: Locale; names: string[] }>();

    for (const child of children) {
      if (child.consents.length > 0) {
        alreadySigned += 1;
        continue;
      }
      if (!reachable(child.parent)) {
        unreachable += 1;
        continue;
      }
      const family = families.get(child.parent.id) ?? {
        phone: child.parent.phone,
        fullName: child.parent.fullName,
        locale: child.parent.locale,
        names: [],
      };
      family.names.push(child.firstName);
      families.set(child.parent.id, family);
    }

    // One message per family, naming every child of theirs still missing it.
    const url = siteUrl('/app/forms');
    const messages: SendMessageInput[] = [...families].map(([userId, family]) => {
      const text = formReminderMessage(
        {
          parentName: family.fullName,
          childNames: family.names,
          season: season.nameHe,
          url,
        }
      );

      return {
        to: family.phone,
        userId,
        template: REMINDER_TEMPLATE,
        body: directMessage(text),
        // Club-initiated, so outside any reply window: it rides the general
        // template, whose {{1}} is the whole text.
        contentSid: env.TWILIO_DIRECT_TEMPLATE_SID || undefined,
        contentVariables: env.TWILIO_DIRECT_TEMPLATE_SID ? { '1': text } : undefined,
      };
    });

    // The outbox drops anything identical sent in the last few hours, which is
    // what stops a double press from messaging a family twice.
    const queued = await enqueueWhatsApp(messages);

    res.json({
      queued,
      families: families.size,
      recentlySent: families.size - queued,
      alreadySigned,
      unreachable,
    });
  })
);
