import 'server-only';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Database } from '../db/client';
import { inventoryCartons, inventoryLots, products, sites } from '../db/schema';
import type { InventoryCarton, InventoryCartonStatus } from '@/lib/erp/types';
import { assertCartonWeightGrams } from '@/lib/money';
import { BusinessRuleError } from '../policies/permissions';
import type { Tx } from './stock.service';

/**
 * Cartons physiques — objet central du stock (refonte cartons/kg).
 *
 * Un carton réel possède sa référence unique, son poids net réel (grammes
 * entiers, pesé à la réception fournisseur et JAMAIS recalculé), son
 * établissement courant et son statut. Le produit est la référence
 * commerciale ; le format de carton reste un regroupement nominal optionnel.
 *
 * Cycle de vie : IN_STOCK → (RESERVED) → IN_TRANSIT → IN_STOCK → SOLD, avec
 * RETOURNED (retour client remis en stock) et DAMAGED (écart constaté).
 * Chaque transition met à jour `stock_balances` dans la même transaction, pour
 * que « nombre de cartons » et « poids total » ne divergent jamais.
 */

export type NewInventoryCarton = {
  productId: string;
  packagingVariantId?: string | null;
  cartonReference: string;
  supplierReceiptId?: string | null;
  supplierReceiptLineId?: string | null;
  inventoryLotId?: string | null;
  netWeightGrams: number;
  weightSource?: 'MEASURED' | 'LEGACY_ESTIMATED';
  weightVerifiedAt?: Date;
  weightVerifiedBy?: string;
  currentSiteId: string;
  status?: InventoryCartonStatus;
  receivedAt?: Date;
};

/** Crée les cartons physiques d'une réception (références uniques par organisation). */
export async function createInventoryCartons(
  tx: Tx,
  organizationId: string,
  cartons: NewInventoryCarton[]
): Promise<{ id: string; cartonReference: string; netWeightGrams: number }[]> {
  if (cartons.length === 0) return [];
  const values = cartons.map((carton) => ({
    organizationId,
    productId: carton.productId,
    packagingVariantId: carton.packagingVariantId ?? null,
    cartonReference: carton.cartonReference,
    supplierReceiptId: carton.supplierReceiptId ?? null,
    supplierReceiptLineId: carton.supplierReceiptLineId ?? null,
    inventoryLotId: carton.inventoryLotId ?? null,
    netWeightGrams: assertCartonWeightGrams(carton.netWeightGrams),
    weightSource: carton.weightSource,
    weightVerifiedAt: carton.weightVerifiedAt,
    weightVerifiedBy: carton.weightVerifiedBy,
    currentSiteId: carton.currentSiteId,
    status: carton.status ?? ('IN_STOCK' as const),
    receivedAt: carton.receivedAt ?? new Date(),
  }));

  const created = await tx.insert(inventoryCartons).values(values).returning({
    id: inventoryCartons.id,
    cartonReference: inventoryCartons.cartonReference,
    netWeightGrams: inventoryCartons.netWeightGrams,
  });
  if (created.length !== values.length) {
    throw new BusinessRuleError('Création des cartons physiques incomplète.');
  }
  return created;
}

/** Cartons disponibles (en stock) d'un établissement, du plus ancien au plus récent. */
export async function listAvailableCartons(
  db: Database,
  input: { siteId: string; productId: string; packagingVariantId?: string | null }
): Promise<InventoryCarton[]> {
  const rows = await db
    .select()
    .from(inventoryCartons)
    .where(
      and(
        eq(inventoryCartons.currentSiteId, input.siteId),
        eq(inventoryCartons.productId, input.productId),
        inArray(inventoryCartons.status, ['IN_STOCK', 'RETURNED']),
        input.packagingVariantId
          ? eq(inventoryCartons.packagingVariantId, input.packagingVariantId)
          : sql`true`
      )
    )
    .orderBy(asc(inventoryCartons.receivedAt), asc(inventoryCartons.createdAt));
  return rows as unknown as InventoryCarton[];
}

/**
 * Sélection des cartons physiques à vendre : plus anciens d'abord (rotation
 * FEFO/FIFO), verrouillés pour la transaction. Le carton est indivisible :
 * aucune fraction, aucun découpage.
 */
export async function pickCartonsForSale(
  tx: Tx,
  input: { siteId: string; productId: string; packagingVariantId?: string | null; qty: number }
): Promise<
  {
    id: string;
    cartonReference: string;
    netWeightGrams: number;
    inventoryLotId: string | null;
    packagingVariantId: string | null;
  }[]
