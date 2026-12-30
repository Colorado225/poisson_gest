import React from 'react';
import { requirePageActor } from '@/server/auth/guards';

export default async function ShopLayout({ children }: { children: React.ReactNode }) {
  await requirePageActor(['SELLER']);
  return <>{children}</>;
}
