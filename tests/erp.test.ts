import { describe, expect, it } from 'vitest';
import { buildSeedState } from '../src/lib/erp/seed';
import {
  cancelReplenishmentService,
  closeCashSessionService,
  computeCoverageDays,
  computeSellThroughRate,
  createExpenseCategoryService,
  createExpenseService,
  createProductService,
  createPromotionService,
  createRecurringExpenseService,
  createSaleService,
  decideReplenishmentService,
  dispatchTransferService,
  openCashSessionService,
  proposeReplenishmentService,
  receiveTransferService,
  recordCashOutService,
  recordDailyCountService,
  recordPortReceiptService,
  refundSaleService,
  resolveAnomalyService,
  sendMessageService,
  toggleCategoryActiveService,
  toggleProductActiveService,
  updateCategoryService,
  updatePriceService,
  updateProductService,
} from '../src/lib/erp/services';
import { parseAndValidateBackupJson } from '../src/lib/erp/backup';
import type { StockUnit } from '../src/lib/erp/types';

function getActors(state = buildSeedState()) {
  return {
    owner: state.users.find((u) => u.role === 'OWNER')!,
    central: state.users.find((u) => u.role === 'CENTRAL_MANAGER')!,
    sellerA: state.users.find((u) => u.id === 'usr_seller_a')!,
    sellerB: state.users.find((u) => u.id === 'usr_seller_b')!,
    centralSite: state.sites.find((s) => s.type === 'CENTRAL_WAREHOUSE')!,
    shopA: state.sites.find((s) => s.code === 'SHOP_A')!,
    shopB: state.sites.find((s) => s.code === 'SHOP_B')!,
  };
}

describe('Test A — Permissions (RBAC strict)', () => {
  it('empêche un vendeur de modifier un prix, créer une promotion ou approuver un réapprovisionnement', () => {
    const state = buildSeedState();
    const { sellerA } = getActors(state);

    const priceRes = updatePriceService(state, sellerA, {
      productId: 'prod_tilapia',
      priceAmountFcfa: 1000,
      reason: 'Tentative non autorisée',
    });
    expect(priceRes.ok).toBe(false);

    const promoRes = createPromotionService(state, sellerA, {
      name: 'Remise pirate',
      description: 'Interdit',
      discountType: 'PERCENTAGE',
      discountValue: 50,
      targetProductId: 'prod_tilapia',
      targetSiteIds: ['site_shop_a'],
      quotaPerSite: 10,
      includeFutureRestocks: false,
    });
    expect(promoRes.ok).toBe(false);

    const approveRes = decideReplenishmentService(state, sellerA, {
      requestId: 'rep_01',
      decision: 'APPROVE',
      approvedQty: 24,
    });
    expect(approveRes.ok).toBe(false);
  });

  it('empêche le responsable central d’approuver sa propre demande ou de gérer les dépenses', () => {
    const state = buildSeedState();
    const { central } = getActors(state);

    const approveRes = decideReplenishmentService(state, central, {
      requestId: 'rep_01',
      decision: 'APPROVE',
      approvedQty: 24,
    });
    expect(approveRes.ok).toBe(false);

    const expRes = createExpenseService(state, central, {
      title: 'Dépense non autorisée',
      categoryId: 'exp_cat_loyer',
      siteScope: 'site_central',
      amountFcfa: 50000,
      paymentMethod: 'CASH',
      allocationMethod: 'DIRECT',
    });
    expect(expRes.ok).toBe(false);
  });

  it('empêche un vendeur de la boutique A de vendre ou réceptionner sur la boutique B', () => {
    const state = buildSeedState();
    const { sellerA, shopB } = getActors(state);

    const saleRes = createSaleService(state, sellerA, {
      siteId: shopB.id,
      paymentMethod: 'CASH',
      idempotencyKey: 'cross_shop_attempt',
      items: [{ productId: 'prod_tilapia', qty: 1 }],
    });
    expect(saleRes.ok).toBe(false);

    const receiveRes = receiveTransferService(state, sellerA, {
      transferId: 'trf_01', // destinataire Boutique B
      receivedQty: 25000,
    });
    expect(receiveRes.ok).toBe(false);
  });
});

