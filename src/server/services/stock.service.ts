import 'server-only';
import { and, asc, eq, gt, isNull, sql } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { getDb, type Database } from '../db/client';
import {
  inventoryLots,
  productStockThresholds,
  products,
  replenishmentAlerts,
  stockBalances,
  stockMovements,
} from '../db/schema';
import type { StockUnit } from '@/lib/erp/types';
import type { Actor } from '../policies/permissions';
import { BusinessRuleError } from '../policies/permissions';
import { notify } from './notification.service';

export type Tx = Database;

export type LotAllocation = {
  lotId: string;
  lotCode: string;
  qty: number;
  unitCost: number;
  packagingVariantId: string | null;
};

/**
 * Filtre « format de carton » commun à tous les services de stock (Phase 2).
 * `packagingVariantId` absent ou null = périmètre legacy du produit entier
 * (PIECE/KG, historique jamais converti) ; une valeur non nulle = exactement
 * ce format — les formats ne se mélangent jamais entre eux.
 */
export function variantCondition(column: PgColumn, packagingVariantId?: string | null) {
  return packagingVariantId ? eq(column, packagingVariantId) : isNull(column);
}

/** Solde (site, produit) verrouillé pour la durée de la transaction. */
export async function lockBalance(tx: Tx, siteId: string, productId: string, packagingVariantId?: string | null) {
  const [row] = await tx
    .select()
    .from(stockBalances)
    .where(
      and(
        eq(stockBalances.siteId, siteId),
        eq(stockBalances.productId, productId),
        variantCondition(stockBalances.packagingVariantId, packagingVariantId)
      )
    )
    .for('update')
    .limit(1);
  return row ?? null;
}

export async function ensureBalance(
  tx: Tx,
  input: { organizationId: string; siteId: string; productId: string; packagingVariantId?: string | null }
): Promise<void> {
  await tx
    .insert(stockBalances)
    .values({
      organizationId: input.organizationId,
      siteId: input.siteId,
      productId: input.productId,
      packagingVariantId: input.packagingVariantId ?? null,
    })
    .onConflictDoNothing();
}

export async function getBalance(db: Database, siteId: string, productId: string, packagingVariantId?: string | null) {
  const [row] = await db
    .select()
    .from(stockBalances)
    .where(
      and(
        eq(stockBalances.siteId, siteId),
        eq(stockBalances.productId, productId),
        variantCondition(stockBalances.packagingVariantId, packagingVariantId)
      )
    )
    .limit(1);
  return row ?? null;
}

export async function getAvailableQty(
  db: Database,
  siteId: string,
  productId: string,
  packagingVariantId?: string | null
): Promise<number> {
  const row = await getBalance(db, siteId, productId, packagingVariantId);
  return row?.availableQty ?? 0;
}

type DeltaInput = {
  siteId: string;
  productId: string;
  /** Format de carton du solde (absent/null = solde legacy du produit). */
  packagingVariantId?: string | null;
  availableDelta?: number;
  reservedDelta?: number;
  inTransitDelta?: number;
  /**
   * Poids réels (grammes) des cartons physiques concernés par le même
   * mouvement. Maintenus dans la même écriture que les quantités : le nombre
   * de cartons et le poids total restent toujours cohérents entre eux.
   */
  availableWeightDelta?: number;
  reservedWeightDelta?: number;
  inTransitWeightDelta?: number;
  touchCount?: boolean;
  touchReceipt?: boolean;
  touchOut?: boolean;
};

/**
 * Applique un delta au solde matérialisé en garantissant l'absence de stock
 * négatif. Le solde est verrouillé (SELECT ... FOR UPDATE) en amont.
 */
