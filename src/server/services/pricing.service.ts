import 'server-only';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import {
  productPackagingVersions,
  productPriceVersions,
  productStockThresholds,
  products,
  sites,
} from '../db/schema';
import { productPackagingVariants } from '../db/schema';
import { variantCondition } from './stock.service';
import type { Actor } from '../policies/permissions';
import { assertPermission } from '../policies/permissions';
import { recordAudit } from './audit.service';
import { fail, ok, type Result } from './result';

const priceAmountSchema = z
  .number()
  .int('Le tarif doit être un montant entier en FCFA.')
  .min(100, 'Prix minimum 100 FCFA.')
  .max(5_000_000);

/**
 * Double tarification : le propriétaire peut modifier le prix à la pièce,
 * le prix au kilogramme, les deux simultanément, ou le poids de référence.
 * Rétrocompatibilité : l'ancien format à un seul prix (`priceAmountFcfa`,
 * éventuellement précisé par `unit`) reste accepté et vise l'unité de stock
 * du produit à défaut de précision.
 */
const priceUpdateSchema = z
  .object({
    productId: z.uuid(),
    unit: z.enum(['PIECE', 'KG']).optional(),
    priceAmountFcfa: priceAmountSchema.optional(),
    priceByPieceFcfa: priceAmountSchema.optional(),
    priceByKgFcfa: priceAmountSchema.optional(),
    referenceWeightGramsPerPiece: z.number().int().min(0).max(1_000_000).optional(),
    reason: z.string().trim().min(2, 'Motif requis.').max(200),
  })
  .refine(
    (data) =>
      data.priceAmountFcfa !== undefined ||
      data.priceByPieceFcfa !== undefined ||
      data.priceByKgFcfa !== undefined ||
      data.referenceWeightGramsPerPiece !== undefined,
    'Aucun tarif fourni : indiquez un prix à la pièce et/ou au kilogramme.'
  );

const packagingUpdateSchema = z.object({
  productId: z.uuid(),
  piecesPerCarton: z.number().int().min(1, 'Au moins 1 pièce par carton.').max(500),
});

const thresholdSchema = z.object({
  siteId: z.uuid(),
  productId: z.uuid(),
  // Phase 2 : seuil propre à un format (en cartons) ; absent = seuil legacy.
  packagingVariantId: z.uuid().nullable().optional(),
  minQty: z.number().int().min(0, 'Le seuil ne peut pas être négatif.').max(5_000_000),
});

async function requireProduct(db: Database, actor: Actor, productId: string) {
  const [product] = await db
    .select()
    .from(products)
    .where(and(eq(products.id, productId), eq(products.organizationId, actor.organizationId)))
    .limit(1);
  if (!product) throw new Error('Produit introuvable.');
  return product;
}

type PriceUnit = 'PIECE' | 'KG';

function unitLabel(unit: PriceUnit): string {
  return unit === 'KG' ? 'kg' : 'pièce';
}

/** Version ouverte d'un produit pour une unité donnée (null si tarif absent). */
async function getOpenPriceVersion(db: Database, productId: string, unit: PriceUnit) {
  const [row] = await db
    .select()
    .from(productPriceVersions)
    .where(
      and(
        eq(productPriceVersions.productId, productId),
        eq(productPriceVersions.unit, unit),
        isNull(productPriceVersions.effectiveTo)
      )
    )
    .limit(1);
  return row ?? null;
}

/**
 * Modification tarifaire propriétaire (double tarification).
 * Chaque unité dont le prix change crée une nouvelle version : la version
 * ouverte de CETTE unité est clôturée, l'autre unité n'est jamais touchée.
 * Le poids de référence (grammes/pièce, mesure physique) peut évoluer dans
 * la même opération. Si rien ne change réellement, l'opération échoue sans
 * écriture. Les ventes passées conservent leurs prix figés.
 */