describe('Test B — Workflow d’approbation des réapprovisionnements', () => {
  it('bloque toute sortie sans approbation et exécute correctement après accord propriétaire', () => {
    let state = buildSeedState();
    const { owner, central, sellerA, centralSite, shopA } = getActors(state);

    const centralBefore = state.balances.find(
      (b) => b.siteId === centralSite.id && b.productId === 'prod_maquereau'
    )!.availableQty;

    // 1. Central propose une nouvelle demande
    const propRes = proposeReplenishmentService(state, central, {
      targetSiteId: shopA.id,
      productId: 'prod_maquereau',
      proposedQty: 16,
      reason: 'Renfort week-end',
    });
    expect(propRes.ok).toBe(true);
    if (!propRes.ok) return;
    state = propRes.data;
    const req = state.replenishmentRequests[0];
    expect(req.status).toBe('PENDING_OWNER_APPROVAL');

    // Refus ne diminue jamais le stock central
    const rejectRes = decideReplenishmentService(state, owner, {
      requestId: req.id,
      decision: 'REJECT',
      ownerNote: 'Stock suffisant',
    });
    expect(rejectRes.ok).toBe(true);
    if (!rejectRes.ok) return;
    expect(
      rejectRes.data.balances.find(
        (b) => b.siteId === centralSite.id && b.productId === 'prod_maquereau'
      )!.availableQty
    ).toBe(centralBefore);

    // 2. Approbation de rep_01 (24 pcs Maquereau vers Boutique A) -> modifiée à 20 pcs
    const appRes = decideReplenishmentService(state, owner, {
      requestId: 'rep_01',
      decision: 'APPROVE',
      approvedQty: 20,
      ownerNote: 'Autorisé à 20 pcs',
    });
    expect(appRes.ok).toBe(true);
    if (!appRes.ok) return;
    state = appRes.data;

    const transfer = state.transfers.find((t) => t.replenishmentRequestId === 'rep_01')!;
    expect(transfer.status).toBe('PREPARING');
    expect(transfer.approvedQty).toBe(20);

    // Expédition au-delà de la quantité approuvée bloquée !
    const overDispatch = dispatchTransferService(state, central, {
      transferId: transfer.id,
      dispatchQty: 25,
    });
    expect(overDispatch.ok).toBe(false);

    // Expédition conforme (20 pcs)
    const dispatchRes = dispatchTransferService(state, central, {
      transferId: transfer.id,
      dispatchQty: 20,
    });
    expect(dispatchRes.ok).toBe(true);
    if (!dispatchRes.ok) return;
    state = dispatchRes.data;

    expect(
      state.balances.find((b) => b.siteId === centralSite.id && b.productId === 'prod_maquereau')!.availableQty
    ).toBe(centralBefore - 20);

    // Réception supérieure à la quantité approuvée bloquée !
    const overReceive = receiveTransferService(state, sellerA, {
      transferId: transfer.id,
      receivedQty: 22,
    });
    expect(overReceive.ok).toBe(false);

    // Réception conforme
    const shopABefore = state.balances.find(
      (b) => b.siteId === shopA.id && b.productId === 'prod_maquereau'
    )!.availableQty;
    const recRes = receiveTransferService(state, sellerA, {
      transferId: transfer.id,
      receivedQty: 20,
    });
    expect(recRes.ok).toBe(true);
    if (!recRes.ok) return;
    expect(
      recRes.data.balances.find((b) => b.siteId === shopA.id && b.productId === 'prod_maquereau')!.availableQty
    ).toBe(shopABefore + 20);
  });
});

