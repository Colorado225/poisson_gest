import 'server-only';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import {
  cashMovements,
  cashSessions,
  inventoryCartons,
  inventoryLots,
  productPackagingVariants,
  payments,
  products,
  refunds,
  saleAllocations,
  saleCartonAllocations,
  saleLines,
  sales,
  sites,
} from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission, BusinessRuleError } from '../policies/permissions';
import {
  computeCartonKgAmount,
  computeCogs,
  computeLineAmounts,
  convertSaleQtyToStockQty,
  validateSaleQty,
} from '@/lib/money';
import { recordAudit } from './audit.service';
import { getApplicablePrice } from './pricing.service';
import {
  consumePromotionQuota,
  findApplicablePromotion,
  recordPromotionUsage,
  reversePromotionUsages,
} from './promotion.service';
import { findOpenSessionForSeller } from './cash.service';
import { findVariantForOrg } from './carton-catalog.service';
import { getApplicableCartonPriceVersion } from './carton-pricing.service';
import { getApplicableKgPriceVersion } from './kg-pricing.service';
import {
  decrementLotWeight,
  incrementLotWeight,
  markCartonsSold,
  pickCartonsForSale,
  returnCartonsToStock,
  totalWeightGrams,
} from './carton-stock.service';
import { fail, ok, type Result } from './result';
import {
  allocateFromLots,
  applyBalanceDelta,
  checkLowStock,
  nextReference,
  recordMovement,
  restoreToLots,
} from './stock.service';

const saleSchema = z.object({
  siteId: z.uuid(),
  paymentMethod: z.enum(['CASH', 'MOBILE_MONEY']),
  idempotencyKey: z.string().trim().min(8, 'Clé d’idempotence requise.').max(120),
  items: z
    .array(
      z.object({
        productId: z.uuid(),
        // Quantité dans l'unité de VENTE de la ligne : pièces entières si
        // PIECE, grammes entiers si KG. `unit` absent = unité de stock du
        // produit (compatibilité anciens clients) ; jamais devinée depuis
        // une ligne précédente.
        qty: z.number().int().min(1, 'Quantité invalide.').max(50_000_000),
        unit: z.enum(['PIECE', 'KG']).optional(),
      })
    )
    .min(1, 'Au moins un produit est requis.'),
});

export type CreateSaleResult = {
  saleId: string;
  reference: string;
  netTotalFcfa: number;
  duplicate: boolean;
};

/**
 * Validation d'une vente — opération atomique.
 *
 * Dans une seule transaction PostgreSQL :
 *  1. contrôle de permission et d'établissement ;
 *  2. idempotence (une même requête ne crée jamais deux ventes) ;
 *  3. prix central + promotion applicable (quota consommé atomiquement) ;
 *  4. consommation FEFO/FIFO des lots et décrémentation du stock ;
 *  5. ligne de vente, allocations de lots, paiement, mouvement de caisse ;
 *  6. détection du seuil d'alerte.
 */