export async function updatePrice(actor: Actor, input: unknown): Promise<Result<null>> {
  assertPermission(actor, 'PRICE_MANAGE');
  const parsed = priceUpdateSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Tarif invalide.');

  const data = parsed.data;
  const db = await getDb();
  return db.transaction(async (tx) => {
    const txDb = tx as unknown as Database;
    const product = await requireProduct(txDb, actor, data.productId);

    // Prix souhaités par unité (format nouveau + ancien format à un prix).
    const desired = new Map<PriceUnit, number>();
    if (data.priceByPieceFcfa !== undefined) desired.set('PIECE', data.priceByPieceFcfa);
    if (data.priceByKgFcfa !== undefined) desired.set('KG', data.priceByKgFcfa);
    if (data.priceAmountFcfa !== undefined) {
      const legacyUnit: PriceUnit =
        data.unit ?? (product.stockUnit === 'KG' ? 'KG' : 'PIECE');
      const existing = desired.get(legacyUnit);
      if (existing !== undefined && existing !== data.priceAmountFcfa) {
        return fail('Montants contradictoires pour la même unité de tarif.');
      }
      desired.set(legacyUnit, data.priceAmountFcfa);
    }

    // Lecture préalable des versions ouvertes : aucun changement → aucun écrit.
    const openVersions = new Map<PriceUnit, Awaited<ReturnType<typeof getOpenPriceVersion>>>();
    for (const unit of desired.keys()) {
      openVersions.set(unit, await getOpenPriceVersion(txDb, product.id, unit));
    }
    const priceChanges = [...desired.entries()].filter(
      ([unit, price]) => openVersions.get(unit)?.priceAmount !== price
    );
    const weightChange =
      data.referenceWeightGramsPerPiece !== undefined &&
      data.referenceWeightGramsPerPiece !== product.referenceWeightGramsPerPiece;

    if (priceChanges.length === 0 && !weightChange) {
      return fail('Aucun tarif modifié : les montants fournis sont déjà les tarifs applicables.');
    }

    const now = new Date();
    const summaryParts: string[] = [];
    for (const [unit, price] of priceChanges) {
      const current = openVersions.get(unit);
      if (current) {
        await txDb
          .update(productPriceVersions)
          .set({ effectiveTo: now })
          .where(eq(productPriceVersions.id, current.id));
      }
      await txDb.insert(productPriceVersions).values({
        productId: product.id,
        unit,
        priceAmount: price,
        reason: data.reason,
        effectiveFrom: now,
        createdBy: actor.id,
      });
      summaryParts.push(
        current
          ? `${current.priceAmount} → ${price} FCFA/${unitLabel(unit)}`
          : `nouveau tarif ${price} FCFA/${unitLabel(unit)}`
      );
    }

    if (weightChange) {
      await txDb
        .update(products)
        .set({ referenceWeightGramsPerPiece: data.referenceWeightGramsPerPiece, updatedAt: now })
        .where(eq(products.id, product.id));
      summaryParts.push(
        `poids de référence ${product.referenceWeightGramsPerPiece} → ${data.referenceWeightGramsPerPiece} g/pièce`
      );
    }

    await recordAudit(
      {
        actor,
        action: 'PRICE_UPDATED',
        entityType: 'product',
        entityId: product.id,
        summary: `Tarification ${product.name} : ${summaryParts.join(' ; ')} (motif : ${data.reason}).`,
      },
      txDb
    );
    return ok(null);
  });
}

/** Nouveau conditionnement : versionné, jamais rétroactif. */
export async function updatePackaging(actor: Actor, input: unknown): Promise<Result<null>> {
  assertPermission(actor, 'PACKAGING_MANAGE');
  const parsed = packagingUpdateSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Conditionnement invalide.');

  const db = await getDb();
  return db.transaction(async (tx) => {
    const txDb = tx as unknown as Database;
    const product = await requireProduct(txDb, actor, parsed.data.productId);
    const [current] = await txDb
      .select()
      .from(productPackagingVersions)
      .where(and(eq(productPackagingVersions.productId, product.id), isNull(productPackagingVersions.effectiveTo)))
      .limit(1);

    if (current?.piecesPerCarton === parsed.data.piecesPerCarton) {
      return fail('Ce conditionnement est déjà en vigueur.');
    }

    const now = new Date();
    if (current) {
      await txDb
        .update(productPackagingVersions)
        .set({ effectiveTo: now })
        .where(eq(productPackagingVersions.id, current.id));
    }
    await txDb.insert(productPackagingVersions).values({
      productId: product.id,
      piecesPerCarton: parsed.data.piecesPerCarton,
      effectiveFrom: now,
      createdBy: actor.id,
    });
    await recordAudit(
      {
        actor,
        action: 'PACKAGING_UPDATED',
        entityType: 'product',
        entityId: product.id,
        summary: `Conditionnement ${product.name} : ${parsed.data.piecesPerCarton} pièces / carton.`,
      },
      txDb
    );
    return ok(null);
  });
}

