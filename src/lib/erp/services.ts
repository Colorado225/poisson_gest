import { z } from 'zod';
import { formatFcfa, formatQty, uid } from './format';
import { assertPermission } from './permissions';
import type {
  AllocationMethod,
  AppNotification,
  DiscountType,
  ErpDatabaseState,
  ExpenseAllocation,
  ExpenseRecurrence,
  InventoryLot,
  PaymentMethod,
  Promotion,
  Role,
  Sale,
  SaleLine,
  ServiceResult,
  StockUnit,
  User,
} from './types';

// Validation Schemas (Zod)
const stockUnitSchema = z.enum(['PIECE', 'KG']); // Strictly NO "CUT" unit allowed!

const categorySchema = z.object({
  name: z.string().trim().min(2, 'Le nom doit contenir au moins 2 caractères.').max(80),
  description: z.string().trim().max(300).default(''),
});

const productSchema = z.object({
  categoryId: z.string().min(1, 'Catégorie requise.'),
  sku: z.string().trim().min(2, 'Référence requise.').max(32),
  name: z.string().trim().min(2, 'Nom commercial requis.').max(100),
  description: z.string().trim().max(300).default(''),
  stockUnit: stockUnitSchema,
  piecesPerCarton: z.number().int().min(1, 'Au moins 1 pièce par carton.').max(500),
  priceAmountFcfa: z.number().int().min(100, 'Prix minimum 100 FCFA.').max(5_000_000),
});

const priceUpdateSchema = z.object({
  productId: z.string().min(1),
  priceAmountFcfa: z.number().int().min(100, 'Prix minimum 100 FCFA.').max(5_000_000),
  reason: z.string().trim().min(2, 'Motif requis.').max(200),
});

const packagingUpdateSchema = z.object({
  productId: z.string().min(1),
  piecesPerCarton: z.number().int().min(1).max(500),
});

const portReceiptSchema = z.object({
  supplierName: z.string().trim().min(2, 'Fournisseur requis.'),
  origin: z.string().trim().min(2, 'Provenance requise.'),
  productId: z.string().min(1, 'Produit requis.'),
  cartonsReceived: z.number().int().min(1, 'Nombre de cartons requis.'),
  actualQty: z.number().int().min(1, 'Quantité réelle reçue requise.'),
  theoreticalQtyOverride: z.number().int().min(1).optional(),
  unitCostFcfa: z.number().int().min(50, 'Coût unitaire requis.'),
  expiryDate: z.string().nullable().optional(),
  notes: z.string().trim().max(400).default(''),
});

// Helper: clone state immutably for transactional semantics
function cloneState(state: ErpDatabaseState): ErpDatabaseState {
  return structuredClone(state);
}

function getActivePrice(state: ErpDatabaseState, productId: string): number {
  const version = state.priceVersions.find(
    (p) => p.productId === productId && p.effectiveTo === null
  );
  return version?.priceAmountFcfa ?? 0;
}

function getActivePackaging(state: ErpDatabaseState, productId: string) {
  return state.packagingVersions.find(
    (p) => p.productId === productId && p.effectiveTo === null
  ) ?? null;
}

function addAudit(
  state: ErpDatabaseState,
  actor: User,
  action: string,
  entityType: string,
  entityId: string,
  summary: string,
  siteId: string | null = null
) {
  state.auditLogs.unshift({
    id: uid('aud'),
    actorId: actor.id,
    actorName: actor.name,
    actorRole: actor.role,
    action,
    entityType,
    entityId,
    summary,
    siteId,
    createdAt: new Date().toISOString(),
  });
}

function addNotification(
  state: ErpDatabaseState,
  payload: Omit<AppNotification, 'id' | 'createdAt' | 'readByUserIds'>
) {
  state.notifications.unshift({
    ...payload,
    id: uid('notif'),
    createdAt: new Date().toISOString(),
    readByUserIds: [],
  });
}

function ensureBalance(state: ErpDatabaseState, siteId: string, productId: string) {
  let bal = state.balances.find((b) => b.siteId === siteId && b.productId === productId);
  if (!bal) {
    bal = {
      siteId,
      productId,
      availableQty: 0,
      inTransitQty: 0,
      reservedQty: 0,
      lastCountAt: null,
      lastReceiptAt: null,
      lastOutAt: null,
    };
    state.balances.push(bal);
  }
  return bal;
}

// FEFO first (if expiry dates exist), fallback FIFO (receivedAt ascending)
function sortLotsFefoFifo(lots: InventoryLot[]): InventoryLot[] {
  return [...lots].sort((a, b) => {
    if (a.expiryDate && b.expiryDate) {
      const diff = new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime();
      if (diff !== 0) return diff;
    } else if (a.expiryDate && !b.expiryDate) {
      return -1;
    } else if (!a.expiryDate && b.expiryDate) {
      return 1;
    }
    return new Date(a.receivedAt).getTime() - new Date(b.receivedAt).getTime();
  });
}

function allocateLots(
  state: ErpDatabaseState,
  siteId: string,
  productId: string,
  qtyNeeded: number
): { lotId: string; lotCode: string; qty: number; unitCostFcfa: number }[] {
  const candidates = sortLotsFefoFifo(
    state.lots.filter(
      (l) =>
        l.siteId === siteId &&
        l.productId === productId &&
        l.status === 'AVAILABLE' &&
        l.availableQty > 0
    )
  );
  const totalAvailable = candidates.reduce((s, l) => s + l.availableQty, 0);
  if (totalAvailable < qtyNeeded) {
    throw new Error('Stock insuffisant dans les lots disponibles pour effectuer cette opération.');
  }

  let remaining = qtyNeeded;
  const allocated: { lotId: string; lotCode: string; qty: number; unitCostFcfa: number }[] = [];
  for (const lot of candidates) {
    if (remaining <= 0) break;
    const take = Math.min(lot.availableQty, remaining);
    lot.availableQty -= take;
    if (lot.availableQty === 0) lot.status = 'DEPLETED';
    allocated.push({
      lotId: lot.id,
      lotCode: lot.lotCode,
      qty: take,
      unitCostFcfa: lot.unitCostFcfa,
    });
    remaining -= take;
  }
  return allocated;
}

export function findApplicablePromotion(
  state: ErpDatabaseState,
  siteId: string,
  productId: string,
  normalUnitPriceFcfa: number
): {
  promotion: Promotion;
  allocationIndex: number;
  discountPerUnitFcfa: number;
  finalUnitPriceFcfa: number;
  remainingQuota: number;
} | null {
  const now = Date.now();
  const product = state.products.find((p) => p.id === productId);
  if (!product) return null;

  for (const promo of state.promotions) {
    if (promo.status !== 'ACTIVE') continue;
    if (!promo.targetSiteIds.includes(siteId)) continue;
    if (new Date(promo.startsAt).getTime() > now) continue;
    if (promo.endsAt && new Date(promo.endsAt).getTime() < now) continue;

    const matchesProduct =
      (promo.targetScope === 'PRODUCTS' && promo.targetProductIds.includes(productId)) ||
      (promo.targetScope === 'CATEGORY' && promo.targetCategoryId === product.categoryId);
    if (!matchesProduct) continue;

    const allocationIndex = promo.allocations.findIndex(
      (a) => a.productId === productId && a.siteId === siteId && a.remainingQuota > 0
    );
    if (allocationIndex === -1) continue;

    const alloc = promo.allocations[allocationIndex];
    const discountPerUnitFcfa =
      promo.discountType === 'PERCENTAGE'
        ? Math.round((normalUnitPriceFcfa * promo.discountValue) / 100)
        : Math.min(promo.discountValue, normalUnitPriceFcfa);
    const finalUnitPriceFcfa = Math.max(0, normalUnitPriceFcfa - discountPerUnitFcfa);

    return {
      promotion: promo,
      allocationIndex,
      discountPerUnitFcfa,
      finalUnitPriceFcfa,
      remainingQuota: alloc.remainingQuota,
    };
  }
  return null;
}

function checkAndCreateLowStockAlert(
  state: ErpDatabaseState,
  actor: User,
  siteId: string,
  productId: string
) {
  const site = state.sites.find((s) => s.id === siteId);
  if (!site || site.type !== 'SHOP') return;
  const product = state.products.find((p) => p.id === productId);
  if (!product) return;

  const threshold = state.thresholds.find(
    (t) => t.siteId === siteId && t.productId === productId
  );
  if (!threshold) return;

  const balance = ensureBalance(state, siteId, productId);
  if (balance.availableQty > threshold.minQty) return;

  // Group single active alert per site & product (MAJ.md 8.2)
  const existing = state.alerts.find(
    (a) => a.siteId === siteId && a.productId === productId && a.status === 'ACTIVE'
  );
  if (existing) return;

  const isOut = balance.availableQty === 0;
  state.alerts.unshift({
    id: uid('alt'),
    siteId,
    productId,
    triggerType: isOut ? 'OUT_OF_STOCK' : 'LOW_STOCK',
    urgency: isOut ? 'URGENT' : 'NORMAL',
    indicatedQty: null,
    currentQtySnapshot: balance.availableQty,
    thresholdSnapshot: threshold.minQty,
    note: isOut
      ? `Rupture totale sur ${product.name} (${site.name}).`
      : `Stock sous le seuil (${formatQty(balance.availableQty, product.stockUnit)} ≤ ${formatQty(threshold.minQty, product.stockUnit)}).`,
    status: 'ACTIVE',
    createdBy: actor.id,
    createdAt: new Date().toISOString(),
  });

  addNotification(state, {
    type: isOut ? 'OUT_OF_STOCK' : 'LOW_STOCK',
    title: isOut ? `Rupture : ${product.name}` : `Stock bas : ${product.name}`,
    description: `${site.name} — disponible : ${formatQty(balance.availableQty, product.stockUnit)} (seuil : ${formatQty(threshold.minQty, product.stockUnit)}).`,
    targetRoles: ['OWNER', 'CENTRAL_MANAGER'],
    targetSiteId: siteId,
    businessRef: product.sku,
  });
}

// =========================================================================
// PUBLIC SERVICES (RBAC + ZOD + ATOMIC + AUDIT)
// =========================================================================

export function updateCategoryService(
  state: ErpDatabaseState,
  actor: User,
  input: { categoryId: string; name: string; description?: string }
): ServiceResult<ErpDatabaseState> {
  try {
    assertPermission(actor, 'CATALOG_MANAGE');
    const data = categorySchema.parse({ name: input.name, description: input.description });
    const next = cloneState(state);
    const cat = next.categories.find((c) => c.id === input.categoryId);
    if (!cat) throw new Error('Catégorie introuvable.');
    cat.name = data.name;
    cat.description = data.description;
    addAudit(next, actor, 'CATEGORY_UPDATED', 'ProductCategory', cat.id, `Catégorie modifiée : ${data.name}`);
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur modification catégorie.' };
  }
}

