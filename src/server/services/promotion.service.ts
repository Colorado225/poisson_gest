import 'server-only';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import {
  productCategories,
  products,
  promotionEvents,
  promotionQuotaAllocations,
  promotionTargets,
  promotionUsages,
  promotions,
  sites,
} from '../db/schema';
import type { DiscountType, PromotionStatus, StockUnit } from '@/lib/erp/types';
import type { Actor } from '../policies/permissions';
import { assertPermission, BusinessRuleError } from '../policies/permissions';
import { computeDiscountPerUnit } from '@/lib/money';
import { recordAudit } from './audit.service';
import { notify } from './notification.service';
import { fail, ok, type Result } from './result';

const createSchema = z.object({
  name: z.string().trim().min(3, 'Nom de promotion requis.').max(120),
  description: z.string().trim().max(300).default(''),
  discountType: z.enum(['PERCENTAGE', 'FIXED_AMOUNT']),
  discountValue: z.number().int().min(1, 'Remise requise.').max(5_000_000),
  targetScope: z.enum(['PRODUCTS', 'CATEGORY']).default('PRODUCTS'),
  targetProductId: z.uuid().optional(),
  targetProductIds: z.array(z.uuid()).optional(),
  targetCategoryId: z.uuid().nullable().optional(),
  targetSiteIds: z.array(z.uuid()).min(1, 'Au moins une boutique cible est requise.'),
  quotaPerSite: z.number().int().min(1).max(50_000_000).optional(),
  quotaPiecePerSite: z.number().int().min(1).max(50_000_000).optional(),
  quotaKgGramsPerSite: z.number().int().min(1).max(50_000_000).optional(),
  quotaCartonsPerSite: z.number().int().min(1).max(50_000_000).optional(),
  includeFutureRestocks: z.boolean().default(false),
  endsAt: z.string().datetime().nullable().optional(),
});

/**
 * Création d'une promotion par le propriétaire.
 * Le quota est alloué par produit, par boutique et par unité : les kilogrammes,
 * les pièces et les cartons ne sont jamais mélangés. Le quota CARTON finance
 * les remises des ventes par formats des boutiques activées.
 */
