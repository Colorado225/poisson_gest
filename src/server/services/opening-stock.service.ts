import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import { idempotencyKeys, inventoryLots, inventoryCartons, sites, users, products, productPackagingVariants } from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission, BusinessRuleError } from '../policies/permissions';
import { recordAudit } from './audit.service';
import { findVariantForOrg } from './carton-catalog.service';
import { fail, ok, type Result } from './result';
import { applyBalanceDelta, createLot, lockBalance, recordMovement } from './stock.service';
import { createInventoryCartons } from './carton-stock.service';
import { sumWeightGrams } from '@/lib/money';
import { MAX_FCFA_AMOUNT, sumCartonAmounts } from '@/lib/carton-pricing';

/**
 * Ouverture sécurisée d'un stock initial en cartons (Phase 2).
 *
 * Procédure transactionnelle réservée au propriétaire (OPENING_STOCK_MANAGE) :
 * elle crée atomiquement un lot traçable du format visé, crédite le solde de
 * CE format uniquement et écrit un mouvement `OPENING_STOCK` au journal. Elle
 * ne convertit jamais le stock legacy PIECE/KG existant et ne crée aucun
 * stock fictif : la quantité et le coût unitaire sont déclarés par le
 * propriétaire (coût 0 explicite accepté s'il est inconnu, jamais inventé).
 *
 * Idempotence : une clé client obligatoire + empreinte de la charge utile.
 * Le même rejeu renvoie le lot déjà créé sans dupliquer le stock ; la même
 * clé avec une charge différente est refusée.
 */
export const openingStockSchema = z.object({
  siteId: z.uuid('Établissement requis.'),
  packagingVariantId: z.uuid('Format de carton requis.'),
  qty: z.number().int('La quantité doit être entière.').min(1, 'Quantité strictement positive requise.').max(2_000),
  unitCostFcfa: z
    .number()
    .int('Le coût doit être un montant entier en FCFA.')
    .min(0, 'Le coût ne peut pas être négatif.')
    .max(50_000_000),
  /**
   * Pesées réelles des cartons ouverts (grammes entiers), une par carton.
   * Obligatoires : le poids nominal ne remplace jamais une pesée.
   */
  cartonWeightsGrams: z
    .array(
      z
        .number()
        .int('Chaque poids doit être un nombre entier de grammes.')
        .min(100, 'Poids de carton invalide (minimum 100 g).')
        .max(10_000_000, 'Poids de carton déraisonnable.')
    )
    .min(1).max(2_000, 'Ouverture limitée à 2 000 cartons pesés.'),
  expiryDate: z.string().datetime({ message: 'Date de péremption invalide.' }).optional(),
  receivedAt: z.string().datetime({ message: 'Date d’ouverture invalide.' }).optional(),
  note: z.string().trim().min(3, 'Justificatif de stock initial requis.').max(300),
  confirmMeasuredWeights: z.literal(true, { error: 'Confirmez les pesées réelles du stock initial.' }),
  idempotencyKey: z.string().trim().min(8, "Clé d'idempotence requise (8 caractères minimum).").max(120),
}).strict().refine(d => d.cartonWeightsGrams.length === d.qty, { message: 'Une pesée par carton est obligatoire.' });

export type OpeningStockResult = {
  lotId: string;
  lotCode: string;
  reference: string;
  duplicate: boolean;
};