export async function applyBalanceDelta(
  tx: Tx,
  organizationId: string,
  input: DeltaInput
): Promise<{
  availableQty: number;
  reservedQty: number;
  inTransitQty: number;
  availableWeightGrams: number;
  reservedWeightGrams: number;
  inTransitWeightGrams: number;
}> {
  await ensureBalance(tx, {
    organizationId,
    siteId: input.siteId,
    productId: input.productId,
    packagingVariantId: input.packagingVariantId ?? null,
  });
  const current = await lockBalance(tx, input.siteId, input.productId, input.packagingVariantId ?? null);
  if (!current) throw new BusinessRuleError('Solde de stock introuvable.');

  const availableQty = current.availableQty + (input.availableDelta ?? 0);
  const reservedQty = current.reservedQty + (input.reservedDelta ?? 0);
  const inTransitQty = current.inTransitQty + (input.inTransitDelta ?? 0);
  const availableWeightGrams = current.availableWeightGrams + (input.availableWeightDelta ?? 0);
  const reservedWeightGrams = current.reservedWeightGrams + (input.reservedWeightDelta ?? 0);
  const inTransitWeightGrams = current.inTransitWeightGrams + (input.inTransitWeightDelta ?? 0);

  if (availableQty < 0) throw new BusinessRuleError('Stock insuffisant : le stock ne peut jamais devenir négatif.');
  if (reservedQty < 0) throw new BusinessRuleError('Quantité réservée incohérente.');
  if (inTransitQty < 0) throw new BusinessRuleError('Quantité en transit incohérente.');
  if (availableWeightGrams < 0) {
    throw new BusinessRuleError('Poids disponible incohérent : le poids en stock ne peut jamais devenir négatif.');
  }
  if (reservedWeightGrams < 0 || inTransitWeightGrams < 0) {
    throw new BusinessRuleError('Poids réservé ou en transit incohérent.');
  }

  await tx
    .update(stockBalances)
    .set({
      availableQty,
      reservedQty,
      inTransitQty,
      availableWeightGrams,
      reservedWeightGrams,
      inTransitWeightGrams,
      updatedAt: new Date(),
      ...(input.touchCount ? { lastCountAt: new Date() } : {}),
      ...(input.touchReceipt ? { lastReceiptAt: new Date() } : {}),
      ...(input.touchOut ? { lastOutAt: new Date() } : {}),
    })
    .where(eq(stockBalances.id, current.id));

  return {
    availableQty,
    reservedQty,
    inTransitQty,
    availableWeightGrams,
    reservedWeightGrams,
    inTransitWeightGrams,
  };
}

export type MovementInput = {
  organizationId: string;
  productId: string;
  /** Format de carton du mouvement (absent/null = mouvement legacy). */
  packagingVariantId?: string | null;
  lotId?: string | null;
  sourceSiteId?: string | null;
  destinationSiteId?: string | null;
  qty: number;
  unit: StockUnit;
  type:
    | 'SUPPLIER_ARRIVAL'
    | 'TRANSFER_DISPATCH'
    | 'TRANSFER_RECEIPT'
    | 'SALE'
    | 'RETURN_ACCEPTED'
    | 'INVENTORY_ADJUSTMENT_APPROVED'
    | 'OPENING_STOCK'
    | 'SUPPLIER_RECEIPT';
  businessRef: string;
  note?: string;
  createdBy: string;
};

/** Écrit une ligne du journal immuable des mouvements. */
export async function recordMovement(tx: Tx, input: MovementInput): Promise<void> {
  if (!Number.isInteger(input.qty) || input.qty <= 0) {
    throw new BusinessRuleError('Mouvement invalide : quantité strictement positive requise.');
  }
  await tx.insert(stockMovements).values({
    organizationId: input.organizationId,
    productId: input.productId,
    packagingVariantId: input.packagingVariantId ?? null,
    lotId: input.lotId ?? null,
    sourceSiteId: input.sourceSiteId ?? null,
    destinationSiteId: input.destinationSiteId ?? null,
    qty: input.qty,
    unit: input.unit,
    type: input.type,
    businessRef: input.businessRef,
    note: input.note ?? '',
    createdBy: input.createdBy,
  });
}

/**
 * Alloue une quantité depuis les lots disponibles : FEFO lorsque la date de
 * conservation est connue, sinon FIFO (réception la plus ancienne d'abord).
 */
