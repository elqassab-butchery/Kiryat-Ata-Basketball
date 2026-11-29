import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { ApiError, asyncHandler } from '../lib/http';
import { serialize } from '../lib/serialize';
import { assertChildAccess, requireAuth } from '../middleware/auth';
import { requireActiveSeason } from '../services/season';

/**
 * Forms a parent signs per child, per season. A new season deliberately
 * requires fresh signatures.
 *
 * Parents are asked for one form today: the club's personal registration form
 * (טופס רישום אישי), which carries the health declaration, media consent,
 * insurance notice and refund policy in one signature. The two older forms
 * stay accepted so anything already signed still reads back.
 */
export const formsRouter = Router();
formsRouter.use(requireAuth);

/// What parents are asked to fill in.
const ASKED_FORMS = ['REGISTRATION_FORM'] as const;
const CONSENT_TYPES = ['REGISTRATION_FORM', 'HEALTH_DECLARATION', 'CLUB_TERMS'] as const;

/// Israeli ID number check digit (ת"ז), so a mistyped number is caught at once.
function isValidIsraeliId(value: string): boolean {
  const id = value.padStart(9, '0');
  if (!/^\d{9}$/.test(id)) return false;
  const sum = [...id].reduce((acc, digit, i) => {
    const step = Number(digit) * ((i % 2) + 1);
    return acc + (step > 9 ? step - 9 : step);
  }, 0);
  return sum % 10 === 0;
}

/// The registration form, section by section as on the paper one. Every
/// declaration is a required "yes"; media consent is the parent's choice.
const registrationAnswers = z.object({
  school: z.string().trim().max(120).optional().default(''),
  parentName: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(6).max(30),
  secondaryPhone: z.string().trim().max(30).optional().default(''),
  email: z.string().trim().email().max(200).optional().or(z.literal('')).default(''),
  healthDeclared: z.literal(true),
  mediaConsent: z.boolean(),
  insuranceAcknowledged: z.literal(true),
  refundPolicyAcknowledged: z.literal(true),
  parentIdNumber: z
    .string()
    .trim()
    .refine((v) => isValidIsraeliId(v), 'invalid_id_number'),
  /// The parent's drawn signature. A small PNG — a few tens of KB — so it sits
  /// with the rest of the answers rather than in file storage.
  signatureImage: z
    .string()
    .max(400_000)
    .regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/),
});

/// Shape of the health declaration answers. Kept permissive: the club may
/// reword the questions, and old submissions must still render.
const healthAnswers = z.object({
  hasChronicIllness: z.boolean(),
  chronicIllnessDetails: z.string().max(500).optional().default(''),
  takesMedication: z.boolean(),
  medicationDetails: z.string().max(500).optional().default(''),
  hasAllergies: z.boolean(),
  allergyDetails: z.string().max(500).optional().default(''),
  hasHeartCondition: z.boolean(),
  hadFaintingOrSeizure: z.boolean(),
  hasDoctorApproval: z.boolean(),
  emergencyContactName: z.string().trim().min(2).max(80),
  emergencyContactPhone: z.string().trim().min(6).max(30),
  additionalNotes: z.string().max(1000).optional().default(''),
});

// ---------------------------------------------------------------------------
// GET /api/forms — what each child still needs
// ---------------------------------------------------------------------------
formsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const season = await requireActiveSeason();

    const children = await prisma.child.findMany({
      where: { parentId: req.user!.id, isActive: true, deletedAt: null },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        grade: true,
        gender: true,
        consents: {
          where: { seasonId: season.id },
          select: { id: true, type: true, acceptedAt: true, signedName: true, answers: true },
        },
      },
    });

    const items = children.map((child) => ({
      child: { id: child.id, firstName: child.firstName, lastName: child.lastName, grade: child.grade, gender: child.gender },
      forms: ASKED_FORMS.map((type) => {
        const signed = child.consents.find((c) => c.type === type);
        return {
          type,
          signed: Boolean(signed),
          acceptedAt: signed?.acceptedAt ?? null,
          signedName: signed?.signedName ?? null,
          answers: signed?.answers ?? null,
        };
      }),
    }));

    res.json(
      serialize({
        season,
        items,
        pendingCount: items.reduce((sum, i) => sum + i.forms.filter((f) => !f.signed).length, 0),
      })
    );
  })
);