describe('Test C — Stocks, arrivages & point journalier', () => {
  it('enregistre uniquement la quantité réelle à l’arrivage et crée une anomalie en cas d’écart', () => {
    const state = buildSeedState();
    const { central, centralSite } = getActors(state);
    const before = state.balances.find(
      (b) => b.siteId === centralSite.id && b.productId === 'prod_maquereau'
    )!.availableQty;

    // 10 cartons * 8 pcs/carton = 80 théoriques, 78 constatées (-2)
    const rcptRes = recordPortReceiptService(state, central, {
      supplierName: 'Pêcherie Test',
      origin: 'Port Abidjan',
      productId: 'prod_maquereau',
      cartonsReceived: 10,
      actualQty: 78,
      unitCostFcfa: 1700,
      notes: '2 pièces manquantes',
    });
    expect(rcptRes.ok).toBe(true);
    if (!rcptRes.ok) return;

    const after = rcptRes.data.balances.find(
      (b) => b.siteId === centralSite.id && b.productId === 'prod_maquereau'
    )!.availableQty;
    expect(after).toBe(before + 78);
    expect(rcptRes.data.anomalies[0].discrepancyQty).toBe(-2);
  });

  it('ne modifie jamais le stock lors d’un point journalier sans approbation propriétaire', () => {
    let state = buildSeedState();
    const { central, owner, centralSite } = getActors(state);
    const before = state.balances.find(
      (b) => b.siteId === centralSite.id && b.productId === 'prod_tilapia'
    )!.availableQty;

    const countRes = recordDailyCountService(state, central, {
      siteId: centralSite.id,
      productId: 'prod_tilapia',
      physicalQty: before - 3,
      comment: 'Écart constaté en chambre froide',
    });
    expect(countRes.ok).toBe(true);
    if (!countRes.ok) return;
    state = countRes.data;

    // Le solde théorique est CONSERVÉ
    expect(
      state.balances.find((b) => b.siteId === centralSite.id && b.productId === 'prod_tilapia')!.availableQty
    ).toBe(before);

    const anomaly = state.anomalies[0];
    expect(anomaly.status).toBe('PENDING_OWNER');

    // Validation par le propriétaire -> ajustement effectif
    const resAnom = resolveAnomalyService(state, owner, {
      anomalyId: anomaly.id,
      decision: 'APPROVE_ADJUSTMENT',
      note: 'Ajustement validé après recomptage',
    });
    expect(resAnom.ok).toBe(true);
    if (!resAnom.ok) return;
    expect(
      resAnom.data.balances.find((b) => b.siteId === centralSite.id && b.productId === 'prod_tilapia')!.availableQty
    ).toBe(before - 3);
  });
});

describe('Test D — Moteur de promotions à quota', () => {
  it('applique -15 % en Boutique B uniquement, plein tarif en A, épuise le quota et le restaure au retour', () => {
    let state = buildSeedState();
    const { owner, sellerA, sellerB, shopA, shopB } = getActors(state);

    // Vente en Boutique A : plein tarif (5 000 FCFA)
    const saleARes = createSaleService(state, sellerA, {
      siteId: shopA.id,
      paymentMethod: 'CASH',
      idempotencyKey: 'test_promo_a',
      items: [{ productId: 'prod_tilapia', qty: 2 }],
    });
    expect(saleARes.ok).toBe(true);
    if (!saleARes.ok) return;
    expect(saleARes.data.sale.discountTotalFcfa).toBe(0);
    expect(saleARes.data.sale.netTotalFcfa).toBe(10000);
    state = saleARes.data.state;

    // Vente en Boutique B : quota restant = 22 pcs, vente de 22 pcs -> épuisement automatique !
    const saleBRes = createSaleService(state, sellerB, {
      siteId: shopB.id,
      paymentMethod: 'CASH',
      idempotencyKey: 'test_promo_b_exhaust',
      items: [{ productId: 'prod_tilapia', qty: 22 }],
    });
    expect(saleBRes.ok).toBe(true);
    if (!saleBRes.ok) return;
    expect(saleBRes.data.sale.netTotalFcfa).toBe(22 * 4250);
    state = saleBRes.data.state;

    const promo = state.promotions.find((p) => p.id === 'promo_tilapia_b')!;
    expect(promo.status).toBe('EXHAUSTED');
    expect(promo.allocations[0].remainingQuota).toBe(0);

    // Vente suivante en Boutique B -> retour au prix normal (5 000 FCFA)
    const afterExhaustRes = createSaleService(state, sellerB, {
      siteId: shopB.id,
      paymentMethod: 'CASH',
      idempotencyKey: 'test_promo_b_after',
      items: [{ productId: 'prod_tilapia', qty: 1 }],
    });
    expect(afterExhaustRes.ok).toBe(true);
    if (!afterExhaustRes.ok) return;
    expect(afterExhaustRes.data.sale.discountTotalFcfa).toBe(0);
    expect(afterExhaustRes.data.sale.netTotalFcfa).toBe(5000);
    state = afterExhaustRes.data.state;

    // Idempotence : rejouer la même clé ne crée pas une double vente
    const dupRes = createSaleService(state, sellerB, {
      siteId: shopB.id,
      paymentMethod: 'CASH',
      idempotencyKey: 'test_promo_b_after',
      items: [{ productId: 'prod_tilapia', qty: 1 }],
    });
    expect(dupRes.ok).toBe(true);
    if (!dupRes.ok) return;
    expect(dupRes.data.state.sales.length).toBe(state.sales.length);

    // Remboursement de la vente promo -> restaure stock + quota promo et réactive
    const refundRes = refundSaleService(state, owner, {
      saleId: saleBRes.data.sale.id,
      reason: 'Retour conforme client',
    });
    expect(refundRes.ok).toBe(true);
    if (!refundRes.ok) return;
    const restoredPromo = refundRes.data.promotions.find((p) => p.id === 'promo_tilapia_b')!;
    expect(restoredPromo.status).toBe('ACTIVE');
    expect(restoredPromo.allocations[0].remainingQuota).toBe(22);
  });
});

