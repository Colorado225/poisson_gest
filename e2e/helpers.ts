import type { Page } from '@playwright/test';

/**
 * Connexion via un compte de démonstration (visible uniquement sur le moteur
 * embarqué). La production utilise exclusivement email + mot de passe.
 */
export async function signInAsDemo(page: Page, name: string): Promise<void> {
  await page.goto('/connexion');
  await page.getByRole('button', { name: new RegExp(name) }).click();
  await page.waitForURL(/\/(proprietaire|entrepot|boutique)\//, { timeout: 30_000 });
}
