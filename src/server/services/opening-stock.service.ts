import 'server-only';
import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import { idempotencyKeys, inventoryLots, sites } from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission, BusinessRuleError } from '../policies/permissions';
import { recordAudit } from './audit.service';
import { findVariantForOrg } from './carton-catalog.service';
import { fail, ok, type Result } from './result';
import { applyBalanceDelta, createLot, recordMovement } from './stock.service';
import { createInventoryCartons } from './carton-stock.service';
import { sumWeightGrams } from '@/lib/money';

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
const openingStockSchema = z.object({
  siteId: z.uuid('Établissement requis.'),
  packagingVariantId: z.uuid('Format de carton requis.'),
  qty: z.number().int('La quantité doit être entière.').min(1, 'Quantité strictement positive requise.').max(50_000_000),
  unitCostFcfa: z
    .number()
    .int('Le coût doit être un montant entier en FCFA.')
    .min(0, 'Le coût ne peut pas être négatif.')
    .max(50_000_000),
  /**
   * Pesées réelles des cartons ouverts (grammes entiers), une par carton.
   * Absent = poids nominal du format appliqué carton par carton.
   */
  cartonWeightsGrams: z
    .array(
      z
        .number()
        .int('Chaque poids doit être un nombre entier de grammes.')
        .min(100, 'Poids de carton invalide (minimum 100 g).')
        .max(10_000_000, 'Poids de carton déraisonnable.')
    )
    .max(2_000, 'Ouverture limitée à 2 000 cartons pesés.')
    .optional(),
  expiryDate: z.string().datetime({ message: 'Date de péremption invalide.' }).optional(),
  receivedAt: z.string().datetime({ message: 'Date d’ouverture invalide.' }).optional(),
  note: z.string().trim().max(300).default(''),
  idempotencyKey: z.string().trim().min(8, "Clé d'idempotence requise (8 caractères minimum).").max(120),
});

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
        cartonWeightsGrams: data.cartonWeightsGrams ?? null,
      })
    )
    .digest('hex');

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;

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
          .where(eq(inventoryLots.id, existingKey.resultRef))
          .limit(1);
        if (!lot) throw new BusinessRuleError('Ouverture de stock introuvable pour cette clé.');
        return ok({ lotId: lot.id, lotCode: lot.lotCode, reference: lot.lotCode, duplicate: true });
      }

      const [site] = await txDb
        .select()
        .from(sites)
        .where(and(eq(sites.id, data.siteId), eq(sites.organizationId, actor.organizationId)))
        .limit(1);
      if (!site) throw new BusinessRuleError('Établissement introuvable.');

      // Phase 8 : l'ouverture de stock reste possible sur toute boutique non
      // encore activée (et à l'entrepôt central, jamais activé) même si une
      // autre boutique est déjà basculée. Sur la boutique activée, seules
      // les réceptions fournisseurs alimentent le stock.
      if (site.cartonSalesActivatedAt) {
        throw new BusinessRuleError(
          'Les ventes en cartons sont déjà activées pour cette boutique : le stock initial ne peut plus y être ouvert (utilisez les réceptions fournisseurs).'
        );
      }

      const variant = await findVariantForOrg(txDb, actor, data.packagingVariantId);
      if (!variant) throw new BusinessRuleError('Format de carton introuvable dans votre organisation.');
      if (!variant.isActive) throw new BusinessRuleError('Ce format de carton est désactivé : réactivez-le avant ouverture.');

      const receivedAt = data.receivedAt ? new Date(data.receivedAt) : new Date();
      const reference = `OUV-${variant.sku}-${requestHash.slice(0, 8).toUpperCase()}`;

      // Poids réels : pesées déclarées, sinon poids nominal du format carton
      // par carton. Le carton physique reste l'unité de stock.
      const declaredWeights = data.cartonWeightsGrams ?? [];
      if (declaredWeights.length > 0 && declaredWeights.length !== data.qty) {
        throw new BusinessRuleError(
          `Pesées incohérentes : ${declaredWeights.length} poids déclaré(s) pour ${data.qty} carton(s).`
        );
      }
      const cartonWeights =
        declaredWeights.length > 0
          ? declaredWeights
          : Array.from({ length: data.qty }, () => variant.netWeightGrams);
      const totalWeightGrams = sumWeightGrams(cartonWeights);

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
      await createInventoryCartons(
        txDb,
        actor.organizationId,
        cartonWeights.map((netWeightGrams, index) => ({
          productId: variant.productId,
          packagingVariantId: variant.id,
          cartonReference: `CRT-${reference}-C${index + 1}`,
          inventoryLotId: lot.id,
          netWeightGrams,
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