describe('Test E — Caisse', () => {
  it('calcule le montant théorique espèces, documente l’écart à la clôture et verrouille la session', () => {
    let state = buildSeedState();
    const { sellerA, shopA } = getActors(state);

    // Clôturer la session ouverte de Boutique A (expected = 75 000 FCFA)
    const closeRes = closeCashSessionService(state, sellerA, {
      sessionId: 'cs_shopa_open',
      countedCashFcfa: 74500,
      closingNote: 'Manque 500 FCFA',
    });
    expect(closeRes.ok).toBe(true);
    if (!closeRes.ok) return;
    state = closeRes.data;

    const closed = state.cashSessions.find((c) => c.id === 'cs_shopa_open')!;
    expect(closed.status).toBe('CLOSED');
    expect(closed.discrepancyFcfa).toBe(-500);

    // Impossible de reclôturer une caisse verrouillée
    const reclose = closeCashSessionService(state, sellerA, {
      sessionId: 'cs_shopa_open',
      countedCashFcfa: 75000,
    });
    expect(reclose.ok).toBe(false);

    // Ouverture d'une nouvelle session
    const openRes = openCashSessionService(state, sellerA, {
      siteId: shopA.id,
      openingFloatFcfa: 40000,
    });
    expect(openRes.ok).toBe(true);
  });
});

describe('Test F — Finances & analytiques', () => {
  it('répartit explicitement une charge commune sans division par zéro sur la couverture', () => {
    const state = buildSeedState();
    const { owner } = getActors(state);

    const expRes = createExpenseService(state, owner, {
      title: 'Assurance globale',
      categoryId: 'exp_cat_autres',
      siteScope: 'COMPANY',
      amountFcfa: 100000,
      paymentMethod: 'MOBILE_MONEY',
      allocationMethod: 'CUSTOM',
      customShopAPercent: 60,
    });
    expect(expRes.ok).toBe(true);
    if (!expRes.ok) return;
    const exp = expRes.data.expenses[0];
    expect(exp.allocations[0].amountFcfa).toBe(60000);
    expect(exp.allocations[1].amountFcfa).toBe(40000);

    // Couverture avec ventes nulles -> null (pas Infinity / NaN)
    expect(computeCoverageDays(50, 0, 7)).toBeNull();
    expect(computeSellThroughRate(20, 80)).toBe(20);
  });
});

describe('Test G — Règle absolue : aucun stock de poissons découpés (CUT)', () => {
  it('interdit strictement l’unité CUT et garantit des données saines dans tout l’état', () => {
    const state = buildSeedState();
    const { owner } = getActors(state);

    const badProd = createProductService(state, owner, {
      categoryId: 'cat_mer',
      sku: 'CUT-BAD-01',
      name: 'Tilapia découpé interdit',
      stockUnit: 'CUT' as StockUnit,
      piecesPerCarton: 10,
      priceAmountFcfa: 3000,
    });
    expect(badProd.ok).toBe(false);

    expect(state.products.every((p) => p.stockUnit === 'PIECE' || p.stockUnit === 'KG')).toBe(true);
    expect(state.lots.every((l) => l.unit === 'PIECE' || l.unit === 'KG')).toBe(true);
    expect(state.movements.every((m) => m.unit === 'PIECE' || m.unit === 'KG')).toBe(true);
    expect(state.transfers.every((t) => t.unit === 'PIECE' || t.unit === 'KG')).toBe(true);
  });
});

