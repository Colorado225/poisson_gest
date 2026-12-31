'use client';

import React, { useActionState, useState } from 'react';
import { motion } from 'motion/react';
import { Anchor, ArrowRight, Loader2, ShieldCheck, Store, Warehouse } from 'lucide-react';
import type { Role, SiteType } from '../../lib/erp/types';
import { IMG_HERO_ENTREPOT } from '../../lib/assets';
import { EASE_PREMIUM, STAGGER_CONTAINER, STAGGER_ITEM } from '../../lib/erp/format';
import { signInAction, signInDemoAction, type AuthActionState } from '@/server/actions/auth.actions';
import { Button } from '../ui/shadcn/button';
import { Input } from '../ui/shadcn/input';
import { Label } from '../ui/shadcn/label';

export type DemoAccount = {
  id: string;
  name: string;
  role: Role;
  siteName: string;
};

const initialState: AuthActionState = { ok: true };

const roleIcon = (role: Role) => {
  if (role === 'OWNER') return <ShieldCheck className="w-4 h-4 text-sky-500" />;
  if (role === 'CENTRAL_MANAGER') return <Warehouse className="w-4 h-4 text-teal-500" />;
  return <Store className="w-4 h-4 text-amber-500" />;
};

const roleLabel = (role: Role) =>
  role === 'OWNER' ? 'Propriétaire' : role === 'CENTRAL_MANAGER' ? 'Responsable entrepôt' : 'Vendeur';

/**
 * Écran de connexion : email + mot de passe (session serveur httpOnly).
 *
 * En mode démonstration uniquement (moteur embarqué, jamais en production), les
 * comptes de démonstration sont proposés en un clic pour explorer les trois
 * espaces. Aucun mot de passe de démonstration n'est écrit dans le dépôt.
 */
/** Établissement réel affiché publiquement (aucun libellé codé en dur). */
export type PublicSite = {
  code: string;
  name: string;
  type: SiteType;
};

