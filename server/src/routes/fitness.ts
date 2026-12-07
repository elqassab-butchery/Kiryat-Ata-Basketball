import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../lib/http';
import { serialize } from '../lib/serialize';
import { ownChildren } from '../lib/scope';
import { requireAuth } from '../middleware/auth';
import { fitnessForChildren } from '../services/fitness';

/**
 * A family's view of the physical measurements: their own children's history,
 * and nobody else's. Read-only — the club's staff record the tests.
 */
export const fitnessRouter = Router();
fitnessRouter.use(requireAuth);

// GET /api/fitness?childId= — the caller's children, each with every test
fitnessRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const query = z.object({ childId: z.string().optional() }).parse(req.query);
    res.json(serialize(await fitnessForChildren(ownChildren(req.user!.id, query.childId))));
  })
);