describe('Test H — Promotions par catégorie (PIECE & KG séparés) et restauration JSON', () => {
  it('crée des quotas distincts par produit/unité sur une catégorie entière et bloque les chevauchements', () => {
    let state = buildSeedState();
    const { owner, shopA } = getActors(state);

    // cat_mer contains Maquereau (PIECE) and Sardine/Thon (KG)
    const merProducts = state.products.filter((p) => p.categoryId === 'cat_mer' && p.isActive);
    expect(merProducts.some((p) => p.stockUnit === 'PIECE')).toBe(true);
    expect(merProducts.some((p) => p.stockUnit === 'KG')).toBe(true);

    const catPromoRes = createPromotionService(state, owner, {
      name: 'Semaine Poissons de mer -10%',
      description: 'Quotas séparés PIECE / KG',
      discountType: 'PERCENTAGE',
      discountValue: 10,
      targetScope: 'CATEGORY',
      targetCategoryId: 'cat_mer',
      targetSiteIds: [shopA.id],
      quotaPiecePerSite: 15,
      quotaKgGramsPerSite: 10000,
      includeFutureRestocks: false,
    });
    expect(catPromoRes.ok).toBe(true);
    if (!catPromoRes.ok) return;
    state = catPromoRes.data;

    const created = state.promotions[0];
    expect(created.targetScope).toBe('CATEGORY');
    expect(created.allocations.length).toBe(merProducts.length);

    for (const alloc of created.allocations) {
      if (alloc.unit === 'PIECE') expect(alloc.initialQuota).toBe(15);
      if (alloc.unit === 'KG') expect(alloc.initialQuota).toBe(10000);
    }

    // Overlapping single-product promotion on same site must be blocked
    const overlapRes = createPromotionService(state, owner, {
      name: 'Conflit Maquereau',
      description: 'Doit être bloqué',
      discountType: 'FIXED_AMOUNT',
      discountValue: 200,
      targetScope: 'PRODUCTS',
      targetProductIds: ['prod_maquereau'],
      targetSiteIds: [shopA.id],
      quotaPiecePerSite: 5,
      includeFutureRestocks: false,
    });
    expect(overlapRes.ok).toBe(false);
  });

  it('valide les sauvegardes JSON saines et rejette les JSON corrompus, sans OWNER actif ou contenant CUT', () => {
    const state = buildSeedState();

    // Valid backup succeeds
    const validRes = parseAndValidateBackupJson(JSON.stringify(state));
    expect(validRes.ok).toBe(true);

    // Corrupted JSON rejected
    expect(parseAndValidateBackupJson('{not-json').ok).toBe(false);

    // CUT unit injected in product rejected
    const withCut = JSON.parse(JSON.stringify(state));
    withCut.products[0].stockUnit = 'CUT';
    expect(parseAndValidateBackupJson(JSON.stringify(withCut)).ok).toBe(false);

    // Backup without active OWNER rejected
    const withoutOwner = JSON.parse(JSON.stringify(state));
    withoutOwner.users = withoutOwner.users.filter((u: { role: string }) => u.role !== 'OWNER');
    expect(parseAndValidateBackupJson(JSON.stringify(withoutOwner)).ok).toBe(false);
  });
});

describe('Test I — Archivage doux catalogue & administration des charges', () => {
  it('autorise uniquement le propriétaire à archiver un produit/catégorie ou créer une charge récurrente', () => {
    let state = buildSeedState();
    const { owner, central, sellerA } = getActors(state);

    // Non-owner blocked
    expect(toggleProductActiveService(state, sellerA, 'prod_tilapia').ok).toBe(false);
    expect(toggleCategoryActiveService(state, central, 'cat_mer').ok).toBe(false);
    expect(createExpenseCategoryService(state, central, { name: 'Glace' }).ok).toBe(false);
    expect(
      createRecurringExpenseService(state, sellerA, {
        title: 'Internet',
        categoryId: 'exp_cat_loyer',
        siteScope: 'COMPANY',
        plannedAmountFcfa: 25000,
        recurrence: 'MONTHLY',
        nextDueDate: '2027-01-15',
        allocationMethod: 'EQUAL',
      }).ok
    ).toBe(false);

    // Owner soft-deactivates product without deleting history
    const deactRes = toggleProductActiveService(state, owner, 'prod_sardine');
    expect(deactRes.ok).toBe(true);
    if (!deactRes.ok) return;
    state = deactRes.data;
    expect(state.products.find((p) => p.id === 'prod_sardine')?.isActive).toBe(false);

    // Owner creates expense category and recurring expense (remains DUE, not counted as paid)
    const expCatRes = createExpenseCategoryService(state, owner, { name: 'Glace & conservation' });
    expect(expCatRes.ok).toBe(true);
    if (!expCatRes.ok) return;
    state = expCatRes.data;
    const newCatId = state.expenseCategories[state.expenseCategories.length - 1].id;

    const expBefore = state.expenses.length;
    const recRes = createRecurringExpenseService(state, owner, {
      title: 'Livraison glace quotidienne',
      categoryId: newCatId,
      siteScope: 'site_central',
      plannedAmountFcfa: 45000,
      recurrence: 'WEEKLY',
      nextDueDate: '2027-01-05',
      allocationMethod: 'DIRECT',
    });
    expect(recRes.ok).toBe(true);
    if (!recRes.ok) return;
    expect(recRes.data.expenses.length).toBe(expBefore); // Planned != paid
    expect(recRes.data.recurringExpenses[0].title).toBe('Livraison glace quotidienne');
  });
});

