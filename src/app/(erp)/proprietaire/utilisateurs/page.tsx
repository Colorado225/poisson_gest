import React from 'react';
import { Metadata } from 'next';
import { getActor } from '@/server/auth/session';
import { requirePageActor } from '@/server/auth/guards';
import { listUsersAction, listSitesForAssignmentAction } from '@/server/actions/user-management.actions';
import { UserManagementTable } from '@/components/owner/UserManagementTable';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Gestion des utilisateurs — PoissonneriePro CI',
};

export default async function UserManagementPage() {
  const actor = await getActor();
  requirePageActor(actor, ['OWNER']);

  const [usersResult, sitesResult] = await Promise.all([
    listUsersAction(),
    listSitesForAssignmentAction(),
  ]);

  const users = usersResult.ok ? usersResult.data : [];
  const sites = sitesResult.ok ? sitesResult.data : [];

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Gestion des utilisateurs</h1>
        <p className="text-muted-foreground mt-1">
          Attribuez des rôles et des sites aux membres de l'équipe
        </p>
      </div>
      <UserManagementTable users={users} sites={sites} />
    </div>
  );
}