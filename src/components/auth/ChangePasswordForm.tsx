'use client';

import React, { useActionState } from 'react';
import { KeyRound, Loader2, ShieldCheck } from 'lucide-react';
import { changePasswordAction, type AuthActionState } from '@/server/actions/auth.actions';
import { Button } from '../ui/shadcn/button';
import { Input } from '../ui/shadcn/input';
import { Label } from '../ui/shadcn/label';

const initialState: AuthActionState = { ok: true };

/**
 * Changement de mot de passe en libre-service.
 *
 * Le serveur vérifie l'ancien mot de passe, applique la politique de robustesse,
 * incrémente la version de session et ferme toutes les sessions : l'utilisateur
 * est ensuite redirigé vers la page de connexion.
 */
export function ChangePasswordForm() {
  const [state, formAction, pending] = useActionState(changePasswordAction, initialState);

  return (
    <form
      action={async (formData) => {
        await formAction(formData);
      }}
      className="space-y-4"
    >
      <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
        <KeyRound className="w-4 h-4 text-sky-500" />
        Modifier mon mot de passe
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="currentPassword">Mot de passe actuel</Label>
        <Input
          id="currentPassword"
          name="currentPassword"
          type="password"
          autoComplete="current-password"
          required
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="newPassword">Nouveau mot de passe</Label>
        <Input
          id="newPassword"
          name="newPassword"
          type="password"
          autoComplete="new-password"
          required
          minLength={10}
        />
        <p className="text-[11px] text-[var(--text-muted)]">
          10 caractères minimum, avec au moins une lettre et un chiffre.
        </p>
      </div>

      {state.error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-300/60 bg-rose-50 dark:bg-rose-950/40 dark:border-rose-700/50 px-3 py-2 text-xs font-medium text-rose-700 dark:text-rose-200"
        >
          {state.error}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" /> Enregistrement…
            </>
          ) : (
            <>
              <ShieldCheck className="w-4 h-4" /> Enregistrer et me déconnecter
            </>
          )}
        </Button>
        <span className="text-[11px] text-[var(--text-muted)]">
          Toutes les sessions actives seront fermées.
        </span>
      </div>
    </form>
  );
}