export async function recordOpeningStock(actor: Actor, input: unknown): Promise<Result<OpeningStockResult>> {
  try {
    assertPermission(actor, 'OPENING_STOCK_MANAGE');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = openingStockSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Ouverture de stock invalide.');
  const data = parsed.data;

  const requestHash = createHash('sha256')
    .update(
      JSON.stringify({
        siteId: data.siteId,
        packagingVariantId: data.packagingVariantId,
        qty: data.qty,
        unitCostFcfa: data.unitCostFcfa,
        expiryDate: data.expiryDate ?? null,
        receivedAt: data.receivedAt ?? null,
        cartonWeightsGrams: data.cartonWeightsGrams,
        note: data.note,
      })
    )
    .digest('hex');

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;

      if (actor.role !== 'OWNER') throw new BusinessRuleError('Ouverture réservée au propriétaire.');
      const [author] = await txDb.select().from(users).where(and(eq(users.id, actor.id), eq(users.organizationId, actor.organizationId), eq(users.role, 'OWNER'), eq(users.isActive, true))).for('share').limit(1);
      if (!author) throw new BusinessRuleError('Propriétaire actif introuvable.');
      const [site] = await txDb.select().from(sites).where(and(eq(sites.id, data.siteId), eq(sites.organizationId, actor.organizationId))).for('update').limit(1);
      if (!site?.isActive) throw new BusinessRuleError('Établissement actif introuvable.');
      // Idempotence vérifiée avant toute écriture.
      const [existingKey] = await txDb
        .select()
        .from(idempotencyKeys)
        .where(
          and(
            eq(idempotencyKeys.organizationId, actor.organizationId),
            eq(idempotencyKeys.scope, 'OPENING_STOCK'),
            eq(idempotencyKeys.key, data.idempotencyKey)
          )
        )
        .limit(1);
      if (existingKey) {
        if (existingKey.requestHash !== requestHash) {
          throw new BusinessRuleError(
            "Clé d'idempotence déjà utilisée avec une charge différente : l'ouverture a déjà été enregistrée."
          );
        }
        const [lot] = await txDb
          .select({ id: inventoryLots.id, lotCode: inventoryLots.lotCode })
          .from(inventoryLots)
          .where(and(eq(inventoryLots.id, existingKey.resultRef), eq(inventoryLots.organizationId, actor.organizationId)))
          .limit(1);
        if (!lot) throw new BusinessRuleError('Ouverture de stock introuvable pour cette clé.');
        return ok({ lotId: lot.id, lotCode: lot.lotCode, reference: lot.lotCode, duplicate: true });
      }

      const variant = await findVariantForOrg(txDb, actor, data.packagingVariantId);
      if (!variant) throw new BusinessRuleError('Format de carton introuvable dans votre organisation.');
      if (!variant.isActive) throw new BusinessRuleError('Ce format de carton est désactivé : réactivez-le avant ouverture.');

      const receivedAt = data.receivedAt ? new Date(data.receivedAt) : new Date();
      const reference = `OUV-${randomUUID()}`;

      const [product] = await txDb.select().from(products).where(and(eq(products.id, variant.productId), eq(products.organizationId, actor.organizationId))).for('update').limit(1);
      if (!product?.isActive) throw new BusinessRuleError('Poisson actif introuvable.');
      const [lockedVariant] = await txDb.select().from(productPackagingVariants).where(and(eq(productPackagingVariants.id, variant.id), eq(productPackagingVariants.organizationId, actor.organizationId))).for('update').limit(1);
      if (!lockedVariant?.isActive || lockedVariant.productId !== product.id) throw new BusinessRuleError('Format actif introuvable.');
      const cartonWeights = data.cartonWeightsGrams;
      const totalWeightGrams = sumWeightGrams(cartonWeights);
      if (totalWeightGrams > MAX_FCFA_AMOUNT) throw new BusinessRuleError('Poids total hors limite de stockage.');
      sumCartonAmounts(cartonWeights.map(() => data.unitCostFcfa));
      const balance = await lockBalance(txDb, site.id, product.id, variant.id);
      const physical = await txDb.select().from(inventoryCartons).where(and(eq(inventoryCartons.organizationId, actor.organizationId), eq(inventoryCartons.currentSiteId, site.id), eq(inventoryCartons.productId, product.id), eq(inventoryCartons.packagingVariantId, variant.id)));
      const available = physical.filter(c => ['IN_STOCK','RETURNED'].includes(c.status));
      if ((balance?.availableQty ?? 0) !== available.length || (balance?.availableWeightGrams ?? 0) !== available.reduce((n,c)=>n+c.netWeightGrams,0) || (balance?.reservedQty ?? 0) !== 0 || (balance?.inTransitQty ?? 0) !== 0 || physical.some(c=>['RESERVED','IN_TRANSIT'].includes(c.status))) throw new BusinessRuleError('Réconciliation du stock existant requise avant ouverture supplémentaire.');

      const lot = await createLot(txDb, {
        organizationId: actor.organizationId,
        lotCode: reference,
        productId: variant.productId,
        siteId: site.id,
        packagingVariantId: variant.id,
        receivedQty: data.qty,
        unit: 'CARTON',
        unitCost: data.unitCostFcfa,
        totalWeightGrams,
        expiryDate: data.expiryDate ? new Date(data.expiryDate) : null,
        receivedAt,
      });

      // Un carton physique traçable par carton ouvert.
      const createdCartons = await createInventoryCartons(
        txDb,
        actor.organizationId,
        cartonWeights.map((netWeightGrams, index) => ({
          productId: variant.productId,
          packagingVariantId: variant.id,
          cartonReference: `CRT-${reference}-C${index + 1}`,
          inventoryLotId: lot.id,
          netWeightGrams,
          weightSource: 'MEASURED',
          weightVerifiedAt: new Date(),
          weightVerifiedBy: actor.id,
          currentSiteId: site.id,
          receivedAt,
        }))
      );

      await applyBalanceDelta(txDb, actor.organizationId, {
        siteId: site.id,
        productId: variant.productId,
        packagingVariantId: variant.id,
        availableDelta: data.qty,
        availableWeightDelta: totalWeightGrams,
        touchReceipt: true,
      });

      await recordMovement(txDb, {
        organizationId: actor.organizationId,
        productId: variant.productId,
        packagingVariantId: variant.id,
        lotId: lot.id,
        destinationSiteId: site.id,
        qty: data.qty,
        unit: 'CARTON',
        type: 'OPENING_STOCK',
        businessRef: reference,
        note:
          data.note ||
          `Ouverture de stock ${variant.sku} — ${data.qty} carton(s), ${totalWeightGrams} g.`,
        createdBy: actor.id,
      });

      await txDb.insert(idempotencyKeys).values({
        organizationId: actor.organizationId,
        scope: 'OPENING_STOCK',
        key: data.idempotencyKey,
        requestHash,
        resultRef: lot.id,
      });

      await recordAudit(
        {
          actor,
          action: 'OPENING_STOCK_RECORDED',
          entityType: 'inventory_lot',
          entityId: lot.id,
          summary: `Ouverture de stock ${reference} : ${data.qty} carton(s) de ${variant.sku} à ${site.name}.`,
          metadata: { confirmMeasuredWeights: true, evidence: data.note, cartonIds: createdCartons.map(c=>c.id), weightsGrams: cartonWeights },
          siteId: site.id,
        },
        txDb
      );

      return ok({ lotId: lot.id, lotCode: lot.lotCode, reference, duplicate: false });
    });
  } catch (error) {
    return fail((error as Error).message);
  }
}