export async function updateThreshold(actor: Actor, input: unknown): Promise<Result<null>> {
  assertPermission(actor, 'THRESHOLD_MANAGE');
  const parsed = thresholdSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Seuil invalide.');

  const db = await getDb();
  const [site] = await db
    .select({ id: sites.id })
    .from(sites)
    .where(and(eq(sites.id, parsed.data.siteId), eq(sites.organizationId, actor.organizationId)))
    .limit(1);
  if (!site) return fail('Établissement introuvable.');

  try {
    await requireProduct(db, actor, parsed.data.productId);
  } catch (error) {
    return fail((error as Error).message);
  }

  const variantId = parsed.data.packagingVariantId ?? null;
  if (variantId) {
    const [variant] = await db
      .select({ id: productPackagingVariants.id, productId: productPackagingVariants.productId })
      .from(productPackagingVariants)
      .where(
        and(
          eq(productPackagingVariants.id, variantId),
          eq(productPackagingVariants.organizationId, actor.organizationId)
        )
      )
      .limit(1);
    if (!variant || variant.productId !== parsed.data.productId) {
      return fail('Format de carton introuvable pour ce produit.');
    }
  }

  // Upsert manuel : les index uniques partiels (legacy / par format) ne
  // désignent pas une cible ON CONFLICT unique côté Drizzle.
  const [existing] = await db
    .select({ id: productStockThresholds.id })
    .from(productStockThresholds)
    .where(
      and(
        eq(productStockThresholds.productId, parsed.data.productId),
        eq(productStockThresholds.siteId, parsed.data.siteId),
        variantCondition(productStockThresholds.packagingVariantId, variantId)
      )
    )
    .limit(1);
  if (existing) {
    await db
      .update(productStockThresholds)
      .set({ minQty: parsed.data.minQty, updatedBy: actor.id, updatedAt: new Date() })
      .where(eq(productStockThresholds.id, existing.id));
  } else {
    await db.insert(productStockThresholds).values({
      organizationId: actor.organizationId,
      productId: parsed.data.productId,
      siteId: parsed.data.siteId,
      packagingVariantId: variantId,
      minQty: parsed.data.minQty,
      updatedBy: actor.id,
      updatedAt: new Date(),
    });
  }

  await recordAudit({
    actor,
    action: 'THRESHOLD_UPDATED',
    entityType: 'product_stock_threshold',
    entityId: `${parsed.data.productId}:${parsed.data.siteId}:${variantId ?? 'legacy'}`,
    summary: `Seuil d’alerte fixé à ${parsed.data.minQty} pour le produit ${parsed.data.productId}.`,
    siteId: parsed.data.siteId,
  });
  return ok(null);
}

/**
 * Tarif applicable pour UNE unité de vente (PIECE = FCFA/pièce, KG =
 * FCFA/kg). Le filtre par unité est impératif depuis la double tarification :
 * les deux versions ouvertes d'un produit coexistent.
 */
export async function getApplicablePrice(
  db: Database,
  productId: string,
  unit: 'PIECE' | 'KG',
  at = new Date()
): Promise<number> {
  const [row] = await db
    .select({ priceAmount: productPriceVersions.priceAmount })
    .from(productPriceVersions)
    .where(
      and(
        eq(productPriceVersions.productId, productId),
        eq(productPriceVersions.unit, unit),
        sql`${productPriceVersions.effectiveFrom} <= ${at}`,
        sql`(${productPriceVersions.effectiveTo} IS NULL OR ${productPriceVersions.effectiveTo} > ${at})`
      )
    )
    .orderBy(sql`${productPriceVersions.effectiveFrom} desc`)
    .limit(1);
  return row?.priceAmount ?? 0;
}

/** Les deux tarifs actifs d'un produit (0 = absent/non configuré). */
export async function getActivePrices(
  db: Database,
  productId: string,
  at = new Date()
): Promise<{ PIECE: number; KG: number }> {
  return {
    PIECE: await getApplicablePrice(db, productId, 'PIECE', at),
    KG: await getApplicablePrice(db, productId, 'KG', at),
  };
}

export async function getApplicablePackaging(
  db: Database,
  productId: string,
  at = new Date()
): Promise<{ piecesPerCarton: number; packagingVersionId: string | null }> {
  const [row] = await db
    .select({
      piecesPerCarton: productPackagingVersions.piecesPerCarton,
      packagingVersionId: productPackagingVersions.id,
    })
    .from(productPackagingVersions)
    .where(
      and(
        eq(productPackagingVersions.productId, productId),
        sql`${productPackagingVersions.effectiveFrom} <= ${at}`,
        sql`(${productPackagingVersions.effectiveTo} IS NULL OR ${productPackagingVersions.effectiveTo} > ${at})`
      )
    )
    .orderBy(sql`${productPackagingVersions.effectiveFrom} desc`)
    .limit(1);
  return row ?? { piecesPerCarton: 0, packagingVersionId: null };
}
