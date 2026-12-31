'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { X, Zap } from 'lucide-react';
import { SPRING_SNAPPY } from '../../lib/erp/format';
import { getPowerUpTasks, POWERUP_SPACE_LABEL } from '../../lib/erp/powerup';
import type { Role } from '../../lib/erp/types';
import type { NavKey } from './AppShell';

/**
 * Power-up mobile-first : bouton flottant en bas à droite, dans la zone du
 * pouce, qui déploie les 6 tâches primordiales de l'espace courant.
 *
 * Comportement demandé :
 * - position fixe en bas à droite, au-dessus de la barre d'onglets mobile
 *   (58 px + `env(safe-area-inset-bottom)`), 40 px du bord sur desktop ;
 * - un tap sur une tâche navigue vers le module puis **referme le power-up**
 *   (le panneau disparaît : la tâche est sélectionnée, il n'encombre plus
 *   l'écran) ;
 * - fermeture aussi au tap sur le fond, sur `Échap`, ou si le module actif
 *   change par un autre chemin (onglets, menu, recherche).
 *
 * Accessibilité : `aria-expanded` sur le déclencheur, panneau `role="dialog"`,
 * grille `role="menu"` et tuiles `role="menuitem"` avec libellé + infobulle,
 * focus déplacé sur la première tâche à l'ouverture et rendu au déclencheur à
 * la fermeture, défilement de la page gelé pendant l'ouverture.
 */