export async function createPromotion(actor: Actor, input: unknown): Promise<Result<{ promotionId: string }>> {
  try {
    assertPermission(actor, 'PROMOTION_MANAGE');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Promotion invalide.');
  if (parsed.data.discountType === 'PERCENTAGE' && parsed.data.discountValue >= 100) {
    return fail('Une remise en pourcentage doit être inférieure à 100 %.');
  }

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;

      const targetSites = await txDb
        .select()
        .from(sites)
        .where(
          and(
            eq(sites.organizationId, actor.organizationId),
            inArray(sites.id, parsed.data.targetSiteIds),
            eq(sites.isActive, true)
          )
        );
      if (targetSites.length !== parsed.data.targetSiteIds.length) {
        throw new BusinessRuleError('Une boutique cible est introuvable ou inactive.');
      }
      if (targetSites.some((site) => site.type !== 'SHOP')) {
        throw new BusinessRuleError('Une promotion ne s’applique qu’aux boutiques de détail.');
      }

      // Périmètre catalogue.
      let targetProducts: { id: string; stockUnit: StockUnit; categoryId: string; name: string }[] = [];
      let categoryId: string | null = null;

      if (parsed.data.targetScope === 'CATEGORY') {
        if (!parsed.data.targetCategoryId) throw new BusinessRuleError('Catégorie cible requise.');
        const [category] = await txDb
          .select()
          .from(productCategories)
          .where(
            and(
              eq(productCategories.id, parsed.data.targetCategoryId),
              eq(productCategories.organizationId, actor.organizationId)
            )
          )
          .limit(1);
        if (!category) throw new BusinessRuleError('Catégorie introuvable.');
        categoryId = category.id;
        targetProducts = await txDb
          .select({
            id: products.id,
            stockUnit: products.stockUnit,
            categoryId: products.categoryId,
            name: products.name,
          })
          .from(products)
          .where(and(eq(products.categoryId, category.id), eq(products.isActive, true)));
      } else {
        const ids = parsed.data.targetProductIds?.length
          ? parsed.data.targetProductIds
          : parsed.data.targetProductId
            ? [parsed.data.targetProductId]
            : [];
        if (ids.length === 0) throw new BusinessRuleError('Au moins un produit cible est requis.');
        targetProducts = await txDb
          .select({
            id: products.id,
            stockUnit: products.stockUnit,
            categoryId: products.categoryId,
            name: products.name,
          })
          .from(products)
          .where(and(eq(products.organizationId, actor.organizationId), inArray(products.id, ids)));
        if (targetProducts.length !== ids.length) throw new BusinessRuleError('Un produit cible est introuvable.');
      }
      if (targetProducts.length === 0) return fail('Aucun produit actif dans le périmètre de la promotion.');

      const defaultQuota = parsed.data.quotaPerSite;
      /**
       * Allocations par unité : chaque quota explicitement fourni (pièces
       * et/ou grammes) crée son allocation — une promotion peut ainsi couvrir
       * les deux modes de vente, chaque quota conservant son unité. Sans
       * quota spécifique, l'ancien `quotaPerSite` vise l'unité de stock.
       */
      const quotaAllocationsFor = (product: { stockUnit: StockUnit }): { unit: StockUnit; quota: number }[] => {
        const allocations: { unit: StockUnit; quota: number }[] = [];
        if (parsed.data.quotaPiecePerSite !== undefined) {
          allocations.push({ unit: 'PIECE', quota: parsed.data.quotaPiecePerSite });
        }
        if (parsed.data.quotaKgGramsPerSite !== undefined) {
          allocations.push({ unit: 'KG', quota: parsed.data.quotaKgGramsPerSite });
        }
        if (parsed.data.quotaCartonsPerSite !== undefined) {
          allocations.push({ unit: 'CARTON', quota: parsed.data.quotaCartonsPerSite });
        }
        if (allocations.length === 0) {
          if (defaultQuota === undefined || defaultQuota <= 0) {
            throw new BusinessRuleError(
              'Quota promotionnel requis (pièces, grammes ou cartons par boutique).'
            );
          }
          allocations.push({ unit: product.stockUnit, quota: defaultQuota });
        }
        return allocations;
      };

      const now = new Date();
      const startsAt = now;
      const endsAt = parsed.data.endsAt ? new Date(parsed.data.endsAt) : null;
      if (endsAt && endsAt <= startsAt) throw new BusinessRuleError('La date de fin doit être postérieure au lancement.');

      // Promotions non cumulables : refus si un chevauchement actif existe.
      const productIds = targetProducts.map((product) => product.id);
      const conflicts = await txDb
        .select({ name: promotions.name })
        .from(promotions)
        .innerJoin(promotionTargets, eq(promotionTargets.promotionId, promotions.id))
        .where(
          and(
            eq(promotions.organizationId, actor.organizationId),
            eq(promotions.status, 'ACTIVE'),
            inArray(promotionTargets.productId, productIds)
          )
        )
        .limit(1);
      if (conflicts.length > 0) {
        return fail(
          `Promotion non cumulable : « ${conflicts[0]?.name} » est déjà active sur un produit ciblé. Arrêtez-la d’abord.`
        );
      }

      const [promotion] = await txDb
        .insert(promotions)
        .values({
          organizationId: actor.organizationId,
          name: parsed.data.name,
          description: parsed.data.description,
          discountType: parsed.data.discountType,
          discountValue: parsed.data.discountValue,
          targetScope: parsed.data.targetScope,
          targetCategoryId: categoryId,
          startsAt,
          endsAt,
          includeFutureRestocks: parsed.data.includeFutureRestocks,
          status: 'ACTIVE',
          createdBy: actor.id,
        })
        .returning({ id: promotions.id });
      if (!promotion) throw new BusinessRuleError('Création de la promotion impossible.');

      for (const site of targetSites) {
        await txDb.insert(promotionTargets).values({
          promotionId: promotion.id,
          kind: 'SITE',
          siteId: site.id,
        });
      }
      if (categoryId) {
        await txDb.insert(promotionTargets).values({
          promotionId: promotion.id,
          kind: 'CATEGORY',
          categoryId,
        });
      } else {
        for (const product of targetProducts) {
          await txDb.insert(promotionTargets).values({
            promotionId: promotion.id,
            kind: 'PRODUCT',
            productId: product.id,
          });
        }
      }

      for (const product of targetProducts) {
        for (const site of targetSites) {
          for (const { unit, quota } of quotaAllocationsFor(product)) {
            await txDb.insert(promotionQuotaAllocations).values({
              promotionId: promotion.id,
              productId: product.id,
              siteId: site.id,
              unit,
              initialQuota: quota,
              consumedQuota: 0,
              remainingQuota: quota,
            });
          }
        }
      }

      await txDb.insert(promotionEvents).values({
        promotionId: promotion.id,
        action: 'ACTIVATED',
        note: `Remise ${parsed.data.discountValue} ${parsed.data.discountType === 'PERCENTAGE' ? '%' : 'FCFA'} sur ${targetProducts.length} produit(s) et ${targetSites.length} boutique(s).`,
        actorId: actor.id,
      });

      for (const site of targetSites) {
        await notify(
          {
            organizationId: actor.organizationId,
            type: 'PROMO_ACTIVATED',
            title: 'Nouvelle promotion active',
            description: `${parsed.data.name} : ${parsed.data.discountValue}${parsed.data.discountType === 'PERCENTAGE' ? ' %' : ' FCFA'} sur ${targetProducts.map((p) => p.name).join(', ')}.`,
            targetRoles: ['OWNER', 'CENTRAL_MANAGER', 'SELLER'],
            targetSiteId: site.id,
            businessRef: promotion.id,
          },
          txDb
        );
      }

      await recordAudit(
        {
          actor,
          action: 'PROMOTION_CREATED',
          entityType: 'promotion',
          entityId: promotion.id,
          summary: `Promotion « ${parsed.data.name} » activée (${parsed.data.discountType} ${parsed.data.discountValue}).`,
        },
        txDb
      );

      return ok({ promotionId: promotion.id });
    });
  } catch (error) {
    return fail((error as Error).message);
  }
}