> {
  if (!Number.isInteger(input.qty) || input.qty <= 0) {
    throw new BusinessRuleError('Quantité invalide : nombre entier de cartons requis.');
  }
  const rows = await tx
    .select({
      id: inventoryCartons.id,
      cartonReference: inventoryCartons.cartonReference,
      netWeightGrams: inventoryCartons.netWeightGrams,
      inventoryLotId: inventoryCartons.inventoryLotId,
      packagingVariantId: inventoryCartons.packagingVariantId,
    })
    .from(inventoryCartons)
    .where(
      and(
        eq(inventoryCartons.currentSiteId, input.siteId),
        eq(inventoryCartons.productId, input.productId),
        inArray(inventoryCartons.status, ['IN_STOCK', 'RETURNED']),
        input.packagingVariantId
          ? eq(inventoryCartons.packagingVariantId, input.packagingVariantId)
          : sql`true`
      )
    )
    .orderBy(asc(inventoryCartons.receivedAt), asc(inventoryCartons.createdAt))
    .for('update')
    .limit(input.qty);

  if (rows.length < input.qty) {
    throw new BusinessRuleError(
      `Cartons physiques insuffisants : ${rows.length} carton(s) tracé(s) disponible(s) pour ${input.qty} demandé(s).`
    );
  }
  return rows;
}

/** Réservation explicite de cartons identifiés (préparation de commande). */
export async function reserveCartons(tx: Tx, cartonIds: string[]): Promise<void> {
  if (cartonIds.length === 0) return;
  const rows = await tx
    .select({ id: inventoryCartons.id, status: inventoryCartons.status })
    .from(inventoryCartons)
    .where(inArray(inventoryCartons.id, cartonIds))
    .for('update');
  if (rows.length !== cartonIds.length) throw new BusinessRuleError('Carton physique introuvable.');
  if (rows.some((row) => row.status !== 'IN_STOCK' && row.status !== 'RETURNED')) {
    throw new BusinessRuleError('Seul un carton en stock peut être réservé.');
  }
  await tx
    .update(inventoryCartons)
    .set({ status: 'RESERVED', updatedAt: new Date() })
    .where(inArray(inventoryCartons.id, cartonIds));
}

/** Marque les cartons vendus (traçabilité définitive vers la vente). */
export async function markCartonsSold(
  tx: Tx,
  input: { cartonIds: string[]; saleId: string; soldAt?: Date }
): Promise<void> {
  if (input.cartonIds.length === 0) return;
  await tx
    .update(inventoryCartons)
    .set({
      status: 'SOLD',
      saleId: input.saleId,
      soldAt: input.soldAt ?? new Date(),
      updatedAt: new Date(),
    })
    .where(inArray(inventoryCartons.id, input.cartonIds));
}

/** Retour client : cartons remis en stock à l'établissement de la vente. */
export async function returnCartonsToStock(
  tx: Tx,
  input: { cartonIds: string[]; siteId: string }
): Promise<void> {
  if (input.cartonIds.length === 0) return;
  await tx
    .update(inventoryCartons)
    .set({
      status: 'RETURNED',
      currentSiteId: input.siteId,
      saleId: null,
      soldAt: null,
      updatedAt: new Date(),
    })
    .where(inArray(inventoryCartons.id, input.cartonIds));
}

/** Expédition : les cartons identifiés passent en transit vers la boutique. */
export async function dispatchCartonsToTransit(
  tx: Tx,
  input: { cartonIds: string[]; destinationSiteId: string }
): Promise<void> {
  if (input.cartonIds.length === 0) return;
  await tx
    .update(inventoryCartons)
    .set({
      status: 'IN_TRANSIT',
      currentSiteId: input.destinationSiteId,
      updatedAt: new Date(),
    })
    .where(inArray(inventoryCartons.id, input.cartonIds));
}

/** Réception boutique : les cartons en transit redeviennent disponibles. */
export async function receiveCartonsInStock(
  tx: Tx,
  input: { cartonIds: string[]; siteId: string }
): Promise<void> {
  if (input.cartonIds.length === 0) return;
  await tx
    .update(inventoryCartons)
    .set({ status: 'IN_STOCK', currentSiteId: input.siteId, updatedAt: new Date() })
    .where(inArray(inventoryCartons.id, input.cartonIds));
}

/** Poids total d'un ensemble de cartons (jamais une moyenne inventée). */
export function totalWeightGrams(
  cartons: { netWeightGrams: number }[]
): number {
  return cartons.reduce((total, carton) => total + assertCartonWeightGrams(carton.netWeightGrams), 0);
}

/** Décrémente le poids réel d'un lot après sortie de cartons (vente/transfert). */
export async function decrementLotWeight(tx: Tx, lotId: string, grams: number): Promise<void> {
  if (grams <= 0) return;
  await tx
    .update(inventoryLots)
    .set({
      totalWeightGrams: sql`GREATEST(0, COALESCE(${inventoryLots.totalWeightGrams}, 0) - ${grams})`,
    })
    .where(eq(inventoryLots.id, lotId));
}

/** Incrémente le poids réel d'un lot (réception boutique d'un transfert). */
export async function incrementLotWeight(tx: Tx, lotId: string, grams: number): Promise<void> {
  if (grams <= 0) return;
  await tx
    .update(inventoryLots)
    .set({
      totalWeightGrams: sql`COALESCE(${inventoryLots.totalWeightGrams}, 0) + ${grams}`,
    })
    .where(eq(inventoryLots.id, lotId));
}

