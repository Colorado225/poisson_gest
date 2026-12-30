import React from 'react';
import { requirePageActor } from '@/server/auth/guards';

export default async function OwnerLayout({ children }: { children: React.ReactNode }) {
  await requirePageActor(['OWNER']);
  return <>{children}</>;
}