export function LoginView({
  demoAccounts,
  sites,
}: {
  demoAccounts: DemoAccount[];
  sites: PublicSite[];
}) {
  const [state, formAction, pending] = useActionState(signInAction, initialState);
  const [email, setEmail] = useState('');

  return (
    <div className="min-h-dvh grid lg:grid-cols-12 bg-[var(--bg-canvas)]">
      {/* Hero cinématique */}
      <div className="relative hidden lg:flex lg:col-span-7 flex-col justify-between p-10 overflow-hidden bg-[#061524] shadow-2xl">
        <motion.img
          initial={{ scale: 1.06, opacity: 0.55 }}
          animate={{ scale: 1, opacity: 0.72 }}
          transition={{ duration: 0.9, ease: EASE_PREMIUM }}
          src={IMG_HERO_ENTREPOT}
          alt="Entrepôt frigorifique et cartons de poisson livrés par le fournisseur"
          className="absolute inset-0 w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#061524] via-[#061524]/55 to-[#061524]/30" />

        <div className="relative z-10 flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-sky-500/25 border border-sky-300/40 flex items-center justify-center text-sky-200 backdrop-blur-md shadow-lg">
            <Anchor className="w-5 h-5" />
          </div>
          <span className="font-display text-lg font-bold tracking-tight text-white">PoissonneriePro CI</span>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.1, ease: EASE_PREMIUM }}
          className="relative z-10 max-w-xl space-y-5"
        >
          <h1 className="font-display text-4xl font-bold tracking-tight text-white leading-tight">
            Pilotage intégral, de l’entrepôt central aux boutiques de détail.
          </h1>
          <p className="text-sm text-slate-200/90 leading-relaxed max-w-lg">
            Arrivages fournisseur, lots FEFO/FIFO, réapprovisionnements approuvés par le propriétaire,
            promotions à quota, caisse et marge en FCFA — une seule source de vérité.
          </p>
          {sites.length > 0 && (
            <div className="pt-4 border-t border-white/15 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-200/85">
              {sites.map((site, index) => (
                <React.Fragment key={site.code}>
                  {index > 0 && <span aria-hidden="true">·</span>}
                  <span>{site.name}</span>
                </React.Fragment>
              ))}
            </div>
          )}
        </motion.div>
      </div>

      {/* Formulaire */}
      <div className="lg:col-span-5 flex items-center justify-center p-5 sm:p-8 pb-safe">
        <motion.div
          {...STAGGER_CONTAINER}
          className="w-full max-w-md space-y-5"
        >
          <div className="lg:hidden flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[var(--navy-primary)] border border-sky-300/30 flex items-center justify-center text-sky-200">
              <Anchor className="w-5 h-5" />
            </div>
            <div>
              <div className="font-display font-bold text-[var(--text-primary)]">PoissonneriePro CI</div>
              <div className="text-[11px] text-[var(--text-muted)]">
                {sites.length > 0
                  ? sites.map((s) => (s.type === 'CENTRAL_WAREHOUSE' ? 'Entrepôt central' : s.name)).join(' · ')
                  : 'Côte d’Ivoire'}
              </div>
            </div>
          </div>

          <motion.div variants={STAGGER_ITEM} className="erp-card p-6 space-y-5">
            <div className="space-y-1">
              <h2 className="font-display text-xl font-bold tracking-tight text-[var(--text-primary)]">
                Connexion sécurisée
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                Identifiez-vous avec le compte fourni par le propriétaire.
              </p>
            </div>

            <form
              action={async (formData) => {
                await formAction(formData);
              }}
              className="space-y-4"
            >
              <div className="space-y-1.5">
                <Label htmlFor="email">Adresse email</Label>
                <Input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="username"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="prenom.nom@poissonnerie.ci"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="password">Mot de passe</Label>
                <Input
                  id="password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  minLength={10}
                  placeholder="••••••••••"
                />
              </div>

              {state.error && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-300/60 bg-rose-50 dark:bg-rose-950/40 dark:border-rose-700/50 px-3 py-2 text-xs font-medium text-rose-700 dark:text-rose-200"
                >
                  {state.error}
                </div>
              )}

              <Button type="submit" className="w-full" disabled={pending}>
                {pending ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" /> Vérification…
                  </>
                ) : (
                  <>
                    Se connecter <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </Button>
            </form>

            <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
              Les sessions sont stockées côté serveur (cookie httpOnly) et révocables par le propriétaire.
              Un vendeur n’accède qu’à sa boutique.
            </p>
          </motion.div>

          {demoAccounts.length > 0 && (
            <motion.div variants={STAGGER_ITEM} className="erp-card-flat p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--text-muted)]">
                  Mode démonstration
                </span>
                <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-300">
                  moteur local
                </span>
              </div>
              <div className="grid gap-2">
                {demoAccounts.map((account) => (
                  <form
                    key={account.id}
                    action={async (formData) => {
                      await signInDemoAction(formData);
                    }}
                  >
                    <input type="hidden" name="userId" value={account.id} />
                    <button
                      type="submit"
                      className="w-full flex items-center justify-between gap-2 rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] px-3 py-2.5 text-left text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--border-card-strong)] transition-colors cursor-pointer"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        {roleIcon(account.role)}
                        <span className="truncate">
                          {account.name}
                          <span className="block text-[10px] font-medium text-[var(--text-muted)] truncate">
                            {roleLabel(account.role)} · {account.siteName}
                          </span>
                        </span>
                      </span>
                      <ArrowRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                    </button>
                  </form>
                ))}
              </div>
              <p className="text-[10px] leading-relaxed text-[var(--text-muted)]">
                Ces comptes n’existent que sur le moteur de démonstration local. Sur la base distante
                (Supabase), la connexion se fait uniquement par mot de passe.
              </p>
            </motion.div>
          )}
        </motion.div>
      </div>
    </div>
  );
}
