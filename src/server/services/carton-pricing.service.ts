import 'server-only';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import { productPackagingPriceVersions, productPackagingVariants } from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission } from '../policies/permissions';
import { recordAudit } from './audit.service';
import { findVariantForOrg } from './carton-catalog.service';
import { notify } from './notification.service';
import { fail, ok, type Result } from './result';

/**
 * Tarification par format de carton (Phase 1 de la migration cartons).
 *
 * Le prix de vente est attaché à la VARIANTE (le format), jamais au produit
 * seul : le carton 12 kg et le carton 15 kg d'un même tilapia ont des prix
 * indépendants. Seul le propriétaire (CARTON_PRICE_MANAGE) peut publier un
 * tarif ; le serveur récupère toujours le tarif applicable — un prix fourni
 * par le client n'est jamais fait confiance pour les ventes futures.
 *
 * Chaque publication clôture la version ouverte (effectiveTo = nouvelle date
 * d'effet) et crée la nouvelle version dans la même transaction : les prix
 * historiques ne changent jamais.
 */

const cartonPriceUpdateSchema = z.object({
  packagingVariantId: z.uuid('Format de carton requis.'),
  priceAmount: z
    .number()
    .int('Le tarif doit être un montant entier en FCFA.')
    .positive('Le tarif doit être strictement positif.')
    .max(50_000_000, 'Tarif déraisonnable.'),
  reason: z.string().trim().max(200).default(''),
  effectiveFrom: z.string().datetime({ message: 'Date d’effet invalide.' }).optional(),
});

/**
 * Modification du prix d'un format de carton (propriétaire uniquement).
 * Transaction atomique : verrouillage de la version ouverte, clôture,
 * création de la nouvelle version, audit et notification des vendeurs.
 * Aucun changement réel (même prix) → refus sans écriture.
 */
export async function updateCartonPrice(
  actor: Actor,
  input: unknown
): Promise<Result<{ priceVersionId: string }>> {
  assertPermission(actor, 'CARTON_PRICE_MANAGE');
  const parsed = cartonPriceUpdateSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Tarif invalide.');

  const data = parsed.data;
  const effectiveFrom = data.effectiveFrom ? new Date(data.effectiveFrom) : new Date();
  if (Number.isNaN(effectiveFrom.getTime())) return fail('Date d’effet invalide.');

  const db = await getDb();
  return db.transaction(async (tx) => {
    const txDb = tx as unknown as Database;
    const variant = await findVariantForOrg(txDb, actor, data.packagingVariantId);
    if (!variant) return fail('Format de carton introuvable dans votre organisation.');
    if (!variant.isActive) {
      return fail('Format inactif : réactivez-le avant de définir un prix.');
    }

    const [open] = await txDb
      .select()
      .from(productPackagingPriceVersions)
      .where(
        and(
          eq(productPackagingPriceVersions.packagingVariantId, variant.id),
          isNull(productPackagingPriceVersions.effectiveTo)
        )
      )
      .limit(1)
      .for('update');

    if (open && effectiveFrom.getTime() < open.effectiveFrom.getTime()) {
      return fail('La date d’effet est antérieure au tarif actuellement en vigueur.');
    }
    if (open && open.priceAmount === data.priceAmount) {
      return fail('Ce tarif est déjà le prix applicable à ce format.');
    }

    if (open) {
      await txDb
        .update(productPackagingPriceVersions)
        .set({ effectiveTo: effectiveFrom })
        .where(eq(productPackagingPriceVersions.id, open.id));
    }

    const [created] = await txDb
      .insert(productPackagingPriceVersions)
      .values({
        packagingVariantId: variant.id,
        priceAmount: data.priceAmount,
        currency: 'FCFA',
        reason: data.reason,
        effectiveFrom,
        createdBy: actor.id,
      })
      .returning({ id: productPackagingPriceVersions.id });
    if (!created) return fail('Publication du tarif impossible.');

    await recordAudit(
      {
        actor,
        action: 'CARTON_PRICE_UPDATED',
        entityType: 'packaging_variant',
        entityId: variant.id,
        summary: `Tarif carton ${variant.label} (${variant.sku}) : ${
          open ? `${open.priceAmount} → ` : 'nouveau tarif '
        }${data.priceAmount} FCFA/carton${data.reason ? ` (motif : ${data.reason})` : ''}.`,
      },
      txDb
    );

    // Information des vendeurs : la notification n'est jamais une autorisation.
    await notify(
      {
        organizationId: actor.organizationId,
        type: 'PRICE_UPDATED',
        title: 'Nouveau tarif carton',
        description: `${variant.label} (${variant.sku}) : ${data.priceAmount} FCFA par carton.`,
        targetRoles: ['SELLER'],
        businessRef: variant.sku,
      },
      txDb
    );

    return ok({ priceVersionId: created.id });
  });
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
