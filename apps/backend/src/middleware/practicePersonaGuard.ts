import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../lib/prisma.js';
import { ApiError } from '../lib/errors.js';
import { requireAuth } from './auth.js';
import { requireMembership } from './workspace.js';

/**
 * S7: a Sales Practice persona's platform agent changes ONLY through
 * `/practice/personas`, where the lead-only rules, the prompt template and the
 * scorecard's extraction set are enforced. Without this, any workspace member
 * could rewrite a persona's prompt, voice, tools, documents or extraction
 * through the generic agent API and quietly change how every practice call is
 * played and scored.
 *
 * Mounted once in `app.ts` on `/api/workspaces/:workspaceId/agents/:agentId`,
 * ahead of every generic agent router (agents, actions, documents, functions,
 * dictionaries, test sessions), so a write route added later is covered
 * whether or not its author remembered. Reads pass untouched.
 *
 * It answers 409 `AGENT_IS_PRACTICE_PERSONA` only to a caller the route itself
 * would have admitted: for a persona agent it runs `requireAuth` and
 * `requireMembership` first, so an outsider still gets the 401/403 the route
 * would give and learns nothing about which ids are personas.
 */
export function practicePersonaGuard(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }
  const agentId = String(req.params.agentId ?? '');
  const workspaceId = String(req.params.workspaceId ?? '');
  if (!agentId || !workspaceId) {
    next();
    return;
  }

  void (async () => {
    const persona = await prisma.practicePersona.findFirst({
      where: { agentId, agent: { workspaceId } },
      select: { name: true },
    });
    if (!persona) {
      next();
      return;
    }
    const refuse = () =>
      next(
        new ApiError(
          409,
          'AGENT_IS_PRACTICE_PERSONA',
          `This agent plays the Sales Practice customer "${persona.name}". Change it from Sales Practice → Personas.`,
        ),
      );
    await requireAuth(req, res, (authErr?: unknown) => {
      if (authErr) return next(authErr);
      if (res.headersSent) return;
      requireMembership()(req, res, (memberErr?: unknown) => {
        if (memberErr) return next(memberErr);
        refuse();
      });
    });
  })().catch(next);
}