export async function createSale(actor: Actor, input: unknown): Promise<Result<CreateSaleResult>> {
  const parsed = saleSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Vente invalide.');

  try {
    assertPermission(actor, 'SALE_CREATE', parsed.data.siteId);
  } catch (error) {
    return fail((error as Error).message);
  }

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;

      const [site] = await txDb
        .select()
        .from(sites)
        .where(and(eq(sites.id, parsed.data.siteId), eq(sites.organizationId, actor.organizationId)))
        .limit(1);
      if (!site) throw new BusinessRuleError('Établissement introuvable.');
      if (site.type !== 'SHOP') throw new BusinessRuleError('L’entrepôt central n’a pas de caisse commerciale.');

      // Idempotence : la vente existante est renvoyée telle quelle.
      const [existing] = await txDb
        .select()
        .from(sales)
        .where(
          and(
            eq(sales.organizationId, actor.organizationId),
            eq(sales.idempotencyKey, parsed.data.idempotencyKey)
          )
        )
        .limit(1);
      if (existing) {
        return ok({
          saleId: existing.id,
          reference: existing.reference,
          netTotalFcfa: existing.netTotal,
          duplicate: true,
        });
      }

      // Bascule Phase 8 (boutique par boutique) : dès que les ventes cartons
      // sont activées SUR CETTE BOUTIQUE, toute NOUVELLE vente à la pièce/au
      // kilo y est refusée. Les autres boutiques non activées vendent encore
      // en legacy. L'historique reste intact et consultable.
      if (site.cartonSalesActivatedAt) {
        throw new BusinessRuleError(
          'Les ventes en cartons sont activées pour cette boutique : les ventes à la pièce ou au kilogramme sont fermées. Utilisez le POS carton.'
        );
      }

      const session = await findOpenSessionForSeller(txDb, actor.id);
      if (!session) throw new BusinessRuleError('Ouvrez votre caisse avant d’enregistrer une vente.');
      if (session.siteId !== site.id) {
        throw new BusinessRuleError('Votre caisse ouverte appartient à un autre établissement.');
      }

      const reference = await nextReference(txDb, {
        table: 'sales',
        prefix: 'VTE',
        organizationId: actor.organizationId,
      });

      const [sale] = await txDb
        .insert(sales)
        .values({
          organizationId: actor.organizationId,
          reference,
          siteId: site.id,
          sellerId: actor.id,
          cashSessionId: session.id,
          paymentMethod: parsed.data.paymentMethod,
          subtotalNormal: 0,
          discountTotal: 0,
          netTotal: 0,
          totalCogs: 0,
          idempotencyKey: parsed.data.idempotencyKey,
          createdBy: actor.id,
        })
        .returning({ id: sales.id });
      if (!sale) throw new BusinessRuleError('Création de la vente impossible.');

      let subtotalNormal = 0;
      let discountTotal = 0;
      let netTotal = 0;
      let totalCogs = 0;
      const soldProducts: string[] = [];

      for (const item of parsed.data.items) {
        const [product] = await txDb
          .select()
          .from(products)
          .where(and(eq(products.id, item.productId), eq(products.organizationId, actor.organizationId)))
          .limit(1);
        if (!product) throw new BusinessRuleError('Produit introuvable.');
        if (!product.isActive) throw new BusinessRuleError(`Le produit ${product.name} est désactivé.`);

        // Unité de vente de CETTE ligne : choix explicite du vendeur, sinon
        // l'unité de stock canonique du produit. Qty validée selon l'unité
        // (pièces entières obligatoires en PIECE, grammes en KG).
        const saleUnit = item.unit ?? (product.stockUnit === 'KG' ? 'KG' : 'PIECE');
        validateSaleQty(item.qty, saleUnit);

        const normalUnitPrice = await getApplicablePrice(txDb, product.id, saleUnit);
        if (normalUnitPrice <= 0) {
          throw new BusinessRuleError(
            `Aucun tarif ${saleUnit === 'KG' ? 'au kilogramme' : 'à la pièce'} applicable pour ${product.name} : contactez le propriétaire.`
          );
        }

        // Rapprochement physique : quantité de stock réellement décrémentée,
        // dans l'unité de stock canonique (conversion cross-unit via le poids
        // de référence mesuré ; refusée si ce poids n'est pas configuré).
        const stockQty = convertSaleQtyToStockQty({
          qty: item.qty,
          saleUnit,
          stockUnit: product.stockUnit,
          referenceWeightGramsPerPiece: product.referenceWeightGramsPerPiece,
        });

        const promotion = await findApplicablePromotion(txDb, {
          siteId: site.id,
          productId: product.id,
          categoryId: product.categoryId,
          unit: saleUnit,
        });
        if (promotion && promotion.remainingQuota < item.qty) {
          throw new BusinessRuleError(
            `Quota promotionnel restant (${promotion.remainingQuota}) inférieur à la quantité demandée.`
          );
        }

        let discountPerUnit = 0;
        let discountAmount = 0;
        if (promotion) {
          const consumed = await consumePromotionQuota(txDb, {
            actor,
            promotion,
            qty: item.qty,
            normalUnitPrice,
          });
          discountPerUnit = consumed.discountPerUnit;
          discountAmount = consumed.discountAmount;
        }

        const amounts = computeLineAmounts({
          qty: item.qty,
          unit: saleUnit,
          normalUnitPrice,
          discountPerUnit,
        });

        // Stock physique : décrémentation de la quantité CONVERTIE sur les
        // lots, jamais de stock négatif, jamais de double consommation.
        await applyBalanceDelta(txDb, actor.organizationId, {
          siteId: site.id,
          productId: product.id,
          availableDelta: -stockQty,
          touchOut: true,
        });
        const allocations = await allocateFromLots(txDb, {
          siteId: site.id,
          productId: product.id,
          qty: stockQty,
        });
        const cogs = computeCogs(allocations, product.stockUnit);

        const [line] = await txDb
          .insert(saleLines)
          .values({
            saleId: sale.id,
            productId: product.id,
            productNameSnapshot: product.name,
            unit: saleUnit,
            qty: item.qty,
            normalUnitPrice,
            promotionId: promotion?.promotionId ?? null,
            promotionNameSnapshot: promotion?.name ?? null,
            discountPerUnit,
            finalUnitPrice: amounts.finalUnitPrice,
            lineTotalNormal: amounts.lineTotalNormal,
            lineDiscountTotal: amounts.lineDiscountTotal,
            lineTotal: amounts.lineTotal,
            cogs,
          })
          .returning({ id: saleLines.id });
        if (!line) throw new BusinessRuleError('Création de la ligne de vente impossible.');

        for (const allocation of allocations) {
          await txDb.insert(saleAllocations).values({
            saleLineId: line.id,
            lotId: allocation.lotId,
            lotCode: allocation.lotCode,
            qty: allocation.qty,
            unitCost: allocation.unitCost,
          });
          await recordMovement(txDb, {
            organizationId: actor.organizationId,
            productId: product.id,
            lotId: allocation.lotId,
            sourceSiteId: site.id,
            qty: allocation.qty,
            unit: product.stockUnit,
            type: 'SALE',
            businessRef: reference,
            note: `Vente ${reference} — lot ${allocation.lotCode}.`,
            createdBy: actor.id,
          });
        }

        if (promotion) {
          await recordPromotionUsage(txDb, {
            promotionId: promotion.promotionId,
            saleId: sale.id,
            saleLineId: line.id,
            productId: product.id,
            siteId: site.id,
            qty: item.qty,
            unit: saleUnit,
            discountAmount,
          });
        }

        subtotalNormal += amounts.lineTotalNormal;
        discountTotal += amounts.lineDiscountTotal;
        netTotal += amounts.lineTotal;
        totalCogs += cogs;
        soldProducts.push(product.id);
      }

      await txDb
        .update(sales)
        .set({ subtotalNormal, discountTotal, netTotal, totalCogs })
        .where(eq(sales.id, sale.id));

      await txDb.insert(payments).values({
        saleId: sale.id,
        cashSessionId: session.id,
        method: parsed.data.paymentMethod,
        amount: netTotal,
        createdBy: actor.id,
      });

      await txDb.insert(cashMovements).values({
        sessionId: session.id,
        type: parsed.data.paymentMethod === 'CASH' ? 'CASH_SALE' : 'MOBILE_MONEY_SALE',
        amount: netTotal,
        reference,
        note: `Vente ${reference}`,
        createdBy: actor.id,
      });

      await txDb
        .update(cashSessions)
        .set(
          parsed.data.paymentMethod === 'CASH'
            ? { expectedCash: session.expectedCash + netTotal }
            : { mobileMoneyTotal: session.mobileMoneyTotal + netTotal }
        )
        .where(eq(cashSessions.id, session.id));

      for (const productId of soldProducts) {
        await checkLowStock(txDb, {
          organizationId: actor.organizationId,
          siteId: site.id,
          productId,
        });
      }

      await recordAudit(
        {
          actor,
          action: 'SALE_COMPLETED',
          entityType: 'sale',
          entityId: sale.id,
          summary: `Vente ${reference} : ${netTotal} FCFA (${parsed.data.paymentMethod}).`,
          siteId: site.id,
        },
        txDb
      );

      return ok({ saleId: sale.id, reference, netTotalFcfa: netTotal, duplicate: false });
    });
  } catch (error) {
    return fail((error as Error).message);
  }
}

