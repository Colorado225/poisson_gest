import React from 'react';
import type { User } from '@/lib/erp/types';
import { buildSnapshot } from '@/server/dal/snapshot';
import { requirePageActor } from '@/server/auth/guards';
import { ErpProvider } from '@/lib/erp/store';
import { WorkspaceShell } from '@/components/layout/WorkspaceShell';

export const dynamic = 'force-dynamic';

/** Enveloppe commune aux trois espaces : session vérifiée côté serveur. */
export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const actor = await requirePageActor();
  const state = await buildSnapshot(actor);
  const currentUser: User = {
    id: actor.id,
    organizationId: actor.organizationId,
    name: actor.name,
    email: actor.email,
    role: actor.role,
    assignedSiteId: actor.siteId,
    isActive: actor.isActive,
    createdAt: new Date().toISOString(),
  };

  return (
    <ErpProvider initialState={state} currentUser={currentUser}>
      <WorkspaceShell>{children}</WorkspaceShell>
    </ErpProvider>
  );
}