describe('Test J — Traçabilité FEFO des lots', () => {
  it('consomme en priorité le lot ayant la date d’expiration la plus proche (FEFO)', () => {
    let state = buildSeedState();
    const { central, sellerA, owner, centralSite, shopA } = getActors(state);

    // Record two port receipts for Maquereau: first expires LATER, second expires SOONER
    const lateRes = recordPortReceiptService(state, central, {
      supplierName: 'Fournisseur A',
      origin: 'Port Abidjan',
      productId: 'prod_maquereau',
      cartonsReceived: 2,
      actualQty: 16,
      unitCostFcfa: 1800,
      expiryDate: '2027-12-31T00:00:00.000Z',
    });
    expect(lateRes.ok).toBe(true);
    if (!lateRes.ok) return;
    state = lateRes.data;
    const lateLotId = state.portReceipts[0].lines[0].lotId;

    const earlyRes = recordPortReceiptService(state, central, {
      supplierName: 'Fournisseur B',
      origin: 'Port Abidjan',
      productId: 'prod_maquereau',
      cartonsReceived: 2,
      actualQty: 10,
      unitCostFcfa: 1850,
      expiryDate: '2027-01-10T00:00:00.000Z',
    });
    expect(earlyRes.ok).toBe(true);
    if (!earlyRes.ok) return;
    state = earlyRes.data;
    const earlyLotId = state.portReceipts[0].lines[0].lotId;

    // Make all older seed lots depleted so FEFO picks purely between these two new lots
    for (const lot of state.lots) {
      if (lot.siteId === centralSite.id && lot.productId === 'prod_maquereau' && lot.id !== lateLotId && lot.id !== earlyLotId) {
        lot.availableQty = 0;
        lot.status = 'DEPLETED';
      }
    }
    const bal = state.balances.find((b) => b.siteId === centralSite.id && b.productId === 'prod_maquereau')!;
    bal.availableQty = 26;

    // Propose, approve and dispatch 6 pcs -> must pull from earlyLotId first!
    const propRes = proposeReplenishmentService(state, central, {
      targetSiteId: shopA.id,
      productId: 'prod_maquereau',
      proposedQty: 6,
      reason: 'Test FEFO',
    });
    expect(propRes.ok).toBe(true);
    if (!propRes.ok) return;
    state = propRes.data;
    const reqId = state.replenishmentRequests[0].id;

    const appRes = decideReplenishmentService(state, owner, {
      requestId: reqId,
      decision: 'APPROVE',
      approvedQty: 6,
    });
    expect(appRes.ok).toBe(true);
    if (!appRes.ok) return;
    state = appRes.data;
    const transferId = state.transfers[0].id;

    const dispRes = dispatchTransferService(state, central, { transferId, dispatchQty: 6 });
    expect(dispRes.ok).toBe(true);
    if (!dispRes.ok) return;
    state = dispRes.data;

    expect(state.transfers[0].lotAllocations[0].lotId).toBe(earlyLotId);
    expect(state.transfers[0].lotAllocations[0].qty).toBe(6);

    const recRes = receiveTransferService(state, sellerA, { transferId, receivedQty: 6 });
    expect(recRes.ok).toBe(true);
  });
});

describe('Test K — Messagerie interne cloisonnée par rôle', () => {
  it('empêche un vendeur de diffuser une annonce globale ou d’écrire directement à l’autre boutique', () => {
    const state = buildSeedState();
    const { sellerA, owner, central } = getActors(state);

    expect(
      sendMessageService(state, sellerA, {
        recipientScope: 'ALL',
        subject: 'Annonce interdite',
        body: 'Test broadcast',
      }).ok
    ).toBe(false);

    expect(
      sendMessageService(state, sellerA, {
        recipientScope: 'SHOP_B',
        subject: 'Message cross-boutique',
        body: 'Interdit',
      }).ok
    ).toBe(false);

    expect(
      sendMessageService(state, sellerA, {
        recipientScope: 'CENTRAL',
        subject: 'Besoin de glace',
        body: 'Rappel opérationnel',
      }).ok
    ).toBe(true);

    expect(
      sendMessageService(state, owner, {
        recipientScope: 'ALL',
        subject: 'Note de service',
        body: 'Horaires du week-end',
      }).ok
    ).toBe(true);

    expect(
      sendMessageService(state, central, {
        recipientScope: 'OWNER',
        subject: 'Arrivage confirmé',
        body: 'Conteneur prêt',
      }).ok
    ).toBe(true);
  });
});