const cartonSaleSchema = z.object({
  siteId: z.uuid(),
  paymentMethod: z.enum(['CASH', 'MOBILE_MONEY']),
  idempotencyKey: z.string().trim().min(8, 'Clé d’idempotence requise.').max(120),
  items: z
    .array(
      z
        .object({
          /** Format nominal (optionnel : le produit suffit pour vendre au kg). */
          packagingVariantId: z.uuid().optional(),
          /** Produit vendu — référence commerciale du carton. */
          productId: z.uuid().optional(),
          /**
           * Cartons physiques identifiés à vendre (optionnel). Quand ils sont
           * fournis, la vente porte exactement sur ces cartons réels et leurs
           * poids réels ; sinon le serveur sélectionne les cartons les plus
           * anciens (rotation FEFO/FIFO).
           */
          cartonIds: z.array(z.uuid()).min(1).max(500).optional(),
          /** Cartons ENTIERS uniquement : aucun demi-carton, aucune fraction. */
          qty: z
            .number()
            .int('Quantité en cartons entiers requise.')
            .min(1, 'Quantité invalide.')
            .max(50_000_000)
            .optional(),
        })
        .refine((item) => Boolean(item.productId || item.packagingVariantId), {
          message: 'Produit ou format de carton requis.',
        })
        .refine((item) => Boolean(item.qty || item.cartonIds?.length), {
          message: 'Quantité en cartons entiers requise.',
        })
    )
    .min(1, 'Au moins un carton est requis.'),
});

type SelectedCarton = {
  id: string;
  cartonReference: string;
  netWeightGrams: number;
  inventoryLotId: string | null;
  packagingVariantId: string | null;
};

/**
 * Vente de cartons entiers — refonte cartons/kilogrammes.
 *
 * Le produit est la référence commerciale, le carton physique l'unité vendue,
 * le kilogramme la base de valorisation :
 *
 *  - tarif kg applicable au produit → `Prix_carton = Poids_réel × Prix_kg`
 *    (15 kg × 2 000 = 30 000 ; 20 kg × 2 000 = 40 000), calculé côté serveur
 *    sur le poids réel de chaque carton physique vendu ;
 *  - aucun tarif kg → ancien tarif par carton du format (compatibilité
 *    historique : aucune vente passée n'est réécrite).
 *
 * Dans les deux cas la quantité vendue est un nombre ENTIER de cartons, jamais
 * une fraction, et le client ne peut pas acheter 3 kg d'un carton de 15 kg.
 *
 * Dans une seule transaction : bascule boutique, idempotence, tarif serveur,
 * sélection verrouillée des cartons physiques, allocation des lots, soldes en
 * quantité ET en poids, ligne de vente avec instantanés immuables (poids réel,
 * tarif kg, version tarifaire), allocations carton→ligne, COGS sur les lots
 * réellement consommés, paiement, caisse, seuil d'alerte. Le prix fourni par le
 * client n'existe pas dans ce schéma : il est toujours relu côté serveur.
 */
