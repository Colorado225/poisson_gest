import 'server-only';
import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { and, eq, sql } from 'drizzle-orm';
import type { Database } from './client';
import {
  cashMovements,
  cashSessions,
  expenseAllocations,
  expenseCategories,
  expenses,
  inventoryLots,
  organizations,
  supplierArrivalLines,
  supplierArrivals,
  productCategories,
  productPackagingPriceVersions,
  productPackagingVariants,
  productPackagingVersions,
  productPriceVersions,
  productStockThresholds,
  products,
  promotionEvents,
  promotionQuotaAllocations,
  promotionTargets,
  promotionUsages,
  promotions,
  recurringExpenseTemplates,
  replenishmentAlerts,
  replenishmentEvents,
  replenishmentRequests,
  saleAllocations,
  saleLines,
  sales,
  sites,
  stockBalances,
  stockMovements,
  stockTransferLines,
  stockTransfers,
  suppliers,
  users,
} from './schema';
import { DEFAULT_ORGANIZATION, DEFAULT_SITES } from '../services/organization.service';

/**
 * Jeu de données de DÉMONSTRATION (développement local uniquement).
 *
 * Il est créé automatiquement sur le moteur embarqué lorsque la base est vide
 * et que `SEED_DEMO_DATA` n'est pas à `false`. Aucune donnée de démonstration
 * n'est créée sur un environnement relié à la base distante (production/préproduction).
 *
 * Les prix et quantités ci-dessous sont des valeurs de démonstration
 * explicitement identifiées : elles ne représentent pas une configuration
 * commerciale validée par le propriétaire.
 */
export const DEMO_MODE_LABEL = 'Données de démonstration';

const DAY_MS = 24 * 60 * 60 * 1000;

function daysAgo(days: number, hour = 9, minute = 0): Date {
  const date = new Date();
  date.setDate(date.getDate() - days);
  date.setHours(hour, minute, 0, 0);
  return date;
}

function randomPassword(): string {
  return randomBytes(18).toString('base64url');
}

export async function seedDemoDataIfEmpty(db: Database): Promise<void> {
  const existing = await db.select({ id: users.id }).from(users).limit(1);
  if (existing.length > 0) return;
  await seedDemoData(db);
}