export type ApplicablePromotion = {
  promotionId: string;
  name: string;
  discountType: DiscountType;
  discountValue: number;
  allocationId: string;
  remainingQuota: number;
  unit: StockUnit;
};

/**
 * Moteur : identifie LA promotion applicable (produit, boutique, période, quota).
 * Les promotions ne se cumulent pas : une seule est retournée.
 */
export async function findApplicablePromotion(
  db: Database,
  input: { siteId: string; productId: string; categoryId: string; unit?: StockUnit; at?: Date }
): Promise<ApplicablePromotion | null> {
  const at = input.at ?? new Date();
  const rows = await db
    .select({
      promotionId: promotions.id,
      name: promotions.name,
      discountType: promotions.discountType,
      discountValue: promotions.discountValue,
      allocationId: promotionQuotaAllocations.id,
      remainingQuota: promotionQuotaAllocations.remainingQuota,
      unit: promotionQuotaAllocations.unit,
    })
    .from(promotions)
    .innerJoin(
      promotionQuotaAllocations,
      and(
        eq(promotionQuotaAllocations.promotionId, promotions.id),
        eq(promotionQuotaAllocations.productId, input.productId),
        eq(promotionQuotaAllocations.siteId, input.siteId)
      )
    )
    .innerJoin(promotionTargets, eq(promotionTargets.promotionId, promotions.id))
    .where(
      and(
        eq(promotions.status, 'ACTIVE'),
        sql`${promotions.startsAt} <= ${at}`,
        sql`(${promotions.endsAt} IS NULL OR ${promotions.endsAt} > ${at})`,
        // La remise suit l'unité de la ligne de vente : un quota KG ne
        // finance jamais une vente à la pièce, et inversement.
        ...(input.unit ? [eq(promotionQuotaAllocations.unit, input.unit)] : []),
        sql`${promotionQuotaAllocations.remainingQuota} > 0`,
        sql`(
          (${promotionTargets.kind} = 'PRODUCT' AND ${promotionTargets.productId} = ${input.productId})
          OR (${promotionTargets.kind} = 'CATEGORY' AND ${promotionTargets.categoryId} = ${input.categoryId})
        )`,
        sql`exists (
          select 1 from ${promotionTargets} pt_site
          where pt_site.promotion_id = ${promotions.id}
            and pt_site.kind = 'SITE'
            and pt_site.site_id = ${input.siteId}
        )`
      )
    )
    .orderBy(sql`${promotions.createdAt} desc`)
    .limit(1);

  const row = rows[0];
  if (!row) return null;
  return {
    promotionId: row.promotionId,
    name: row.name,
    discountType: row.discountType,
    discountValue: row.discountValue,
    allocationId: row.allocationId,
    remainingQuota: row.remainingQuota,
    unit: row.unit,
  };
}

