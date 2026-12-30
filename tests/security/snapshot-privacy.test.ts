import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildSnapshot } from '@/server/dal/snapshot';
import { updatePrice } from '@/server/services/pricing.service';
import { sendMessage } from '@/server/services/messaging.service';
import { bootstrap, type TestContext } from '../helpers/context';

/**
 * Confidentialité du DTO renvoyé au navigateur.
 *
 * Le contrôle porte sur le JSON complet du snapshot — pas sur un écran : si une
 * donnée interdite est présente dans la charge utile, elle est considérée comme
 * divulguée, même si l'interface ne l'affiche pas.
 */
let ctx: TestContext;
let sellerSnapshot: Awaited<ReturnType<typeof buildSnapshot>>;
let centralSnapshot: Awaited<ReturnType<typeof buildSnapshot>>;
let ownerSnapshot: Awaited<ReturnType<typeof buildSnapshot>>;

const COST_KEYS = ['unitCostFcfa', 'totalCogsFcfa', 'cogsFcfa'];

beforeAll(async () => {
  ctx = await bootstrap();

  // Données minimales nécessaires aux assertions : un historique de prix
  // (deux versions successives) et une entrée de journal d'audit.
  const firstPrice = await updatePrice(ctx.owner, {
    productId: ctx.products.tilapia.id,
    priceAmountFcfa: 2600,
    reason: 'Audit sécurité — version initiale',
  });
  expect(firstPrice.ok).toBe(true);
  const secondPrice = await updatePrice(ctx.owner, {
    productId: ctx.products.tilapia.id,
    priceAmountFcfa: 2750,
    reason: 'Audit sécurité — revalorisation',
  });
  expect(secondPrice.ok).toBe(true);
  const message = await sendMessage(ctx.owner, {
    recipientScope: ctx.sellerA.id,
    subject: 'Audit',
    body: 'Message de contrôle pour le journal.',
  });
  expect(message.ok).toBe(true);

  sellerSnapshot = await buildSnapshot(ctx.sellerA);
  centralSnapshot = await buildSnapshot(ctx.central);
  ownerSnapshot = await buildSnapshot(ctx.owner);
});

afterAll(async () => {
  await ctx.close();
});

describe('Snapshot vendeur — aucune donnée financière ni inter-boutique', () => {
  it('ne contient aucun coût d’achat, COGS ou marge', () => {
    const payload = JSON.stringify(sellerSnapshot);
    for (const key of COST_KEYS) {
      expect(payload).not.toContain(key);
    }
  });

  it('ne contient que sa propre boutique (pas d’entrepôt, pas d’autre boutique)', () => {
    expect(sellerSnapshot.sites.map((site) => site.id)).toEqual([ctx.sites.shopA]);
    const codes = sellerSnapshot.sites.map((site) => site.code);
    expect(codes).not.toContain('CENTRAL');
    expect(codes).not.toContain('SHOP_B');
  });

  it('ne contient ni ventes, ni caisses, ni charges de l’autre boutique', () => {
    expect(sellerSnapshot.sales.every((sale) => sale.siteId === ctx.sites.shopA)).toBe(true);
    expect(sellerSnapshot.cashSessions.every((session) => session.siteId === ctx.sites.shopA)).toBe(true);
    const foreignSales = JSON.stringify(sellerSnapshot.sales).includes(ctx.sites.shopB);
    expect(foreignSales).toBe(false);
  });

  it('ne divulgue ni seuils, ni promotions, ni transferts de l’autre boutique', () => {
    expect(sellerSnapshot.thresholds.every((threshold) => threshold.siteId === ctx.sites.shopA)).toBe(true);
    expect(sellerSnapshot.transfers.every((transfer) => transfer.destinationSiteId === ctx.sites.shopA)).toBe(true);
    for (const promotion of sellerSnapshot.promotions) {
      expect(promotion.targetSiteIds).toEqual([ctx.sites.shopA]);
      expect(promotion.allocations.every((allocation) => allocation.siteId === ctx.sites.shopA)).toBe(true);
    }
  });

  it('expose un annuaire minimal, sans e-mail', () => {
    const payload = JSON.stringify(sellerSnapshot.users);
    expect(payload).not.toContain('@poissonnerie.ci');
    expect(sellerSnapshot.users.every((user) => user.email === undefined)).toBe(true);
    expect(sellerSnapshot.users.some((user) => user.id === ctx.sellerB.id)).toBe(false);
  });

  it('ne reçoit ni charges, ni journal d’audit, ni fournisseurs, ni réceptions', () => {
    expect(sellerSnapshot.expenses).toEqual([]);
    expect(sellerSnapshot.expenseCategories).toEqual([]);
    expect(sellerSnapshot.recurringExpenses).toEqual([]);
    expect(sellerSnapshot.auditLogs).toEqual([]);
    expect(sellerSnapshot.suppliers).toEqual([]);
    expect(sellerSnapshot.portReceipts).toEqual([]);
  });

  it('ne conserve que l’historique courant des prix et conditionnements', () => {
    const openPrices = sellerSnapshot.priceVersions.every((version) => version.effectiveTo === null);
    const openPackaging = sellerSnapshot.packagingVersions.every((version) => version.effectiveTo === null);
    expect(openPrices).toBe(true);
    expect(openPackaging).toBe(true);
  });
});

describe('Snapshot central — logistique sans finances', () => {
  it('ne contient aucun coût, COGS ni vente détaillée', () => {
    const payload = JSON.stringify(centralSnapshot);
    for (const key of COST_KEYS) {
      expect(payload).not.toContain(key);
    }
    expect(centralSnapshot.sales).toEqual([]);
    expect(centralSnapshot.cashSessions).toEqual([]);
    expect(centralSnapshot.expenses).toEqual([]);
    expect(centralSnapshot.promotions).toEqual([]);
    expect(centralSnapshot.priceVersions.every((version) => version.effectiveTo === null)).toBe(true);
  });

  it('conserve la coordination logistique (stocks, transferts, réceptions)', () => {
    const siteIds = centralSnapshot.sites.map((site) => site.id);
    expect(siteIds).toContain(ctx.sites.central);
    expect(siteIds).toContain(ctx.sites.shopA);
    expect(siteIds).toContain(ctx.sites.shopB);
    expect(centralSnapshot.balances.length).toBeGreaterThan(0);
  });

  it('ne divulgue pas les e-mails des comptes', () => {
    expect(JSON.stringify(centralSnapshot.users)).not.toContain('@poissonnerie.ci');
  });
});

describe('Snapshot propriétaire — vue consolidée complète', () => {
  it('conserve les coûts, les marges et les e-mails', () => {
    const payload = JSON.stringify(ownerSnapshot);
    expect(payload).toContain('unitCostFcfa');
    expect(payload).toContain('totalCogsFcfa');
    expect(payload).toContain('@poissonnerie.ci');
    expect(ownerSnapshot.sites.length).toBeGreaterThanOrEqual(3);
    expect(ownerSnapshot.auditLogs.length).toBeGreaterThan(0);
  });

  it('est le seul rôle à recevoir l’historique complet des prix', () => {
    const closedVersions = ownerSnapshot.priceVersions.filter((version) => version.effectiveTo !== null);
    expect(closedVersions.length).toBeGreaterThan(0);
  });
});
