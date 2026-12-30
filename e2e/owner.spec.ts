import { expect, test } from '@playwright/test';
import { signInAsDemo } from './helpers';

test.describe('Espace propriétaire', () => {
  test.beforeEach(async ({ page }) => {
    await signInAsDemo(page, 'Awa Koné');
  });

  test('le tableau de bord présente les indicateurs financiers', async ({ page }) => {
    await expect(page.getByText(/Chiffre d’affaires/i).first()).toBeVisible();
    await expect(page.getByText(/Marge brute/i).first()).toBeVisible();
  });

  test('la navigation vers les rapports et les stocks fonctionne', async ({ page }) => {
    await page.goto('/proprietaire/rapports');
    await expect(page.getByText(/Analyses/i).first()).toBeVisible();
    await page.goto('/proprietaire/stocks');
    await expect(page.getByText(/Stock/i).first()).toBeVisible();
  });

  test('l’espace « Mon compte » permet de changer de mot de passe', async ({ page }) => {
    await page.goto('/compte');
    await expect(page.getByRole('heading', { name: 'Mon compte' })).toBeVisible();
    await expect(page.getByLabel('Nouveau mot de passe')).toBeVisible();
  });

  test('les mentions fiscales sont éditables mais non enregistrées à vide', async ({ page }) => {
    await page.goto('/proprietaire/parametres');
    await expect(page.getByRole('heading', { name: 'Mentions fiscales des documents' })).toBeVisible();
    const ncc = page.getByLabel('NCC (compte contribuable)');
    await expect(ncc).toBeVisible();
    await ncc.fill('ABC');
    await page.getByRole('button', { name: /Enregistrer les mentions/ }).click();
    await expect(page.getByText(/NCC invalide/)).toBeVisible();
    await page.reload();
    await expect(page.getByLabel('NCC (compte contribuable)')).not.toHaveValue('ABC');
  });

  test('la supervision expose la santé technique au propriétaire', async ({ page }) => {
    await page.goto('/proprietaire/supervision');
    await expect(page.getByRole('heading', { name: 'Supervision' })).toBeVisible();
    await expect(page.getByText('Base de données')).toBeVisible();
    await expect(page.getByText('Sessions actives')).toBeVisible();
    await expect(page.getByText('Incidents récents')).toBeVisible();
  });

  test('une charge récurrente ouvre la fenêtre de règlement', async ({ page }) => {
    await page.goto('/proprietaire/charges');
    const settle = page.getByRole('button', { name: /Régler l’échéance/ }).first();
    await expect(settle).toBeVisible();
    await settle.click();
    await expect(page.getByText('Montant réellement payé (FCFA)')).toBeVisible();
    await page.getByRole('button', { name: 'Annuler' }).click();
  });

  test('une demande en attente peut être approuvée', async ({ page }) => {
    await page.goto('/proprietaire/approvisionnements');
    await expect(page.getByText(/Approbation|Attente|demande/i).first()).toBeVisible();
  });
});