/**
 * Consommation atomique du quota : la condition `remaining_quota >= qty` est
 * évaluée par PostgreSQL, ce qui interdit toute surconsommation concurrente.
 */
export async function consumePromotionQuota(
  tx: Database,
  input: { actor: Actor; promotion: ApplicablePromotion; qty: number; normalUnitPrice: number }
): Promise<{ discountPerUnit: number; discountAmount: number }> {
  const updated = await tx
    .update(promotionQuotaAllocations)
    .set({
      consumedQuota: sql`${promotionQuotaAllocations.consumedQuota} + ${input.qty}`,
      remainingQuota: sql`${promotionQuotaAllocations.remainingQuota} - ${input.qty}`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(promotionQuotaAllocations.id, input.promotion.allocationId),
        sql`${promotionQuotaAllocations.remainingQuota} >= ${input.qty}`
      )
    )
    .returning({
      remainingQuota: promotionQuotaAllocations.remainingQuota,
      initialQuota: promotionQuotaAllocations.initialQuota,
    });

  const row = updated[0];
  if (!row) {
    throw new BusinessRuleError('Quota promotionnel épuisé : le tarif normal doit être appliqué.');
  }

  const discountPerUnit = computeDiscountPerUnit(
    input.normalUnitPrice,
    input.promotion.discountType,
    input.promotion.discountValue
  );
  const discountAmount = Math.round((input.promotion.unit === 'KG' ? input.qty / 1000 : input.qty) * discountPerUnit);

  if (row.remainingQuota === 0) {
    await tx
      .update(promotions)
      .set({ status: 'EXHAUSTED', updatedAt: new Date() })
      .where(eq(promotions.id, input.promotion.promotionId));
    await tx.insert(promotionEvents).values({
      promotionId: input.promotion.promotionId,
      action: 'EXHAUSTED',
      note: 'Quota promotionnel intégralement consommé.',
      actorId: input.actor.id,
    });
    await notify(
      {
        organizationId: input.actor.organizationId,
        type: 'PROMO_EXHAUSTED',
        title: 'Promotion épuisée',
        description: `« ${input.promotion.name} » a atteint son quota : le tarif normal s’applique de nouveau.`,
        targetRoles: ['OWNER', 'CENTRAL_MANAGER'],
        businessRef: input.promotion.promotionId,
      },
      tx
    );
  } else if (row.remainingQuota <= Math.max(1, Math.round(row.initialQuota * 0.2))) {
    const alreadyWarned = await tx
      .select({ id: promotionEvents.id })
      .from(promotionEvents)
      .where(
        and(
          eq(promotionEvents.promotionId, input.promotion.promotionId),
          eq(promotionEvents.action, 'LOW_QUOTA')
        )
      )
      .limit(1);
    if (alreadyWarned.length === 0) {
      await tx.insert(promotionEvents).values({
        promotionId: input.promotion.promotionId,
        action: 'LOW_QUOTA',
        note: `Quota restant : ${row.remainingQuota}.`,
        actorId: input.actor.id,
      });
      await notify(
        {
          organizationId: input.actor.organizationId,
          type: 'PROMO_LOW_QUOTA',
          title: 'Promotion presque épuisée',
          description: `« ${input.promotion.name} » : ${row.remainingQuota} restant(s).`,
          targetRoles: ['OWNER', 'SELLER'],
          businessRef: input.promotion.promotionId,
        },
        tx
      );
    }
  }

  return { discountPerUnit, discountAmount };
}