export async function allocateFromLots(
  tx: Tx,
  input: { siteId: string; productId: string; qty: number; packagingVariantId?: string | null }
): Promise<LotAllocation[]> {
  const lots = await tx
    .select()
    .from(inventoryLots)
    .where(
      and(
        eq(inventoryLots.siteId, input.siteId),
        eq(inventoryLots.productId, input.productId),
        variantCondition(inventoryLots.packagingVariantId, input.packagingVariantId ?? null),
        eq(inventoryLots.status, 'AVAILABLE'),
        gt(inventoryLots.availableQty, 0)
      )
    )
    .orderBy(sql`${inventoryLots.expiryDate} asc nulls last`, asc(inventoryLots.receivedAt))
    .for('update');

  const total = lots.reduce((sum, lot) => sum + lot.availableQty, 0);
  if (total < input.qty) {
    throw new BusinessRuleError(
      `Lots insuffisants : ${total} disponible(s) en lot pour une demande de ${input.qty}.`
    );
  }

  const allocations: LotAllocation[] = [];
  let remaining = input.qty;
  for (const lot of lots) {
    if (remaining <= 0) break;
    const take = Math.min(lot.availableQty, remaining);
    const nextQty = lot.availableQty - take;
    await tx
      .update(inventoryLots)
      .set({ availableQty: nextQty, status: nextQty === 0 ? 'DEPLETED' : 'AVAILABLE' })
      .where(eq(inventoryLots.id, lot.id));
    allocations.push({
      lotId: lot.id,
      lotCode: lot.lotCode,
      qty: take,
      unitCost: lot.unitCost,
      packagingVariantId: lot.packagingVariantId,
    });
    remaining -= take;
  }
  return allocations;
}

/** Restauration de lots (retour client conforme). */
export async function restoreToLots(
  tx: Tx,
  allocations: { lotId: string; qty: number }[]
): Promise<void> {
  for (const allocation of allocations) {
    await tx
      .update(inventoryLots)
      .set({
        availableQty: sql`${inventoryLots.availableQty} + ${allocation.qty}`,
        status: 'AVAILABLE',
      })
      .where(eq(inventoryLots.id, allocation.lotId));
  }
}

/**
 * Détecte un franchissement de seuil et crée UNE alerte active (regroupée par
 * établissement et produit). Le seuil ne déclenche jamais de transfert.
 */
export async function checkLowStock(
  tx: Tx,
  input: { organizationId: string; siteId: string; productId: string; packagingVariantId?: string | null }
): Promise<void> {
  const [threshold] = await tx
    .select()
    .from(productStockThresholds)
    .where(
      and(
        eq(productStockThresholds.siteId, input.siteId),
        eq(productStockThresholds.productId, input.productId),
        variantCondition(productStockThresholds.packagingVariantId, input.packagingVariantId ?? null)
      )
    )
    .limit(1);
  if (!threshold || threshold.minQty <= 0) return;

  const balance = await getBalance(tx, input.siteId, input.productId, input.packagingVariantId ?? null);
  const available = balance?.availableQty ?? 0;
  if (available > threshold.minQty) return;

  const existing = await tx
    .select({ id: replenishmentAlerts.id })
    .from(replenishmentAlerts)
    .where(
      and(
        eq(replenishmentAlerts.siteId, input.siteId),
        eq(replenishmentAlerts.productId, input.productId),
        variantCondition(replenishmentAlerts.packagingVariantId, input.packagingVariantId ?? null),
        eq(replenishmentAlerts.status, 'ACTIVE')
      )
    )
    .limit(1);
  if (existing.length > 0) return;

  const [product] = await tx
    .select({ name: products.name })
    .from(products)
    .where(eq(products.id, input.productId))
    .limit(1);

  const isOutOfStock = available <= 0;
  await tx.insert(replenishmentAlerts).values({
    organizationId: input.organizationId,
    siteId: input.siteId,
    productId: input.productId,
    packagingVariantId: input.packagingVariantId ?? null,
    triggerType: isOutOfStock ? 'OUT_OF_STOCK' : 'LOW_STOCK',
    urgency: isOutOfStock ? 'URGENT' : 'NORMAL',
    currentQtySnapshot: available,
    thresholdSnapshot: threshold.minQty,
    note: '',
  });

  await notify(
    {
      organizationId: input.organizationId,
      type: isOutOfStock ? 'OUT_OF_STOCK' : 'LOW_STOCK',
      title: isOutOfStock ? 'Rupture de stock' : 'Stock sous le seuil',
      description: `${product?.name ?? 'Produit'} : ${available} disponible(s) pour un seuil de ${threshold.minQty}.`,
      targetRoles: ['OWNER', 'CENTRAL_MANAGER'],
      targetSiteId: input.siteId,
      businessRef: input.productId,
    },
    tx
  );
}

