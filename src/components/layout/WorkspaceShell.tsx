'use client';

import React from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { MotionConfig, motion } from 'motion/react';
import { AppShell, type NavKey } from './AppShell';
import { ToastStack } from '../ui/Primitives';
import { useErp } from '../../lib/erp/store';
import { PAGE_TRANSITION } from '../../lib/erp/format';
import { NAV_HREF, defaultNavForRole, navKeyFromPath } from '../../lib/navigation';

/**
 * Enveloppe applicative (client) : navigation par routes Next.js, animations
 * Motion désactivables via `prefers-reduced-motion`, pile de notifications.
 */
export function WorkspaceShell({ children }: { children: React.ReactNode }) {
  const { currentUser, toasts, dismissToast } = useErp();
  const pathname = usePathname();
  const router = useRouter();

  const activeNav: NavKey = navKeyFromPath(pathname) ?? defaultNavForRole(currentUser.role);
  const navigate = (key: NavKey) => {
    router.push(NAV_HREF[key]);
  };

  return (
    <MotionConfig reducedMotion="user">
      <AppShell activeNav={activeNav} onNavigate={navigate}>
        <motion.div key={pathname} {...PAGE_TRANSITION}>
          {children}
        </motion.div>
      </AppShell>
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </MotionConfig>
  );
}