export function updateProductService(
  state: ErpDatabaseState,
  actor: User,
  input: {
    productId: string;
    categoryId: string;
    sku: string;
    name: string;
    description?: string;
  }
): ServiceResult<ErpDatabaseState> {
  try {
    assertPermission(actor, 'CATALOG_MANAGE');
    const next = cloneState(state);
    const prod = next.products.find((p) => p.id === input.productId);
    if (!prod) throw new Error('Produit introuvable.');
    if (!next.categories.some((c) => c.id === input.categoryId)) {
      throw new Error('Catégorie invalide.');
    }
    const cleanSku = input.sku.trim().toUpperCase();
    const cleanName = input.name.trim();
    if (cleanSku.length < 2) throw new Error('La référence (SKU) est obligatoire.');
    if (cleanName.length < 2) throw new Error('Le nom du produit est obligatoire.');
    if (next.products.some((p) => p.id !== prod.id && p.sku.toLowerCase() === cleanSku.toLowerCase())) {
      throw new Error('Cette référence SKU existe déjà.');
    }
    // Preserve absolute rule: stockUnit is never altered here (and never CUT)
    prod.categoryId = input.categoryId;
    prod.sku = cleanSku;
    prod.name = cleanName;
    prod.description = (input.description ?? '').trim();
    prod.updatedAt = new Date().toISOString();
    addAudit(next, actor, 'PRODUCT_UPDATED', 'Product', prod.id, `Produit modifié : ${cleanName} (${cleanSku})`);
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur modification produit.' };
  }
}

export function createCategoryService(
  state: ErpDatabaseState,
  actor: User,
  input: { name: string; description?: string }
): ServiceResult<ErpDatabaseState> {
  try {
    assertPermission(actor, 'CATALOG_MANAGE');
    const data = categorySchema.parse(input);
    const next = cloneState(state);
    const id = uid('cat');
    next.categories.push({
      id,
      organizationId: next.organization.id,
      name: data.name,
      description: data.description,
      displayOrder: next.categories.length + 1,
      isActive: true,
      createdBy: actor.id,
      createdAt: new Date().toISOString(),
    });
    addAudit(next, actor, 'CATEGORY_CREATED', 'ProductCategory', id, `Catégorie créée : ${data.name}`);
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur création catégorie.' };
  }
}