/** Enregistre l'utilisation d'une promotion pour une ligne de vente. */
export async function recordPromotionUsage(
  tx: Database,
  input: {
    promotionId: string;
    saleId: string;
    saleLineId: string;
    productId: string;
    siteId: string;
    qty: number;
    unit: StockUnit;
    discountAmount: number;
  }
): Promise<void> {
  await tx.insert(promotionUsages).values({
    promotionId: input.promotionId,
    saleId: input.saleId,
    saleLineId: input.saleLineId,
    productId: input.productId,
    siteId: input.siteId,
    qty: input.qty,
    unit: input.unit,
    discountAmount: input.discountAmount,
  });
}

/** Réversion du quota lors d'un retour conforme (opération inverse tracée). */
export async function reversePromotionUsages(
  tx: Database,
  saleId: string,
  actor: Actor
): Promise<void> {
  const usages = await tx
    .select()
    .from(promotionUsages)
    .where(and(eq(promotionUsages.saleId, saleId), eq(promotionUsages.reversed, false)));

  for (const usage of usages) {
    await tx
      .update(promotionQuotaAllocations)
      .set({
        consumedQuota: sql`greatest(${promotionQuotaAllocations.consumedQuota} - ${usage.qty}, 0)`,
        remainingQuota: sql`least(${promotionQuotaAllocations.remainingQuota} + ${usage.qty}, ${promotionQuotaAllocations.initialQuota})`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(promotionQuotaAllocations.promotionId, usage.promotionId),
          eq(promotionQuotaAllocations.productId, usage.productId),
          eq(promotionQuotaAllocations.siteId, usage.siteId),
          // Quota restauré dans la SEULE unité consommée par l'usage.
          eq(promotionQuotaAllocations.unit, usage.unit)
        )
      );

    await tx
      .update(promotionUsages)
      .set({ reversed: true, reversedAt: new Date() })
      .where(eq(promotionUsages.id, usage.id));

    const [promotion] = await tx
      .select()
      .from(promotions)
      .where(eq(promotions.id, usage.promotionId))
      .limit(1);
    if (promotion && promotion.status === 'EXHAUSTED') {
      const stillValid = !promotion.endsAt || promotion.endsAt > new Date();
      if (stillValid) {
        await tx
          .update(promotions)
          .set({ status: 'ACTIVE', updatedAt: new Date() })
          .where(eq(promotions.id, promotion.id));
      }
    }

    await tx.insert(promotionEvents).values({
      promotionId: usage.promotionId,
      action: 'QUOTA_RESTORED',
      note: `Retour conforme : ${usage.qty} réintégré(s) au quota.`,
      actorId: actor.id,
    });
  }
}

export async function stopPromotion(actor: Actor, promotionId: string): Promise<Result<null>> {
  try {
    assertPermission(actor, 'PROMOTION_MANAGE');
  } catch (error) {
    return fail((error as Error).message);
  }
  const db = await getDb();
  const [promotion] = await db
    .select()
    .from(promotions)
    .where(and(eq(promotions.id, promotionId), eq(promotions.organizationId, actor.organizationId)))
    .limit(1);
  if (!promotion) return fail('Promotion introuvable.');
  if (promotion.status === 'ENDED') return fail('Cette promotion est déjà arrêtée.');

  const status: PromotionStatus = 'ENDED';
  await db.transaction(async (tx) => {
    const txDb = tx as unknown as Database;
    await txDb.update(promotions).set({ status, updatedAt: new Date() }).where(eq(promotions.id, promotionId));
    await txDb.insert(promotionEvents).values({
      promotionId,
      action: 'STOPPED',
      note: 'Arrêt manuel par le propriétaire.',
      actorId: actor.id,
    });
    await recordAudit(
      {
        actor,
        action: 'PROMOTION_STOPPED',
        entityType: 'promotion',
        entityId: promotionId,
        summary: `Promotion « ${promotion.name} » arrêtée.`,
      },
      txDb
    );
  });
  return ok(null);
}

/** Promotion applicable renvoyée au frontend (prix normal, remise, prix final). */
export function computePromotedPrice(normalUnitPrice: number, promotion: ApplicablePromotion | null) {
  if (!promotion) return { discountPerUnit: 0, finalUnitPrice: normalUnitPrice };
  const discountPerUnit = computeDiscountPerUnit(
    normalUnitPrice,
    promotion.discountType,
    promotion.discountValue
  );
  return { discountPerUnit, finalUnitPrice: normalUnitPrice - discountPerUnit };
}
