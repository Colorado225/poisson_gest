import { defineConfig, devices } from '@playwright/test';

/**
 * Tests de bout en bout des trois espaces.
 *
 * Prérequis : `npx playwright install chromium` puis `npm run e2e`.
 * Le serveur de démonstration utilise PGlite (moteur embarqué) : aucune base
 * externe n'est nécessaire. `SEED_DEMO_DATA` reste activé pour disposer des
 * comptes de démonstration et des données historiques.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3000',
    trace: 'retain-on-failure',
    locale: 'fr-FR',
    timezoneId: 'Africa/Abidjan',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: 'npm run dev',
        url: 'http://127.0.0.1:3000/connexion',
        reuseExistingServer: true,
        timeout: 180_000,
      },
});
