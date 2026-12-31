import 'server-only';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import { productKgPriceVersions, products } from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission } from '../policies/permissions';
import { recordAudit } from './audit.service';
import { notify } from './notification.service';
import { fail, ok, type Result } from './result';

/**
 * Tarification au KILOGRAMME (refonte cartons/kg).
 *
 * Le tarif de vente est défini par PRODUIT (Tilapia, Maquereau, Thon…) et au
 * kilogramme : `Prix_carton = Poids_réel × Prix_kg`. Le format de carton
 * (`product_packaging_variants`) n'est plus porteur du prix de vente ; il reste
 * un regroupement nominal (poids par défaut à la réception, étiquette).
 *
 * Le tarif kg prime sur l'ancien tarif par carton : si un produit possède un
 * tarif kg applicable, la vente se fait au poids réel. Sans tarif kg, la vente
 * retombe sur l'ancien tarif par carton du format (compatibilité historique,
 * aucune vente passée réécrite).
 *
 * Versionnement identique aux tarifs existants : chaque publication clôture la
 * version ouverte et crée la nouvelle dans la même transaction. Une ligne de
 * vente fige `price_per_kg_fcfa_snapshot` + `total_weight_grams_snapshot`, donc
 * une republication ne modifie jamais une vente antérieure.
 */

const kgPriceSchema = z.object({
  productId: z.uuid('Produit requis.'),
  pricePerKgFcfa: z
    .number()
    .int('Le tarif doit être un montant entier en FCFA.')
    .positive('Le tarif doit être strictement positif.')
    .max(50_000_000, 'Tarif déraisonnable.'),
  reason: z.string().trim().max(200).default(''),
  effectiveFrom: z.string().datetime({ message: 'Date d’effet invalide.' }).optional(),
});

/** Publication d'un tarif au kilogramme (propriétaire uniquement). */
export async function setProductKgPrice(
  actor: Actor,
  input: unknown
): Promise<Result<{ priceVersionId: string; pricePerKgFcfa: number }>> {
  try {
    assertPermission(actor, 'KG_PRICE_MANAGE');
  } catch (error) {
    return fail((error as Error).message);
  }
  if (actor.role !== 'OWNER') {
    return fail('Seul le propriétaire peut publier un tarif au kilogramme.');
  }
  const parsed = kgPriceSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Tarif kg invalide.');
  const data = parsed.data;
  const effectiveFrom = data.effectiveFrom ? new Date(data.effectiveFrom) : new Date();
  if (Number.isNaN(effectiveFrom.getTime())) return fail('Date d’effet invalide.');

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;
      const [product] = await txDb
        .select()
        .from(products)
        .where(and(eq(products.id, data.productId), eq(products.organizationId, actor.organizationId)))
        .limit(1);
      if (!product) throw new Error('Produit introuvable dans votre organisation.');
      if (!product.isActive) throw new Error('Produit désactivé : réactivez-le avant de définir un tarif.');

      const [open] = await txDb
        .select()
        .from(productKgPriceVersions)
        .where(
          and(
            eq(productKgPriceVersions.productId, product.id),
            isNull(productKgPriceVersions.effectiveTo)
          )
        )
        .for('update')
        .limit(1);

      if (open && effectiveFrom.getTime() < open.effectiveFrom.getTime()) {
        throw new Error('La date d’effet est antérieure au tarif actuellement en vigueur.');
      }
      if (open && open.pricePerKgFcfa === data.pricePerKgFcfa) {
        throw new Error('Ce tarif au kilogramme est déjà le prix applicable à ce produit.');
      }

      if (open) {
        await txDb
          .update(productKgPriceVersions)
          .set({ effectiveTo: effectiveFrom })
          .where(eq(productKgPriceVersions.id, open.id));
      }

      const [created] = await txDb
        .insert(productKgPriceVersions)
        .values({
          organizationId: actor.organizationId,
          productId: product.id,
          pricePerKgFcfa: data.pricePerKgFcfa,
          currency: 'FCFA',
          reason: data.reason,
          effectiveFrom,
          createdBy: actor.id,
        })
        .returning({ id: productKgPriceVersions.id });
      if (!created) throw new Error('Publication du tarif kg impossible.');

      await recordAudit(
        {
          actor,
          action: 'KG_PRICE_UPDATED',
          entityType: 'product',
          entityId: product.id,
          summary: `Tarif kg ${product.name} : ${
            open ? `${open.pricePerKgFcfa} → ` : 'nouveau tarif '
          }${data.pricePerKgFcfa} FCFA/kg${data.reason ? ` (motif : ${data.reason})` : ''}.`,
        },
        txDb
      );

      await notify(
        {
          organizationId: actor.organizationId,
          type: 'PRICE_UPDATED',
          title: 'Nouveau tarif au kilogramme',
          description: `${product.name} : ${data.pricePerKgFcfa} FCFA par kilogramme (cartons vendus au poids réel).`,
          targetRoles: ['SELLER'],
          businessRef: product.id,
        },
        txDb
      );

      return ok({ priceVersionId: created.id, pricePerKgFcfa: data.pricePerKgFcfa });
    });
  } catch (error) {
    return fail((error as Error).message);
  }
}