export function createProductService(
  state: ErpDatabaseState,
  actor: User,
  input: {
    categoryId: string;
    sku: string;
    name: string;
    description?: string;
    stockUnit: StockUnit;
    piecesPerCarton: number;
    priceAmountFcfa: number;
  }
): ServiceResult<ErpDatabaseState> {
  try {
    assertPermission(actor, 'CATALOG_MANAGE');
    if (String(input.stockUnit) === 'CUT') {
      throw new Error('Règle absolue : aucun produit ni unité découpée (CUT) n’est autorisé.');
    }
    const data = productSchema.parse(input);
    const next = cloneState(state);

    if (next.products.some((p) => p.sku.toLowerCase() === data.sku.toLowerCase())) {
      throw new Error('Cette référence interne (SKU) existe déjà.');
    }
    if (!next.categories.some((c) => c.id === data.categoryId)) {
      throw new Error('Catégorie introuvable.');
    }

    const now = new Date().toISOString();
    const prodId = uid('prod');
    next.products.push({
      id: prodId,
      organizationId: next.organization.id,
      categoryId: data.categoryId,
      sku: data.sku.toUpperCase(),
      name: data.name,
      description: data.description,
      stockUnit: data.stockUnit,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    next.packagingVersions.push({
      id: uid('pkg'),
      productId: prodId,
      piecesPerCarton: data.piecesPerCarton,
      effectiveFrom: now,
      effectiveTo: null,
      createdBy: actor.id,
      createdAt: now,
    });
    next.priceVersions.push({
      id: uid('prc'),
      productId: prodId,
      unit: data.stockUnit,
      priceAmountFcfa: data.priceAmountFcfa,
      reason: 'Tarif initial de création',
      effectiveFrom: now,
      effectiveTo: null,
      createdBy: actor.id,
      createdAt: now,
    });
    for (const site of next.sites) {
      ensureBalance(next, site.id, prodId);
      next.thresholds.push({
        id: uid('thr'),
        productId: prodId,
        siteId: site.id,
        minQty: data.stockUnit === 'KG' ? 10000 : 12,
        updatedBy: actor.id,
        updatedAt: now,
      });
    }
    addAudit(next, actor, 'PRODUCT_CREATED', 'Product', prodId, `Produit créé : ${data.name} (${data.stockUnit}, ${formatFcfa(data.priceAmountFcfa)})`);
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur création produit.' };
  }
}

export function updatePriceService(
  state: ErpDatabaseState,
  actor: User,
  input: { productId: string; priceAmountFcfa: number; reason: string }
): ServiceResult<ErpDatabaseState> {
  try {
    assertPermission(actor, 'PRICE_MANAGE');
    const data = priceUpdateSchema.parse(input);
    const next = cloneState(state);
    const product = next.products.find((p) => p.id === data.productId);
    if (!product) throw new Error('Produit introuvable.');

    const now = new Date().toISOString();
    const prev = next.priceVersions.find((p) => p.productId === data.productId && p.effectiveTo === null);
    const oldPrice = prev?.priceAmountFcfa ?? 0;
    if (prev) prev.effectiveTo = now;

    next.priceVersions.unshift({
      id: uid('prc'),
      productId: data.productId,
      unit: product.stockUnit,
      priceAmountFcfa: data.priceAmountFcfa,
      reason: data.reason,
      effectiveFrom: now,
      effectiveTo: null,
      createdBy: actor.id,
      createdAt: now,
    });

    addAudit(
      next,
      actor,
      'PRICE_UPDATED',
      'ProductPriceVersion',
      data.productId,
      `Tarif ${product.name} modifié : ${formatFcfa(oldPrice)} → ${formatFcfa(data.priceAmountFcfa)} (${data.reason})`
    );
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur modification tarif.' };
  }
}

export function updatePackagingService(
  state: ErpDatabaseState,
  actor: User,
  input: { productId: string; piecesPerCarton: number }
): ServiceResult<ErpDatabaseState> {
  try {
    assertPermission(actor, 'PACKAGING_MANAGE');
    const data = packagingUpdateSchema.parse(input);
    const next = cloneState(state);
    const product = next.products.find((p) => p.id === data.productId);
    if (!product) throw new Error('Produit introuvable.');

    const now = new Date().toISOString();
    const prev = next.packagingVersions.find((p) => p.productId === data.productId && p.effectiveTo === null);
    const oldPieces = prev?.piecesPerCarton ?? 0;
    if (prev) prev.effectiveTo = now;

    next.packagingVersions.unshift({
      id: uid('pkg'),
      productId: data.productId,
      piecesPerCarton: data.piecesPerCarton,
      effectiveFrom: now,
      effectiveTo: null,
      createdBy: actor.id,
      createdAt: now,
    });
    addAudit(
      next,
      actor,
      'PACKAGING_UPDATED',
      'ProductPackagingVersion',
      data.productId,
      `Conditionnement ${product.name} : ${oldPieces} → ${data.piecesPerCarton} pcs/carton`
    );
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur conditionnement.' };
  }
}

export function updateThresholdService(
  state: ErpDatabaseState,
  actor: User,
  input: { siteId: string; productId: string; minQty: number }
): ServiceResult<ErpDatabaseState> {
  try {
    assertPermission(actor, 'THRESHOLD_MANAGE');
    if (input.minQty < 0) throw new Error('Le seuil doit être positif ou nul.');
    const next = cloneState(state);
    const product = next.products.find((p) => p.id === input.productId);
    if (!product) throw new Error('Produit introuvable.');

    const existing = next.thresholds.find(
      (t) => t.siteId === input.siteId && t.productId === input.productId
    );
    const now = new Date().toISOString();
    if (existing) {
      existing.minQty = Math.round(input.minQty);
      existing.updatedBy = actor.id;
      existing.updatedAt = now;
    } else {
      next.thresholds.push({
        id: uid('thr'),
        siteId: input.siteId,
        productId: input.productId,
        minQty: Math.round(input.minQty),
        updatedBy: actor.id,
        updatedAt: now,
      });
    }
    checkAndCreateLowStockAlert(next, actor, input.siteId, input.productId);
    addAudit(next, actor, 'THRESHOLD_UPDATED', 'ProductStockThreshold', input.productId, `Seuil ${product.name} mis à jour : ${formatQty(input.minQty, product.stockUnit)}`, input.siteId);
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur mise à jour seuil.' };
  }
}

export function recordPortReceiptService(
  state: ErpDatabaseState,
  actor: User,
  input: {
    supplierName: string;
    origin: string;
    productId: string;
    cartonsReceived: number;
    actualQty: number; // pieces or integer grams
    theoreticalQtyOverride?: number;
    unitCostFcfa: number;
    expiryDate?: string | null;
    notes?: string;
  }
): ServiceResult<ErpDatabaseState> {
  try {
    assertPermission(actor, 'PORT_RECEIPT_CREATE');
    const data = portReceiptSchema.parse(input);
    const next = cloneState(state);
    const central = next.sites.find((s) => s.type === 'CENTRAL_WAREHOUSE');
    if (!central) throw new Error('Entrepôt central introuvable.');

    const product = next.products.find((p) => p.id === data.productId);
    if (!product) throw new Error('Produit introuvable.');

    const pkg = getActivePackaging(next, product.id);
    const piecesPerCarton = pkg?.piecesPerCarton ?? 1;
    const theoreticalQty =
      product.stockUnit === 'PIECE'
        ? data.cartonsReceived * piecesPerCarton
        : data.theoreticalQtyOverride ?? data.actualQty;
    const discrepancyQty = data.actualQty - theoreticalQty;

    const now = new Date().toISOString();
    const receiptId = uid('rcpt');
    const refNumber = String(next.portReceipts.length + 1).padStart(3, '0');
    const reference = `ARR-2026-${refNumber}`;
    const lotId = uid('lot');
    const lotCode = `LOT-${product.sku.slice(0, 3)}-${refNumber}`;

    // Only ACTUAL physical qty enters stock (MAJ.md 6.2)!
    next.lots.unshift({
      id: lotId,
      lotCode,
      productId: product.id,
      siteId: central.id,
      receiptId,
      receivedAt: now,
      expiryDate: data.expiryDate || null,
      unit: product.stockUnit,
      receivedQty: data.actualQty,
      availableQty: data.actualQty,
      unitCostFcfa: data.unitCostFcfa,
      status: 'AVAILABLE',
    });

    const bal = ensureBalance(next, central.id, product.id);
    bal.availableQty += data.actualQty;
    bal.lastReceiptAt = now;

    next.portReceipts.unshift({
      id: receiptId,
      reference,
      supplierName: data.supplierName,
      origin: data.origin,
      receivedAt: now,
      siteId: central.id,
      notes: data.notes,
      createdBy: actor.id,
      createdAt: now,
      lines: [
        {
          id: uid('rl'),
          receiptId,
          productId: product.id,
          cartonsReceived: data.cartonsReceived,
          packagingVersionId: pkg?.id ?? null,
          piecesPerCartonSnapshot: piecesPerCarton,
          theoreticalQty,
          actualQty: data.actualQty,
          discrepancyQty,
          measuredWeightGrams: product.stockUnit === 'KG' ? data.actualQty : null,
          unitCostFcfa: data.unitCostFcfa,
          lotId,
          expiryDate: data.expiryDate || null,
        },
      ],
    });

    next.movements.unshift({
      id: uid('mov'),
      productId: product.id,
      lotId,
      sourceSiteId: null,
      destinationSiteId: central.id,
      qty: data.actualQty,
      unit: product.stockUnit,
      type: 'PORT_RECEIPT',
      businessRef: reference,
      note:
        discrepancyQty !== 0
          ? `Réception réelle ${formatQty(data.actualQty, product.stockUnit)} (écart ${formatQty(discrepancyQty, product.stockUnit)})`
          : `Réception conforme : ${formatQty(data.actualQty, product.stockUnit)}`,
      createdBy: actor.id,
      createdAt: now,
    });

    if (discrepancyQty !== 0) {
      next.anomalies.unshift({
        id: uid('anom'),
        siteId: central.id,
        productId: product.id,
        sourceType: 'PORT_RECEIPT',
        sourceRef: reference,
        theoreticalQty,
        observedQty: data.actualQty,
        discrepancyQty,
        unit: product.stockUnit,
        explanation: data.notes || `Écart constaté à la réception portuaire (${formatQty(discrepancyQty, product.stockUnit)}).`,
        status: 'PENDING_OWNER',
        resolutionNote: '',
        createdBy: actor.id,
        createdAt: now,
        resolvedBy: null,
        resolvedAt: null,
      });
      addNotification(next, {
        type: 'STOCK_ANOMALY',
        title: `Écart arrivage : ${product.name}`,
        description: `${reference} — attendu ${formatQty(theoreticalQty, product.stockUnit)}, reçu ${formatQty(data.actualQty, product.stockUnit)}.`,
        targetRoles: ['OWNER', 'CENTRAL_MANAGER'],
        targetSiteId: central.id,
        businessRef: reference,
      });
    }

    addAudit(
      next,
      actor,
      'PORT_RECEIPT_RECORDED',
      'PortReceipt',
      receiptId,
      `${reference} : ${product.name} — ${formatQty(data.actualQty, product.stockUnit)} reçus (lot ${lotCode})`,
      central.id
    );
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur enregistrement arrivage.' };
  }
}

export function recordDailyCountService(
  state: ErpDatabaseState,
  actor: User,
  input: { siteId: string; productId: string; physicalQty: number; comment: string }
): ServiceResult<ErpDatabaseState> {
  try {
    assertPermission(actor, 'DAILY_COUNT_CREATE');
    if (input.physicalQty < 0) throw new Error('La quantité constatée ne peut pas être négative.');
    const next = cloneState(state);
    const product = next.products.find((p) => p.id === input.productId);
    if (!product) throw new Error('Produit introuvable.');
    const bal = ensureBalance(next, input.siteId, input.productId);
    const now = new Date().toISOString();
    const discrepancyQty = Math.round(input.physicalQty) - bal.availableQty;

    // Never directly modify stock balance on daily count (MAJ.md 7.2)!
    bal.lastCountAt = now;
    const countRef = `PTJ-${new Date().toISOString().slice(0, 10)}-${next.stockCounts.length + 1}`;
    next.stockCounts.unshift({
      id: uid('cnt'),
      siteId: input.siteId,
      countedAt: now,
      createdBy: actor.id,
      status: discrepancyQty === 0 ? 'MATCHED' : 'HAS_ANOMALIES',
      lines: [
        {
          id: uid('cl'),
          productId: product.id,
          theoreticalQty: bal.availableQty,
          physicalQty: Math.round(input.physicalQty),
          discrepancyQty,
          comment: input.comment.trim() || (discrepancyQty === 0 ? 'Conforme' : 'Écart constaté'),
        },
      ],
    });

    if (discrepancyQty !== 0) {
      next.anomalies.unshift({
        id: uid('anom'),
        siteId: input.siteId,
        productId: product.id,
        sourceType: 'DAILY_COUNT',
        sourceRef: countRef,
        theoreticalQty: bal.availableQty,
        observedQty: Math.round(input.physicalQty),
        discrepancyQty,
        unit: product.stockUnit,
        explanation: input.comment.trim() || 'Écart relevé lors du point journalier.',
        status: 'PENDING_OWNER',
        resolutionNote: '',
        createdBy: actor.id,
        createdAt: now,
        resolvedBy: null,
        resolvedAt: null,
      });
      addNotification(next, {
        type: 'STOCK_ANOMALY',
        title: `Anomalie point journalier : ${product.name}`,
        description: `Théorique ${formatQty(bal.availableQty, product.stockUnit)} vs physique ${formatQty(input.physicalQty, product.stockUnit)}. Validation propriétaire requise.`,
        targetRoles: ['OWNER'],
        targetSiteId: input.siteId,
        businessRef: countRef,
      });
    }

    addAudit(
      next,
      actor,
      'DAILY_COUNT_RECORDED',
      'StockCount',
      countRef,
      `Point journalier ${product.name} : écart ${formatQty(discrepancyQty, product.stockUnit)} (stock théorique conservé).`,
      input.siteId
    );
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur point journalier.' };
  }
}

export function resolveAnomalyService(
  state: ErpDatabaseState,
  actor: User,
  input: { anomalyId: string; decision: 'APPROVE_ADJUSTMENT' | 'REJECT'; note: string }
): ServiceResult<ErpDatabaseState> {
  try {
    assertPermission(actor, 'STOCK_ADJUSTMENT_APPROVE');
    const next = cloneState(state);
    const anomaly = next.anomalies.find((a) => a.id === input.anomalyId);
    if (!anomaly) throw new Error('Anomalie introuvable.');
    if (anomaly.status !== 'PENDING_OWNER') throw new Error('Cette anomalie a déjà été traitée.');

    const now = new Date().toISOString();
    anomaly.resolvedBy = actor.id;
    anomaly.resolvedAt = now;
    anomaly.resolutionNote = input.note.trim();

    if (input.decision === 'APPROVE_ADJUSTMENT') {
      anomaly.status = 'APPROVED_ADJUSTMENT';
      // Apply corrective movement ONLY for daily counts / transfers (port receipt already recorded actual qty)
      if (anomaly.sourceType === 'DAILY_COUNT') {
        const bal = ensureBalance(next, anomaly.siteId, anomaly.productId);
        bal.availableQty = Math.max(0, anomaly.observedQty);
        next.movements.unshift({
          id: uid('mov'),
          productId: anomaly.productId,
          lotId: null,
          sourceSiteId: anomaly.discrepancyQty < 0 ? anomaly.siteId : null,
          destinationSiteId: anomaly.discrepancyQty > 0 ? anomaly.siteId : null,
          qty: Math.abs(anomaly.discrepancyQty),
          unit: anomaly.unit,
          type: 'INVENTORY_ADJUSTMENT_APPROVED',
          businessRef: anomaly.sourceRef,
          note: `Ajustement approuvé par le propriétaire : ${input.note || 'Constat validé.'}`,
          createdBy: actor.id,
          createdAt: now,
        });
      }
      addAudit(next, actor, 'ANOMALY_APPROVED', 'StockAnomaly', anomaly.id, `Anomalie ${anomaly.sourceRef} approuvée : ${input.note}`, anomaly.siteId);
    } else {
      anomaly.status = 'REJECTED';
      addAudit(next, actor, 'ANOMALY_REJECTED', 'StockAnomaly', anomaly.id, `Anomalie ${anomaly.sourceRef} rejetée : ${input.note}`, anomaly.siteId);
    }
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur résolution anomalie.' };
  }
}

export function createSellerSignalService(
  state: ErpDatabaseState,
  actor: User,
  input: { productId: string; siteId: string; urgency: 'NORMAL' | 'URGENT'; indicatedQty?: number | null; note: string }
): ServiceResult<ErpDatabaseState> {
  try {
    assertPermission(actor, 'SELLER_SIGNAL_CREATE', input.siteId);
    const next = cloneState(state);
    const product = next.products.find((p) => p.id === input.productId);
    const site = next.sites.find((s) => s.id === input.siteId);
    if (!product || !site) throw new Error('Produit ou boutique introuvable.');

    const bal = ensureBalance(next, site.id, product.id);
    const thr = next.thresholds.find((t) => t.siteId === site.id && t.productId === product.id)?.minQty ?? 0;

    next.alerts.unshift({
      id: uid('alt'),
      siteId: site.id,
      productId: product.id,
      triggerType: 'SELLER_SIGNAL',
      urgency: input.urgency,
      indicatedQty: input.indicatedQty ?? null,
      currentQtySnapshot: bal.availableQty,
      thresholdSnapshot: thr,
      note: input.note.trim() || 'Signalement manuel depuis la boutique.',
      status: 'ACTIVE',
      createdBy: actor.id,
      createdAt: new Date().toISOString(),
    });

    addNotification(next, {
      type: 'SELLER_SIGNAL',
      title: `Signalement vendeur (${input.urgency === 'URGENT' ? 'Urgent' : 'Normal'}) : ${product.name}`,
      description: `${site.name} — ${input.note.trim() || 'Besoin de réapprovisionnement signalé.'}`,
      targetRoles: ['OWNER', 'CENTRAL_MANAGER'],
      targetSiteId: site.id,
      businessRef: product.sku,
    });
    addAudit(next, actor, 'SELLER_SIGNAL_CREATED', 'ReplenishmentAlert', product.id, `Signalement ${product.name} depuis ${site.name}.`, site.id);
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur signalement.' };
  }
}

export function proposeReplenishmentService(
  state: ErpDatabaseState,
  actor: User,
  input: {
    targetSiteId: string;
    productId: string;
    proposedQty: number;
    alertId?: string | null;
    reason: string;
    centralNote?: string;
  }
): ServiceResult<ErpDatabaseState> {
  try {
    assertPermission(actor, 'REPLENISHMENT_PROPOSE');
    if (input.proposedQty <= 0) throw new Error('La quantité proposée doit être strictement positive.');
    const next = cloneState(state);
    const central = next.sites.find((s) => s.type === 'CENTRAL_WAREHOUSE');
    const target = next.sites.find((s) => s.id === input.targetSiteId && s.type === 'SHOP');
    const product = next.products.find((p) => p.id === input.productId);
    if (!central || !target || !product) throw new Error('Paramètres de réapprovisionnement invalides.');

    const now = new Date().toISOString();
    const id = uid('rep');
    const ref = `REQ-2026-${String(next.replenishmentRequests.length + 1).padStart(3, '0')}`;

    next.replenishmentRequests.unshift({
      id,
      reference: ref,
      targetSiteId: target.id,
      productId: product.id,
      unit: product.stockUnit,
      alertId: input.alertId ?? null,
      proposedQty: Math.round(input.proposedQty),
      approvedQty: null,
      status: 'PENDING_OWNER_APPROVAL',
      reason: input.reason.trim() || 'Besoin de réapprovisionnement identifié.',
      centralNote: input.centralNote?.trim() ?? '',
      ownerNote: '',
      proposedBy: actor.id,
      proposedAt: now,
      decidedBy: null,
      decidedAt: null,
      transferId: null,
      events: [
        {
          id: uid('rev'),
          timestamp: now,
          actorId: actor.id,
          actorName: actor.name,
          action: 'Proposition soumise au propriétaire',
          note: `Quantité proposée : ${formatQty(input.proposedQty, product.stockUnit)}.`,
          fromStatus: 'NEED_REVIEW',
          toStatus: 'PENDING_OWNER_APPROVAL',
        },
      ],
    });

    if (input.alertId) {
      const alert = next.alerts.find((a) => a.id === input.alertId);
      if (alert) alert.status = 'CONVERTED';
    }

    addNotification(next, {
      type: 'REPLENISHMENT_REQUEST',
      title: `Demande à approuver : ${ref}`,
      description: `${formatQty(input.proposedQty, product.stockUnit)} de ${product.name} proposés pour ${target.name}.`,
      targetRoles: ['OWNER'],
      targetSiteId: target.id,
      businessRef: ref,
    });
    addAudit(next, actor, 'REPLENISHMENT_PROPOSED', 'ReplenishmentRequest', id, `${ref} proposée : ${formatQty(input.proposedQty, product.stockUnit)} de ${product.name} → ${target.name}.`, target.id);
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur proposition réapprovisionnement.' };
  }
}

export function decideReplenishmentService(
  state: ErpDatabaseState,
  actor: User,
  input: {
    requestId: string;
    decision: 'APPROVE' | 'REJECT';
    approvedQty?: number;
    ownerNote?: string;
  }
): ServiceResult<ErpDatabaseState> {
  try {
    // STRICT: ONLY OWNER can approve or reject replenishment requests!
    assertPermission(actor, 'REPLENISHMENT_APPROVE');
    const next = cloneState(state);
    const req = next.replenishmentRequests.find((r) => r.id === input.requestId);
    if (!req) throw new Error('Demande introuvable.');
    if (req.status !== 'PENDING_OWNER_APPROVAL') {
      throw new Error('Cette demande n’est plus en attente de validation.');
    }

    const product = next.products.find((p) => p.id === req.productId);
    const target = next.sites.find((s) => s.id === req.targetSiteId);
    const central = next.sites.find((s) => s.type === 'CENTRAL_WAREHOUSE');
    if (!product || !target || !central) throw new Error('Données liées introuvables.');

    const now = new Date().toISOString();
    req.decidedBy = actor.id;
    req.decidedAt = now;
    req.ownerNote = input.ownerNote?.trim() ?? '';

    if (input.decision === 'REJECT') {
      req.status = 'REJECTED';
      req.events.push({
        id: uid('rev'),
        timestamp: now,
        actorId: actor.id,
        actorName: actor.name,
        action: 'Demande refusée',
        note: req.ownerNote || 'Refusée par le propriétaire.',
        fromStatus: 'PENDING_OWNER_APPROVAL',
        toStatus: 'REJECTED',
      });
      addNotification(next, {
        type: 'REPLENISHMENT_REJECTED',
        title: `Demande refusée : ${req.reference}`,
        description: `${product.name} (${target.name}) — ${req.ownerNote || 'Aucun mouvement de stock autorisé.'}`,
        targetRoles: ['CENTRAL_MANAGER'],
        targetSiteId: target.id,
        businessRef: req.reference,
      });
      addAudit(next, actor, 'REPLENISHMENT_REJECTED', 'ReplenishmentRequest', req.id, `${req.reference} refusée.`);
      return { ok: true, data: next };
    }

    const approvedQty = Math.round(input.approvedQty ?? req.proposedQty);
    if (approvedQty <= 0) throw new Error('La quantité approuvée doit être positive.');

    const centralBal = ensureBalance(next, central.id, product.id);
    if (centralBal.availableQty < approvedQty) {
      throw new Error(
        `Stock central insuffisant (${formatQty(centralBal.availableQty, product.stockUnit)} disponibles pour ${formatQty(approvedQty, product.stockUnit)} demandés).`
      );
    }

    const transferId = uid('trf');
    const transferRef = `TRF-2026-${String(next.transfers.length + 1).padStart(3, '0')}`;

    req.approvedQty = approvedQty;
    req.status = 'APPROVED';
    req.transferId = transferId;
    req.events.push({
      id: uid('rev'),
      timestamp: now,
      actorId: actor.id,
      actorName: actor.name,
      action: 'Demande approuvée',
      note: `Quantité autorisée : ${formatQty(approvedQty, product.stockUnit)}. ${req.ownerNote}`.trim(),
      fromStatus: 'PENDING_OWNER_APPROVAL',
      toStatus: 'APPROVED',
    });

    centralBal.reservedQty += approvedQty;

    next.transfers.unshift({
      id: transferId,
      reference: transferRef,
      replenishmentRequestId: req.id,
      sourceSiteId: central.id,
      destinationSiteId: target.id,
      productId: product.id,
      unit: product.stockUnit,
      approvedQty,
      dispatchedQty: 0,
      receivedQty: 0,
      discrepancyQty: 0,
      lotAllocations: [],
      status: 'PREPARING',
      dispatchedBy: null,
      dispatchedAt: null,
      receivedBy: null,
      receivedAt: null,
      receiptNote: '',
      createdAt: now,
    });

    addNotification(next, {
      type: 'REPLENISHMENT_APPROVED',
      title: `Demande approuvée : ${req.reference}`,
      description: `Préparation autorisée pour ${formatQty(approvedQty, product.stockUnit)} de ${product.name} → ${target.name} (${transferRef}).`,
      targetRoles: ['CENTRAL_MANAGER'],
      targetSiteId: target.id,
      businessRef: transferRef,
    });
    addAudit(next, actor, 'REPLENISHMENT_APPROVED', 'ReplenishmentRequest', req.id, `${req.reference} approuvée (${formatQty(approvedQty, product.stockUnit)}). Transfert ${transferRef} ouvert.`);
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur décision réapprovisionnement.' };
  }
}

export function cancelReplenishmentService(
  state: ErpDatabaseState,
  actor: User,
  input: { requestId: string; ownerNote?: string }
): ServiceResult<ErpDatabaseState> {
  try {
    // STRICT: ONLY OWNER can cancel an approved or pending replenishment request (MAJ.md 8.5)
    assertPermission(actor, 'REPLENISHMENT_APPROVE');
    const next = cloneState(state);
    const req = next.replenishmentRequests.find((r) => r.id === input.requestId);
    if (!req) throw new Error('Demande introuvable.');
    if (req.status !== 'PENDING_OWNER_APPROVAL' && req.status !== 'APPROVED') {
      throw new Error('Seule une demande en attente ou approuvée non expédiée peut être annulée.');
    }

    const product = next.products.find((p) => p.id === req.productId);
    const target = next.sites.find((s) => s.id === req.targetSiteId);
    const central = next.sites.find((s) => s.type === 'CENTRAL_WAREHOUSE');
    if (!product || !target || !central) throw new Error('Données liées introuvables.');

    const previousStatus = req.status;
    let releasedQty = 0;

    if (req.transferId) {
      const transfer = next.transfers.find((t) => t.id === req.transferId);
      if (transfer) {
        if (transfer.status !== 'PREPARING') {
          throw new Error('Impossible d’annuler : le transfert associé a déjà été expédié physiquement.');
        }
        transfer.status = 'CANCELLED';
        transfer.receiptNote = input.ownerNote?.trim() || 'Annulé par le propriétaire avant expédition.';
        const centralBal = ensureBalance(next, central.id, product.id);
        releasedQty = transfer.approvedQty;
        centralBal.reservedQty = Math.max(0, centralBal.reservedQty - releasedQty);
      }
    }

    const now = new Date().toISOString();
    req.status = 'CANCELLED';
    req.decidedBy = actor.id;
    req.decidedAt = now;
    req.ownerNote = input.ownerNote?.trim() ?? '';
    req.events.push({
      id: uid('rev'),
      timestamp: now,
      actorId: actor.id,
      actorName: actor.name,
      action: 'Demande annulée',
      note: req.ownerNote || (releasedQty > 0 ? `Stock réservé libéré (${formatQty(releasedQty, product.stockUnit)}).` : 'Annulée avant validation.'),
      fromStatus: previousStatus,
      toStatus: 'CANCELLED',
    });

    addNotification(next, {
      type: 'REPLENISHMENT_REJECTED',
      title: `Demande annulée : ${req.reference}`,
      description: `${product.name} (${target.name})${releasedQty > 0 ? ` — ${formatQty(releasedQty, product.stockUnit)} libérés au central.` : ''}`,
      targetRoles: ['CENTRAL_MANAGER'],
      targetSiteId: target.id,
      businessRef: req.reference,
    });
    addAudit(
      next,
      actor,
      'REPLENISHMENT_CANCELLED',
      'ReplenishmentRequest',
      req.id,
      `${req.reference} annulée avant expédition${releasedQty > 0 ? ` (${formatQty(releasedQty, product.stockUnit)} libérés)` : ''}.`
    );
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur annulation réapprovisionnement.' };
  }
}

export function dispatchTransferService(
  state: ErpDatabaseState,
  actor: User,
  input: { transferId: string; dispatchQty?: number }
): ServiceResult<ErpDatabaseState> {
  try {
    assertPermission(actor, 'TRANSFER_PREPARE_DISPATCH');
    const next = cloneState(state);
    const transfer = next.transfers.find((t) => t.id === input.transferId);
    if (!transfer) throw new Error('Transfert introuvable.');
    if (transfer.status === 'CANCELLED') throw new Error('Ce transfert a été annulé par le propriétaire.');
    if (transfer.status !== 'PREPARING') throw new Error('Ce transfert a déjà été expédié.');

    const req = next.replenishmentRequests.find((r) => r.id === transfer.replenishmentRequestId);
    if (!req || req.approvedQty === null || req.status !== 'APPROVED') {
      throw new Error('Interdiction : aucun transfert ne peut être expédié sans approbation préalable du propriétaire.');
    }

    const qty = Math.round(input.dispatchQty ?? transfer.approvedQty);
    if (qty <= 0) throw new Error('Quantité d’expédition invalide.');
    // STRICT: Central manager can NEVER ship more than approved!
    if (qty > transfer.approvedQty) {
      throw new Error(`Expédition bloquée : vous ne pouvez pas expédier plus que la quantité approuvée (${formatQty(transfer.approvedQty, transfer.unit)}).`);
    }

    const centralBal = ensureBalance(next, transfer.sourceSiteId, transfer.productId);
    const shopBal = ensureBalance(next, transfer.destinationSiteId, transfer.productId);
    const lotAllocations = allocateLots(next, transfer.sourceSiteId, transfer.productId, qty);

    const now = new Date().toISOString();
    centralBal.availableQty -= qty;
    centralBal.reservedQty = Math.max(0, centralBal.reservedQty - transfer.approvedQty);
    centralBal.lastOutAt = now;
    shopBal.inTransitQty += qty;

    transfer.dispatchedQty = qty;
    transfer.lotAllocations = lotAllocations;
    transfer.status = 'DISPATCHED';
    transfer.dispatchedBy = actor.id;
    transfer.dispatchedAt = now;

    req.status = 'DISPATCHED';
    req.events.push({
      id: uid('rev'),
      timestamp: now,
      actorId: actor.id,
      actorName: actor.name,
      action: 'Transfert expédié',
      note: `${formatQty(qty, transfer.unit)} en transit (${transfer.reference}).`,
      fromStatus: 'APPROVED',
      toStatus: 'DISPATCHED',
    });

    next.movements.unshift({
      id: uid('mov'),
      productId: transfer.productId,
      lotId: lotAllocations[0]?.lotId ?? null,
      sourceSiteId: transfer.sourceSiteId,
      destinationSiteId: transfer.destinationSiteId,
      qty,
      unit: transfer.unit,
      type: 'TRANSFER_DISPATCH',
      businessRef: transfer.reference,
      note: `Expédition transfert approuvé (${req.reference}) — aucun chiffre d'affaires comptabilisé.`,
      createdBy: actor.id,
      createdAt: now,
    });

    const product = next.products.find((p) => p.id === transfer.productId);
    const dest = next.sites.find((s) => s.id === transfer.destinationSiteId);
    addNotification(next, {
      type: 'TRANSFER_DISPATCHED',
      title: `Livraison en route : ${transfer.reference}`,
      description: `${formatQty(qty, transfer.unit)} de ${product?.name ?? ''} expédiés vers ${dest?.name ?? ''}.`,
      targetRoles: ['OWNER', 'SELLER'],
      targetSiteId: transfer.destinationSiteId,
      businessRef: transfer.reference,
    });
    addAudit(next, actor, 'TRANSFER_DISPATCHED', 'StockTransfer', transfer.id, `${transfer.reference} expédié (${formatQty(qty, transfer.unit)}).`, transfer.sourceSiteId);
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur expédition transfert.' };
  }
}

export function receiveTransferService(
  state: ErpDatabaseState,
  actor: User,
  input: { transferId: string; receivedQty: number; note?: string }
): ServiceResult<ErpDatabaseState> {
  try {
    const transferRef = state.transfers.find((t) => t.id === input.transferId);
    if (!transferRef) return { ok: false, error: 'Transfert introuvable.' };
    assertPermission(actor, 'TRANSFER_RECEIVE', transferRef.destinationSiteId);

    const next = cloneState(state);
    const transfer = next.transfers.find((t) => t.id === input.transferId)!;
    if (transfer.status !== 'DISPATCHED') {
      throw new Error('Ce transfert ne peut pas être réceptionné dans son état actuel.');
    }

    const receivedQty = Math.round(input.receivedQty);
    if (receivedQty < 0) throw new Error('Quantité reçue invalide.');
    // STRICT: excess above approved must be blocked!
    if (receivedQty > transfer.approvedQty) {
      throw new Error(
        `Réception bloquée : la quantité reçue (${formatQty(receivedQty, transfer.unit)}) dépasse la quantité approuvée (${formatQty(transfer.approvedQty, transfer.unit)}). Soumettez une anomalie au propriétaire.`
      );
    }

    const now = new Date().toISOString();
    const shopBal = ensureBalance(next, transfer.destinationSiteId, transfer.productId);
    const discrepancyQty = transfer.dispatchedQty - receivedQty;

    // Remove full dispatched from inTransit, credit ONLY physically confirmed qty!
    shopBal.inTransitQty = Math.max(0, shopBal.inTransitQty - transfer.dispatchedQty);
    shopBal.availableQty += receivedQty;
    shopBal.lastReceiptAt = now;

    // Create destination lots keeping original lot costs (FEFO/FIFO traceability)
    let rem = receivedQty;
    for (const alloc of transfer.lotAllocations) {
      if (rem <= 0) break;
      const take = Math.min(alloc.qty, rem);
      const srcLot = next.lots.find((l) => l.id === alloc.lotId);
      next.lots.unshift({
        id: uid('lot'),
        lotCode: `${alloc.lotCode}-R`,
        productId: transfer.productId,
        siteId: transfer.destinationSiteId,
        receiptId: srcLot?.receiptId ?? transfer.id,
        receivedAt: now,
        expiryDate: srcLot?.expiryDate ?? null,
        unit: transfer.unit,
        receivedQty: take,
        availableQty: take,
        unitCostFcfa: alloc.unitCostFcfa,
        status: 'AVAILABLE',
      });
      rem -= take;
    }

    transfer.receivedQty = receivedQty;
    transfer.discrepancyQty = discrepancyQty;
    transfer.receivedBy = actor.id;
    transfer.receivedAt = now;
    transfer.receiptNote = input.note?.trim() ?? '';
    transfer.status = discrepancyQty === 0 ? 'COMPLETED' : 'DISCREPANCY';

    const req = next.replenishmentRequests.find((r) => r.id === transfer.replenishmentRequestId);
    if (req) {
      req.status = discrepancyQty === 0 ? 'COMPLETED' : 'DISCREPANCY';
      req.events.push({
        id: uid('rev'),
        timestamp: now,
        actorId: actor.id,
        actorName: actor.name,
        action: discrepancyQty === 0 ? 'Réception conforme' : 'Réception avec écart',
        note: `Confirmé : ${formatQty(receivedQty, transfer.unit)} / ${formatQty(transfer.dispatchedQty, transfer.unit)}.`,
        fromStatus: 'DISPATCHED',
        toStatus: req.status,
      });
    }

    // Resolve related active alert if stock is back above threshold
    const thr = next.thresholds.find(
      (t) => t.siteId === transfer.destinationSiteId && t.productId === transfer.productId
    );
    if (thr && shopBal.availableQty > thr.minQty) {
      next.alerts.forEach((a) => {
        if (a.siteId === transfer.destinationSiteId && a.productId === transfer.productId && a.status !== 'RESOLVED') {
          a.status = 'RESOLVED';
        }
      });
    }

    next.movements.unshift({
      id: uid('mov'),
      productId: transfer.productId,
      lotId: transfer.lotAllocations[0]?.lotId ?? null,
      sourceSiteId: transfer.sourceSiteId,
      destinationSiteId: transfer.destinationSiteId,
      qty: receivedQty,
      unit: transfer.unit,
      type: 'TRANSFER_RECEIPT',
      businessRef: transfer.reference,
      note:
        discrepancyQty === 0
          ? `Réception confirmée (${formatQty(receivedQty, transfer.unit)})`
          : `Réception partielle (${formatQty(receivedQty, transfer.unit)}), manquant : ${formatQty(discrepancyQty, transfer.unit)}`,
      createdBy: actor.id,
      createdAt: now,
    });

    const product = next.products.find((p) => p.id === transfer.productId);
    if (discrepancyQty > 0) {
      next.anomalies.unshift({
        id: uid('anom'),
        siteId: transfer.destinationSiteId,
        productId: transfer.productId,
        sourceType: 'TRANSFER_DISCREPANCY',
        sourceRef: transfer.reference,
        theoreticalQty: transfer.dispatchedQty,
        observedQty: receivedQty,
        discrepancyQty: -discrepancyQty,
        unit: transfer.unit,
        explanation: input.note?.trim() || 'Écart signalé à la réception boutique.',
        status: 'PENDING_OWNER',
        resolutionNote: '',
        createdBy: actor.id,
        createdAt: now,
        resolvedBy: null,
        resolvedAt: null,
      });
      addNotification(next, {
        type: 'TRANSFER_DISCREPANCY',
        title: `Écart de livraison : ${transfer.reference}`,
        description: `${product?.name ?? ''} — expédié ${formatQty(transfer.dispatchedQty, transfer.unit)}, reçu ${formatQty(receivedQty, transfer.unit)}.`,
        targetRoles: ['OWNER', 'CENTRAL_MANAGER'],
        targetSiteId: transfer.destinationSiteId,
        businessRef: transfer.reference,
      });
    } else {
      addNotification(next, {
        type: 'TRANSFER_RECEIVED',
        title: `Transfert réceptionné : ${transfer.reference}`,
        description: `${formatQty(receivedQty, transfer.unit)} de ${product?.name ?? ''} entrés en stock boutique.`,
        targetRoles: ['OWNER', 'CENTRAL_MANAGER'],
        targetSiteId: transfer.destinationSiteId,
        businessRef: transfer.reference,
      });
    }

    addAudit(next, actor, 'TRANSFER_RECEIVED', 'StockTransfer', transfer.id, `${transfer.reference} réceptionné (${formatQty(receivedQty, transfer.unit)}).`, transfer.destinationSiteId);
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur réception transfert.' };
  }
}

export function createPromotionService(
  state: ErpDatabaseState,
  actor: User,
  input: {
    name: string;
    description: string;
    discountType: DiscountType;
    discountValue: number;
    targetScope?: 'PRODUCTS' | 'CATEGORY';
    targetProductId?: string;
    targetProductIds?: string[];
    targetCategoryId?: string | null;
    targetSiteIds: string[];
    quotaPerSite?: number; // legacy single-unit fallback (pieces or grams)
    quotaPiecePerSite?: number; // integer pieces for PIECE products
    quotaKgGramsPerSite?: number; // integer grams for KG products
    includeFutureRestocks: boolean;
    endsAt?: string | null;
  }
): ServiceResult<ErpDatabaseState> {
  try {
    assertPermission(actor, 'PROMOTION_MANAGE');
    if (input.name.trim().length < 2) throw new Error('Nom de promotion requis.');
    if (input.targetSiteIds.length === 0) throw new Error('Sélectionnez au moins une boutique cible.');
    if (input.discountType === 'PERCENTAGE' && (input.discountValue <= 0 || input.discountValue > 90)) {
      throw new Error('Le pourcentage de remise doit être compris entre 1 % et 90 %.');
    }
    if (input.discountType === 'FIXED_AMOUNT' && input.discountValue <= 0) {
      throw new Error('Le montant fixe de remise doit être positif.');
    }

    const next = cloneState(state);
    const scope: 'PRODUCTS' | 'CATEGORY' = input.targetScope ?? 'PRODUCTS';

    let targetProducts = [] as ErpDatabaseState['products'];
    let targetCategoryId: string | null = null;

    if (scope === 'CATEGORY') {
      if (!input.targetCategoryId) throw new Error('Sélectionnez une catégorie de poissons.');
      const category = next.categories.find((c) => c.id === input.targetCategoryId && c.isActive);
      if (!category) throw new Error('Catégorie introuvable ou inactive.');
      targetCategoryId = category.id;
      targetProducts = next.products.filter((p) => p.categoryId === category.id && p.isActive);
      if (targetProducts.length === 0) {
        throw new Error('Aucun produit actif dans cette catégorie.');
      }
    } else {
      const requestedIds = Array.from(
        new Set(
          input.targetProductIds && input.targetProductIds.length > 0
            ? input.targetProductIds
            : input.targetProductId
              ? [input.targetProductId]
              : []
        )
      );
      if (requestedIds.length === 0) throw new Error('Sélectionnez au moins un produit.');
      targetProducts = requestedIds.map((pid) => {
        const found = next.products.find((p) => p.id === pid);
        if (!found) throw new Error('Produit introuvable.');
        return found;
      });
    }

    const hasPieceProducts = targetProducts.some((p) => p.stockUnit === 'PIECE');
    const hasKgProducts = targetProducts.some((p) => p.stockUnit === 'KG');

    const resolvedPieceQuota = Math.round(input.quotaPiecePerSite ?? input.quotaPerSite ?? 0);
    const resolvedKgQuota = Math.round(input.quotaKgGramsPerSite ?? input.quotaPerSite ?? 0);

    if (hasPieceProducts && resolvedPieceQuota <= 0) {
      throw new Error('Le quota promotionnel en pièces (PIECE) doit être positif.');
    }
    if (hasKgProducts && resolvedKgQuota <= 0) {
      throw new Error('Le quota promotionnel au poids (KG) doit être positif.');
    }

    // Block overlapping active non-stackable promotions for any (product, site) pair
    for (const product of targetProducts) {
      for (const siteId of input.targetSiteIds) {
        const overlap = next.promotions.find((p) => {
          if (p.status !== 'ACTIVE') return false;
          if (!p.targetSiteIds.includes(siteId)) return false;
          if (p.targetScope === 'CATEGORY' && p.targetCategoryId === product.categoryId) return true;
          return p.targetProductIds.includes(product.id);
        });
        if (overlap) {
          const site = next.sites.find((s) => s.id === siteId);
          throw new Error(
            `Chevauchement détecté : "${overlap.name}" est déjà active pour ${product.name} sur ${site?.name ?? siteId}.`
          );
        }
      }
    }

    const now = new Date().toISOString();
    const id = uid('promo');
    // MAJ.md 9.5: separate allocation per (product, site) — never mix KG and PIECE
    const allocations = targetProducts.flatMap((product) => {
      const initialQuota = product.stockUnit === 'KG' ? resolvedKgQuota : resolvedPieceQuota;
      return input.targetSiteIds.map((siteId) => ({
        productId: product.id,
        siteId,
        unit: product.stockUnit,
        initialQuota,
        consumedQuota: 0,
        remainingQuota: initialQuota,
      }));
    });

    next.promotions.unshift({
      id,
      name: input.name.trim(),
      description: input.description.trim(),
      discountType: input.discountType,
      discountValue: Math.round(input.discountValue),
      targetScope: scope,
      targetProductIds: targetProducts.map((p) => p.id),
      targetCategoryId,
      targetSiteIds: [...input.targetSiteIds],
      startsAt: now,
      endsAt: input.endsAt || null,
      includeFutureRestocks: input.includeFutureRestocks,
      status: 'ACTIVE',
      allocations,
      createdBy: actor.id,
      createdAt: now,
    });

    const discountLabel =
      input.discountType === 'PERCENTAGE'
        ? `${input.discountValue} %`
        : formatFcfa(input.discountValue);
    const scopeSummary =
      scope === 'CATEGORY'
        ? `catégorie (${targetProducts.length} produits)`
        : targetProducts.length === 1
          ? targetProducts[0].name
          : `${targetProducts.length} produits`;

    for (const siteId of input.targetSiteIds) {
      addNotification(next, {
        type: 'PROMO_ACTIVATED',
        title: `Nouvelle promotion : ${input.name.trim()}`,
        description: `${scopeSummary} : -${discountLabel}. Quotas suivis séparément par produit et unité.`,
        targetRoles: ['OWNER', 'SELLER'],
        targetSiteId: siteId,
        businessRef: id,
      });
    }

    addAudit(next, actor, 'PROMOTION_CREATED', 'Promotion', id, `Promotion "${input.name.trim()}" activée (${scopeSummary}).`);
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur création promotion.' };
  }
}

export function stopPromotionService(
  state: ErpDatabaseState,
  actor: User,
  promotionId: string
): ServiceResult<ErpDatabaseState> {
  try {
    assertPermission(actor, 'PROMOTION_MANAGE');
    const next = cloneState(state);
    const promo = next.promotions.find((p) => p.id === promotionId);
    if (!promo) throw new Error('Promotion introuvable.');
    promo.status = 'ENDED';
    promo.endsAt = new Date().toISOString();
    addAudit(next, actor, 'PROMOTION_ENDED', 'Promotion', promo.id, `Promotion "${promo.name}" arrêtée par le propriétaire.`);
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur arrêt promotion.' };
  }
}

export function openCashSessionService(
  state: ErpDatabaseState,
  actor: User,
  input: { siteId: string; openingFloatFcfa: number; note?: string }
): ServiceResult<ErpDatabaseState> {
  try {
    assertPermission(actor, 'CASH_OPERATE', input.siteId);
    if (input.openingFloatFcfa < 0) throw new Error('Le fond de caisse initial ne peut pas être négatif.');
    const next = cloneState(state);

    const existingOpen = next.cashSessions.find(
      (cs) => cs.siteId === input.siteId && cs.sellerId === actor.id && cs.status === 'OPEN'
    );
    if (existingOpen) {
      throw new Error('Vous avez déjà une session de caisse ouverte sur cette boutique.');
    }

    const now = new Date().toISOString();
    const id = uid('cs');
    const amount = Math.round(input.openingFloatFcfa);
    next.cashSessions.unshift({
      id,
      siteId: input.siteId,
      sellerId: actor.id,
      status: 'OPEN',
      openingFloatFcfa: amount,
      expectedCashFcfa: amount,
      mobileMoneyTotalFcfa: 0,
      countedCashFcfa: null,
      discrepancyFcfa: null,
      openingNote: input.note?.trim() ?? '',
      closingNote: '',
      openedAt: now,
      closedAt: null,
      movements: [
        {
          id: uid('cm'),
          sessionId: id,
          type: 'OPENING_FLOAT',
          amountFcfa: amount,
          reference: `OUV-${Date.now().toString().slice(-5)}`,
          note: input.note?.trim() || 'Fond initial d’ouverture',
          createdBy: actor.id,
          createdAt: now,
        },
      ],
    });
    addAudit(next, actor, 'CASH_OPENED', 'CashSession', id, `Caisse ouverte avec fond initial ${formatFcfa(amount)}.`, input.siteId);
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur ouverture caisse.' };
  }
}

export function recordCashOutService(
  state: ErpDatabaseState,
  actor: User,
  input: { sessionId: string; amountFcfa: number; reason: string }
): ServiceResult<ErpDatabaseState> {
  try {
    const refSession = state.cashSessions.find((c) => c.id === input.sessionId);
    if (!refSession) return { ok: false, error: 'Session de caisse introuvable.' };
    assertPermission(actor, 'CASH_OPERATE', refSession.siteId);

    const amount = Math.round(input.amountFcfa);
    const reason = input.reason.trim();
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error('Le montant du décaissement doit être strictement positif.');
    }
    if (reason.length < 3) {
      throw new Error('Un motif explicite est obligatoire pour tout décaissement.');
    }

    const next = cloneState(state);
    const session = next.cashSessions.find((c) => c.id === input.sessionId)!;
    if (session.status !== 'OPEN') {
      throw new Error('Impossible d’enregistrer une sortie sur une session clôturée.');
    }
    if (amount > session.expectedCashFcfa) {
      throw new Error(
        `Décaissement bloqué : solde espèces théorique insuffisant (${formatFcfa(session.expectedCashFcfa)} disponibles).`
      );
    }

    const now = new Date().toISOString();
    const ref = `DEC-${Date.now().toString().slice(-5)}`;
    session.expectedCashFcfa -= amount;
    session.movements.unshift({
      id: uid('cm'),
      sessionId: session.id,
      type: 'CASH_OUT',
      amountFcfa: -amount,
      reference: ref,
      note: `Sortie espèces : ${reason}`,
      createdBy: actor.id,
      createdAt: now,
    });

    const site = next.sites.find((s) => s.id === session.siteId);
    addNotification(next, {
      type: 'CASH_CLOSED',
      title: `Décaissement enregistré : ${site?.name ?? ''}`,
      description: `${formatFcfa(amount)} sortis de caisse (${ref}) — ${reason}`,
      targetRoles: ['OWNER'],
      targetSiteId: session.siteId,
      businessRef: ref,
    });
    addAudit(
      next,
      actor,
      'CASH_OUT_RECORDED',
      'CashSession',
      session.id,
      `Décaissement ${ref} : -${formatFcfa(amount)} (${reason}).`,
      session.siteId
    );
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur enregistrement décaissement.' };
  }
}

export function closeCashSessionService(
  state: ErpDatabaseState,
  actor: User,
  input: { sessionId: string; countedCashFcfa: number; closingNote?: string }
): ServiceResult<ErpDatabaseState> {
  try {
    const refSession = state.cashSessions.find((c) => c.id === input.sessionId);
    if (!refSession) return { ok: false, error: 'Session de caisse introuvable.' };
    assertPermission(actor, 'CASH_OPERATE', refSession.siteId);

    const next = cloneState(state);
    const session = next.cashSessions.find((c) => c.id === input.sessionId)!;
    if (session.status !== 'OPEN') throw new Error('Cette session de caisse est déjà clôturée.');
    if (input.countedCashFcfa < 0) throw new Error('Le montant compté ne peut pas être négatif.');

    const now = new Date().toISOString();
    const counted = Math.round(input.countedCashFcfa);
    const discrepancy = counted - session.expectedCashFcfa;
    session.countedCashFcfa = counted;
    session.discrepancyFcfa = discrepancy;
    session.closingNote = input.closingNote?.trim() ?? '';
    session.closedAt = now;
    session.status = 'CLOSED';

    const site = next.sites.find((s) => s.id === session.siteId);
    addNotification(next, {
      type: discrepancy !== 0 ? 'CASH_DISCREPANCY' : 'CASH_CLOSED',
      title: discrepancy !== 0 ? `Écart de caisse : ${site?.name ?? ''}` : `Caisse clôturée : ${site?.name ?? ''}`,
      description: `Théorique ${formatFcfa(session.expectedCashFcfa)} · Compté ${formatFcfa(counted)} · Écart ${formatFcfa(discrepancy)}.`,
      targetRoles: ['OWNER'],
      targetSiteId: session.siteId,
      businessRef: session.id,
    });
    addAudit(next, actor, 'CASH_CLOSED', 'CashSession', session.id, `Caisse clôturée (${site?.name ?? ''}) : écart ${formatFcfa(discrepancy)}.`, session.siteId);
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur clôture caisse.' };
  }
}

export function createSaleService(
  state: ErpDatabaseState,
  actor: User,
  input: {
    siteId: string;
    paymentMethod: PaymentMethod;
    idempotencyKey: string;
    items: { productId: string; qty: number }[]; // pieces or integer grams
  }
): ServiceResult<{ state: ErpDatabaseState; sale: Sale }> {
  try {
    assertPermission(actor, 'SALE_CREATE', input.siteId);
    if (!input.items.length) throw new Error('Ajoutez au moins un produit à la vente.');

    const next = cloneState(state);
    // Idempotency protection (MAJ.md 10.2)
    if (next.idempotencyKeys.includes(input.idempotencyKey)) {
      const existingSale = next.sales.find((s) => s.idempotencyKey === input.idempotencyKey);
      if (existingSale) return { ok: true, data: { state: next, sale: existingSale } };
      throw new Error('Cette opération de vente a déjà été traitée.');
    }

    const session = next.cashSessions.find(
      (cs) => cs.siteId === input.siteId && cs.status === 'OPEN'
    );
    if (!session) {
      throw new Error('Ouvrez votre session de caisse avant d’enregistrer une vente.');
    }

    const now = new Date().toISOString();
    const saleId = uid('sale');
    const saleRef = `VTE-2026-${String(next.sales.length + 1).padStart(4, '0')}`;
    const lines: SaleLine[] = [];

    for (const item of input.items) {
      const qty = Math.round(item.qty);
      if (qty <= 0) throw new Error('Chaque quantité vendue doit être strictement positive.');
      const product = next.products.find((p) => p.id === item.productId && p.isActive);
      if (!product) throw new Error('Produit introuvable ou inactif.');

      const bal = ensureBalance(next, input.siteId, product.id);
      if (bal.availableQty < qty) {
        throw new Error(
          `Stock insuffisant pour ${product.name} (${formatQty(bal.availableQty, product.stockUnit)} disponibles).`
        );
      }

      const normalUnitPriceFcfa = getActivePrice(next, product.id);
      if (normalUnitPriceFcfa <= 0) {
        throw new Error(`Aucun tarif actif configuré pour ${product.name}.`);
      }

      // Check active promo & consume atomically up to remaining quota
      const promoMatch = findApplicablePromotion(next, input.siteId, product.id, normalUnitPriceFcfa);
      let promoAppliedId: string | null = null;
      let promoAppliedName: string | null = null;
      let discountPerUnitFcfa = 0;
      let lineDiscountTotalFcfa = 0;

      const unitMultiplier = product.stockUnit === 'KG' ? qty / 1000 : qty;
      const lineTotalNormalFcfa = Math.round(unitMultiplier * normalUnitPriceFcfa);
      const saleLineId = uid('sl');

      if (promoMatch) {
        const promoQtyEligible = Math.min(qty, promoMatch.remainingQuota);
        const promoMultiplier = product.stockUnit === 'KG' ? promoQtyEligible / 1000 : promoQtyEligible;
        lineDiscountTotalFcfa = Math.round(promoMultiplier * promoMatch.discountPerUnitFcfa);
        discountPerUnitFcfa = promoQtyEligible === qty ? promoMatch.discountPerUnitFcfa : Math.round(lineDiscountTotalFcfa / unitMultiplier);
        promoAppliedId = promoMatch.promotion.id;
        promoAppliedName = promoMatch.promotion.name;

        const alloc = promoMatch.promotion.allocations[promoMatch.allocationIndex];
        alloc.consumedQuota += promoQtyEligible;
        alloc.remainingQuota -= promoQtyEligible;

        next.promotionUsages.unshift({
          id: uid('pu'),
          promotionId: promoMatch.promotion.id,
          saleId,
          saleLineId,
          productId: product.id,
          siteId: input.siteId,
          qty: promoQtyEligible,
          unit: product.stockUnit,
          discountAmountFcfa: lineDiscountTotalFcfa,
          usedAt: now,
          reversed: false,
        });

        // Auto-exhaust promotion when quota reaches 0 (MAJ.md 9.4)
        const allDepleted = promoMatch.promotion.allocations.every((a) => a.remainingQuota <= 0);
        if (allDepleted) {
          promoMatch.promotion.status = 'EXHAUSTED';
          addNotification(next, {
            type: 'PROMO_EXHAUSTED',
            title: `Promotion épuisée : ${promoMatch.promotion.name}`,
            description: `Le quota promotionnel sur ${product.name} est totalement écoulé. Retour au tarif normal.`,
            targetRoles: ['OWNER', 'SELLER'],
            targetSiteId: input.siteId,
            businessRef: promoMatch.promotion.id,
          });
        } else if (alloc.remainingQuota <= Math.ceil(alloc.initialQuota * 0.2)) {
          addNotification(next, {
            type: 'PROMO_LOW_QUOTA',
            title: `Promotion presque épuisée : ${promoMatch.promotion.name}`,
            description: `${product.name} : reste ${formatQty(alloc.remainingQuota, product.stockUnit)} sur ${formatQty(alloc.initialQuota, product.stockUnit)}.`,
            targetRoles: ['OWNER', 'SELLER'],
            targetSiteId: input.siteId,
            businessRef: promoMatch.promotion.id,
          });
        }
      }

      // Allocate FEFO/FIFO lots & decrement physical stock
      const lotAllocations = allocateLots(next, input.siteId, product.id, qty);
      bal.availableQty -= qty;
      bal.lastOutAt = now;

      const cogsFcfa = lotAllocations.reduce((sum, a) => {
        const m = product.stockUnit === 'KG' ? a.qty / 1000 : a.qty;
        return sum + Math.round(m * a.unitCostFcfa);
      }, 0);

      const lineTotalFcfa = lineTotalNormalFcfa - lineDiscountTotalFcfa;
      const finalUnitPriceFcfa = Math.max(0, normalUnitPriceFcfa - discountPerUnitFcfa);

      lines.push({
        id: saleLineId,
        productId: product.id,
        productNameSnapshot: product.name,
        unit: product.stockUnit,
        qty,
        normalUnitPriceFcfa,
        promotionId: promoAppliedId,
        promotionNameSnapshot: promoAppliedName,
        discountPerUnitFcfa,
        finalUnitPriceFcfa,
        lineTotalNormalFcfa,
        lineDiscountTotalFcfa,
        lineTotalFcfa,
        cogsFcfa,
        lotAllocations,
      });

      next.movements.unshift({
        id: uid('mov'),
        productId: product.id,
        lotId: lotAllocations[0]?.lotId ?? null,
        sourceSiteId: input.siteId,
        destinationSiteId: null,
        qty,
        unit: product.stockUnit,
        type: 'SALE',
        businessRef: saleRef,
        note: promoAppliedName ? `Vente avec ${promoAppliedName}` : 'Vente boutique au tarif normal',
        createdBy: actor.id,
        createdAt: now,
      });

      checkAndCreateLowStockAlert(next, actor, input.siteId, product.id);
    }

    const subtotalNormalFcfa = lines.reduce((s, l) => s + l.lineTotalNormalFcfa, 0);
    const discountTotalFcfa = lines.reduce((s, l) => s + l.lineDiscountTotalFcfa, 0);
    const netTotalFcfa = lines.reduce((s, l) => s + l.lineTotalFcfa, 0);
    const totalCogsFcfa = lines.reduce((s, l) => s + l.cogsFcfa, 0);

    const sale: Sale = {
      id: saleId,
      reference: saleRef,
      siteId: input.siteId,
      sellerId: actor.id,
      cashSessionId: session.id,
      paymentMethod: input.paymentMethod,
      subtotalNormalFcfa,
      discountTotalFcfa,
      netTotalFcfa,
      totalCogsFcfa,
      status: 'COMPLETED',
      refundReason: null,
      refundedAt: null,
      idempotencyKey: input.idempotencyKey,
      createdAt: now,
      lines,
    };

    next.sales.unshift(sale);
    next.idempotencyKeys.push(input.idempotencyKey);

    // Update cash session atomically
    if (input.paymentMethod === 'CASH') {
      session.expectedCashFcfa += netTotalFcfa;
      session.movements.unshift({
        id: uid('cm'),
        sessionId: session.id,
        type: 'CASH_SALE',
        amountFcfa: netTotalFcfa,
        reference: saleRef,
        note: `Vente espèces (${lines.length} ligne${lines.length > 1 ? 's' : ''})`,
        createdBy: actor.id,
        createdAt: now,
      });
    } else {
      session.mobileMoneyTotalFcfa += netTotalFcfa;
      session.movements.unshift({
        id: uid('cm'),
        sessionId: session.id,
        type: 'MOBILE_MONEY_SALE',
        amountFcfa: netTotalFcfa,
        reference: saleRef,
        note: `Vente Mobile Money (${lines.length} ligne${lines.length > 1 ? 's' : ''})`,
        createdBy: actor.id,
        createdAt: now,
      });
    }

    addAudit(next, actor, 'SALE_COMPLETED', 'Sale', saleId, `${saleRef} : ${formatFcfa(netTotalFcfa)} (${input.paymentMethod}).`, input.siteId);
    return { ok: true, data: { state: next, sale } };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur validation vente.' };
  }
}

export function refundSaleService(
  state: ErpDatabaseState,
  actor: User,
  input: { saleId: string; reason: string }
): ServiceResult<ErpDatabaseState> {
  try {
    assertPermission(actor, 'SALE_REFUND');
    const next = cloneState(state);
    const sale = next.sales.find((s) => s.id === input.saleId);
    if (!sale) throw new Error('Vente introuvable.');
    if (sale.status === 'REFUNDED') throw new Error('Cette vente est déjà remboursée.');

    const now = new Date().toISOString();
    sale.status = 'REFUNDED';
    sale.refundReason = input.reason.trim() || 'Retour client conforme';
    sale.refundedAt = now;

    // Restore stock & promo quotas
    for (const line of sale.lines) {
      const bal = ensureBalance(next, sale.siteId, line.productId);
      bal.availableQty += line.qty;
      for (const alloc of line.lotAllocations) {
        const lot = next.lots.find((l) => l.id === alloc.lotId);
        if (lot) {
          lot.availableQty += alloc.qty;
          lot.status = 'AVAILABLE';
        }
      }
      next.movements.unshift({
        id: uid('mov'),
        productId: line.productId,
        lotId: line.lotAllocations[0]?.lotId ?? null,
        sourceSiteId: null,
        destinationSiteId: sale.siteId,
        qty: line.qty,
        unit: line.unit,
        type: 'RETURN_ACCEPTED',
        businessRef: sale.reference,
        note: `Retour / remboursement : ${sale.refundReason}`,
        createdBy: actor.id,
        createdAt: now,
      });

      // Reverse promotion quota usage
      const usage = next.promotionUsages.find(
        (u) => u.saleLineId === line.id && !u.reversed
      );
      if (usage) {
        usage.reversed = true;
        const promo = next.promotions.find((p) => p.id === usage.promotionId);
        if (promo) {
          const pa = promo.allocations.find(
            (a) => a.productId === usage.productId && a.siteId === usage.siteId
          );
          if (pa) {
            pa.consumedQuota = Math.max(0, pa.consumedQuota - usage.qty);
            pa.remainingQuota = Math.min(pa.initialQuota, pa.remainingQuota + usage.qty);
            if (promo.status === 'EXHAUSTED' && pa.remainingQuota > 0) {
              promo.status = 'ACTIVE';
            }
          }
        }
      }
    }

    const session = next.cashSessions.find((cs) => cs.id === sale.cashSessionId);
    if (session && session.status === 'OPEN' && sale.paymentMethod === 'CASH') {
      session.expectedCashFcfa = Math.max(0, session.expectedCashFcfa - sale.netTotalFcfa);
      session.movements.unshift({
        id: uid('cm'),
        sessionId: session.id,
        type: 'REFUND_OUT',
        amountFcfa: sale.netTotalFcfa,
        reference: sale.reference,
        note: `Remboursement espèces : ${sale.refundReason}`,
        createdBy: actor.id,
        createdAt: now,
      });
    }

    addAudit(next, actor, 'SALE_REFUNDED', 'Sale', sale.id, `${sale.reference} remboursée (${formatFcfa(sale.netTotalFcfa)}).`, sale.siteId);
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur remboursement.' };
  }
}

export function createExpenseService(
  state: ErpDatabaseState,
  actor: User,
  input: {
    title: string;
    categoryId: string;
    siteScope: string; // siteId or "COMPANY"
    amountFcfa: number;
    paymentMethod: PaymentMethod;
    allocationMethod: AllocationMethod;
    customShopAPercent?: number;
    notes?: string;
    recurringTemplateId?: string | null;
  }
): ServiceResult<ErpDatabaseState> {
  try {
    assertPermission(actor, 'EXPENSE_MANAGE');
    if (input.title.trim().length < 2) throw new Error('Désignation requise.');
    if (input.amountFcfa <= 0) throw new Error('Le montant doit être positif.');

    const next = cloneState(state);
    const amount = Math.round(input.amountFcfa);
    const shopA = next.sites.find((s) => s.code === 'SHOP_A');
    const shopB = next.sites.find((s) => s.code === 'SHOP_B');

    let allocations: ExpenseAllocation[] = [];
    if (input.siteScope !== 'COMPANY') {
      allocations = [{ siteId: input.siteScope, amountFcfa: amount, percentage: 100 }];
    } else if (shopA && shopB) {
      if (input.allocationMethod === 'REVENUE_SHARE') {
        const revA = next.sales
          .filter((s) => s.status === 'COMPLETED' && s.siteId === shopA.id)
          .reduce((sum, s) => sum + s.netTotalFcfa, 0);
        const revB = next.sales
          .filter((s) => s.status === 'COMPLETED' && s.siteId === shopB.id)
          .reduce((sum, s) => sum + s.netTotalFcfa, 0);
        const total = revA + revB;
        const pctA = total > 0 ? Math.round((revA / total) * 100) : 50;
        const amtA = Math.round((amount * pctA) / 100);
        allocations = [
          { siteId: shopA.id, amountFcfa: amtA, percentage: pctA },
          { siteId: shopB.id, amountFcfa: amount - amtA, percentage: 100 - pctA },
        ];
      } else if (input.allocationMethod === 'CUSTOM') {
        const pctA = Math.max(0, Math.min(100, Math.round(input.customShopAPercent ?? 50)));
        const amtA = Math.round((amount * pctA) / 100);
        allocations = [
          { siteId: shopA.id, amountFcfa: amtA, percentage: pctA },
          { siteId: shopB.id, amountFcfa: amount - amtA, percentage: 100 - pctA },
        ];
      } else {
        // EQUAL split
        const amtA = Math.round(amount / 2);
        allocations = [
          { siteId: shopA.id, amountFcfa: amtA, percentage: 50 },
          { siteId: shopB.id, amountFcfa: amount - amtA, percentage: 50 },
        ];
      }
    }

    const now = new Date().toISOString();
    const id = uid('exp');
    const ref = `DEP-2026-${String(next.expenses.length + 1).padStart(3, '0')}`;
    next.expenses.unshift({
      id,
      title: input.title.trim(),
      categoryId: input.categoryId,
      siteScope: input.siteScope,
      amountFcfa: amount,
      date: now,
      paymentMethod: input.paymentMethod,
      reference: ref,
      notes: input.notes?.trim() ?? '',
      status: 'VALIDATED',
      allocationMethod: input.siteScope === 'COMPANY' ? input.allocationMethod : 'DIRECT',
      allocations,
      recurringTemplateId: input.recurringTemplateId ?? null,
      createdBy: actor.id,
      createdAt: now,
    });

    if (input.recurringTemplateId) {
      const tpl = next.recurringExpenses.find((r) => r.id === input.recurringTemplateId);
      if (tpl) {
        tpl.lastPaidDate = now;
        tpl.status = 'PAID';
      }
    }

    addAudit(next, actor, 'EXPENSE_RECORDED', 'Expense', id, `${ref} : ${input.title.trim()} (${formatFcfa(amount)}).`);
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur enregistrement dépense.' };
  }
}

export function toggleCategoryActiveService(
  state: ErpDatabaseState,
  actor: User,
  categoryId: string
): ServiceResult<ErpDatabaseState> {
  try {
    assertPermission(actor, 'CATALOG_MANAGE');
    const next = cloneState(state);
    const cat = next.categories.find((c) => c.id === categoryId);
    if (!cat) throw new Error('Catégorie introuvable.');
    cat.isActive = !cat.isActive;
    addAudit(
      next,
      actor,
      cat.isActive ? 'CATEGORY_REACTIVATED' : 'CATEGORY_DEACTIVATED',
      'ProductCategory',
      cat.id,
      `Catégorie "${cat.name}" ${cat.isActive ? 'réactivée' : 'désactivée (archivage doux)'}.`
    );
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur mise à jour catégorie.' };
  }
}

export function toggleProductActiveService(
  state: ErpDatabaseState,
  actor: User,
  productId: string
): ServiceResult<ErpDatabaseState> {
  try {
    assertPermission(actor, 'CATALOG_MANAGE');
    const next = cloneState(state);
    const prod = next.products.find((p) => p.id === productId);
    if (!prod) throw new Error('Produit introuvable.');
    prod.isActive = !prod.isActive;
    prod.updatedAt = new Date().toISOString();
    addAudit(
      next,
      actor,
      prod.isActive ? 'PRODUCT_REACTIVATED' : 'PRODUCT_DEACTIVATED',
      'Product',
      prod.id,
      `Produit "${prod.name}" ${prod.isActive ? 'réactivé' : 'désactivé (historique conservé)'}.`
    );
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur mise à jour produit.' };
  }
}

export function createExpenseCategoryService(
  state: ErpDatabaseState,
  actor: User,
  input: { name: string }
): ServiceResult<ErpDatabaseState> {
  try {
    assertPermission(actor, 'EXPENSE_MANAGE');
    const name = input.name.trim();
    if (name.length < 2) throw new Error('Nom de catégorie requis (2 caractères min.).');
    const next = cloneState(state);
    const duplicate = next.expenseCategories.find((c) => c.name.toLowerCase() === name.toLowerCase());
    if (duplicate) throw new Error('Cette catégorie de charge existe déjà.');
    const id = uid('exp_cat');
    next.expenseCategories.push({ id, name, isActive: true });
    addAudit(next, actor, 'EXPENSE_CATEGORY_CREATED', 'ExpenseCategory', id, `Catégorie de charge créée : ${name}.`);
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur création catégorie de charge.' };
  }
}

export function createRecurringExpenseService(
  state: ErpDatabaseState,
  actor: User,
  input: {
    title: string;
    categoryId: string;
    siteScope: string;
    plannedAmountFcfa: number;
    recurrence: Exclude<ExpenseRecurrence, 'ONE_TIME'>;
    nextDueDate: string;
    allocationMethod: AllocationMethod;
  }
): ServiceResult<ErpDatabaseState> {
  try {
    assertPermission(actor, 'EXPENSE_MANAGE');
    const title = input.title.trim();
    if (title.length < 2) throw new Error('Intitulé requis.');
    if (input.plannedAmountFcfa <= 0) throw new Error('Le montant prévu doit être positif.');
    const next = cloneState(state);
    if (!next.expenseCategories.some((c) => c.id === input.categoryId)) {
      throw new Error('Catégorie de charge introuvable.');
    }
    const id = uid('rec_exp');
    const dueIso = input.nextDueDate ? new Date(input.nextDueDate).toISOString() : new Date().toISOString();
    const isDue = new Date(dueIso).getTime() <= Date.now() + 7 * 24 * 60 * 60 * 1000;
    next.recurringExpenses.unshift({
      id,
      title,
      categoryId: input.categoryId,
      siteScope: input.siteScope,
      plannedAmountFcfa: Math.round(input.plannedAmountFcfa),
      recurrence: input.recurrence,
      nextDueDate: dueIso,
      lastPaidDate: null,
      status: isDue ? 'DUE' : 'UPCOMING',
      allocationMethod: input.siteScope === 'COMPANY' ? input.allocationMethod : 'DIRECT',
    });
    if (isDue) {
      addNotification(next, {
        type: 'EXPENSE_DUE',
        title: `Charge à échéance : ${title}`,
        description: `Montant prévu : ${formatFcfa(Math.round(input.plannedAmountFcfa))}.`,
        targetRoles: ['OWNER'],
        targetSiteId: input.siteScope === 'COMPANY' ? null : input.siteScope,
        businessRef: id,
      });
    }
    addAudit(next, actor, 'RECURRING_EXPENSE_CREATED', 'RecurringExpenseTemplate', id, `Charge récurrente créée : ${title} (${formatFcfa(Math.round(input.plannedAmountFcfa))}).`);
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur création charge récurrente.' };
  }
}

export function sendMessageService(
  state: ErpDatabaseState,
  actor: User,
  input: { recipientScope: string; subject: string; body: string }
): ServiceResult<ErpDatabaseState> {
  try {
    assertPermission(actor, 'MESSAGE_SEND');
    if (!input.subject.trim() || !input.body.trim()) {
      throw new Error('Objet et message requis.');
    }
    const allowedScopes = new Set<string>();
    if (actor.role === 'OWNER') {
      ['ALL', 'CENTRAL', 'SHOP_A', 'SHOP_B'].forEach((s) => allowedScopes.add(s));
    } else if (actor.role === 'CENTRAL_MANAGER') {
      ['ALL', 'OWNER', 'SHOP_A', 'SHOP_B'].forEach((s) => allowedScopes.add(s));
    } else {
      allowedScopes.add('OWNER');
      allowedScopes.add('CENTRAL');
      const mySite = state.sites.find((s) => s.id === actor.assignedSiteId);
      if (mySite?.code) allowedScopes.add(mySite.code);
    }
    if (!allowedScopes.has(input.recipientScope)) {
      throw new Error('Destinataire non autorisé pour ce rôle.');
    }
    const next = cloneState(state);
    const id = uid('msg');
    next.messages.unshift({
      id,
      senderId: actor.id,
      recipientScope: input.recipientScope,
      subject: input.subject.trim(),
      body: input.body.trim(),
      createdAt: new Date().toISOString(),
      readByUserIds: [actor.id],
    });
    addAudit(next, actor, 'MESSAGE_SENT', 'Message', id, `Message envoyé (${input.recipientScope}) : ${input.subject.trim()}`);
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur envoi message.' };
  }
}

export function markNotificationReadService(
  state: ErpDatabaseState,
  actor: User,
  notificationId: string
): ErpDatabaseState {
  const next = cloneState(state);
  const notif = next.notifications.find((n) => n.id === notificationId);
  if (notif && !notif.readByUserIds.includes(actor.id)) {
    notif.readByUserIds.push(actor.id);
  }
  return next;
}

export function markAllNotificationsReadService(
  state: ErpDatabaseState,
  actor: User
): ErpDatabaseState {
  const next = cloneState(state);
  for (const n of next.notifications) {
    if (!n.readByUserIds.includes(actor.id)) n.readByUserIds.push(actor.id);
  }
  return next;
}

export function markMessageReadService(
  state: ErpDatabaseState,
  actor: User,
  messageId: string
): ErpDatabaseState {
  const next = cloneState(state);
  const msg = next.messages.find((m) => m.id === messageId);
  if (msg && !msg.readByUserIds.includes(actor.id)) {
    msg.readByUserIds.push(actor.id);
  }
  return next;
}

export function toggleUserActiveService(
  state: ErpDatabaseState,
  actor: User,
  userId: string
): ServiceResult<ErpDatabaseState> {
  try {
    assertPermission(actor, 'USER_MANAGE');
    const next = cloneState(state);
    const target = next.users.find((u) => u.id === userId);
    if (!target) throw new Error('Utilisateur introuvable.');
    if (target.id === actor.id) throw new Error('Vous ne pouvez pas désactiver votre propre compte.');
    target.isActive = !target.isActive;
    addAudit(next, actor, 'USER_STATUS_CHANGED', 'User', target.id, `${target.name} ${target.isActive ? 'activé' : 'désactivé'}.`);
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur mise à jour utilisateur.' };
  }
}

export function createUserService(
  state: ErpDatabaseState,
  actor: User,
  input: { name: string; email: string; role: Role; assignedSiteId: string | null }
): ServiceResult<ErpDatabaseState> {
  try {
    assertPermission(actor, 'USER_MANAGE');
    if (input.name.trim().length < 2) throw new Error('Nom complet requis.');
    if (!input.email.includes('@')) throw new Error('Email valide requis.');
    if (input.role === 'SELLER' && !input.assignedSiteId) {
      throw new Error('Un vendeur doit être rattaché à une boutique.');
    }
    const next = cloneState(state);
    if (next.users.some((u) => u.email.toLowerCase() === input.email.trim().toLowerCase())) {
      throw new Error('Cet email est déjà utilisé.');
    }
    const id = uid('usr');
    next.users.push({
      id,
      organizationId: next.organization.id,
      name: input.name.trim(),
      email: input.email.trim().toLowerCase(),
      role: input.role,
      assignedSiteId: input.role === 'OWNER' ? null : input.assignedSiteId,
      isActive: true,
      createdAt: new Date().toISOString(),
    });
    addAudit(next, actor, 'USER_CREATED', 'User', id, `Utilisateur créé : ${input.name.trim()} (${input.role}).`);
    return { ok: true, data: next };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erreur création utilisateur.' };
  }
}

// =========================================================================
// ANALYTICS HELPERS (Never mixes KG and PIECE in quantity rankings!)
// =========================================================================

export function computeSellThroughRate(
  netSoldQty: number,
  currentAvailableQty: number
): number {
  const totalAvailableForPeriod = netSoldQty + currentAvailableQty;
  if (totalAvailableForPeriod <= 0) return 0;
  return (netSoldQty / totalAvailableForPeriod) * 100;
}

export function computeCoverageDays(
  availableQty: number,
  soldQtyOverDays: number,
  days = 7
): number | null {
  const avgDaily = soldQtyOverDays / days;
  if (avgDaily <= 0) return null; // Never divide by zero (MAJ.md 12.5)!
  return availableQty / avgDaily;
}

export function getActivePriceForUi(state: ErpDatabaseState, productId: string): number {
  return getActivePrice(state, productId);
}

export function getActivePackagingForUi(state: ErpDatabaseState, productId: string): number {
  return getActivePackaging(state, productId)?.piecesPerCarton ?? 1;
}
