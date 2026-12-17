import { Router, type Request } from 'express';
import { ApiError, asyncHandler } from '../lib/errors.js';
import { parseBody } from '../lib/validate.js';
import { practiceOf, practiceRead, practiceWrite } from '../middleware/practiceGate.js';
import { callDetail } from '../services/practiceReports.js';
import {
  addNote,
  deleteNote,
  listNotes,
  noteSchema,
  overrideCriterion,
  overrideSchema,
  revertOverride,
  reviewQueue,
  reviewQueueQuery,
  reviewSchema,
  setReviewed,
  updateNote,
} from '../services/practiceReview.js';

/**
 * Score overrides, review and coaching notes (v2 spec §5.6). Lead and super
 * admin only, through `practiceGate`. Nothing here is reachable by a rep.
 */
export const practiceReviewRoutes: Router = Router();

const base = '/:workspaceId/practice';

async function detailOf(req: Request, callId: string) {
  const { workspaceId, scope } = practiceOf(req);
  const detail = await callDetail(workspaceId, callId, scope);
  if (!detail) throw new ApiError(404, 'NOT_FOUND', 'Practice call not found.');
  return detail;
}

practiceReviewRoutes.patch(
  `${base}/calls/:callId/criteria/:key`,
  ...practiceWrite,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope, account } = practiceOf(req);
    const sessionId = String(req.params.callId);
    await overrideCriterion({
      workspaceId,
      scope,
      account,
      sessionId,
      key: String(req.params.key),
      body: parseBody(overrideSchema, req.body),
    });
    res.json({ success: true, data: await detailOf(req, sessionId) });
  }),
);

practiceReviewRoutes.delete(
  `${base}/calls/:callId/criteria/:key/override`,
  ...practiceWrite,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope, account } = practiceOf(req);
    const sessionId = String(req.params.callId);
    await revertOverride({ workspaceId, scope, account, sessionId, key: String(req.params.key) });
    res.json({ success: true, data: await detailOf(req, sessionId) });
  }),
);

practiceReviewRoutes.post(
  `${base}/calls/:callId/review`,
  ...practiceWrite,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope, account } = practiceOf(req);
    const sessionId = String(req.params.callId);
    const { reviewed } = parseBody(reviewSchema, req.body);
    await setReviewed({ workspaceId, scope, account, sessionId, reviewed });
    res.json({ success: true, data: await detailOf(req, sessionId) });
  }),
);

practiceReviewRoutes.get(
  `${base}/calls/:callId/notes`,
  ...practiceRead,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope, account } = practiceOf(req);
    res.json({ success: true, data: await listNotes(workspaceId, scope, account, String(req.params.callId)) });
  }),
);

practiceReviewRoutes.post(
  `${base}/calls/:callId/notes`,
  ...practiceWrite,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope, account } = practiceOf(req);
    const { body } = parseBody(noteSchema, req.body);
    res.status(201).json({ success: true, data: await addNote(workspaceId, scope, account, String(req.params.callId), body) });
  }),
);

practiceReviewRoutes.patch(
  `${base}/calls/:callId/notes/:noteId`,
  ...practiceWrite,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope, account } = practiceOf(req);
    const { body } = parseBody(noteSchema, req.body);
    res.json({
      success: true,
      data: await updateNote(workspaceId, scope, account, String(req.params.callId), String(req.params.noteId), body),
    });
  }),
);

practiceReviewRoutes.delete(
  `${base}/calls/:callId/notes/:noteId`,
  ...practiceWrite,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope, account } = practiceOf(req);
    await deleteNote(workspaceId, scope, account, String(req.params.callId), String(req.params.noteId));
    res.status(204).end();
  }),
);

practiceReviewRoutes.get(
  `${base}/review-queue`,
  ...practiceRead,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope } = practiceOf(req);
    const q = parseBody(reviewQueueQuery, { page: req.query.page, limit: req.query.limit, reason: req.query.reason });
    res.json({ success: true, data: await reviewQueue(workspaceId, scope, q) });
  }),
);
