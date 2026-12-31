import 'server-only';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import {
  supplierArrivalLines,
  supplierArrivals,
  products,
  sites,
  stockAnomalies,
  suppliers,
} from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission, BusinessRuleError } from '../policies/permissions';
import { recordAudit } from './audit.service';
import { findVariantForOrg } from './carton-catalog.service';
import { notify } from './notification.service';
import { fail, ok, type Result } from './result';
import { applyBalanceDelta, createLot, nextReference, recordMovement } from './stock.service';

const receiptSchema = z.object({
  supplierName: z.string().trim().min(2, 'Fournisseur requis.').max(120),
  origin: z.string().trim().min(2, 'Provenance requise.').max(120),
  packagingVariantId: z.uuid('Format de carton requis.'),
  cartonsReceived: z.number().int().min(1, 'Nombre de cartons reçus requis.').max(10_000),
  cartonsCounted: z.number().int().min(1, 'Nombre de cartons comptés requis.').max(10_000),
  unitCostFcfa: z.number().int().min(0).max(5_000_000),
  expiryDate: z.string().nullable().optional(),
  notes: z.string().trim().max(400).default(''),
});

/**
 * Enregistrement d'un arrivage fournisseur (modèle carton-first).
 *
 * L'arrivage désigne un format de carton précis : le lot créé est compté en
 * cartons entiers dans l'unité CARTON, comme les réceptions fournisseurs.
 * Seuls les cartons physiquement comptés entrent en stock ; la quantité
 * déclarée (`cartonsReceived`) est conservée à titre de contrôle théorique —
 * un écart crée une anomalie soumise au propriétaire, jamais de marchandise
 * fictive. Le coût est exprimé par carton. Contrairement aux réceptions
 * fournisseurs (validation préalable), l'arrivage fournisseur crée le stock
 * immédiatement, l'écart éventuel étant soumis au propriétaire.
 */