export async function createCartonSale(actor: Actor, input: unknown): Promise<Result<CreateSaleResult>> {
  const parsed = cartonSaleSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Vente carton invalide.');

  try {
    assertPermission(actor, 'SALE_CREATE', parsed.data.siteId);
  } catch (error) {
    return fail((error as Error).message);
  }

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;

      const [site] = await txDb
        .select()
        .from(sites)
        .where(and(eq(sites.id, parsed.data.siteId), eq(sites.organizationId, actor.organizationId)))
        .limit(1);
      if (!site) throw new BusinessRuleError('Établissement introuvable.');
      if (site.type !== 'SHOP') throw new BusinessRuleError('L’entrepôt central n’a pas de caisse commerciale.');

      const [existing] = await txDb
        .select()
        .from(sales)
        .where(
          and(
            eq(sales.organizationId, actor.organizationId),
            eq(sales.idempotencyKey, parsed.data.idempotencyKey)
          )
        )
        .limit(1);
      if (existing) {
        return ok({
          saleId: existing.id,
          reference: existing.reference,
          netTotalFcfa: existing.netTotal,
          duplicate: true,
        });
      }

      // Phase 8 : l'activation est par boutique — seule la boutique de la
      // vente doit être activée par le propriétaire.
      if (!site.cartonSalesActivatedAt) {
        throw new BusinessRuleError(
          'Les ventes en cartons ne sont pas encore activées pour cette boutique : le propriétaire doit d’abord activer la boutique (préparation Phase 8) avant la vente de cartons.'
        );
      }

      const session = await findOpenSessionForSeller(txDb, actor.id);
      if (!session) throw new BusinessRuleError('Ouvrez votre caisse avant d’enregistrer une vente.');
      if (session.siteId !== site.id) {
        throw new BusinessRuleError('Votre caisse ouverte appartient à un autre établissement.');
      }

      const reference = await nextReference(txDb, {
        table: 'sales',
        prefix: 'VTE',
        organizationId: actor.organizationId,
      });

      const [sale] = await txDb
        .insert(sales)
        .values({
          organizationId: actor.organizationId,
          reference,
          siteId: site.id,
          sellerId: actor.id,
          cashSessionId: session.id,
          paymentMethod: parsed.data.paymentMethod,
          subtotalNormal: 0,
          discountTotal: 0,
          netTotal: 0,
          totalCogs: 0,
          idempotencyKey: parsed.data.idempotencyKey,
          createdBy: actor.id,
        })
        .returning({ id: sales.id });
      if (!sale) throw new BusinessRuleError('Création de la vente impossible.');

      let subtotalNormal = 0;
      let discountTotal = 0;
      let netTotal = 0;
      let totalCogs = 0;
      let totalCartons = 0;
      let totalSoldWeightGrams = 0;
      const soldFormats: { productId: string; packagingVariantId: string | null }[] = [];

      for (const item of parsed.data.items) {
        const variant = item.packagingVariantId
          ? await findVariantForOrg(txDb, actor, item.packagingVariantId)
          : null;
        if (item.packagingVariantId && !variant) {
          throw new BusinessRuleError('Format de carton introuvable.');
        }
        if (variant && !variant.isActive) {
          throw new BusinessRuleError(
            `Le format ${variant.label} (${variant.sku}) est désactivé et ne peut pas être vendu.`
          );
        }
        if (variant && item.productId && item.productId !== variant.productId) {
          throw new BusinessRuleError('Le format sélectionné n’appartient pas au produit demandé.');
        }

        const productId = variant?.productId ?? item.productId;
        if (!productId) throw new BusinessRuleError('Produit requis pour vendre un carton.');

        const [product] = await txDb
          .select()
          .from(products)
          .where(and(eq(products.id, productId), eq(products.organizationId, actor.organizationId)))
          .limit(1);
        if (!product) throw new BusinessRuleError('Produit introuvable.');
        if (!product.isActive) throw new BusinessRuleError(`Le produit ${product.name} est désactivé.`);

        if (item.cartonIds && item.qty && item.qty !== item.cartonIds.length) {
          throw new BusinessRuleError(
            'Incohérence : le nombre de cartons identifiés ne correspond pas à la quantité demandée.'
          );
        }
        const qty = item.cartonIds?.length ?? item.qty ?? 0;
        if (qty <= 0) throw new BusinessRuleError('Quantité invalide : au moins un carton entier est requis.');

        // Primauté du tarif au kilogramme : la valorisation se fait sur le poids
        // réel du carton physique. Sans tarif kg, repli contrôlé sur l'ancien
        // tarif par carton du format.
        const kgPrice = await getApplicableKgPriceVersion(txDb, product.id);

        const promotion = await findApplicablePromotion(txDb, {
          siteId: site.id,
          productId: product.id,
          categoryId: product.categoryId,
          unit: 'CARTON',
        });
        if (promotion && promotion.remainingQuota < qty) {
          throw new BusinessRuleError(
            `Quota promotionnel restant (${promotion.remainingQuota}) inférieur à la quantité demandée.`
          );
        }

        if (kgPrice) {
          /* ── Mode kilogramme : poids réel × tarif kg ──────────────────────── */
          let selected: SelectedCarton[];
          if (item.cartonIds) {
            const rows = await txDb
              .select({
                id: inventoryCartons.id,
                cartonReference: inventoryCartons.cartonReference,
                netWeightGrams: inventoryCartons.netWeightGrams,
                inventoryLotId: inventoryCartons.inventoryLotId,
                productId: inventoryCartons.productId,
                packagingVariantId: inventoryCartons.packagingVariantId,
                currentSiteId: inventoryCartons.currentSiteId,
                status: inventoryCartons.status,
              })
              .from(inventoryCartons)
              .where(
                and(
                  eq(inventoryCartons.organizationId, actor.organizationId),
                  inArray(inventoryCartons.id, item.cartonIds)
                )
              )
              .for('update');
            if (rows.length !== item.cartonIds.length) {
              throw new BusinessRuleError('Carton physique introuvable dans votre organisation.');
            }
            for (const row of rows) {
              if (row.productId !== product.id) {
                throw new BusinessRuleError(
                  `Le carton ${row.cartonReference} n’appartient pas au produit ${product.name}.`
                );
              }
              if (variant && row.packagingVariantId !== variant.id) {
                throw new BusinessRuleError(
                  `Le carton ${row.cartonReference} n’appartient pas au format sélectionné.`
                );
              }
              if (row.currentSiteId !== site.id) {
                throw new BusinessRuleError(
                  `Le carton ${row.cartonReference} n’est pas présent dans cette boutique.`
                );
              }
              if (row.status !== 'IN_STOCK' && row.status !== 'RETURNED') {
                throw new BusinessRuleError(`Le carton ${row.cartonReference} n’est plus disponible à la vente.`);
              }
            }
            selected = rows.map((row) => ({
              id: row.id,
              cartonReference: row.cartonReference,
              netWeightGrams: row.netWeightGrams,
              inventoryLotId: row.inventoryLotId,
              packagingVariantId: row.packagingVariantId,
            }));
          } else {
            selected = await pickCartonsForSale(txDb, {
              siteId: site.id,
              productId: product.id,
              packagingVariantId: variant?.id ?? null,
              qty,
            });
          }

          const weightGrams = totalWeightGrams(selected);

          let discountPerKg = 0;
          if (promotion) {
            // La remise s'exprime en FCFA/kg : elle s'applique au poids réel.
            const consumed = await consumePromotionQuota(txDb, {
              actor,
              promotion,
              qty,
              normalUnitPrice: kgPrice.pricePerKgFcfa,
            });
            discountPerKg = consumed.discountPerUnit;
          }
          const finalPricePerKg = kgPrice.pricePerKgFcfa - discountPerKg;

          const perCartonAmounts = selected.map((carton) =>
            computeCartonKgAmount(carton.netWeightGrams, kgPrice.pricePerKgFcfa)
          );
          const perCartonFinal = selected.map((carton) =>
            computeCartonKgAmount(carton.netWeightGrams, finalPricePerKg)
          );
          const normalTotal = perCartonAmounts.reduce((sum, amount) => sum + amount, 0);
          let finalTotal = perCartonFinal.reduce((sum, amount) => sum + amount, 0);
          // Ajustement de l'écart d'arrondi sur le dernier carton : la somme des
          // cartons égale toujours le total de la ligne.
          const roundedTotal = computeCartonKgAmount(weightGrams, finalPricePerKg);
          if (finalTotal !== roundedTotal && perCartonFinal.length > 0) {
            const lastIndex = perCartonFinal.length - 1;
            perCartonFinal[lastIndex] = (perCartonFinal[lastIndex] ?? 0) + (roundedTotal - finalTotal);
            finalTotal = roundedTotal;
          }
          const discountAmount = normalTotal - finalTotal;

          // Un carton vendu peut appartenir à un format nominal différent :
          // les soldes sont donc mouvementés par FORMAT réel du carton, jamais
          // dans le solde legacy (NULL), et par lot d'origine.
          const variantsInSale = new Set(selected.map((carton) => carton.packagingVariantId ?? 'NONE'));
          const inferredVariantId =
            variantsInSale.size === 1 ? (selected[0]?.packagingVariantId ?? null) : null;
          const effectiveVariantId = variant?.id ?? inferredVariantId;

          // Étiquette/sku du format effectif (regroupement nominal) : renseignés
          // même quand la vente est faite par produit + cartons identifiés.
          let variantSku = variant?.sku ?? '';
          let variantLabel = variant?.label ?? `Carton de ${product.name}`;
          if (!variant && inferredVariantId) {
            const [inferred] = await txDb
              .select({
                sku: productPackagingVariants.sku,
                label: productPackagingVariants.label,
              })
              .from(productPackagingVariants)
              .where(eq(productPackagingVariants.id, inferredVariantId))
              .limit(1);
            variantSku = inferred?.sku ?? '';
            variantLabel = inferred?.label ?? variantLabel;
          }

          const byVariant = new Map<string | null, { qty: number; weightGrams: number }>();
          for (const carton of selected) {
            const key = carton.packagingVariantId ?? null;
            const agg = byVariant.get(key) ?? { qty: 0, weightGrams: 0 };
            agg.qty += 1;
            agg.weightGrams += carton.netWeightGrams;
            byVariant.set(key, agg);
          }
          for (const [variantId, agg] of byVariant) {
            await applyBalanceDelta(txDb, actor.organizationId, {
              siteId: site.id,
              productId: product.id,
              packagingVariantId: variantId,
              availableDelta: -agg.qty,
              availableWeightDelta: -agg.weightGrams,
              touchOut: true,
            });
          }

          // Regroupement par lot : quantités ET poids sortent du lot d'origine.
          const byLot = new Map<string, { qty: number; weightGrams: number; variantId: string | null }>();
          for (const carton of selected) {
            const key = carton.inventoryLotId ?? 'NO_LOT';
            const agg = byLot.get(key) ?? { qty: 0, weightGrams: 0, variantId: carton.packagingVariantId };
            agg.qty += 1;
            agg.weightGrams += carton.netWeightGrams;
            byLot.set(key, agg);
          }

          const lotIds = [...byLot.keys()].filter((key) => key !== 'NO_LOT');
          const lots = lotIds.length
            ? await txDb.select().from(inventoryLots).where(inArray(inventoryLots.id, lotIds))
            : [];
          const lotById = new Map(lots.map((lot) => [lot.id, lot]));

          let cogs = 0;
          for (const carton of selected) {
            const lot = carton.inventoryLotId ? lotById.get(carton.inventoryLotId) : undefined;
            cogs += lot?.unitCost ?? 0;
          }

          const [line] = await txDb
            .insert(saleLines)
            .values({
              saleId: sale.id,
              productId: product.id,
              productNameSnapshot: product.name,
              packagingVariantId: effectiveVariantId,
              packagingSkuSnapshot: variantSku,
              packagingLabelSnapshot: variantLabel,
              netWeightGramsSnapshot: Math.round(weightGrams / Math.max(1, qty)),
              pricePerKgFcfaSnapshot: kgPrice.pricePerKgFcfa,
              totalWeightGramsSnapshot: weightGrams,
              kgPriceVersionId: kgPrice.id,
              packagingPriceVersionId: null,
              unit: 'CARTON',
              qty,
              normalUnitPrice: kgPrice.pricePerKgFcfa,
              promotionId: promotion?.promotionId ?? null,
              promotionNameSnapshot: promotion?.name ?? null,
              discountPerUnit: discountPerKg,
              finalUnitPrice: finalPricePerKg,
              lineTotalNormal: normalTotal,
              lineDiscountTotal: discountAmount,
              lineTotal: finalTotal,
              cogs,
            })
            .returning({ id: saleLines.id });
          if (!line) throw new BusinessRuleError('Création de la ligne de vente impossible.');

          // Traçabilité individuelle : un carton vendu reste identifiable.
          for (let index = 0; index < selected.length; index += 1) {
            const carton = selected[index]!;
            await txDb.insert(saleCartonAllocations).values({
              saleLineId: line.id,
              inventoryCartonId: carton.id,
              cartonReferenceSnapshot: carton.cartonReference,
              netWeightGramsSnapshot: carton.netWeightGrams,
              pricePerKgFcfaSnapshot: kgPrice.pricePerKgFcfa,
              linePriceFcfa: perCartonFinal[index] ?? 0,
            });
          }

          for (const [lotId, agg] of byLot) {
            if (lotId === 'NO_LOT') continue;
            await txDb
              .update(inventoryLots)
              .set({
                availableQty: sql`${inventoryLots.availableQty} - ${agg.qty}`,
                status: sql`CASE WHEN ${inventoryLots.availableQty} - ${agg.qty} <= 0 THEN 'DEPLETED'::lot_status ELSE 'AVAILABLE'::lot_status END`,
              })
              .where(eq(inventoryLots.id, lotId));
            await decrementLotWeight(txDb, lotId, agg.weightGrams);

            await txDb.insert(saleAllocations).values({
              saleLineId: line.id,
              lotId,
              lotCode: lotById.get(lotId)?.lotCode ?? '',
              qty: agg.qty,
              unitCost: lotById.get(lotId)?.unitCost ?? 0,
            });

            await recordMovement(txDb, {
              organizationId: actor.organizationId,
              productId: product.id,
              packagingVariantId: agg.variantId,
              lotId,
              sourceSiteId: site.id,
              qty: agg.qty,
              unit: 'CARTON',
              type: 'SALE',
              businessRef: reference,
              note: `Vente carton ${reference} — ${agg.qty} carton(s), ${agg.weightGrams} g, lot ${
                lotById.get(lotId)?.lotCode ?? ''
              }.`,
              createdBy: actor.id,
            });
          }

          await markCartonsSold(txDb, {
            cartonIds: selected.map((carton) => carton.id),
            saleId: sale.id,
          });

          if (promotion) {
            await recordPromotionUsage(txDb, {
              promotionId: promotion.promotionId,
              saleId: sale.id,
              saleLineId: line.id,
              productId: product.id,
              siteId: site.id,
              qty,
              unit: 'CARTON',
              discountAmount,
            });
          }

          subtotalNormal += normalTotal;
          discountTotal += discountAmount;
          netTotal += finalTotal;
          totalCogs += cogs;
          totalCartons += qty;
          totalSoldWeightGrams += weightGrams;
          for (const variantId of byVariant.keys()) {
            soldFormats.push({ productId: product.id, packagingVariantId: variantId });
          }
          continue;
        }

        /* ── Mode historique : prix par carton du format ───────────────────── */
        if (!variant) {
          throw new BusinessRuleError(
            `Aucun tarif publié pour ${product.name} : le propriétaire doit définir un tarif au kilogramme ou choisir un format de carton tarifé.`
          );
        }
        const priceVersion = await getApplicableCartonPriceVersion(txDb, variant.id);
        if (!priceVersion) {
          throw new BusinessRuleError(
            `Aucun tarif publié pour ${variant.label} (${variant.sku}) : contactez le propriétaire.`
          );
        }

        let discountPerUnit = 0;
        let discountAmount = 0;
        if (promotion) {
          const consumed = await consumePromotionQuota(txDb, {
            actor,
            promotion,
            qty,
            normalUnitPrice: priceVersion.priceAmount,
          });
          discountPerUnit = consumed.discountPerUnit;
          discountAmount = consumed.discountAmount;
        }

        const amounts = computeLineAmounts({
          qty,
          unit: 'CARTON',
          normalUnitPrice: priceVersion.priceAmount,
          discountPerUnit,
        });

        // Cartons physiques éventuels : consommés pour la traçabilité et le
        // poids. Le stock historique sans carton physique reste vendable.
        const legacyCartons = await txDb
          .select({
            id: inventoryCartons.id,
            cartonReference: inventoryCartons.cartonReference,
            netWeightGrams: inventoryCartons.netWeightGrams,
            inventoryLotId: inventoryCartons.inventoryLotId,
          })
          .from(inventoryCartons)
          .where(
            and(
              eq(inventoryCartons.currentSiteId, site.id),
              eq(inventoryCartons.productId, product.id),
              inArray(inventoryCartons.status, ['IN_STOCK', 'RETURNED']),
              eq(inventoryCartons.packagingVariantId, variant.id)
            )
          )
          .orderBy(asc(inventoryCartons.receivedAt), asc(inventoryCartons.createdAt))
          .for('update')
          .limit(qty);
        const legacyWeightGrams = totalWeightGrams(legacyCartons);

        await applyBalanceDelta(txDb, actor.organizationId, {
          siteId: site.id,
          productId: product.id,
          packagingVariantId: variant.id,
          availableDelta: -qty,
          availableWeightDelta: -legacyWeightGrams,
          touchOut: true,
        });
        const allocations = await allocateFromLots(txDb, {
          siteId: site.id,
          productId: product.id,
          qty,
          packagingVariantId: variant.id,
        });
        const cogs = computeCogs(allocations, 'CARTON');

        const [line] = await txDb
          .insert(saleLines)
          .values({
            saleId: sale.id,
            productId: product.id,
            productNameSnapshot: product.name,
            packagingVariantId: variant.id,
            packagingSkuSnapshot: variant.sku,
            packagingLabelSnapshot: variant.label,
            netWeightGramsSnapshot: variant.netWeightGrams,
            packagingPriceVersionId: priceVersion.id,
            unit: 'CARTON',
            qty,
            normalUnitPrice: priceVersion.priceAmount,
            promotionId: promotion?.promotionId ?? null,
            promotionNameSnapshot: promotion?.name ?? null,
            discountPerUnit,
            finalUnitPrice: amounts.finalUnitPrice,
            lineTotalNormal: amounts.lineTotalNormal,
            lineDiscountTotal: amounts.lineDiscountTotal,
            lineTotal: amounts.lineTotal,
            cogs,
          })
          .returning({ id: saleLines.id });
        if (!line) throw new BusinessRuleError('Création de la ligne de vente impossible.');

        for (const allocation of allocations) {
          await txDb.insert(saleAllocations).values({
            saleLineId: line.id,
            lotId: allocation.lotId,
            lotCode: allocation.lotCode,
            qty: allocation.qty,
            unitCost: allocation.unitCost,
          });
          await recordMovement(txDb, {
            organizationId: actor.organizationId,
            productId: product.id,
            packagingVariantId: variant.id,
            lotId: allocation.lotId,
            sourceSiteId: site.id,
            qty: allocation.qty,
            unit: 'CARTON',
            type: 'SALE',
            businessRef: reference,
            note: `Vente carton ${reference} — lot ${allocation.lotCode}.`,
            createdBy: actor.id,
          });
        }

        // Traçabilité des cartons physiques réellement sortis (poids préservé).
        for (const carton of legacyCartons) {
          await txDb.insert(saleCartonAllocations).values({
            saleLineId: line.id,
            inventoryCartonId: carton.id,
            cartonReferenceSnapshot: carton.cartonReference,
            netWeightGramsSnapshot: carton.netWeightGrams,
            pricePerKgFcfaSnapshot: null,
            linePriceFcfa: priceVersion.priceAmount,
          });
          if (carton.inventoryLotId) {
            await decrementLotWeight(txDb, carton.inventoryLotId, carton.netWeightGrams);
          }
        }
        await markCartonsSold(txDb, {
          cartonIds: legacyCartons.map((carton) => carton.id),
          saleId: sale.id,
        });

        if (promotion) {
          await recordPromotionUsage(txDb, {
            promotionId: promotion.promotionId,
            saleId: sale.id,
            saleLineId: line.id,
            productId: product.id,
            siteId: site.id,
            qty,
            unit: 'CARTON',
            discountAmount,
          });
        }

        subtotalNormal += amounts.lineTotalNormal;
        discountTotal += amounts.lineDiscountTotal;
        netTotal += amounts.lineTotal;
        totalCogs += cogs;
        totalCartons += qty;
        totalSoldWeightGrams += legacyWeightGrams;
        soldFormats.push({ productId: product.id, packagingVariantId: variant.id });
      }

      await txDb
        .update(sales)
        .set({ subtotalNormal, discountTotal, netTotal, totalCogs })
        .where(eq(sales.id, sale.id));

      await txDb.insert(payments).values({
        saleId: sale.id,
        cashSessionId: session.id,
        method: parsed.data.paymentMethod,
        amount: netTotal,
        createdBy: actor.id,
      });

      await txDb.insert(cashMovements).values({
        sessionId: session.id,
        type: parsed.data.paymentMethod === 'CASH' ? 'CASH_SALE' : 'MOBILE_MONEY_SALE',
        amount: netTotal,
        reference,
        note: `Vente carton ${reference}`,
        createdBy: actor.id,
      });

      await txDb
        .update(cashSessions)
        .set(
          parsed.data.paymentMethod === 'CASH'
            ? { expectedCash: session.expectedCash + netTotal }
            : { mobileMoneyTotal: session.mobileMoneyTotal + netTotal }
        )
        .where(eq(cashSessions.id, session.id));

      const seen = new Set<string>();
      for (const format of soldFormats) {
        const key = `${format.productId}:${format.packagingVariantId ?? 'none'}`;
        if (seen.has(key)) continue;
        seen.add(key);
        await checkLowStock(txDb, {
          organizationId: actor.organizationId,
          siteId: site.id,
          productId: format.productId,
          packagingVariantId: format.packagingVariantId,
        });
      }

      await recordAudit(
        {
          actor,
          action: 'CARTON_SALE_COMPLETED',
          entityType: 'sale',
          entityId: sale.id,
          summary: `Vente carton ${reference} : ${totalCartons} carton(s), ${totalSoldWeightGrams} g, ${netTotal} FCFA (${parsed.data.paymentMethod}).`,
          siteId: site.id,
        },
        txDb
      );

      return ok({ saleId: sale.id, reference, netTotalFcfa: netTotal, duplicate: false });
    });
  } catch (error) {
    return fail((error as Error).message);
  }
}

