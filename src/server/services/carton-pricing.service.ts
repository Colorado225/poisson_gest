import 'server-only';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { getDb, type Database } from '../db/client';
import { productPackagingPriceVersions, productPackagingVariants } from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission } from '../policies/permissions';
import { fail, type Result } from './result';

/** Ancienne commande fermée ; les versions existantes restent consultables. */
export async function updateCartonPrice(actor: Actor, input: unknown): Promise<Result<{ priceVersionId: string }>> {
  assertPermission(actor, 'CARTON_PRICE_MANAGE');
  return fail('Les prix fixes par format sont archivés. Publiez le tarif/kg du poisson.');
}

/**
 * Tarif applicable d'un format à un instant donné (0 = aucun tarif publié).
 * Même discipline que getApplicablePrice : la version dont la période
 * contient `at`, la plus récente d'abord.
 */
export async function getApplicableCartonPrice(
  db: Database,
  packagingVariantId: string,
  at = new Date()
): Promise<number> {
  const version = await getApplicableCartonPriceVersion(db, packagingVariantId, at);
  return version?.priceAmount ?? 0;
}

/**
 * Version tarifaire applicable d'un format (id + montant), ou null si aucun
 * tarif n'est publié. La vente carton (Phase 3) fige cet id sur la ligne :
 * le snapshot reste traçable même après une republication de prix.
 */
export async function getApplicableCartonPriceVersion(
  db: Database,
  packagingVariantId: string,
  at = new Date()
): Promise<{ id: string; priceAmount: number } | null> {
  const [row] = await db
    .select({
      id: productPackagingPriceVersions.id,
      priceAmount: productPackagingPriceVersions.priceAmount,
    })
    .from(productPackagingPriceVersions)
    .where(
      and(
        eq(productPackagingPriceVersions.packagingVariantId, packagingVariantId),
        sql`${productPackagingPriceVersions.effectiveFrom} <= ${at}`,
        sql`(${productPackagingPriceVersions.effectiveTo} IS NULL OR ${productPackagingPriceVersions.effectiveTo} > ${at})`
      )
    )
    .orderBy(desc(productPackagingPriceVersions.effectiveFrom))
    .limit(1);
  return row ?? null;
}

export type ActiveCartonPrice = {
  packagingVariantId: string;
  sku: string;
  label: string;
  priceAmountFcfa: number;
};

/** Tarifs cartons actuellement applicables dans l'organisation de l'acteur. */
export async function getActiveCartonPrices(
  actor: Actor,
  at = new Date()
): Promise<ActiveCartonPrice[]> {
  const db = await getDb();
  const rows = await db
    .select({
      packagingVariantId: productPackagingPriceVersions.packagingVariantId,
      priceAmount: productPackagingPriceVersions.priceAmount,
      sku: productPackagingVariants.sku,
      label: productPackagingVariants.label,
    })
    .from(productPackagingPriceVersions)
    .innerJoin(
      productPackagingVariants,
      eq(productPackagingVariants.id, productPackagingPriceVersions.packagingVariantId)
    )
    .where(
      and(
        eq(productPackagingVariants.organizationId, actor.organizationId),
        sql`${productPackagingPriceVersions.effectiveFrom} <= ${at}`,
        sql`(${productPackagingPriceVersions.effectiveTo} IS NULL OR ${productPackagingPriceVersions.effectiveTo} > ${at})`
      )
    )
    .orderBy(asc(productPackagingVariants.label), desc(productPackagingPriceVersions.effectiveFrom));

  const seen = new Set<string>();
  const result: ActiveCartonPrice[] = [];
  for (const row of rows) {
    if (seen.has(row.packagingVariantId)) continue;
    seen.add(row.packagingVariantId);
    result.push({
      packagingVariantId: row.packagingVariantId,
      sku: row.sku,
      label: row.label,
      priceAmountFcfa: row.priceAmount,
    });
  }
  return result;
}
