import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Anchor, ArrowRight, ShieldCheck, Store, Warehouse, UserCheck, Sun, Moon } from 'lucide-react';
import { IMG_HERO_PORT } from '../../lib/erp/seed';
import { useErp } from '../../lib/erp/store';
import {
  CARD_HOVER_PROPS,
  EASE_PREMIUM,
  formatRoleLabel,
  STAGGER_CONTAINER,
  STAGGER_ITEM,
} from '../../lib/erp/format';

export function LoginView() {
  const { state, signInAsUser, signInByEmail, theme, toggleTheme } = useErp();
  const [email, setEmail] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    signInByEmail(email);
  };

  const roleIcon = (role: string) => {
    if (role === 'OWNER') return <ShieldCheck className="w-5 h-5 text-sky-600 dark:text-sky-300" />;
    if (role === 'CENTRAL_MANAGER') return <Warehouse className="w-5 h-5 text-teal-600 dark:text-teal-300" />;
    return <Store className="w-5 h-5 text-amber-600 dark:text-amber-300" />;
  };

  return (
    <div className="min-h-dvh grid lg:grid-cols-12 bg-[var(--bg-canvas)]">
      {/* Desktop Left Cinematic Hero */}
      <div className="relative hidden lg:flex lg:col-span-7 flex-col justify-between p-10 overflow-hidden bg-[#061524] shadow-2xl">
        <motion.img
          initial={{ scale: 1.06, opacity: 0.55 }}
          animate={{ scale: 1, opacity: 0.72 }}
          transition={{ duration: 0.9, ease: EASE_PREMIUM }}
          src={IMG_HERO_PORT}
          alt="Port autonome et entrepôt frigorifique d'Abidjan"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#061524] via-[#061524]/55 to-[#061524]/30" />

        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: EASE_PREMIUM }}
          className="relative z-10 flex items-center gap-3"
        >
          <div className="w-11 h-11 rounded-2xl bg-sky-500/25 border border-sky-300/40 flex items-center justify-center text-sky-200 backdrop-blur-md shadow-lg">
            <Anchor className="w-5 h-5" />
          </div>
          <span className="font-display text-lg font-bold tracking-tight text-white">
            PoissonneriePro CI
          </span>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.1, ease: EASE_PREMIUM }}
          className="relative z-10 max-w-xl space-y-5"
        >
          <h1 className="font-display text-4xl font-bold tracking-tight text-white leading-tight">
            Pilotage intégral de l’entrepôt central aux boutiques de détail.
          </h1>
          <p className="text-sm text-slate-200/90 leading-relaxed max-w-lg">
            Un système unique pour suivre les arrivages du port, contrôler les lots FEFO/FIFO,
            valider chaque réapprovisionnement, automatiser les promotions à quota et piloter la marge en FCFA.
          </p>
          <div className="pt-4 border-t border-white/15 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-200/85">
            <span>Entrepôt Central Vridi</span>
            <span aria-hidden="true">·</span>
            <span>Boutique A Cocody</span>
            <span aria-hidden="true">·</span>
            <span>Boutique B Yopougon</span>
          </div>
        </motion.div>
      </div>

      {/* Right / Mobile Auth Panel */}
      <div className="lg:col-span-5 flex flex-col justify-between pb-safe">
        {/* Mobile Compact Hero Banner */}
        <div className="relative lg:hidden h-44 sm:h-52 overflow-hidden bg-[#061524] flex flex-col justify-between p-4 shadow-xl">
          <img
            src={IMG_HERO_PORT}
            alt="Entrepôt frigorifique d'Abidjan"
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover opacity-65"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#061524] via-[#061524]/45 to-[#061524]/25" />

          <div className="relative z-10 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-sky-500/25 border border-sky-300/40 flex items-center justify-center text-sky-200 backdrop-blur-md">
                <Anchor className="w-4 h-4" />
              </div>
              <span className="font-display font-bold text-white tracking-tight">
                PoissonneriePro CI
              </span>
            </div>
            <motion.button
              whileTap={{ scale: 0.9 }}
              onClick={toggleTheme}
              className="min-w-[40px] min-h-[40px] rounded-xl border border-white/25 bg-black/30 text-white backdrop-blur-md flex items-center justify-center cursor-pointer"
              aria-label="Basculer le thème"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </motion.button>
          </div>

          <div className="relative z-10">
            <h1 className="font-display text-lg font-bold text-white leading-snug">
              Gestion mobile entrepôt & boutiques
            </h1>
            <p className="text-[11px] text-slate-200/90 mt-0.5">
              Vridi · Cocody · Yopougon
            </p>
          </div>
        </div>

        {/* Desktop theme toggle row */}
        <div className="hidden lg:flex items-center justify-end p-8 pb-0">
          <motion.button
            whileHover={{ scale: 1.06, rotate: 8 }}
            whileTap={{ scale: 0.92 }}
            onClick={toggleTheme}
            className="erp-btn-secondary !px-3"
            aria-label="Basculer le thème"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </motion.button>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 20, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.32, ease: EASE_PREMIUM }}
          className="w-full max-w-md mx-auto px-4 sm:px-6 -mt-5 lg:mt-auto lg:my-auto py-4 lg:py-8 relative z-20"
        >
          <div className="erp-card p-5 sm:p-7 space-y-5">
            <div className="space-y-1">
              <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
                Accéder à l’espace ERP
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                Connectez-vous avec votre email ou choisissez un profil de démonstration locale.
              </p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3">
              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Adresse email professionnelle
                </span>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="proprietaire@poissonneriepro.ci"
                  className="erp-input"
                />
              </label>
              <button type="submit" className="erp-btn-primary w-full">
                Se connecter
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>

            <div className="space-y-3 pt-4 border-t border-[var(--border-subtle)]">
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Accès rapide par rôle
              </div>
              <motion.div {...STAGGER_CONTAINER} className="space-y-2.5">
                {state.users
                  .filter((u) => u.isActive)
                  .map((u) => {
                    const site = state.sites.find((s) => s.id === u.assignedSiteId);
                    return (
                      <motion.button
                        key={u.id}
                        {...STAGGER_ITEM}
                        {...CARD_HOVER_PROPS}
                        onClick={() => signInAsUser(u.id)}
                        className="w-full min-h-[58px] flex items-center justify-between gap-3 p-3.5 rounded-2xl border-[1.5px] border-[var(--border-card)] bg-[var(--bg-surface-muted)]/70 hover:bg-[var(--bg-surface)] hover:border-[var(--border-card-strong)] transition-colors text-left cursor-pointer"
                        style={{ boxShadow: 'var(--shadow-card-flat)' }}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-10 h-10 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-sm flex items-center justify-center shrink-0">
                            {roleIcon(u.role)}
                          </div>
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-slate-900 dark:text-slate-50 truncate">
                              {u.name}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                              {formatRoleLabel(u.role)}
                              {site ? ` · ${site.name}` : ' · Tous établissements'}
                            </div>
                          </div>
                        </div>
                        <UserCheck className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                      </motion.button>
                    );
                  })}
              </motion.div>
            </div>
          </div>
        </motion.div>

        <div className="px-6 py-4 text-center lg:text-left text-[11px] text-slate-500 dark:text-slate-400">
          Stockage local navigateur · Unités : Pièce et Kilogramme uniquement
        </div>
      </div>
    </div>
  );
}