export async function recordSupplierArrival(actor: Actor, input: unknown): Promise<Result<{ receiptId: string }>> {
  try {
    assertPermission(actor, 'SUPPLIER_ARRIVAL_CREATE');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = receiptSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Arrivage invalide.');

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;

      const [central] = await txDb
        .select()
        .from(sites)
        .where(
          and(
            eq(sites.organizationId, actor.organizationId),
            eq(sites.type, 'CENTRAL_WAREHOUSE'),
            eq(sites.isActive, true)
          )
        )
        .limit(1);
      if (!central) throw new BusinessRuleError('Entrepôt central introuvable.');
      if (actor.role === 'CENTRAL_MANAGER' && actor.siteId !== central.id) {
        throw new BusinessRuleError('Seul le responsable de l’entrepôt central enregistre les arrivages.');
      }

      const variant = await findVariantForOrg(txDb, actor, parsed.data.packagingVariantId);
      if (!variant) throw new BusinessRuleError('Format de carton introuvable dans votre organisation.');
      if (!variant.isActive) {
        throw new BusinessRuleError(`Le format ${variant.label} (${variant.sku}) est désactivé : arrivage impossible.`);
      }

      const [product] = await txDb
        .select()
        .from(products)
        .where(and(eq(products.id, variant.productId), eq(products.organizationId, actor.organizationId)))
        .limit(1);
      if (!product) throw new BusinessRuleError('Produit introuvable.');
      if (!product.isActive) throw new BusinessRuleError('Produit désactivé : aucun arrivage possible.');

      const theoreticalQty = parsed.data.cartonsReceived;
      const discrepancyQty = parsed.data.cartonsCounted - theoreticalQty;

      // Fournisseur : référencé par nom (traçabilité), sans donnée inventée.
      let supplierId: string | null = null;
      const [existingSupplier] = await txDb
        .select({ id: suppliers.id })
        .from(suppliers)
        .where(
          and(
            eq(suppliers.organizationId, actor.organizationId),
            eq(suppliers.name, parsed.data.supplierName)
          )
        )
        .limit(1);
      if (existingSupplier) {
        supplierId = existingSupplier.id;
      } else {
        const [created] = await txDb
          .insert(suppliers)
          .values({
            organizationId: actor.organizationId,
            name: parsed.data.supplierName,
            origin: parsed.data.origin,
          })
          .returning({ id: suppliers.id });
        supplierId = created?.id ?? null;
      }

      const reference = await nextReference(txDb, {
        table: 'supplier_arrivals',
        prefix: 'ARR',
        organizationId: actor.organizationId,
      });
      const receivedAt = new Date();
      const expiryDate = parsed.data.expiryDate ? new Date(parsed.data.expiryDate) : null;

      const [receipt] = await txDb
        .insert(supplierArrivals)
        .values({
          organizationId: actor.organizationId,
          reference,
          supplierId,
          supplierName: parsed.data.supplierName,
          origin: parsed.data.origin,
          siteId: central.id,
          receivedAt,
          notes: parsed.data.notes,
          createdBy: actor.id,
        })
        .returning({ id: supplierArrivals.id });
      if (!receipt) throw new BusinessRuleError('Enregistrement de l’arrivage impossible.');

      const lot = await createLot(txDb, {
        organizationId: actor.organizationId,
        lotCode: `${reference}-L1`,
        productId: product.id,
        siteId: central.id,
        receiptId: receipt.id,
        packagingVariantId: variant.id,
        receivedQty: parsed.data.cartonsCounted,
        unit: 'CARTON',
        unitCost: parsed.data.unitCostFcfa,
        expiryDate,
        receivedAt,
      });

      await txDb.insert(supplierArrivalLines).values({
        receiptId: receipt.id,
        productId: product.id,
        unit: 'CARTON',
        cartonsReceived: parsed.data.cartonsReceived,
        packagingVariantId: variant.id,
        packagingVersionId: null,
        piecesPerCartonSnapshot: 0,
        theoreticalQty,
        actualQty: parsed.data.cartonsCounted,
        discrepancyQty,
        measuredWeightGrams: null,
        unitCost: parsed.data.unitCostFcfa,
        lotId: lot.id,
        expiryDate,
      });

      await applyBalanceDelta(txDb, actor.organizationId, {
        siteId: central.id,
        productId: product.id,
        packagingVariantId: variant.id,
        availableDelta: parsed.data.cartonsCounted,
        touchReceipt: true,
      });

      await recordMovement(txDb, {
        organizationId: actor.organizationId,
        productId: product.id,
        packagingVariantId: variant.id,
        lotId: lot.id,
        destinationSiteId: central.id,
        qty: parsed.data.cartonsCounted,
        unit: 'CARTON',
        type: 'SUPPLIER_ARRIVAL',
        businessRef: reference,
        note: `Arrivage fournisseur ${parsed.data.cartonsReceived} carton(s) déclarés — ${parsed.data.cartonsCounted} comptés (écart ${discrepancyQty}).`,
        createdBy: actor.id,
      });

      // Un écart de réception est conservé dans l'historique et soumis au propriétaire.
      if (discrepancyQty !== 0) {
        await txDb.insert(stockAnomalies).values({
          organizationId: actor.organizationId,
          siteId: central.id,
          productId: product.id,
          packagingVariantId: variant.id,
          sourceType: 'SUPPLIER_ARRIVAL',
          sourceRef: reference,
          unit: 'CARTON',
          theoreticalQty,
          observedQty: parsed.data.cartonsCounted,
          discrepancyQty,
          explanation: '',
          status: 'PENDING_OWNER',
          createdBy: actor.id,
        });
        await notify(
          {
            organizationId: actor.organizationId,
            type: 'STOCK_ANOMALY',
            title: 'Écart de réception fournisseur',
            description: `${product.name} (${variant.sku}) : ${parsed.data.cartonsCounted} carton(s) comptés pour ${theoreticalQty} déclarés (écart ${discrepancyQty}).`,
            targetRoles: ['OWNER', 'CENTRAL_MANAGER'],
            targetSiteId: central.id,
            businessRef: reference,
          },
          txDb
        );
      }

      await recordAudit(
        {
          actor,
          action: 'SUPPLIER_ARRIVAL_RECORDED',
          entityType: 'supplier_arrival',
          entityId: receipt.id,
          summary: `Arrivage ${reference} : ${parsed.data.cartonsCounted} carton(s) de ${product.name} (${variant.sku}) réceptionnés.`,
          siteId: central.id,
        },
        txDb
      );

      return ok({ receiptId: receipt.id });
    });
  } catch (error) {
    return fail((error as Error).message);
  }
}