/**
 * Version tarifaire kg applicable à un produit, ou null. Le tarif kg est la
 * base de valorisation des cartons physiques.
 */
export async function getApplicableKgPriceVersion(
  db: Database,
  productId: string,
  at = new Date()
): Promise<{ id: string; pricePerKgFcfa: number } | null> {
  const [row] = await db
    .select({
      id: productKgPriceVersions.id,
      pricePerKgFcfa: productKgPriceVersions.pricePerKgFcfa,
    })
    .from(productKgPriceVersions)
    .where(
      and(
        eq(productKgPriceVersions.productId, productId),
        sql`${productKgPriceVersions.effectiveFrom} <= ${at}`,
        sql`(${productKgPriceVersions.effectiveTo} IS NULL OR ${productKgPriceVersions.effectiveTo} > ${at})`
      )
    )
    .orderBy(desc(productKgPriceVersions.effectiveFrom))
    .limit(1);
  return row ?? null;
}

export type ActiveKgPrice = {
  productId: string;
  productName: string;
  pricePerKgFcfa: number;
  versionId: string;
  effectiveFrom: string;
};

/** Tarifs kg actuellement applicables dans l'organisation (POS, propriétaire). */
export async function getActiveKgPrices(actor: Actor, at = new Date()): Promise<ActiveKgPrice[]> {
  const db = await getDb();
  const rows = await db
    .select({
      productId: productKgPriceVersions.productId,
      pricePerKgFcfa: productKgPriceVersions.pricePerKgFcfa,
      versionId: productKgPriceVersions.id,
      effectiveFrom: productKgPriceVersions.effectiveFrom,
      productName: products.name,
    })
    .from(productKgPriceVersions)
    .innerJoin(products, eq(products.id, productKgPriceVersions.productId))
    .where(
      and(
        eq(products.organizationId, actor.organizationId),
        sql`${productKgPriceVersions.effectiveFrom} <= ${at}`,
        sql`(${productKgPriceVersions.effectiveTo} IS NULL OR ${productKgPriceVersions.effectiveTo} > ${at})`
      )
    )
    .orderBy(asc(products.name), desc(productKgPriceVersions.effectiveFrom));

  const seen = new Set<string>();
  const result: ActiveKgPrice[] = [];
  for (const row of rows) {
    if (seen.has(row.productId)) continue;
    seen.add(row.productId);
    result.push({
      productId: row.productId,
      productName: row.productName,
      pricePerKgFcfa: row.pricePerKgFcfa,
      versionId: row.versionId,
      effectiveFrom: row.effectiveFrom.toISOString(),
    });
  }
  return result;
}

/** Historique complet des tarifs kg d'un produit (lecture seule). */
export async function listKgPriceHistory(db: Database, productId: string) {
  return db
    .select()
    .from(productKgPriceVersions)
    .where(eq(productKgPriceVersions.productId, productId))
    .orderBy(desc(productKgPriceVersions.effectiveFrom));
}