describe('Test L — Annulation propriétaire d’une demande approuvée non expédiée', () => {
  it('libère le stock réservé au central, bloque l’expédition et interdit l’annulation aux non-propriétaires ou après expédition', () => {
    let state = buildSeedState();
    const { owner, central, sellerA, centralSite, shopA } = getActors(state);

    const propRes = proposeReplenishmentService(state, central, {
      targetSiteId: shopA.id,
      productId: 'prod_tilapia',
      proposedQty: 10,
      reason: 'Test annulation',
    });
    expect(propRes.ok).toBe(true);
    if (!propRes.ok) return;
    state = propRes.data;
    const reqId = state.replenishmentRequests[0].id;

    const reservedBefore = state.balances.find((b) => b.siteId === centralSite.id && b.productId === 'prod_tilapia')!.reservedQty;

    const appRes = decideReplenishmentService(state, owner, {
      requestId: reqId,
      decision: 'APPROVE',
      approvedQty: 10,
    });
    expect(appRes.ok).toBe(true);
    if (!appRes.ok) return;
    state = appRes.data;

    const transferId = state.transfers[0].id;
    const reservedAfterApprove = state.balances.find((b) => b.siteId === centralSite.id && b.productId === 'prod_tilapia')!.reservedQty;
    expect(reservedAfterApprove).toBe(reservedBefore + 10);

    // Non-owners cannot cancel
    expect(cancelReplenishmentService(state, sellerA, { requestId: reqId }).ok).toBe(false);
    expect(cancelReplenishmentService(state, central, { requestId: reqId }).ok).toBe(false);

    // Owner cancels before dispatch -> reserved stock released, transfer CANCELLED
    const cancelRes = cancelReplenishmentService(state, owner, {
      requestId: reqId,
      ownerNote: 'Commande reportée',
    });
    expect(cancelRes.ok).toBe(true);
    if (!cancelRes.ok) return;
    state = cancelRes.data;

    expect(state.replenishmentRequests[0].status).toBe('CANCELLED');
    expect(state.transfers[0].status).toBe('CANCELLED');
    const reservedAfterCancel = state.balances.find((b) => b.siteId === centralSite.id && b.productId === 'prod_tilapia')!.reservedQty;
    expect(reservedAfterCancel).toBe(reservedBefore);

    // Cancelled transfer cannot be dispatched
    expect(dispatchTransferService(state, central, { transferId, dispatchQty: 10 }).ok).toBe(false);

    // Once dispatched, a new approved request cannot be cancelled
    const prop2 = proposeReplenishmentService(state, central, {
      targetSiteId: shopA.id,
      productId: 'prod_tilapia',
      proposedQty: 5,
      reason: 'Expédition immédiate',
    });
    if (!prop2.ok) return;
    const req2Id = prop2.data.replenishmentRequests[0].id;
    const app2 = decideReplenishmentService(prop2.data, owner, {
      requestId: req2Id,
      decision: 'APPROVE',
      approvedQty: 5,
    });
    if (!app2.ok) return;
    const disp2 = dispatchTransferService(app2.data, central, {
      transferId: app2.data.transfers[0].id,
      dispatchQty: 5,
    });
    expect(disp2.ok).toBe(true);
    if (!disp2.ok) return;
    expect(cancelReplenishmentService(disp2.data, owner, { requestId: req2Id }).ok).toBe(false);
  });
});