/** Résout les alertes d'un produit lorsqu'il redevient suffisamment approvisionné. */
export async function resolveAlertsIfHealthy(
  tx: Tx,
  input: { siteId: string; productId: string; packagingVariantId?: string | null }
): Promise<void> {
  const [threshold] = await tx
    .select()
    .from(productStockThresholds)
    .where(
      and(
        eq(productStockThresholds.siteId, input.siteId),
        eq(productStockThresholds.productId, input.productId),
        variantCondition(productStockThresholds.packagingVariantId, input.packagingVariantId ?? null)
      )
    )
    .limit(1);
  if (!threshold) return;
  const balance = await getBalance(tx, input.siteId, input.productId, input.packagingVariantId ?? null);
  if ((balance?.availableQty ?? 0) <= threshold.minQty) return;
  await tx
    .update(replenishmentAlerts)
    .set({ status: 'RESOLVED', resolvedAt: new Date() })
    .where(
      and(
        eq(replenishmentAlerts.siteId, input.siteId),
        eq(replenishmentAlerts.productId, input.productId),
        variantCondition(replenishmentAlerts.packagingVariantId, input.packagingVariantId ?? null),
        eq(replenishmentAlerts.status, 'ACTIVE')
      )
    );
}

/** Crée un lot traçable (arrivage fournisseur ou éclatement d'un transfert). */
export async function createLot(
  tx: Tx,
  input: {
    organizationId: string;
    lotCode: string;
    productId: string;
    siteId: string;
    receiptId?: string | null;
    supplierReceiptId?: string | null;
    supplierReceiptLineId?: string | null;
    parentLotId?: string | null;
    packagingVariantId?: string | null;
    receivedQty: number;
    unit: StockUnit;
    unitCost: number;
    /** Poids réel total des cartons physiques du lot (grammes, optionnel). */
    totalWeightGrams?: number | null;
    expiryDate?: Date | null;
    receivedAt?: Date;
  }
): Promise<{ id: string; lotCode: string }> {
  const [created] = await tx
    .insert(inventoryLots)
    .values({
      organizationId: input.organizationId,
      lotCode: input.lotCode,
      productId: input.productId,
      siteId: input.siteId,
      receiptId: input.receiptId ?? null,
      supplierReceiptId: input.supplierReceiptId ?? null,
      supplierReceiptLineId: input.supplierReceiptLineId ?? null,
      parentLotId: input.parentLotId ?? null,
      packagingVariantId: input.packagingVariantId ?? null,
      receivedAt: input.receivedAt ?? new Date(),
      expiryDate: input.expiryDate ?? null,
      unit: input.unit,
      receivedQty: input.receivedQty,
      availableQty: input.receivedQty,
      totalWeightGrams: input.totalWeightGrams ?? null,
      unitCost: input.unitCost,
      status: 'AVAILABLE',
    })
    .returning({ id: inventoryLots.id, lotCode: inventoryLots.lotCode });
  if (!created) throw new BusinessRuleError('Création du lot impossible.');
  return created;
}

/** Référence métier lisible et unique par organisation. */
export async function nextReference(
  db: Database,
  input: { table: 'sales' | 'supplier_arrivals' | 'stock_transfers' | 'replenishment_requests'; prefix: string; organizationId: string }
): Promise<string> {
  const tableSql = {
    sales: sql`sales`,
    supplier_arrivals: sql`supplier_arrivals`,
    stock_transfers: sql`stock_transfers`,
    replenishment_requests: sql`replenishment_requests`,
  }[input.table];

  const year = new Date().getFullYear();
  try {
    const result = await db.execute<{ total: number }>(
      sql`select count(*)::int as total from ${tableSql} where organization_id = ${input.organizationId}`
    );
    const rows = (result as unknown as { rows?: { total: number }[] }).rows ?? [];
    const sequence = (rows[0]?.total ?? 0) + 1;
    return `${input.prefix}-${year}-${String(sequence).padStart(4, '0')}`;
  } catch {
    // Repli non bloquant : référence horodatée si le comptage échoue.
    return `${input.prefix}-${year}-${Date.now().toString().slice(-6)}`;
  }
}

export async function listLotsForSite(db: Database, siteId: string, packagingVariantId?: string | null) {
  return db
    .select()
    .from(inventoryLots)
    .where(
      and(
        eq(inventoryLots.siteId, siteId),
        gt(inventoryLots.availableQty, 0),
        ...(packagingVariantId !== undefined
          ? [variantCondition(inventoryLots.packagingVariantId, packagingVariantId)]
          : [])
      )
    )
    .orderBy(sql`${inventoryLots.expiryDate} asc nulls last`, asc(inventoryLots.receivedAt));
}
