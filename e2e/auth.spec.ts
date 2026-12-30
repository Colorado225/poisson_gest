import { expect, test } from '@playwright/test';

test.describe('Authentification', () => {
  test('une page protégée redirige vers la connexion', async ({ page }) => {
    await page.goto('/proprietaire/dashboard');
    await expect(page).toHaveURL(/\/connexion/);
    await expect(page.getByRole('heading', { name: 'Connexion sécurisée' })).toBeVisible();
  });

  test('la connexion par mot de passe valide la saisie', async ({ page }) => {
    await page.goto('/connexion');
    await page.getByLabel('Adresse email').fill('inconnu@poissonnerie.ci');
    await page.getByLabel('Mot de passe').fill('MauvaisMotDePasse1');
    await page.getByRole('button', { name: 'Se connecter' }).click();
    await expect(page.getByRole('alert')).toContainText(/incorrect/i);
  });

  test('un compte de démonstration accède à son espace', async ({ page }) => {
    await page.goto('/connexion');
    await page.getByRole('button', { name: /Awa Koné/ }).click();
    await expect(page).toHaveURL(/\/proprietaire\/dashboard/);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });
});