const refundSchema = z.object({
  saleId: z.uuid(),
  reason: z.string().trim().min(3, 'Motif du remboursement requis.').max(300),
});

/**
 * Remboursement (propriétaire) : opération inverse tracée.
 * Le stock est restauré sur les lots d'origine, le quota promotionnel est
 * recalculé et la vente initiale n'est jamais supprimée ni réécrite.
 */
export async function refundSale(actor: Actor, input: unknown): Promise<Result<null>> {
  try {
    assertPermission(actor, 'SALE_REFUND');
  } catch (error) {
    return fail((error as Error).message);
  }
  if (actor.role !== 'OWNER') return fail('Seul le propriétaire peut valider un remboursement.');
  const parsed = refundSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Remboursement invalide.');

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;
      const [sale] = await txDb
        .select()
        .from(sales)
        .where(and(eq(sales.id, parsed.data.saleId), eq(sales.organizationId, actor.organizationId)))
        .for('update')
        .limit(1);
      if (!sale) throw new BusinessRuleError('Vente introuvable.');
      if (sale.status !== 'COMPLETED') throw new BusinessRuleError('Cette vente est déjà remboursée.');

      const lines = await txDb.select().from(saleLines).where(eq(saleLines.saleId, sale.id));
      for (const line of lines) {
        const allocations = await txDb
          .select()
          .from(saleAllocations)
          .where(eq(saleAllocations.saleLineId, line.id));

        await restoreToLots(
          txDb,
          allocations.map((allocation) => ({ lotId: allocation.lotId, qty: allocation.qty }))
        );

        // Retour des cartons physiques de cette ligne : ils redeviennent
        // disponibles dans la boutique (poids réel préservé, jamais recalculé).
        const cartonRows = await txDb
          .select({
            inventoryCartonId: saleCartonAllocations.inventoryCartonId,
            netWeightGrams: saleCartonAllocations.netWeightGramsSnapshot,
          })
          .from(saleCartonAllocations)
          .where(eq(saleCartonAllocations.saleLineId, line.id));

        const restoredWeightGrams = cartonRows.reduce((sum, row) => sum + row.netWeightGrams, 0);
        if (cartonRows.length > 0) {
          await returnCartonsToStock(txDb, {
            cartonIds: cartonRows.map((row) => row.inventoryCartonId),
            siteId: sale.siteId,
          });
        }

        // Restauration dans l'unité de STOCK : somme des allocations réelles
        // (la quantité vendue peut être dans l'autre unité de tarification).
        const restoredStockQty = allocations.reduce((sum, allocation) => sum + allocation.qty, 0);
        await applyBalanceDelta(txDb, actor.organizationId, {
          siteId: sale.siteId,
          productId: line.productId,
          packagingVariantId: line.packagingVariantId,
          availableDelta: restoredStockQty,
          availableWeightDelta: restoredWeightGrams,
        });

        // Poids remis dans les lots d'origine (proportionnel aux cartons
        // retournés de chaque lot).
        const weightByLot = new Map<string, number>();
        if (cartonRows.length > 0) {
          const cartonDetails = await txDb
            .select({
              inventoryCartonId: inventoryCartons.id,
              inventoryLotId: inventoryCartons.inventoryLotId,
              netWeightGrams: inventoryCartons.netWeightGrams,
            })
            .from(inventoryCartons)
            .where(inArray(inventoryCartons.id, cartonRows.map((row) => row.inventoryCartonId)));
          for (const carton of cartonDetails) {
            if (!carton.inventoryLotId) continue;
            weightByLot.set(
              carton.inventoryLotId,
              (weightByLot.get(carton.inventoryLotId) ?? 0) + carton.netWeightGrams
            );
          }
        }
        for (const [lotId, grams] of weightByLot) {
          await incrementLotWeight(txDb, lotId, grams);
        }

        const [lineProduct] = await txDb
          .select({ stockUnit: products.stockUnit })
          .from(products)
          .where(eq(products.id, line.productId))
          .limit(1);

        for (const allocation of allocations) {
          await recordMovement(txDb, {
            organizationId: actor.organizationId,
            productId: line.productId,
            packagingVariantId: line.packagingVariantId,
            lotId: allocation.lotId,
            destinationSiteId: sale.siteId,
            qty: allocation.qty,
            unit: line.packagingVariantId ? 'CARTON' : (lineProduct?.stockUnit ?? line.unit),
            type: 'RETURN_ACCEPTED',
            businessRef: sale.reference,
            note: `Retour conforme — ${parsed.data.reason}`,
            createdBy: actor.id,
          });
        }
      }

      await reversePromotionUsages(txDb, sale.id, actor);

      await txDb.insert(refunds).values({
        saleId: sale.id,
        reason: parsed.data.reason,
        amount: sale.netTotal,
        createdBy: actor.id,
      });

      await txDb
        .update(sales)
        .set({ status: 'REFUNDED', refundReason: parsed.data.reason, refundedAt: new Date() })
        .where(eq(sales.id, sale.id));

      // Sortie de caisse uniquement si la session est encore ouverte : une
      // session clôturée n'est jamais réécrite (rectification tracée séparée).
      const [session] = await txDb
        .select()
        .from(cashSessions)
        .where(eq(cashSessions.id, sale.cashSessionId))
        .limit(1);
      if (session && session.status === 'OPEN') {
        await txDb.insert(cashMovements).values({
          sessionId: session.id,
          type: 'REFUND_OUT',
          amount: sale.netTotal,
          reference: sale.reference,
          note: `Remboursement — ${parsed.data.reason}`,
          createdBy: actor.id,
        });
        if (sale.paymentMethod === 'CASH') {
          await txDb
            .update(cashSessions)
            .set({ expectedCash: Math.max(0, session.expectedCash - sale.netTotal) })
            .where(eq(cashSessions.id, session.id));
        } else {
          await txDb
            .update(cashSessions)
            .set({ mobileMoneyTotal: Math.max(0, session.mobileMoneyTotal - sale.netTotal) })
            .where(eq(cashSessions.id, session.id));
        }
      }

      await recordAudit(
        {
          actor,
          action: 'SALE_REFUNDED',
          entityType: 'sale',
          entityId: sale.id,
          summary: `Vente ${sale.reference} remboursée (${sale.netTotal} FCFA) — ${parsed.data.reason}.`,
          siteId: sale.siteId,
        },
        txDb
      );

      return ok(null);
    });
  } catch (error) {
    return fail((error as Error).message);
  }
}