export async function seedDemoData(db: Database): Promise<{ organizationId: string; userIds: string[] }> {
  const [organization] = await db
    .insert(organizations)
    .values({
      ...DEFAULT_ORGANIZATION,
      name: `${DEFAULT_ORGANIZATION.name} (démo)`,
      // Mentions fiscales de démonstration, modifiables dans Paramètres.
      legalName: 'PoissonneriePro CI SARL',
      taxId: '1959311M',
      tradeRegister: 'CI-ABJ-2021-B-04217',
      phone: '+225 27 21 76 45 90',
      address: 'Zone industrielle de Vridi, Abidjan',
      vatRatePercent: 18,
      receiptFooter: 'Merci de votre visite — conservez ce ticket pour tout échange.',
    })
    .returning({ id: organizations.id });
  if (!organization) throw new Error('Seed : organisation non créée.');
  const organizationId = organization.id;

  const siteIds: Record<string, string> = {};
  for (const definition of DEFAULT_SITES) {
    const [site] = await db
      .insert(sites)
      .values({
        organizationId,
        code: definition.code,
        name: definition.name,
        type: definition.type,
        location: definition.location,
      })
      .returning({ id: sites.id });
    if (!site) throw new Error('Seed : établissement non créé.');
    siteIds[definition.code] = site.id;
  }
  const centralId = siteIds.CENTRAL!;
  const shopAId = siteIds.SHOP_A!;
  const shopBId = siteIds.SHOP_B!;

  // ─── Comptes ───────────────────────────────────────────────────────────────
  const passwordHash = await bcrypt.hash(randomPassword(), 12);
  const accountDefinitions = [
    { key: 'owner', name: 'Awa Koné', email: 'proprietaire@poissonnerie.ci', role: 'OWNER' as const, site: null },
    { key: 'central', name: 'Koffi Bamba', email: 'entrepot@poissonnerie.ci', role: 'CENTRAL_MANAGER' as const, site: centralId },
    { key: 'sellerA', name: 'Fatou Diallo', email: 'boutique.a@poissonnerie.ci', role: 'SELLER' as const, site: shopAId },
    { key: 'sellerB', name: 'Yao Kouassi', email: 'boutique.b@poissonnerie.ci', role: 'SELLER' as const, site: shopBId },
  ];
  const userIds: Record<string, string> = {};
  for (const account of accountDefinitions) {
    const [created] = await db
      .insert(users)
      .values({
        organizationId,
        name: account.name,
        email: account.email,
        passwordHash,
        role: account.role,
        assignedSiteId: account.site,
      })
      .returning({ id: users.id });
    if (!created) throw new Error('Seed : utilisateur non créé.');
    userIds[account.key] = created.id;
  }
  const ownerId = userIds.owner!;
  const centralUserId = userIds.central!;
  const sellerAId = userIds.sellerA!;
  const sellerBId = userIds.sellerB!;

  // ─── Catalogue ─────────────────────────────────────────────────────────────
  const categoryDefinitions = [
    { key: 'eauDouce', name: 'Poissons d’eau douce', description: 'Production lagunaire et pisciculture.' },
    { key: 'mer', name: 'Poissons de mer', description: 'Pêche côtière et hauturière.' },
  ];
  const categoryIds: Record<string, string> = {};
  for (const [index, definition] of categoryDefinitions.entries()) {
    const [category] = await db
      .insert(productCategories)
      .values({
        organizationId,
        name: definition.name,
        description: definition.description,
        displayOrder: index,
        createdBy: ownerId,
      })
      .returning({ id: productCategories.id });
    if (!category) throw new Error('Seed : catégorie non créée.');
    categoryIds[definition.key] = category.id;
  }

  const productDefinitions = [
    {
      key: 'tilapia',
      category: 'eauDouce',
      sku: 'POI-TIL-001',
      name: 'Tilapia entier',
      description: 'Tilapia d’origine, entier, non découpé.',
      unit: 'PIECE' as const,
      piecesPerCarton: 10,
      price: 5000,
      pricePiece: 5000,
      priceKg: 11000,
      referenceWeightGramsPerPiece: 450,
      image: '/images/fish-tilapia.jpg',
    },
    {
      key: 'maquereau',
      category: 'mer',
      sku: 'POI-MAQ-001',
      name: 'Maquereau entier',
      description: 'Maquereau frais d’Abidjan.',
      unit: 'PIECE' as const,
      piecesPerCarton: 8,
      price: 2500,
      pricePiece: 2500,
      priceKg: 8000,
      referenceWeightGramsPerPiece: 300,
      image: '/images/fish-maquereau.jpg',
    },
    {
      key: 'thon',
      category: 'mer',
      sku: 'POI-THO-001',
      name: 'Thon entier',
      description: 'Thon entier pesé au quai, vendu au kilogramme.',
      unit: 'KG' as const,
      piecesPerCarton: 4,
      price: 4200,
      pricePiece: 10500,
      priceKg: 4200,
      referenceWeightGramsPerPiece: 2500,
      image: '/images/fish-thon.jpg',
    },
    {
      key: 'sardine',
      category: 'mer',
      sku: 'POI-SAR-001',
      name: 'Sardine entière',
      description: 'Sardine entière, vente au kilogramme.',
      unit: 'KG' as const,
      piecesPerCarton: 20,
      price: 1800,
      pricePiece: 200,
      priceKg: 1800,
      referenceWeightGramsPerPiece: 100,
      image: '/images/fish-sardine.jpg',
    },
  ];

  const productsByKey: Record<string, { id: string; unit: 'PIECE' | 'KG'; price: number; cost: number; name: string }> = {};
  const costs: Record<string, number> = { tilapia: 3500, maquereau: 1700, thon: 3000, sardine: 1200 };

  for (const definition of productDefinitions) {
    const [product] = await db
      .insert(products)
      .values({
        organizationId,
        categoryId: categoryIds[definition.category]!,
        sku: definition.sku,
        name: definition.name,
        description: definition.description,
        stockUnit: definition.unit,
        referenceWeightGramsPerPiece: definition.referenceWeightGramsPerPiece,
        imageUrl: definition.image,
      })
      .returning({ id: products.id });
    if (!product) throw new Error('Seed : produit non créé.');

    await db.insert(productPackagingVersions).values({
      productId: product.id,
      piecesPerCarton: definition.piecesPerCarton,
      effectiveFrom: daysAgo(60),
      createdBy: ownerId,
    });
    // Double tarification : un tarif actif par pièce ET un par kilogramme,
    // indépendants l'un de l'autre (solution B — index ouvert par unité).
    await db.insert(productPriceVersions).values([
      {
        productId: product.id,
        unit: 'PIECE' as const,
        priceAmount: definition.pricePiece,
        reason: 'Tarif pièce de démonstration',
        effectiveFrom: daysAgo(60),
        createdBy: ownerId,
      },
      {
        productId: product.id,
        unit: 'KG' as const,
        priceAmount: definition.priceKg,
        reason: 'Tarif kilogramme de démonstration',
        effectiveFrom: daysAgo(60),
        createdBy: ownerId,
      },
    ]);

    const thresholds: [string, number][] = [
      [centralId, definition.unit === 'KG' ? 30000 : 40],
      [shopAId, definition.unit === 'KG' ? 10000 : 15],
      [shopBId, definition.unit === 'KG' ? 10000 : 20],
    ];
    for (const [siteId, minQty] of thresholds) {
      await db.insert(productStockThresholds).values({
        organizationId,
        productId: product.id,
        siteId,
        minQty,
        updatedBy: ownerId,
      });
    }

    productsByKey[definition.key] = {
      id: product.id,
      unit: definition.unit,
      price: definition.price,
      cost: costs[definition.key]!,
      name: definition.name,
    };
  }

  // ─── Fournisseurs ──────────────────────────────────────────────────────────
  const [supplier] = await db
    .insert(suppliers)
    .values({
      organizationId,
      name: 'Pêcherie du Golfe CI',
      origin: 'Fournisseur d’Abidjan',
      contact: '+225 27 21 24 00 10',
    })
    .returning({ id: suppliers.id });

  // ─── Arrivages + lots + stock central ─────────────────────────────────────
  const receipts: { product: keyof typeof productsByKey; qty: number; cartons: number; theoretical: number; ref: string; allocated?: { siteId: string; qty: number }[] }[] = [
    { product: 'tilapia', qty: 180, cartons: 18, theoretical: 180, ref: 'ARR-DEMO-0001' },
    { product: 'maquereau', qty: 158, cartons: 20, theoretical: 160, ref: 'ARR-DEMO-0002' },
    { product: 'thon', qty: 140000, cartons: 0, theoretical: 140000, ref: 'ARR-DEMO-0003' },
    { product: 'sardine', qty: 160000, cartons: 0, theoretical: 160000, ref: 'ARR-DEMO-0004' },
  ];

  const centralLotIds: Record<string, string> = {};
  const receivedAt = daysAgo(6, 7, 30);

  for (const definition of receipts) {
    const product = productsByKey[definition.product]!;
    const [receipt] = await db
      .insert(supplierArrivals)
      .values({
        organizationId,
        reference: definition.ref,
        supplierId: supplier?.id ?? null,
        supplierName: 'Pêcherie du Golfe CI',
        origin: 'Fournisseur d’Abidjan',
        siteId: centralId,
        receivedAt,
        notes: 'Arrivage de démonstration contrôlé au quai.',
        createdBy: centralUserId,
      })
      .returning({ id: supplierArrivals.id });
    if (!receipt) throw new Error('Seed : arrivage non créé.');

    const [lot] = await db
      .insert(inventoryLots)
      .values({
        organizationId,
        lotCode: `${definition.ref}-L1`,
        productId: product.id,
        siteId: centralId,
        receiptId: receipt.id,
        receivedAt,
        expiryDate: new Date(receivedAt.getTime() + 5 * DAY_MS),
        unit: product.unit,
        receivedQty: definition.qty,
        availableQty: definition.qty,
        unitCost: product.cost,
      })
      .returning({ id: inventoryLots.id });
    if (!lot) throw new Error('Seed : lot non créé.');
    centralLotIds[definition.product] = lot.id;

    const [packaging] = await db
      .select()
      .from(productPackagingVersions)
      .where(eq(productPackagingVersions.productId, product.id))
      .limit(1);

    await db.insert(supplierArrivalLines).values({
      receiptId: receipt.id,
      productId: product.id,
      unit: product.unit,
      cartonsReceived: definition.cartons,
      packagingVersionId: packaging?.id ?? null,
      piecesPerCartonSnapshot: packaging?.piecesPerCarton ?? 0,
      theoreticalQty: definition.theoretical,
      actualQty: definition.qty,
      discrepancyQty: definition.qty - definition.theoretical,
      measuredWeightGrams: product.unit === 'KG' ? definition.qty : null,
      unitCost: product.cost,
      lotId: lot.id,
      expiryDate: new Date(receivedAt.getTime() + 5 * DAY_MS),
    });

    await db.insert(stockMovements).values({
      organizationId,
      productId: product.id,
      lotId: lot.id,
      destinationSiteId: centralId,
      qty: definition.qty,
      unit: product.unit,
      type: 'SUPPLIER_ARRIVAL',
      businessRef: definition.ref,
      note: 'Arrivage fournisseur — quantité physique constatée.',
      createdBy: centralUserId,
    });

    await db.insert(stockBalances).values({
      organizationId,
      siteId: centralId,
      productId: product.id,
      availableQty: definition.qty,
      lastReceiptAt: receivedAt,
    });
  }

  // ─── Transferts vers les boutiques ────────────────────────────────────────
  const transferPlan = [
    { shop: shopAId, product: 'tilapia', qty: 40 },
    { shop: shopAId, product: 'maquereau', qty: 24 },
    { shop: shopAId, product: 'thon', qty: 25000 },
    { shop: shopAId, product: 'sardine', qty: 20000 },
    { shop: shopBId, product: 'tilapia', qty: 35 },
    { shop: shopBId, product: 'maquereau', qty: 21 },
    { shop: shopBId, product: 'thon', qty: 20000 },
    { shop: shopBId, product: 'sardine', qty: 25000 },
  ];

  const shopLotIds: Record<string, Record<string, string>> = { [shopAId]: {}, [shopBId]: {} };

  for (const [index, plan] of transferPlan.entries()) {
    const product = productsByKey[plan.product]!;
    const centralLotId = centralLotIds[plan.product]!;
    const transferRef = `TRF-DEMO-${String(index + 1).padStart(4, '0')}`;
    const transferredAt = daysAgo(4, 15, 30);

    const [request] = await db
      .insert(replenishmentRequests)
      .values({
        organizationId,
        reference: `REQ-DEMO-${String(index + 1).padStart(4, '0')}`,
        targetSiteId: plan.shop,
        productId: product.id,
        unit: product.unit,
        proposedQty: plan.qty,
        approvedQty: plan.qty,
        status: 'COMPLETED',
        reason: 'Réapprovisionnement de démonstration approuvé par le propriétaire.',
        proposedBy: centralUserId,
        proposedAt: daysAgo(5, 10),
        decidedBy: ownerId,
        decidedAt: daysAgo(5, 11),
        ownerNote: 'Approuvé pour la démonstration.',
      })
      .returning({ id: replenishmentRequests.id });
    if (!request) throw new Error('Seed : demande non créée.');

    await db.insert(replenishmentEvents).values([
      {
        requestId: request.id,
        actorId: centralUserId,
        actorName: 'Koffi Bamba',
        action: 'PROPOSED',
        note: 'Proposition du responsable central.',
        fromStatus: 'NEED_REVIEW',
        toStatus: 'PENDING_OWNER_APPROVAL',
      },
      {
        requestId: request.id,
        actorId: ownerId,
        actorName: 'Awa Koné',
        action: 'APPROVED',
        note: 'Approbation propriétaire.',
        fromStatus: 'PENDING_OWNER_APPROVAL',
        toStatus: 'APPROVED',
      },
      {
        requestId: request.id,
        actorId: centralUserId,
        actorName: 'Koffi Bamba',
        action: 'DISPATCHED',
        note: transferRef,
        fromStatus: 'APPROVED',
        toStatus: 'DISPATCHED',
      },
      {
        requestId: request.id,
        actorId: plan.shop === shopAId ? sellerAId : sellerBId,
        actorName: plan.shop === shopAId ? 'Fatou Diallo' : 'Yao Kouassi',
        action: 'RECEIVED',
        note: 'Réception physique conforme.',
        fromStatus: 'DISPATCHED',
        toStatus: 'COMPLETED',
      },
    ]);

    const [transfer] = await db
      .insert(stockTransfers)
      .values({
        organizationId,
        reference: transferRef,
        replenishmentRequestId: request.id,
        sourceSiteId: centralId,
        destinationSiteId: plan.shop,
        productId: product.id,
        unit: product.unit,
        approvedQty: plan.qty,
        dispatchedQty: plan.qty,
        receivedQty: plan.qty,
        status: 'COMPLETED',
        dispatchedBy: centralUserId,
        dispatchedAt: transferredAt,
        receivedBy: plan.shop === shopAId ? sellerAId : sellerBId,
        receivedAt: new Date(transferredAt.getTime() + 60 * 60 * 1000),
        receiptNote: 'Réception conforme.',
      })
      .returning({ id: stockTransfers.id });
    if (!transfer) throw new Error('Seed : transfert non créé.');

    await db.insert(stockTransferLines).values({
      transferId: transfer.id,
      lotId: centralLotId,
      lotCode: `${transferRef}-L1`,
      unit: product.unit,
      approvedQty: plan.qty,
      dispatchedQty: plan.qty,
      receivedQty: plan.qty,
      unitCost: product.cost,
    });

    const [childLot] = await db
      .insert(inventoryLots)
      .values({
        organizationId,
        lotCode: `${transferRef}-L1`,
        productId: product.id,
        siteId: plan.shop,
        parentLotId: centralLotId,
        receivedAt: transferredAt,
        expiryDate: new Date(receivedAt.getTime() + 5 * DAY_MS),
        unit: product.unit,
        receivedQty: plan.qty,
        availableQty: plan.qty,
        unitCost: product.cost,
      })
      .returning({ id: inventoryLots.id });
    if (!childLot) throw new Error('Seed : lot boutique non créé.');
    shopLotIds[plan.shop]![plan.product] = childLot.id;

    // Stock central débité, stock boutique crédité (ligne par ligne).
    await adjustBalance(db, organizationId, centralId, product.id, -plan.qty);
    await adjustLot(db, centralLotId, -plan.qty);
    await adjustBalance(db, organizationId, plan.shop, product.id, plan.qty);

    await db.insert(stockMovements).values([
      {
        organizationId,
        productId: product.id,
        lotId: centralLotId,
        sourceSiteId: centralId,
        destinationSiteId: plan.shop,
        qty: plan.qty,
        unit: product.unit,
        type: 'TRANSFER_DISPATCH',
        businessRef: transferRef,
        note: 'Expédition approuvée.',
        createdBy: centralUserId,
      },
      {
        organizationId,
        productId: product.id,
        lotId: childLot.id,
        sourceSiteId: centralId,
        destinationSiteId: plan.shop,
        qty: plan.qty,
        unit: product.unit,
        type: 'TRANSFER_RECEIPT',
        businessRef: transferRef,
        note: 'Réception boutique.',
        createdBy: plan.shop === shopAId ? sellerAId : sellerBId,
      },
    ]);
  }

  // ─── Promotion de démonstration (Tilapia, Boutique B, −15 %) ──────────────
  const tilapia = productsByKey.tilapia!;
  const [promotion] = await db
    .insert(promotions)
    .values({
      organizationId,
      name: 'Tilapia du jour — Boutique B',
      description: 'Remise de démonstration sur le tilapia entier, quota limité.',
      discountType: 'PERCENTAGE',
      discountValue: 15,
      targetScope: 'PRODUCTS',
      startsAt: daysAgo(2, 8),
      status: 'ACTIVE',
      createdBy: ownerId,
    })
    .returning({ id: promotions.id });
  if (!promotion) throw new Error('Seed : promotion non créée.');
  const promotionId = promotion.id;

  await db.insert(promotionTargets).values([
    { promotionId: promotion.id, kind: 'PRODUCT', productId: tilapia.id },
    { promotionId: promotion.id, kind: 'SITE', siteId: shopBId },
  ]);
  // Double quota : la promo finance les lignes PIECE (30 pièces) et les
  // lignes KG (20 000 g) du tilapia, chaque unité conservant son quota.
  await db.insert(promotionQuotaAllocations).values([
    {
      promotionId: promotion.id,
      productId: tilapia.id,
      siteId: shopBId,
      unit: 'PIECE',
      initialQuota: 30,
      consumedQuota: 0,
      remainingQuota: 30,
    },
    {
      promotionId: promotion.id,
      productId: tilapia.id,
      siteId: shopBId,
      unit: 'KG',
      initialQuota: 20_000,
      consumedQuota: 0,
      remainingQuota: 20_000,
    },
  ]);
  await db.insert(promotionEvents).values({
    promotionId: promotion.id,
    action: 'ACTIVATED',
    note: 'Promotion de démonstration activée.',
    actorId: ownerId,
  });

  // ─── Ventes et caisses (7 derniers jours) ─────────────────────────────────
  type SessionInfo = { id: string; cash: number; mobile: number };
  const sessionsByDayShop = new Map<string, SessionInfo>();

  async function openSession(siteId: string, sellerId: string, openingFloat: number, openedAt: Date): Promise<SessionInfo> {
    const [session] = await db
      .insert(cashSessions)
      .values({
        organizationId,
        siteId,
        sellerId,
        openingFloat,
        expectedCash: openingFloat,
        openedAt,
      })
      .returning({ id: cashSessions.id });
    if (!session) throw new Error('Seed : session non créée.');
    await db.insert(cashMovements).values({
      sessionId: session.id,
      type: 'OPENING_FLOAT',
      amount: openingFloat,
      reference: 'FOND_INITIAL',
      note: 'Fond de caisse de démonstration.',
      createdBy: sellerId,
    });
    return { id: session.id, cash: openingFloat, mobile: 0 };
  }

  async function recordSale(input: {
    siteId: string;
    sellerId: string;
    session: SessionInfo;
    productKey: string;
    qty: number;
    paymentMethod: 'CASH' | 'MOBILE_MONEY';
    createdAt: Date;
    reference: string;
    promotionId?: string;
  }): Promise<void> {
    const product = productsByKey[input.productKey]!;
    const lotId = shopLotIds[input.siteId]?.[input.productKey];
    if (!lotId) return;

    const discountPerUnit = input.promotionId ? Math.round((product.price * 15) / 100) : 0;
    const multiplier = product.unit === 'KG' ? input.qty / 1000 : input.qty;
    const lineTotalNormal = Math.round(multiplier * product.price);
    const lineDiscountTotal = Math.round(multiplier * discountPerUnit);
    const lineTotal = lineTotalNormal - lineDiscountTotal;
    const cogs = Math.round(multiplier * product.cost);

    const [sale] = await db
      .insert(sales)
      .values({
        organizationId,
        reference: input.reference,
        siteId: input.siteId,
        sellerId: input.sellerId,
        cashSessionId: input.session.id,
        paymentMethod: input.paymentMethod,
        subtotalNormal: lineTotalNormal,
        discountTotal: lineDiscountTotal,
        netTotal: lineTotal,
        totalCogs: cogs,
        idempotencyKey: `seed-${input.reference}`,
        createdAt: input.createdAt,
        createdBy: input.sellerId,
      })
      .returning({ id: sales.id });
    if (!sale) throw new Error('Seed : vente non créée.');

    const [line] = await db
      .insert(saleLines)
      .values({
        saleId: sale.id,
        productId: product.id,
        productNameSnapshot: product.name,
        unit: product.unit,
        qty: input.qty,
        normalUnitPrice: product.price,
        promotionId: input.promotionId ?? null,
        promotionNameSnapshot: input.promotionId ? 'Tilapia du jour — Boutique B' : null,
        discountPerUnit,
        finalUnitPrice: product.price - discountPerUnit,
        lineTotalNormal,
        lineDiscountTotal,
        lineTotal,
        cogs,
        createdAt: input.createdAt,
      })
      .returning({ id: saleLines.id });
    if (!line) throw new Error('Seed : ligne non créée.');

    await db.insert(saleAllocations).values({
      saleLineId: line.id,
      lotId,
      lotCode: `${input.reference}-LOT`,
      qty: input.qty,
      unitCost: product.cost,
    });

    await adjustLot(db, lotId, -input.qty);
    await adjustBalance(db, organizationId, input.siteId, product.id, -input.qty);

    await db.insert(stockMovements).values({
      organizationId,
      productId: product.id,
      lotId,
      sourceSiteId: input.siteId,
      qty: input.qty,
      unit: product.unit,
      type: 'SALE',
      businessRef: input.reference,
      note: 'Vente de démonstration.',
      createdBy: input.sellerId,
      createdAt: input.createdAt,
    });

    await db.insert(cashMovements).values({
      sessionId: input.session.id,
      type: input.paymentMethod === 'CASH' ? 'CASH_SALE' : 'MOBILE_MONEY_SALE',
      amount: lineTotal,
      reference: input.reference,
      note: 'Encaissement de démonstration.',
      createdBy: input.sellerId,
      createdAt: input.createdAt,
    });

    if (input.paymentMethod === 'CASH') input.session.cash += lineTotal;
    else input.session.mobile += lineTotal;

    if (input.promotionId) {
      await db.insert(promotionUsages).values({
        promotionId: input.promotionId,
        saleId: sale.id,
        saleLineId: line.id,
        productId: product.id,
        siteId: shopBId,
        qty: input.qty,
        unit: 'PIECE',
        discountAmount: lineDiscountTotal,
        usedAt: input.createdAt,
      });
      await db
        .update(promotionQuotaAllocations)
        .set({
          consumedQuota: sql`${promotionQuotaAllocations.consumedQuota} + ${input.qty}`,
          remainingQuota: sql`${promotionQuotaAllocations.remainingQuota} - ${input.qty}`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(promotionQuotaAllocations.promotionId, promotionId),
            eq(promotionQuotaAllocations.siteId, input.siteId),
            eq(promotionQuotaAllocations.productId, product.id)
          )
        );
    }
  }

  // Jour -3 à -1 : sessions clôturées. Aujourd'hui : sessions ouvertes.
  const plan = [
    { shop: shopAId, seller: sellerAId, day: 3, sales: [['maquereau', 3, 'CASH'], ['tilapia', 2, 'MOBILE_MONEY']] },
    { shop: shopBId, seller: sellerBId, day: 3, sales: [['sardine', 4000, 'CASH'], ['thon', 3000, 'CASH']] },
    { shop: shopAId, seller: sellerAId, day: 2, sales: [['tilapia', 4, 'CASH'], ['thon', 2500, 'MOBILE_MONEY']] },
    { shop: shopBId, seller: sellerBId, day: 2, sales: [['maquereau', 3, 'CASH'], ['tilapia', 8, 'CASH', true]] },
    { shop: shopAId, seller: sellerAId, day: 1, sales: [['maquereau', 2, 'CASH'], ['sardine', 2500, 'CASH']] },
    { shop: shopBId, seller: sellerBId, day: 1, sales: [['thon', 4000, 'MOBILE_MONEY'], ['sardine', 3000, 'CASH']] },
    { shop: shopAId, seller: sellerAId, day: 0, sales: [['tilapia', 3, 'CASH']] },
    { shop: shopBId, seller: sellerBId, day: 0, sales: [['maquereau', 2, 'MOBILE_MONEY']] },
  ] as const;

  let referenceCounter = 1;
  for (const dayPlan of plan) {
    const openedAt = daysAgo(dayPlan.day, 8, 0);
    const session = await openSession(dayPlan.shop, dayPlan.seller, 25000, openedAt);
    sessionsByDayShop.set(`${dayPlan.shop}-${dayPlan.day}`, session);

    for (const [index, entry] of dayPlan.sales.entries()) {
      const [productKey, qty, method, withPromotion] = entry as readonly [string, number, 'CASH' | 'MOBILE_MONEY', boolean?];
      const reference = `VTE-DEMO-${String(referenceCounter++).padStart(4, '0')}`;
      await recordSale({
        siteId: dayPlan.shop,
        sellerId: dayPlan.seller,
        session,
        productKey,
        qty,
        paymentMethod: method,
        createdAt: daysAgo(dayPlan.day, 10 + index, 15),
        reference,
        promotionId: withPromotion ? promotionId : undefined,
      });
    }

    if (dayPlan.day > 0) {
      const expected = session.cash;
      const counted = expected - (dayPlan.day === 2 ? 500 : 0);
      await db
        .update(cashSessions)
        .set({
          status: 'CLOSED',
          expectedCash: expected,
          mobileMoneyTotal: session.mobile,
          countedCash: counted,
          discrepancy: counted - expected,
          closedAt: daysAgo(dayPlan.day, 19, 30),
          closingNote: 'Clôture de démonstration.',
        })
        .where(eq(cashSessions.id, session.id));
    } else {
      await db
        .update(cashSessions)
        .set({ expectedCash: session.cash, mobileMoneyTotal: session.mobile })
        .where(eq(cashSessions.id, session.id));
    }
  }

  // ─── Alerte de démonstration (seuil franchi en Boutique A) ────────────────
  await db.insert(replenishmentAlerts).values({
    organizationId,
    siteId: shopAId,
    productId: tilapia.id,
    triggerType: 'LOW_STOCK',
    urgency: 'NORMAL',
    currentQtySnapshot: 31,
    thresholdSnapshot: 15,
    note: 'Stock suivi par la démonstration.',
    status: 'ACTIVE',
  });

  // ─── Charges ───────────────────────────────────────────────────────────────
  const expenseCategoryDefinitions = ['Loyer', 'Électricité', 'Eau', 'Salaires', 'Transport'];
  const expenseCategoryIds: string[] = [];
  for (const name of expenseCategoryDefinitions) {
    const [created] = await db
      .insert(expenseCategories)
      .values({ organizationId, name })
      .returning({ id: expenseCategories.id });
    if (created) expenseCategoryIds.push(created.id);
  }

  const [rentExpense] = await db
    .insert(expenses)
    .values({
      organizationId,
      title: 'Loyer Boutique A',
      categoryId: expenseCategoryIds[0]!,
      siteScope: shopAId,
      amount: 150000,
      date: daysAgo(10, 12),
      paymentMethod: 'CASH',
      allocationMethod: 'DIRECT',
      notes: 'Charge de démonstration.',
      createdBy: ownerId,
    })
    .returning({ id: expenses.id });
  if (rentExpense) {
    await db.insert(expenseAllocations).values({
      expenseId: rentExpense.id,
      siteId: shopAId,
      amount: 150000,
      percentage: 100,
    });
  }

  const [sharedExpense] = await db
    .insert(expenses)
    .values({
      organizationId,
      title: 'Transport groupé (charge commune)',
      categoryId: expenseCategoryIds[4]!,
      siteScope: 'COMPANY',
      amount: 60000,
      date: daysAgo(5, 9),
      paymentMethod: 'MOBILE_MONEY',
      allocationMethod: 'EQUAL',
      notes: 'Charge commune de démonstration, ventilée à parts égales.',
      createdBy: ownerId,
    })
    .returning({ id: expenses.id });
  if (sharedExpense) {
    await db.insert(expenseAllocations).values([
      { expenseId: sharedExpense.id, siteId: shopAId, amount: 30000, percentage: 50 },
      { expenseId: sharedExpense.id, siteId: shopBId, amount: 30000, percentage: 50 },
    ]);
  }

  await db.insert(recurringExpenseTemplates).values([
    {
      organizationId,
      title: 'Loyer Boutique B',
      categoryId: expenseCategoryIds[0]!,
      siteScope: shopBId,
      plannedAmount: 150000,
      recurrence: 'MONTHLY',
      nextDueDate: new Date(Date.now() + 5 * DAY_MS),
      allocationMethod: 'DIRECT',
      createdBy: ownerId,
    },
    {
      organizationId,
      title: 'Électricité entrepôt',
      categoryId: expenseCategoryIds[1]!,
      siteScope: centralId,
      plannedAmount: 95000,
      recurrence: 'MONTHLY',
      nextDueDate: new Date(Date.now() + 12 * DAY_MS),
      allocationMethod: 'DIRECT',
      createdBy: ownerId,
    },
  ]);

  // ─── Jeu de démonstration cartons (Phase 8, audit §9.5) ─────────────────
  // Catalogue par formats + prix ouverts + stocks initiaux cartons (lots,
  // soldes, mouvements OPENING_STOCK), insérés APRÈS tout le legacy.
  // Aucune boutique n'est activée : en démo, le POS reste en mode legacy
  // tant que le propriétaire n'active pas la boutique (Établissements) —
  // les suites historiques PIECE/KG ne sont donc pas affectées.
  const cartonVariantDefs = [
    { productKey: 'tilapia', sku: 'TIL-12KG-DEMO', label: 'Carton 12 kg (démo)', netWeightGrams: 12_000, price: 30_000 },
    { productKey: 'tilapia', sku: 'TIL-15KG-DEMO', label: 'Carton 15 kg (démo)', netWeightGrams: 15_000, price: 38_000 },
    { productKey: 'maquereau', sku: 'MAQ-10KG-DEMO', label: 'Carton 10 kg (démo)', netWeightGrams: 10_000, price: 28_000 },
  ] as const;
  const demoVariantIds = new Map<string, string>();
  for (const def of cartonVariantDefs) {
    const product = productsByKey[def.productKey]!;
    const [variant] = await db
      .insert(productPackagingVariants)
      .values({
        organizationId,
        productId: product.id,
        sku: def.sku,
        label: def.label,
        netWeightGrams: def.netWeightGrams,
        createdBy: ownerId,
      })
      .returning({ id: productPackagingVariants.id });
    if (!variant) throw new Error('Seed : variante carton non créée.');
    demoVariantIds.set(def.sku, variant.id);
    await db.insert(productPackagingPriceVersions).values({
      packagingVariantId: variant.id,
      priceAmount: def.price,
      reason: 'Jeu de démonstration carton (Phase 8).',
      effectiveFrom: daysAgo(30),
      createdBy: ownerId,
    });
  }

  const demoOpeningLots = [
    { sku: 'TIL-12KG-DEMO', productKey: 'tilapia', siteId: centralId, lotCode: 'OUV-DEMO-CENTRAL-T12', qty: 100, unitCost: 10_000 },
    { sku: 'TIL-12KG-DEMO', productKey: 'tilapia', siteId: shopAId, lotCode: 'OUV-DEMO-SHOPA-T12', qty: 25, unitCost: 10_000 },
    { sku: 'MAQ-10KG-DEMO', productKey: 'maquereau', siteId: shopBId, lotCode: 'OUV-DEMO-SHOPB-M10', qty: 20, unitCost: 9_000 },
  ] as const;
  for (const def of demoOpeningLots) {
    const product = productsByKey[def.productKey]!;
    const variantId = demoVariantIds.get(def.sku)!;
    const receivedAt = daysAgo(20);
    const [lot] = await db
      .insert(inventoryLots)
      .values({
        organizationId,
        lotCode: def.lotCode,
        productId: product.id,
        siteId: def.siteId,
        packagingVariantId: variantId,
        receivedAt,
        expiryDate: new Date(receivedAt.getTime() + 90 * DAY_MS),
        unit: 'CARTON',
        receivedQty: def.qty,
        availableQty: def.qty,
        unitCost: def.unitCost,
        status: 'AVAILABLE',
      })
      .returning({ id: inventoryLots.id });
    if (!lot) throw new Error('Seed : lot carton non créé.');
    await db.insert(stockBalances).values({
      organizationId,
      siteId: def.siteId,
      productId: product.id,
      packagingVariantId: variantId,
      availableQty: def.qty,
    });
    await db.insert(stockMovements).values({
      organizationId,
      productId: product.id,
      packagingVariantId: variantId,
      lotId: lot.id,
      destinationSiteId: def.siteId,
      qty: def.qty,
      unit: 'CARTON',
      type: 'OPENING_STOCK',
      businessRef: def.lotCode,
      note: 'Ouverture de stock — jeu de démonstration carton.',
      createdBy: centralUserId,
    });
  }

  return { organizationId, userIds: Object.values(userIds) };
}

async function adjustBalance(
  db: Database,
  organizationId: string,
  siteId: string,
  productId: string,
  delta: number
): Promise<void> {
  const [row] = await db
    .select()
    .from(stockBalances)
    .where(and(eq(stockBalances.siteId, siteId), eq(stockBalances.productId, productId)))
    .limit(1);
  if (!row) {
    await db.insert(stockBalances).values({
      organizationId,
      siteId,
      productId,
      availableQty: Math.max(0, delta),
    });
    return;
  }
  await db
    .update(stockBalances)
    .set({ availableQty: Math.max(0, row.availableQty + delta), updatedAt: new Date() })
    .where(eq(stockBalances.id, row.id));
}

async function adjustLot(db: Database, lotId: string, delta: number): Promise<void> {
  const [row] = await db
    .select()
    .from(inventoryLots)
    .where(eq(inventoryLots.id, lotId))
    .limit(1);
  if (!row) return;
  const nextQty = Math.max(0, row.availableQty + delta);
  await db
    .update(inventoryLots)
    .set({ availableQty: nextQty, status: nextQty === 0 ? 'DEPLETED' : 'AVAILABLE' })
    .where(eq(inventoryLots.id, lotId));
}
