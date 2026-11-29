import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../lib/http';
import { serialize } from '../lib/serialize';
import { ownChildren } from '../lib/scope';
import { assertChildAccess, requireAuth } from '../middleware/auth';
import { doneInput, homeworkForChildren, setHomeworkDone } from '../services/homework';

/**
 * A family's view of homework: what their children's teams were given this
 * season, and their own tick per child.
 */
export const homeworkRouter = Router();
homeworkRouter.use(requireAuth);

// ---------------------------------------------------------------------------
// GET /api/homework?childId= — homework for the caller's children's teams
// ---------------------------------------------------------------------------
homeworkRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const query = z.object({ childId: z.string().optional() }).parse(req.query);
    res.json(serialize(await homeworkForChildren(ownChildren(req.user!.id, query.childId))));
  })
);

// ---------------------------------------------------------------------------
// PUT /api/homework/:id/done — { childId, done } tick or untick for one child
// ---------------------------------------------------------------------------
homeworkRouter.put(
  '/:id/done',
  asyncHandler(async (req, res) => {
    const body = doneInput.extend({ childId: z.string() }).parse(req.body);
    await assertChildAccess(req, body.childId);
    res.json(serialize(await setHomeworkDone(req.params.id, body.childId, body.done)));
  })
);