// ---------------------------------------------------------------------------
// POST /api/forms — sign one form for one child
// ---------------------------------------------------------------------------
formsRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        childId: z.string(),
        type: z.enum(CONSENT_TYPES),
        signedName: z.string().trim().min(2).max(120),
        /// The registration form and the health declaration carry answers.
        answers: z.unknown().optional(),
        /// The regulations form is a single explicit acceptance.
        accepted: z.boolean().optional(),
      })
      .parse(req.body);

    await assertChildAccess(req, body.childId);
    const season = await requireActiveSeason();

    /*
     * Signed once, and that is the end of it.
     *
     * These are declarations, not preferences: a health declaration and a
     * signed acceptance of the club's terms are a statement of what was true
     * and what was agreed on the day it was made. Letting a parent quietly
     * rewrite one afterwards would mean the club could never say what it was
     * actually told — and a declaration that can be edited after a child is
     * hurt is not a declaration at all.
     *
     * Checked here for a clear answer, and caught again below on the unique
     * constraint, which is what actually holds when two taps race.
     */
    const already = await prisma.consent.findUnique({
      where: { childId_type_seasonId: { childId: body.childId, type: body.type, seasonId: season.id } },
      select: { acceptedAt: true },
    });
    if (already) throw ApiError.badRequest('form_already_signed', { signedAt: already.acceptedAt });

    let answers: unknown = null;

    if (body.type === 'REGISTRATION_FORM') {
      const parsed = registrationAnswers.safeParse(body.answers ?? {});
      if (!parsed.success) {
        const idWrong = parsed.error.issues.some((i) => i.path[0] === 'parentIdNumber');
        const signatureMissing = parsed.error.issues.some((i) => i.path[0] === 'signatureImage');
        throw ApiError.badRequest(
          idWrong ? 'invalid_id_number' : signatureMissing ? 'signature_required' : 'form_incomplete'
        );
      }
      answers = parsed.data;
    } else if (body.type === 'HEALTH_DECLARATION') {
      const parsed = healthAnswers.parse(body.answers ?? {});
      // A declaration is worthless without a doctor sign-off when there is a
      // condition the club needs to know about.
      if (
        (parsed.hasChronicIllness || parsed.hasHeartCondition || parsed.hadFaintingOrSeizure) &&
        !parsed.hasDoctorApproval
      ) {
        throw ApiError.badRequest('doctor_approval_required');
      }
      answers = parsed;
    } else if (!body.accepted) {
      throw ApiError.badRequest('terms_must_be_accepted');
    }

    // create, never upsert: there is no path here that overwrites a
    // signature. A new season asks for a new one, which is the point of the
    // season being part of the key.
    let consent;
    try {
      consent = await prisma.consent.create({
        data: {
          userId: req.user!.id,
          childId: body.childId,
          seasonId: season.id,
          type: body.type,
          signedName: body.signedName,
          answers: answers as object,
          ip: req.ip,
        },
      });
    } catch (err) {
      // Two submissions in flight at once: the check above passed for both,
      // the database let exactly one through. The loser is told the same
      // thing as anyone else arriving late.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw ApiError.badRequest('form_already_signed');
      }
      throw err;
    }

    // The health declaration doubles as the medical note the coach reads.
    if (body.type === 'HEALTH_DECLARATION') {
      const a = answers as z.infer<typeof healthAnswers>;
      const notes = [
        a.hasChronicIllness ? `מחלה כרונית: ${a.chronicIllnessDetails}` : '',
        a.takesMedication ? `תרופות: ${a.medicationDetails}` : '',
        a.hasAllergies ? `אלרגיות: ${a.allergyDetails}` : '',
        a.hasHeartCondition ? 'בעיית לב' : '',
        a.hadFaintingOrSeizure ? 'עילפון/פרכוסים' : '',
        a.additionalNotes,
      ]
        .filter(Boolean)
        .join(' | ');

      await prisma.child.update({
        where: { id: body.childId },
        data: { medicalNotes: notes || null },
      });
    }

    res.status(201).json(serialize(consent));
  })
);
