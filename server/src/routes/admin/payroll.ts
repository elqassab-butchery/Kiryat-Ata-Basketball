import { Router } from 'express';
import { z } from 'zod';
import { rawPrisma } from '../../prisma';
import { ApiError, asyncHandler } from '../../lib/http';
import { serialize } from '../../lib/serialize';
import { isSuperAdmin } from '../../middleware/auth';
import { MONTH_RE, currentMonth, paidByMonth, payrollFor, payrollTotals } from '../../services/payroll';

/// Coach salaries — the super admin's alone (see services/payroll.ts).
export const adminPayrollRouter = Router();

adminPayrollRouter.use('/payroll', (req, _res, next) => {
  if (!isSuperAdmin(req.user)) return next(ApiError.forbidden('super_admin_only'));
  next();
});

const monthSchema = z.string().regex(MONTH_RE);
const methodSchema = z.enum(['CASH', 'CHECK', 'CREDIT_CARD', 'BANK_TRANSFER', 'MASLAKA', 'OTHER']);

// GET /api/admin/payroll?month=yyyy-MM — every coach's pay for the month
adminPayrollRouter.get(
  '/payroll',
  asyncHandler(async (req, res) => {
    const month = monthSchema.optional().parse(req.query.month) ?? currentMonth();
    const rows = await payrollFor(month);
    res.json(serialize({ month, totals: payrollTotals(rows), rows, history: await paidByMonth(month) }));
  })
);

// PUT /api/admin/payroll/rate/:userId — how a coach is paid
adminPayrollRouter.put(
  '/payroll/rate/:userId',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        payType: z.enum(['MONTHLY', 'HOURLY']),
        rate: z.coerce.number().min(0).max(100_000),
        notes: z.string().trim().max(300).nullable().optional(),
      })
      .parse(req.body);

    const user = await rawPrisma.user.findUnique({ where: { id: req.params.userId }, select: { role: true } });
    if (!user || user.role === 'PARENT' || user.role === 'PLAYER') throw ApiError.notFound('staff_not_found');

    const saved = await rawPrisma.coachPayRate.upsert({
      where: { userId: req.params.userId },
      create: { userId: req.params.userId, payType: body.payType, rate: body.rate, notes: body.notes ?? null },
      update: { payType: body.payType, rate: body.rate, notes: body.notes ?? null },
    });
    res.json(serialize(saved));
  })
);

// POST /api/admin/payroll/pay — mark one coach's month as paid (amount may be overridden)
adminPayrollRouter.post(
  '/payroll/pay',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        userId: z.string(),
        month: monthSchema,
        amount: z.coerce.number().min(0).max(1_000_000),
        hours: z.coerce.number().min(0).max(1000).nullable().optional(),
        method: methodSchema.default('BANK_TRANSFER'),
        notes: z.string().trim().max(300).nullable().optional(),
      })
      .parse(req.body);

    // Editing a month already paid keeps the day it was paid.
    const before = await rawPrisma.coachPayment.findUnique({ where: { userId_month: { userId: body.userId, month: body.month } } });
    const data = {
      amount: body.amount,
      hours: body.hours ?? null,
      method: body.method,
      notes: body.notes ?? null,
      status: 'PAID' as const,
      paidAt: before?.status === 'PAID' && before.paidAt ? before.paidAt : new Date(),
    };
    const saved = await rawPrisma.coachPayment.upsert({
      where: { userId_month: { userId: body.userId, month: body.month } },
      create: { userId: body.userId, month: body.month, ...data },
      update: data,
    });
    res.json(serialize(saved));
  })
);

// POST /api/admin/payroll/amount — change what a month comes to, without paying it
adminPayrollRouter.post(
  '/payroll/amount',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        userId: z.string(),
        month: monthSchema,
        amount: z.coerce.number().min(0).max(1_000_000),
        hours: z.coerce.number().min(0).max(1000).nullable().optional(),
        notes: z.string().trim().max(300).nullable().optional(),
      })
      .parse(req.body);
    const data = { amount: body.amount, hours: body.hours ?? null, notes: body.notes ?? null };
    const saved = await rawPrisma.coachPayment.upsert({
      where: { userId_month: { userId: body.userId, month: body.month } },
      create: { userId: body.userId, month: body.month, status: 'DUE', ...data },
      update: data,
    });
    res.json(serialize(saved));
  })
);

// POST /api/admin/payroll/pay-all — pay every coach still due this month, at the shown amounts
adminPayrollRouter.post(
  '/payroll/pay-all',
  asyncHandler(async (req, res) => {
    const body = z.object({ month: monthSchema, method: methodSchema.default('BANK_TRANSFER') }).parse(req.body);
    const due = (await payrollFor(body.month)).filter((r) => r.status === 'DUE' && r.amount > 0);
    const paidAt = new Date();

    await rawPrisma.$transaction(
      due.map((r) =>
        rawPrisma.coachPayment.upsert({
          where: { userId_month: { userId: r.id, month: body.month } },
          create: { userId: r.id, month: body.month, amount: r.amount, hours: r.monthHours, method: body.method, status: 'PAID', paidAt },
          update: { amount: r.amount, hours: r.monthHours, method: body.method, status: 'PAID', paidAt },
        })
      )
    );
    res.json({ paid: due.length });
  })
);

// POST /api/admin/payroll/unpay — undo a "paid" (the amount is kept)
adminPayrollRouter.post(
  '/payroll/unpay',
  asyncHandler(async (req, res) => {
    const body = z.object({ userId: z.string(), month: monthSchema }).parse(req.body);
    await rawPrisma.coachPayment.updateMany({
      where: { userId: body.userId, month: body.month },
      data: { status: 'DUE', paidAt: null, method: null },
    });
    res.json({ ok: true });
  })
);