/**
 * Inventaire exact : nombre de cartons ET poids total par établissement et
 * produit, dans les six états du cycle de vie. Les deux indicateurs sont
 * retournés séparément et ne se déduisent jamais l'un de l'autre.
 */
export async function cartonStockSummary(
  db: Database,
  input: { organizationId: string; siteId?: string }
) {
  const rows = await db
    .select({
      siteId: inventoryCartons.currentSiteId,
      siteName: sites.name,
      productId: inventoryCartons.productId,
      productName: products.name,
      packagingVariantId: inventoryCartons.packagingVariantId,
      status: inventoryCartons.status,
      cartons: sql<number>`count(*)::int`,
      verifiedCartons: sql<number>`count(*) FILTER (WHERE ${inventoryCartons.weightSource} = 'MEASURED' AND ${inventoryCartons.weightVerifiedAt} IS NOT NULL AND ${inventoryCartons.weightVerifiedBy} IS NOT NULL)::int`,
      weightGrams: sql<number>`COALESCE(sum(${inventoryCartons.netWeightGrams}), 0)::bigint`,
    })
    .from(inventoryCartons)
    .innerJoin(sites, eq(sites.id, inventoryCartons.currentSiteId))
    .innerJoin(products, eq(products.id, inventoryCartons.productId))
    .where(
      and(
        eq(inventoryCartons.organizationId, input.organizationId),
        input.siteId ? eq(inventoryCartons.currentSiteId, input.siteId) : sql`true`
      )
    )
    .groupBy(
      inventoryCartons.currentSiteId,
      sites.name,
      inventoryCartons.productId,
      products.name,
      inventoryCartons.packagingVariantId,
      inventoryCartons.status
    )
    .orderBy(asc(sites.name), asc(products.name));

  const grouped = new Map<
    string,
    {
      siteId: string;
      siteName: string;
      productId: string;
      productName: string;
      packagingVariantId: string | null;
      availableCartons: number;
      availableWeightGrams: number;
      availableVerifiedCartons: number;
      unverifiedCartons: number;
      missingCartons: number;
      missingWeightGrams: number;
      damagedCartons: number;
      damagedWeightGrams: number;
      reservedWeightGrams: number;
      inTransitWeightGrams: number;
      reservedCartons: number;
      inTransitCartons: number;
      soldCartons: number;
      soldWeightGrams: number;
    }
  >();

  for (const row of rows) {
    const key = `${row.siteId}:${row.productId}:${row.packagingVariantId ?? 'none'}`;
    const current =
      grouped.get(key) ??
      {
        siteId: row.siteId,
        siteName: row.siteName,
        productId: row.productId,
        productName: row.productName,
        packagingVariantId: row.packagingVariantId,
        availableCartons: 0,
        availableWeightGrams: 0,
        availableVerifiedCartons: 0,
        unverifiedCartons: 0,
        missingCartons: 0,
        missingWeightGrams: 0,
        damagedCartons: 0,
        damagedWeightGrams: 0,
        reservedWeightGrams: 0,
        inTransitWeightGrams: 0,
        reservedCartons: 0,
        inTransitCartons: 0,
        soldCartons: 0,
        soldWeightGrams: 0,
      };
    const weight = Number(row.weightGrams);
    if (!Number.isSafeInteger(weight) || weight < 0) throw new BusinessRuleError('Poids agrégé hors limite sûre.');
    current.unverifiedCartons += row.cartons - row.verifiedCartons;
    if (row.status === 'IN_STOCK' || row.status === 'RETURNED') {
      current.availableCartons += row.cartons;
      current.availableVerifiedCartons += row.verifiedCartons;
      current.availableWeightGrams += weight;
    } else if (row.status === 'RESERVED') {
      current.reservedCartons += row.cartons;
      current.reservedWeightGrams += weight;
    } else if (row.status === 'IN_TRANSIT') {
      current.inTransitCartons += row.cartons;
      current.inTransitWeightGrams += weight;
    } else if (row.status === 'MISSING') {
      current.missingCartons += row.cartons;
      current.missingWeightGrams += weight;
    } else if (row.status === 'DAMAGED') {
      current.damagedCartons += row.cartons;
      current.damagedWeightGrams += weight;
    } else if (row.status === 'SOLD') {
      current.soldCartons += row.cartons;
      current.soldWeightGrams += weight;
    }
    grouped.set(key, current);
  }

  return [...grouped.values()].map((row) => ({
    ...row,
    averageCartonWeightGrams:
      row.availableCartons > 0 ? Math.round(row.availableWeightGrams / row.availableCartons) : null,
  }));
}

/** Cartons d'un lot (traçabilité descendante). */
export async function listCartonsForLot(db: Database, lotId: string) {
  return db
    .select()
    .from(inventoryCartons)
    .where(eq(inventoryCartons.inventoryLotId, lotId))
    .orderBy(asc(inventoryCartons.cartonReference));
}