describe('Test M — Édition catalogue & décaissement caisse (CASH_OUT)', () => {
  it('autorise uniquement le propriétaire à modifier catégories et produits, rejette les SKU dupliqués et conserve stockUnit', () => {
    let state = buildSeedState();
    const { owner, central, sellerA } = getActors(state);
    const cat = state.categories[0];
    const prod = state.products[0];
    const otherProd = state.products[1];
    const originalUnit = prod.stockUnit;

    // Non-owners cannot edit categories or products
    expect(updateCategoryService(state, sellerA, { categoryId: cat.id, name: 'Interdit' }).ok).toBe(false);
    expect(updateCategoryService(state, central, { categoryId: cat.id, name: 'Interdit' }).ok).toBe(false);
    expect(
      updateProductService(state, sellerA, {
        productId: prod.id,
        categoryId: prod.categoryId,
        sku: prod.sku,
        name: 'Modifié interdit',
      }).ok
    ).toBe(false);

    // Owner edits category
    const catRes = updateCategoryService(state, owner, {
      categoryId: cat.id,
      name: 'Poissons entiers sélectionnés',
      description: 'Catalogue mis à jour',
    });
    expect(catRes.ok).toBe(true);
    if (!catRes.ok) return;
    state = catRes.data;
    expect(state.categories.find((c) => c.id === cat.id)?.name).toBe('Poissons entiers sélectionnés');
    expect(state.auditLogs.some((l) => l.action === 'CATEGORY_UPDATED')).toBe(true);

    // Duplicate SKU rejected
    const dupRes = updateProductService(state, owner, {
      productId: prod.id,
      categoryId: prod.categoryId,
      sku: otherProd.sku,
      name: prod.name,
    });
    expect(dupRes.ok).toBe(false);

    // Owner edits product; stockUnit remains unchanged
    const prodRes = updateProductService(state, owner, {
      productId: prod.id,
      categoryId: prod.categoryId,
      sku: `${prod.sku}-MAJ`,
      name: `${prod.name} Premium`,
      description: 'Fiche enrichie',
    });
    expect(prodRes.ok).toBe(true);
    if (!prodRes.ok) return;
    state = prodRes.data;
    const updatedProd = state.products.find((p) => p.id === prod.id)!;
    expect(updatedProd.sku).toBe(`${prod.sku}-MAJ`.toUpperCase());
    expect(updatedProd.name).toBe(`${prod.name} Premium`);
    expect(updatedProd.stockUnit).toBe(originalUnit);
    expect(state.auditLogs.some((l) => l.action === 'PRODUCT_UPDATED')).toBe(true);
  });

  it('enregistre un décaissement CASH_OUT documenté, bloque les soldes insuffisants, sessions clôturées et accès cross-boutique', () => {
    let state = buildSeedState();
    const { sellerA, sellerB, shopA } = getActors(state);

    let session = state.cashSessions.find((cs) => cs.siteId === shopA.id && cs.status === 'OPEN');
    if (!session) {
      const openRes = openCashSessionService(state, sellerA, {
        siteId: shopA.id,
        openingFloatFcfa: 50000,
        note: 'Ouverture test cash-out',
      });
      expect(openRes.ok).toBe(true);
      if (!openRes.ok) return;
      state = openRes.data;
      session = state.cashSessions.find((cs) => cs.siteId === shopA.id && cs.status === 'OPEN')!;
    }

    const expectedBefore = session.expectedCashFcfa;
    const sessionId = session.id;

    // Cross-shop seller cannot record cash-out
    expect(
      recordCashOutService(state, sellerB, {
        sessionId,
        amountFcfa: 1000,
        reason: 'Tentative cross-boutique',
      }).ok
    ).toBe(false);

    // Missing/short reason blocked
    expect(
      recordCashOutService(state, sellerA, {
        sessionId,
        amountFcfa: 1000,
        reason: '  ',
      }).ok
    ).toBe(false);

    // Excessive amount blocked
    expect(
      recordCashOutService(state, sellerA, {
        sessionId,
        amountFcfa: expectedBefore + 1000,
        reason: 'Dépassement test',
      }).ok
    ).toBe(false);

    // Valid cash-out decrements expectedCashFcfa, records negative CASH_OUT movement, notifies OWNER, logs audit
    const outRes = recordCashOutService(state, sellerA, {
      sessionId,
      amountFcfa: 5000,
      reason: 'Achat de glace en urgence',
    });
    expect(outRes.ok).toBe(true);
    if (!outRes.ok) return;
    state = outRes.data;

    const updatedSession = state.cashSessions.find((cs) => cs.id === sessionId)!;
    expect(updatedSession.expectedCashFcfa).toBe(expectedBefore - 5000);
    expect(updatedSession.movements[0].type).toBe('CASH_OUT');
    expect(updatedSession.movements[0].amountFcfa).toBe(-5000);
    expect(state.auditLogs.some((l) => l.action === 'CASH_OUT_RECORDED')).toBe(true);
    expect(state.notifications.some((n) => n.title.includes('Décaissement enregistré'))).toBe(true);

    // Closed session blocks further cash-out
    const closeRes = closeCashSessionService(state, sellerA, {
      sessionId,
      countedCashFcfa: updatedSession.expectedCashFcfa,
      closingNote: 'Clôture après décaissement',
    });
    expect(closeRes.ok).toBe(true);
    if (!closeRes.ok) return;
    expect(
      recordCashOutService(closeRes.data, sellerA, {
        sessionId,
        amountFcfa: 1000,
        reason: 'Après clôture',
      }).ok
    ).toBe(false);
  });
});
