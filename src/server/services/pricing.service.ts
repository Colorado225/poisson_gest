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

const thresholdSchema = z.object({
  siteId: z.uuid(),
  productId: z.uuid(),
  // Phase 2 : seuil propre à un format (en cartons) ; absent = seuil legacy.
  packagingVariantId: z.uuid('Format de carton requis.'),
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

/** Ancien point d’entrée fermé ; historique conservé en lecture seule. */
export async function updatePrice(actor: Actor, input: unknown): Promise<Result<null>> {
  return fail('Utilisez les formats de cartons et leurs prix fixes.');
}

/** Nouveau conditionnement : versionné, jamais rétroactif. */
export async function updatePackaging(actor: Actor, input: unknown): Promise<Result<null>> {
  return fail('Utilisez les formats de cartons et leurs prix fixes.');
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
