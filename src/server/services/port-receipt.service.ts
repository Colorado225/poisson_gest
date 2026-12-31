import 'server-only';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import {
  portReceiptLines,
  portReceipts,
  products,
  sites,
  stockAnomalies,
  suppliers,
} from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission, BusinessRuleError } from '../policies/permissions';
import { recordAudit } from './audit.service';
import { getApplicablePackaging } from './pricing.service';
import { notify } from './notification.service';
import { fail, ok, type Result } from './result';
import { applyBalanceDelta, createLot, nextReference, recordMovement } from './stock.service';

const receiptSchema = z.object({
  supplierName: z.string().trim().min(2, 'Fournisseur requis.').max(120),
  origin: z.string().trim().min(2, 'Provenance requise.').max(120),
  productId: z.uuid('Produit requis.'),
  cartonsReceived: z.number().int().min(1, 'Nombre de cartons requis.').max(10_000),
  actualQty: z.number().int().min(1, 'Quantité physique reçue requise.').max(50_000_000),
  theoreticalQtyOverride: z.number().int().min(1).max(50_000_000).optional(),
  unitCostFcfa: z.number().int().min(0).max(5_000_000),
  expiryDate: z.string().nullable().optional(),
  notes: z.string().trim().max(400).default(''),
});

const UNIT_LABEL: Record<'PIECE' | 'KG' | 'CARTON', string> = {
  PIECE: 'pièces',
  KG: 'grammes',
  CARTON: 'cartons',
};

/**
 * Enregistrement d'un arrivage au port.
 *
 * Seule la quantité PHYSIQUE constatée entre en stock. La quantité théorique
 * (cartons × pièces au conditionnement en vigueur) est conservée à titre de
 * contrôle : un écart ne crée jamais de marchandise fictive.
 */
export async function recordPortReceipt(actor: Actor, input: unknown): Promise<Result<{ receiptId: string }>> {
  try {
    assertPermission(actor, 'PORT_RECEIPT_CREATE');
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

      const [product] = await txDb
        .select()
        .from(products)
        .where(and(eq(products.id, parsed.data.productId), eq(products.organizationId, actor.organizationId)))
        .limit(1);
      if (!product) throw new BusinessRuleError('Produit introuvable.');
      if (!product.isActive) throw new BusinessRuleError('Produit désactivé : aucun arrivage possible.');

      const packaging = await getApplicablePackaging(txDb, product.id);
      const theoreticalQty =
        parsed.data.theoreticalQtyOverride ??
        (product.stockUnit === 'PIECE' ? parsed.data.cartonsReceived * packaging.piecesPerCarton : parsed.data.actualQty);
      const discrepancyQty = parsed.data.actualQty - theoreticalQty;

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
        table: 'port_receipts',
        prefix: 'ARR',
        organizationId: actor.organizationId,
      });
      const receivedAt = new Date();

      const [receipt] = await txDb
        .insert(portReceipts)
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
        .returning({ id: portReceipts.id });
      if (!receipt) throw new BusinessRuleError('Enregistrement de l’arrivage impossible.');

      const lot = await createLot(txDb, {
        organizationId: actor.organizationId,
        lotCode: `${reference}-L1`,
        productId: product.id,
        siteId: central.id,
        receiptId: receipt.id,
        receivedQty: parsed.data.actualQty,
        unit: product.stockUnit,
        unitCost: parsed.data.unitCostFcfa,
        expiryDate: parsed.data.expiryDate ? new Date(parsed.data.expiryDate) : null,
        receivedAt,
      });

      await txDb.insert(portReceiptLines).values({
        receiptId: receipt.id,
        productId: product.id,
        unit: product.stockUnit,
        cartonsReceived: parsed.data.cartonsReceived,
        packagingVersionId: packaging.packagingVersionId,
        piecesPerCartonSnapshot: packaging.piecesPerCarton,
        theoreticalQty,
        actualQty: parsed.data.actualQty,
        discrepancyQty,
        measuredWeightGrams: product.stockUnit === 'KG' ? parsed.data.actualQty : null,
        unitCost: parsed.data.unitCostFcfa,
        lotId: lot.id,
        expiryDate: parsed.data.expiryDate ? new Date(parsed.data.expiryDate) : null,
      });

      await applyBalanceDelta(txDb, actor.organizationId, {
        siteId: central.id,
        productId: product.id,
        availableDelta: parsed.data.actualQty,
        touchReceipt: true,
      });

      await recordMovement(txDb, {
        organizationId: actor.organizationId,
        productId: product.id,
        lotId: lot.id,
        destinationSiteId: central.id,
        qty: parsed.data.actualQty,
        unit: product.stockUnit,
        type: 'PORT_RECEIPT',
        businessRef: reference,
        note: `Arrivage ${parsed.data.cartonsReceived} carton(s) — ${parsed.data.actualQty} ${UNIT_LABEL[product.stockUnit]} constatés (écart ${discrepancyQty}).`,
        createdBy: actor.id,
      });

      // Un écart de réception est conservé dans l'historique et soumis au propriétaire.
      if (discrepancyQty !== 0) {
        await txDb.insert(stockAnomalies).values({
          organizationId: actor.organizationId,
          siteId: central.id,
          productId: product.id,
          sourceType: 'PORT_RECEIPT',
          sourceRef: reference,
          unit: product.stockUnit,
          theoreticalQty,
          observedQty: parsed.data.actualQty,
          discrepancyQty,
          explanation: '',
          status: 'PENDING_OWNER',
          createdBy: actor.id,
        });
        await notify(
          {
            organizationId: actor.organizationId,
            type: 'STOCK_ANOMALY',
            title: 'Écart de réception au port',
            description: `${product.name} : ${parsed.data.actualQty} constaté(s) pour ${theoreticalQty} attendu(s) (${discrepancyQty}).`,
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
          action: 'PORT_RECEIPT_RECORDED',
          entityType: 'port_receipt',
          entityId: receipt.id,
          summary: `Arrivage ${reference} : ${parsed.data.actualQty} ${UNIT_LABEL[product.stockUnit]} de ${product.name} réceptionnés.`,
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
