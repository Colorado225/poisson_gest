import 'server-only';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import { productKgPriceVersions, products, users } from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission, BusinessRuleError, PermissionError } from '../policies/permissions';
import { MAX_PRICE_PER_KG_FCFA } from '@/lib/carton-pricing';
import { recordAudit } from './audit.service';
import { notify } from './notification.service';
import { fail, ok, type Result } from './result';

export const productKgPriceInputSchema = z.object({
  productId: z.uuid('Poisson requis.'),
  pricePerKgFcfa: z.number().int('Le tarif doit être un entier FCFA.').positive('Le tarif doit être positif.').max(MAX_PRICE_PER_KG_FCFA),
  reason: z.string().trim().max(200).default(''),
  effectiveFrom: z.string().datetime({ offset: true, message: 'Date d’effet invalide.' }).optional(),
}).strict();

/** Le produit parent est verrouillé même lors de la toute première publication. */
export async function setProductKgPrice(
  actor: Actor, input: unknown
): Promise<Result<{ priceVersionId: string; pricePerKgFcfa: number }>> {
  try {
    assertPermission(actor, 'KG_PRICE_MANAGE');
    if (actor.role !== 'OWNER') return fail('Seul le propriétaire peut publier un tarif.');
    const parsed = productKgPriceInputSchema.safeParse(input);
    if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Tarif invalide.');
    const data = parsed.data;
    const db = await getDb();
    return await db.transaction(async tx => {
      const txDb = tx as unknown as Database;
      const [author] = await txDb.select({ id: users.id }).from(users).where(and(
        eq(users.id, actor.id), eq(users.organizationId, actor.organizationId), eq(users.role, 'OWNER'), eq(users.isActive, true)
      )).limit(1);
      if (!author) throw new BusinessRuleError('Propriétaire actif introuvable dans cette organisation.');
      const [product] = await txDb.select().from(products).where(and(
        eq(products.id, data.productId), eq(products.organizationId, actor.organizationId)
      )).for('update').limit(1);
      if (!product) throw new BusinessRuleError('Poisson introuvable dans votre organisation.');
      if (!product.isActive) throw new BusinessRuleError('Réactivez le poisson avant de publier son tarif.');
      const publishedAt = new Date();
      const effectiveFrom = data.effectiveFrom ? new Date(data.effectiveFrom) : publishedAt;
      if (effectiveFrom < publishedAt) throw new BusinessRuleError('Un tarif ne peut pas être publié rétroactivement.');
      const [open] = await txDb.select().from(productKgPriceVersions).where(and(
        eq(productKgPriceVersions.productId, product.id), eq(productKgPriceVersions.organizationId, actor.organizationId), isNull(productKgPriceVersions.effectiveTo)
      )).for('update').limit(1);
      if (open && effectiveFrom <= open.effectiveFrom) {
        throw new BusinessRuleError('La date d’effet doit suivre la dernière version publiée ; un tarif peut déjà être planifié.');
      }
      if (open?.pricePerKgFcfa === data.pricePerKgFcfa) throw new BusinessRuleError('Ce tarif est déjà publié.');
      if (open) await txDb.update(productKgPriceVersions).set({ effectiveTo: effectiveFrom }).where(eq(productKgPriceVersions.id, open.id));
      const [version] = await txDb.insert(productKgPriceVersions).values({
        organizationId: actor.organizationId, productId: product.id, pricePerKgFcfa: data.pricePerKgFcfa,
        currency: 'FCFA', reason: data.reason, effectiveFrom, createdBy: actor.id,
      }).returning({ id: productKgPriceVersions.id });
      if (!version) throw new BusinessRuleError('Publication du tarif impossible.');
      await recordAudit({ actor, action: 'KG_PRICE_UPDATED', entityType: 'product', entityId: product.id,
        summary: `Tarif ${product.name} : ${data.pricePerKgFcfa} FCFA/kg, effet ${effectiveFrom.toISOString()}.`,
        metadata: { previousVersionId: open?.id ?? null, priceVersionId: version.id, pricePerKgFcfa: data.pricePerKgFcfa, effectiveFrom: effectiveFrom.toISOString(), reason: data.reason },
      }, txDb);
      await notify({ organizationId: actor.organizationId, type: 'PRICE_UPDATED', title: 'Tarif/kg publié',
        description: `${product.name} : ${data.pricePerKgFcfa} FCFA/kg, effet ${effectiveFrom.toISOString()}. Le montant dépend du poids vérifié de chaque carton.`,
        targetRoles: ['SELLER'], businessRef: product.id,
      }, txDb);
      return ok({ priceVersionId: version.id, pricePerKgFcfa: data.pricePerKgFcfa });
    });
  } catch (error) {
    return fail(error instanceof BusinessRuleError || error instanceof PermissionError
      ? error.message : 'Publication du tarif impossible ; aucune modification enregistrée. Réessayez après contrôle des données.');
  }
}

/** Version applicable dans un intervalle [début, fin[, jamais de repli sur un format. */
export async function getApplicableKgPriceVersion(
  db: Database,
  productId: string,
  at = new Date()
): Promise<{ id: string; pricePerKgFcfa: number } | null> {
  const rows = await db
    .select({
      id: productKgPriceVersions.id,
      pricePerKgFcfa: productKgPriceVersions.pricePerKgFcfa,
    })
    .from(productKgPriceVersions)
    .innerJoin(products, eq(products.id, productKgPriceVersions.productId))
    .where(
      and(
        eq(productKgPriceVersions.productId, productId),
        eq(productKgPriceVersions.organizationId, products.organizationId),
        sql`${productKgPriceVersions.effectiveFrom} <= ${at}`,
        sql`(${productKgPriceVersions.effectiveTo} IS NULL OR ${productKgPriceVersions.effectiveTo} > ${at})`
      )
    )
    .orderBy(desc(productKgPriceVersions.effectiveFrom))
    .limit(2);
  if (rows.length > 1) throw new BusinessRuleError('Plusieurs tarifs/kg applicables : régularisation requise.');
  return rows[0] ?? null;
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
  if (!actor.isActive) throw new PermissionError('Compte désactivé.');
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
        eq(productKgPriceVersions.organizationId, actor.organizationId),
        eq(products.isActive, true),
        sql`${productKgPriceVersions.effectiveFrom} <= ${at}`,
        sql`(${productKgPriceVersions.effectiveTo} IS NULL OR ${productKgPriceVersions.effectiveTo} > ${at})`
      )
    )
    .orderBy(asc(products.name), desc(productKgPriceVersions.effectiveFrom));

  const seen = new Set<string>();
  const result: ActiveKgPrice[] = [];
  for (const row of rows) {
    if (seen.has(row.productId)) throw new BusinessRuleError('Plusieurs tarifs/kg applicables : régularisation requise.');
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
