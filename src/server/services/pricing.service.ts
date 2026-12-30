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
import type { Actor } from '../policies/permissions';
import { assertPermission } from '../policies/permissions';
import { recordAudit } from './audit.service';
import { fail, ok, type Result } from './result';

const priceUpdateSchema = z.object({
  productId: z.uuid(),
  priceAmountFcfa: z.number().int().min(100, 'Prix minimum 100 FCFA.').max(5_000_000),
  reason: z.string().trim().min(2, 'Motif requis.').max(200),
});

const packagingUpdateSchema = z.object({
  productId: z.uuid(),
  piecesPerCarton: z.number().int().min(1, 'Au moins 1 pièce par carton.').max(500),
});

const thresholdSchema = z.object({
  siteId: z.uuid(),
  productId: z.uuid(),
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

/**
 * Nouveau tarif : la version courante est clôturée puis une nouvelle version
 * est ouverte. Les ventes déjà enregistrées conservent leur prix instantané.
 */
export async function updatePrice(actor: Actor, input: unknown): Promise<Result<null>> {
  assertPermission(actor, 'PRICE_MANAGE');
  const parsed = priceUpdateSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Tarif invalide.');

  const db = await getDb();
  return db.transaction(async (tx) => {
    const txDb = tx as unknown as Database;
    const product = await requireProduct(txDb, actor, parsed.data.productId);

    const [current] = await txDb
      .select()
      .from(productPriceVersions)
      .where(and(eq(productPriceVersions.productId, product.id), isNull(productPriceVersions.effectiveTo)))
      .limit(1);

    if (current?.priceAmount === parsed.data.priceAmountFcfa) {
      return fail('Ce tarif est déjà le tarif applicable.');
    }

    const now = new Date();
    if (current) {
      await txDb
        .update(productPriceVersions)
        .set({ effectiveTo: now })
        .where(eq(productPriceVersions.id, current.id));
    }

    await txDb.insert(productPriceVersions).values({
      productId: product.id,
      unit: product.stockUnit,
      priceAmount: parsed.data.priceAmountFcfa,
      reason: parsed.data.reason,
      effectiveFrom: now,
      createdBy: actor.id,
    });

    await recordAudit(
      {
        actor,
        action: 'PRICE_UPDATED',
        entityType: 'product',
        entityId: product.id,
        summary: `Nouveau tarif ${parsed.data.priceAmountFcfa} FCFA / ${product.stockUnit === 'KG' ? 'kg' : 'pièce'} pour ${product.name} (motif : ${parsed.data.reason}).`,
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

  await db
    .insert(productStockThresholds)
    .values({
      organizationId: actor.organizationId,
      productId: parsed.data.productId,
      siteId: parsed.data.siteId,
      minQty: parsed.data.minQty,
      updatedBy: actor.id,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [productStockThresholds.productId, productStockThresholds.siteId],
      set: { minQty: parsed.data.minQty, updatedBy: actor.id, updatedAt: new Date() },
    });

  await recordAudit({
    actor,
    action: 'THRESHOLD_UPDATED',
    entityType: 'product_stock_threshold',
    entityId: `${parsed.data.productId}:${parsed.data.siteId}`,
    summary: `Seuil d’alerte fixé à ${parsed.data.minQty} pour le produit ${parsed.data.productId}.`,
    siteId: parsed.data.siteId,
  });
  return ok(null);
}

export async function getApplicablePrice(db: Database, productId: string, at = new Date()): Promise<number> {
  const [row] = await db
    .select({ priceAmount: productPriceVersions.priceAmount })
    .from(productPriceVersions)
    .where(
      and(
        eq(productPriceVersions.productId, productId),
        sql`${productPriceVersions.effectiveFrom} <= ${at}`,
        sql`(${productPriceVersions.effectiveTo} IS NULL OR ${productPriceVersions.effectiveTo} > ${at})`
      )
    )
    .orderBy(sql`${productPriceVersions.effectiveFrom} desc`)
    .limit(1);
  return row?.priceAmount ?? 0;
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
