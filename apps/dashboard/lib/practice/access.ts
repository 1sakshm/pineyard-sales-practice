import type { Me, Workspace } from '@/lib/types';

/**
 * Who sees what, worked out from `/api/me` (Combined PRD, "What the dashboard
 * shows"). Pure, so the side rail, the shell and the redirect agree.
 *
 * - Voice agents: anyone with a workspace role (or a super admin inside one).
 * - Sales Practice: sales leads (`products.salesPractice`) and super admins.
 *   Workspace ADMIN/MEMBER roles do NOT grant it.
 * - Neither, but a sales agent: "This account is for practice only".
 *
 * UX only; the backend refuses everyone else.
 */

export function leadWorkspaces(me: Me | null | undefined): NonNullable<Me['products']>['salesPractice'] {
  return me?.products?.salesPractice ?? [];
}

export function isSuperAdmin(me: Me | null | undefined): boolean {
  return me?.account.isSuperAdmin === true;
}

export function canSeeSalesPractice(me: Me | null | undefined): boolean {
  return isSuperAdmin(me) || leadWorkspaces(me).length > 0;
}

/** Holds nothing in the dashboard but practises in the agents' app. */
export function isPracticeOnly(me: Me | null | undefined): boolean {
  if (!me) return false;
  return me.workspaces.length === 0 && leadWorkspaces(me).length === 0 && me.products?.practiceAgent === true;
}

/**
 * Workspace invitations still waiting on this person (S27). Onboarding is the
 * only page that lists them, and an account with Sales Practice is never sent
 * there, so the shell has to say they exist.
 */
export function pendingInvitesOf(me: Me | null | undefined): Me['pendingInvites'] {
  return (me?.pendingInvites ?? []).filter((invite) => !invite.status || invite.status === 'PENDING');
}

/** Somewhere to go other than onboarding, though they belong to no workspace. */
export function hasProductWithoutWorkspace(me: Me | null | undefined): boolean {
  return leadWorkspaces(me).length > 0 || me?.products?.practiceAgent === true;
}

/**
 * The practice app's address, only if it is a plain http(s) URL. It comes
 * from the backend's config and lands in an `href`, where a `javascript:` or
 * `data:` value would run script in this origin; anything else is no link.
 */
export function safePracticeAppUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    // The parsed form, so what the browser follows is exactly what was checked.
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Where `/sales-practice` with no id goes: the active workspace if the person
 * is a super admin or a lead there, else their first lead workspace.
 */
export function practiceHomeWorkspace(me: Me | null | undefined, active: Workspace | null): string | null {
  const leads = leadWorkspaces(me);
  if (active && (isSuperAdmin(me) || leads.some((w) => w.workspaceId === active.id))) return active.id;
  return leads[0]?.workspaceId ?? null;
}
