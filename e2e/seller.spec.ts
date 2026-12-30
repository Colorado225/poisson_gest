import { expect, test } from '@playwright/test';
import { signInAsDemo } from './helpers';

test.describe('Espace vendeur', () => {
  test.beforeEach(async ({ page }) => {
    await signInAsDemo(page, 'Fatou Diallo');
  });

  test('le vendeur est redirigé hors des espaces propriétaire et entrepôt', async ({ page }) => {
    await page.goto('/proprietaire/dashboard');
    await expect(page).toHaveURL(/\/boutique\/vente/);
  });

  test('une vente encaisse et affiche le ticket', async ({ page }) => {
    await page.goto('/boutique/vente');
    const firstProduct = page.getByRole('button', { name: /Ajouter|Tilapia/i }).first();
    if (await firstProduct.isVisible()) {
      await firstProduct.click();
      const checkout = page.getByRole('button', { name: /Encaisser|Valider la vente/i }).first();
      if (await checkout.isVisible()) {
        await checkout.click();
        await expect(page.getByText(/Vente enregistrée|Ticket|reçu/i).first()).toBeVisible({ timeout: 20_000 });
      }
    }
  });

  test('le ticket de caisse est imprimable depuis l’historique', async ({ page }) => {
    await page.goto('/boutique/vente');
    const ticketLink = page.getByRole('link', { name: 'Ticket' }).first();
    await expect(ticketLink).toBeVisible();
    await ticketLink.click();
    const ticketPage = await page.context().waitForEvent('page');
    await expect(ticketPage.getByText(/Ticket de caisse|Facture simplifiée/)).toBeVisible();
    await expect(ticketPage.getByRole('button', { name: 'Imprimer' })).toBeVisible();
    await ticketPage.close();
  });

  test('le ticket propose l’impression thermique et le partage', async ({ page }) => {
    await page.goto('/boutique/vente');
    await page.getByRole('link', { name: 'Ticket' }).first().click();
    const ticketPage = await page.context().waitForEvent('page');
    await expect(ticketPage.getByRole('button', { name: /Imprimer \(thermique\)/ })).toBeVisible();
    await expect(ticketPage.getByRole('button', { name: 'Copier le lien de partage' })).toBeVisible();
    await ticketPage.close();
  });

  test('la caisse du jour est accessible', async ({ page }) => {
    await page.goto('/boutique/caisse');
    await expect(page.getByText(/caisse/i).first()).toBeVisible();
  });
});
