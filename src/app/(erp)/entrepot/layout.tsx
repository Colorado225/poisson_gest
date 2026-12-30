import React from 'react';
import { requirePageActor } from '@/server/auth/guards';

export default async function CentralLayout({ children }: { children: React.ReactNode }) {
  await requirePageActor(['CENTRAL_MANAGER']);
  return <>{children}</>;
}
