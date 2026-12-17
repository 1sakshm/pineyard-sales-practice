import type { Account, PendingInvite, Workspace } from '@/lib/types';

/**
 * Fixture data for the surface labs. Every composition under
 * `components/labs/surfaces/` renders from these, never from the backend, so
 * a screenshot of a lab page is reproducible. Other surfaces append their own
 * exports below; nothing here is rewritten.
 */

// ---- auth / onboarding / home ------------------------------------------------

export const LAB_ACCOUNT: Account = {
  id: 'acct_lab',
  email: 'dev@vocobase.com',
  name: 'Dev',
  imageUrl: null,
  credits: '1240000',
  createdAt: '2026-08-01T09:00:00.000Z',
};

export const LAB_WORKSPACE: Workspace = {
  id: 'ws_lab',
  name: 'Acme Support',
  slug: 'acme-support',
  color: '#4f46e5',
  role: 'ADMIN',
  isOwner: true,
  createdAt: '2026-08-01T09:00:00.000Z',
};

export const LAB_WORKSPACES: Workspace[] = [LAB_WORKSPACE];

/** The onboarding page's second branch: an account that was invited somewhere. */
export const LAB_INVITES: PendingInvite[] = [
  {
    id: 'inv_1',
    email: LAB_ACCOUNT.email,
    role: 'ADMIN',
    status: 'PENDING',
    createdAt: '2026-08-30T10:00:00.000Z',
    workspace: { id: 'ws_north', name: 'Northwind Sales', slug: 'northwind-sales', color: '#0d9488' },
  },
  {
    id: 'inv_2',
    email: LAB_ACCOUNT.email,
    role: 'MEMBER',
    status: 'PENDING',
    createdAt: '2026-08-31T15:30:00.000Z',
    workspace: { id: 'ws_glob', name: 'Globex Renewals', slug: 'globex-renewals', color: '#b45309' },
  },
];

/** The three facts the home status strip shows. Static: the overview page is operational. */
export type HomeFacts = {
  agents: number;
  activeCampaigns: number;
  callsThisWeek: number;
};

export const LAB_HOME_FACTS: HomeFacts = { agents: 4, activeCampaigns: 2, callsThisWeek: 318 };

export const LAB_HOME_EMPTY_FACTS: HomeFacts = { agents: 0, activeCampaigns: 0, callsThisWeek: 0 };
