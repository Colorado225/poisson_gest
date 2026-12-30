'use server';

import { redirect } from 'next/navigation';
import { changePassword, signIn, signInDemo, signOut } from '../auth/auth.service';
import { getActor } from '../auth/session';
import { homeForRole } from '@/lib/routes';
import { toUserMessage } from '../services/result';

export type AuthActionState = { ok: boolean; error?: string };

export async function signInAction(_previous: AuthActionState, formData: FormData): Promise<AuthActionState> {
  const email = String(formData.get('email') ?? '');
  const password = String(formData.get('password') ?? '');
  try {
    const result = await signIn({ email, password });
    if (!result.ok) return { ok: false, error: result.error };
    const actor = await getActor();
    if (!actor) return { ok: false, error: 'Session non établie. Réessayez.' };
    redirect(homeForRole(actor.role));
  } catch (error) {
    if (isRedirect(error)) throw error;
    return { ok: false, error: toUserMessage(error) };
  }
}

export async function signInDemoAction(formData: FormData): Promise<AuthActionState> {
  const userId = String(formData.get('userId') ?? '');
  try {
    const result = await signInDemo(userId);
    if (!result.ok) return { ok: false, error: result.error };
    const actor = await getActor();
    if (!actor) return { ok: false, error: 'Session non établie. Réessayez.' };
    redirect(homeForRole(actor.role));
  } catch (error) {
    if (isRedirect(error)) throw error;
    return { ok: false, error: toUserMessage(error) };
  }
}

export async function signOutAction(): Promise<void> {
  await signOut();
  redirect('/connexion');
}

export async function changePasswordAction(
  _previous: AuthActionState,
  formData: FormData
): Promise<AuthActionState> {
  const actor = await getActor();
  if (!actor) return { ok: false, error: 'Authentification requise.' };
  try {
    const result = await changePassword(actor.id, {
      currentPassword: String(formData.get('currentPassword') ?? ''),
      newPassword: String(formData.get('newPassword') ?? ''),
    });
    if (!result.ok) return { ok: false, error: result.error };
    await signOut();
    redirect('/connexion');
  } catch (error) {
    if (isRedirect(error)) throw error;
    return { ok: false, error: toUserMessage(error) };
  }
}

function isRedirect(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'digest' in error;
}