export function TaskPowerUp({
  role,
  tone,
  activeNav,
  badges,
  onSelect,
}: {
  role: Role;
  tone: 'boutique' | 'standard';
  activeNav: NavKey;
  badges?: Partial<Record<NavKey, number>>;
  onSelect: (key: NavKey) => void;
}) {
  const [open, setOpen] = useState(false);
  // Astuce de découverte : affichée une fois par navigateur, jamais sur un
  // écran déjà ouvert (aucune régression pour les utilisateurs habitués).
  const [hintVisible, setHintVisible] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const firstTaskRef = useRef<HTMLButtonElement>(null);
  const tasks = getPowerUpTasks(role);
  const boutique = tone === 'boutique';

  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  }, []);

  /** Sélection d'une tâche : navigation immédiate puis disparition du panneau. */
  const handleSelect = (key: NavKey) => {
    setOpen(false);
    onSelect(key);
  };

  // Un changement de module par un autre chemin (onglet, menu, recherche)
  // referme le panneau : il ne reste jamais ouvert sur un écran inattendu.
  useEffect(() => {
    setOpen(false);
  }, [activeNav]);

  useEffect(() => {
    if (open) {
      setHintVisible(false);
      return;
    }
    try {
      if (window.localStorage.getItem('pp_powerup_hint_seen') === '1') return;
    } catch {
      // Navigation privée : l'astuce reste purement visuelle, jamais bloquante.
    }
    setHintVisible(true);
    const timer = window.setTimeout(() => setHintVisible(false), 7000);
    return () => window.clearTimeout(timer);
  }, [open]);

  const dismissHint = useCallback(() => {
    setHintVisible(false);
    try {
      window.localStorage.setItem('pp_powerup_hint_seen', '1');
    } catch {
      // sans stockage local, l'astuce ne revient simplement pas dans la session
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close(true);
    };
    window.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    firstTaskRef.current?.focus();
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, close]);

  return (
    <>
      <AnimatePresence>
        {open && (
          <motion.div
            key="powerup-scrim"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => close(false)}
            aria-hidden="true"
            data-testid="powerup-scrim"
            className="fixed inset-0 z-40 bg-slate-950/40 backdrop-blur-[2px] lg:bg-slate-950/25 print:hidden"
          />
        )}
      </AnimatePresence>

      <div
        data-testid="task-powerup"
        className="fixed z-[46] right-3 bottom-[calc(58px_+_env(safe-area-inset-bottom)_+_0.75rem)] lg:right-6 lg:bottom-6 flex flex-col items-end gap-2.5 print:hidden"
      >
        <AnimatePresence>
          {open && (
            <motion.div
              key="powerup-panel"
              id="powerup-panel"
              role="dialog"
              aria-modal="true"
              aria-label={`Tâches rapides — ${POWERUP_SPACE_LABEL[role]}`}
              initial={{ opacity: 0, y: 16, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.97 }}
              transition={SPRING_SNAPPY}
              className="w-[min(92vw,21rem)] max-h-[min(62dvh,26rem)] overflow-y-auto rounded-2xl border-[1.5px] border-[var(--border-card-strong)] bg-[var(--bg-surface)]/97 backdrop-blur-xl overflow-hidden"
              style={{ boxShadow: 'var(--shadow-modal)' }}
            >
              <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-[var(--border-subtle)]">
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Tâches rapides
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {POWERUP_SPACE_LABEL[role]}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => close(true)}
                  aria-label="Fermer les tâches rapides"
                  className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div role="menu" aria-label="Tâches primordiales" className="grid grid-cols-3 gap-2 p-2.5">
                {tasks.map((task, index) => {
                  const Icon = task.icon;
                  const badge = badges?.[task.key] ?? 0;
                  const isActive = task.key === activeNav;
                  return (
                    <motion.button
                      key={task.key}
                      ref={index === 0 ? firstTaskRef : undefined}
                      type="button"
                      role="menuitem"
                      title={task.hint}
                      aria-label={`${task.label} — ${task.hint}`}
                      aria-current={isActive ? 'page' : undefined}
                      onClick={() => handleSelect(task.key)}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ ...SPRING_SNAPPY, delay: 0.02 * index }}
                      whileTap={{ scale: 0.94 }}
                      className={`relative flex flex-col items-center justify-center gap-1.5 min-h-[78px] rounded-xl border-[1.5px] px-1.5 py-2 text-center transition-colors cursor-pointer ${
                        isActive
                          ? boutique
                            ? 'border-teal-500/50 bg-teal-500/10 text-teal-800 dark:text-teal-200'
                            : 'border-sky-500/50 bg-sky-500/10 text-sky-800 dark:text-sky-200'
                          : 'border-[var(--border-card)] bg-[var(--bg-surface-muted)] text-slate-700 dark:text-slate-200 hover:border-[var(--border-card-strong)]'
                      }`}
                    >
                      <Icon
                        className={`w-5 h-5 shrink-0 ${
                          isActive
                            ? boutique
                              ? 'text-teal-700 dark:text-teal-300'
                              : 'text-sky-700 dark:text-sky-300'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      />
                      <span className="text-[11px] font-semibold leading-tight">{task.label}</span>
                      {badge > 0 && (
                        <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-amber-500 text-white text-[9px] font-bold flex items-center justify-center font-mono-num shadow-sm">
                          {badge > 99 ? '99+' : badge}
                        </span>
                      )}
                    </motion.button>
                  );
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {hintVisible && !open && (
            <motion.div
              key="powerup-hint"
              initial={{ opacity: 0, y: 8, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6, scale: 0.96 }}
              transition={SPRING_SNAPPY}
              data-testid="powerup-hint"
              className="flex items-center gap-1 max-w-[15rem] rounded-xl border-[1.5px] border-[var(--border-card-strong)] bg-[var(--bg-surface)] pl-3 pr-1.5 py-2 text-[11px] font-semibold leading-tight text-slate-700 dark:text-slate-200"
              style={{ boxShadow: 'var(--shadow-modal)' }}
            >
              <span className="min-w-0 flex-1">Accès rapide aux tâches de votre espace</span>
              <button
                type="button"
                onClick={dismissHint}
                aria-label="Masquer l’astuce"
                className="min-w-[28px] min-h-[28px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        <motion.button
          ref={triggerRef}
          type="button"
          onClick={() => {
            dismissHint();
            setOpen((value) => !value);
          }}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-controls="powerup-panel"
          aria-label={open ? 'Fermer les tâches rapides' : 'Ouvrir les tâches rapides'}
          data-testid="powerup-trigger"
          whileTap={{ scale: 0.92 }}
          whileHover={{ scale: 1.04 }}
          className={`relative flex items-center justify-center gap-2 h-14 px-4 min-w-14 rounded-full border-[1.5px] text-white shadow-xl transition-colors cursor-pointer ${
            boutique
              ? 'bg-gradient-to-br from-teal-600 to-emerald-500 border-teal-200/50 shadow-teal-950/30'
              : 'bg-gradient-to-br from-sky-600 to-sky-500 border-sky-300/40 shadow-sky-950/30'
          }`}
        >
          {!open && (
            <span
              aria-hidden="true"
              className={`absolute inset-0 rounded-full border-2 ${
                boutique ? 'border-teal-400/45' : 'border-sky-400/45'
              } animate-ping [animation-duration:2.6s]`}
            />
          )}
          <AnimatePresence mode="wait" initial={false}>
            {open ? (
              <motion.span
                key="close"
                initial={{ rotate: -90, opacity: 0 }}
                animate={{ rotate: 0, opacity: 1 }}
                exit={{ rotate: 90, opacity: 0 }}
                transition={{ duration: 0.14 }}
                className="relative z-10 flex items-center justify-center gap-2"
              >
                <X className="w-5 h-5" />
                <span className="text-xs font-bold tracking-tight">Fermer</span>
              </motion.span>
            ) : (
              <motion.span
                key="open"
                initial={{ rotate: 90, opacity: 0 }}
                animate={{ rotate: 0, opacity: 1 }}
                exit={{ rotate: -90, opacity: 0 }}
                transition={{ duration: 0.14 }}
                className="relative z-10 flex items-center justify-center gap-2"
              >
                <Zap className="w-5 h-5" />
                <span className="text-xs font-bold tracking-tight">Tâches</span>
              </motion.span>
            )}
          </AnimatePresence>
        </motion.button>
      </div>
    </>
  );
}
