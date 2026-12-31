import 'server-only';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import {
  supplierInvoiceLines,
  supplierInvoiceReceiptAllocations,
  supplierInvoices,
  supplierPaymentAllocations,
  supplierPayments,
  supplierReceiptLines,
  supplierReceipts,
  suppliers,
} from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission, BusinessRuleError } from '../policies/permissions';
import { recordAudit } from './audit.service';
import { appendAccountEntry } from './supplier-account.service';
import { fail, ok, type Result } from './result';

/**
 * Factures fournisseurs (Phase 6). Saisie en BROUILLON par le propriétaire
 * (référence fournisseur unique par fournisseur, lignes chiffrées, taxe,
 * ventilation optionnelle vers les réceptions VALIDÉES du même
 * fournisseur plafonnée au total déclaré de chaque réception). La
 * VALIDATION écrit l'entrée INVOICE du journal (+total dû) ; l'annulation
 * d'une facture validée non réglée écrit l'écriture inverse. Aucune
 * modification après validation : le journal est la source de vérité.
 */

const invoiceLineSchema = z.object({
  description: z.string().trim().min(1, 'Libellé de ligne requis.').max(300),
  qty: z.number().int().min(1).max(1_000_000).default(1),
  unitPriceFcfa: z.number().int().min(0).max(1_000_000_000_000),
});

const createInvoiceSchema = z.object({
  supplierId: z.uuid('Fournisseur invalide.'),
  reference: z.string().trim().min(1, 'Référence de facture requise.').max(60),
  invoiceDate: z.coerce.date(),
  dueDate: z.coerce.date().optional(),
  taxFcfa: z.number().int().min(0).max(1_000_000_000_000).default(0),
  notes: z.string().trim().max(500).default(''),
  lines: z.array(invoiceLineSchema).min(1, 'Au moins une ligne de facture.').max(200),
  allocations: z
    .array(
      z.object({
        receiptId: z.uuid(),
        amountFcfa: z.number().int().positive('Montant de ventilation positif requis.').max(1_000_000_000_000),
      })
    )
    .max(100)
    .optional()
    .default([]),
});

export async function createSupplierInvoice(
  actor: Actor,
  input: unknown
): Promise<Result<{ invoiceId: string }>> {
  try {
    assertPermission(actor, 'SUPPLIER_INVOICE_MANAGE');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = createInvoiceSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Facture invalide.');
  const data = parsed.data;

  const netFcfa = data.lines.reduce((sum, line) => sum + line.qty * line.unitPriceFcfa, 0);
  const totalFcfa = netFcfa + data.taxFcfa;

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;

      const [supplier] = await txDb
        .select({ id: suppliers.id })
        .from(suppliers)
        .where(and(eq(suppliers.id, data.supplierId), eq(suppliers.organizationId, actor.organizationId)))
        .limit(1);
      if (!supplier) throw new BusinessRuleError('Fournisseur introuvable dans votre organisation.');

      const [sameReference] = await txDb
        .select({ id: supplierInvoices.id })
        .from(supplierInvoices)
        .where(
          and(
            eq(supplierInvoices.organizationId, actor.organizationId),
            eq(supplierInvoices.supplierId, data.supplierId),
            sql`lower(${supplierInvoices.reference}) = lower(${data.reference})`
          )
        )
        .limit(1);
      if (sameReference) {
        throw new BusinessRuleError('Ce fournisseur a déjà émis une facture avec cette référence.');
      }

      // Ventilations : réceptions VALIDÉES du même fournisseur, plafonnées.
      const seenReceipts = new Set<string>();
      let allocationsTotal = 0;
      const allocations: Array<{ receiptId: string; amountFcfa: number }> = [];
      for (const allocation of data.allocations) {
        if (seenReceipts.has(allocation.receiptId)) {
          throw new BusinessRuleError('Une réception est ventilée deux fois sur la même facture.');
        }
        seenReceipts.add(allocation.receiptId);
        allocationsTotal += allocation.amountFcfa;
        if (allocationsTotal > totalFcfa) {
          throw new BusinessRuleError('Le total des ventilations dépasse le total de la facture.');
        }
        const [receipt] = await txDb
          .select({ id: supplierReceipts.id, supplierId: supplierReceipts.supplierId, status: supplierReceipts.status, reference: supplierReceipts.reference })
          .from(supplierReceipts)
          .where(and(eq(supplierReceipts.id, allocation.receiptId), eq(supplierReceipts.organizationId, actor.organizationId)))
          .limit(1);
        if (!receipt) throw new BusinessRuleError('Réception ventilée introuvable.');
        if (receipt.supplierId !== data.supplierId) {
          throw new BusinessRuleError(`La réception ${receipt.reference} concerne un autre fournisseur.`);
        }
        if (receipt.status !== 'VALIDATED') {
          throw new BusinessRuleError(`La réception ${receipt.reference} n’est pas validée : ventilation impossible.`);
        }
        const [receiptTotalRow] = await txDb
          .select({ total: sql<number>`coalesce(sum(${supplierReceiptLines.qtyCartons} * ${supplierReceiptLines.unitCostFcfa}), 0)` })
          .from(supplierReceiptLines)
          .where(eq(supplierReceiptLines.receiptId, receipt.id))
          .limit(1);
        const [alreadyAllocatedRow] = await txDb
          .select({ total: sql<number>`coalesce(sum(${supplierInvoiceReceiptAllocations.amountFcfa}), 0)` })
          .from(supplierInvoiceReceiptAllocations)
          .innerJoin(supplierInvoices, eq(supplierInvoiceReceiptAllocations.invoiceId, supplierInvoices.id))
          .where(
            and(
              eq(supplierInvoiceReceiptAllocations.receiptId, receipt.id),
              sql`${supplierInvoices.status} <> 'CANCELLED'`
            )
          )
          .limit(1);
        const cap = Number(receiptTotalRow?.total ?? 0) - Number(alreadyAllocatedRow?.total ?? 0);
        if (allocation.amountFcfa > cap) {
          throw new BusinessRuleError(
            `La ventilation dépasse le montant non encore facturé de la réception ${receipt.reference} (${cap} FCFA restants).`
          );
        }
        allocations.push(allocation);
      }

      const [inserted] = await txDb
        .insert(supplierInvoices)
        .values({
          organizationId: actor.organizationId,
          supplierId: data.supplierId,
          reference: data.reference,
          invoiceDate: data.invoiceDate,
          dueDate: data.dueDate ?? null,
          status: 'DRAFT',
          netFcfa,
          taxFcfa: data.taxFcfa,
          totalFcfa,
          notes: data.notes,
          createdBy: actor.id,
        })
        .returning({ id: supplierInvoices.id });
      if (!inserted) throw new BusinessRuleError('Création de la facture impossible.');

      for (const line of data.lines) {
        await txDb.insert(supplierInvoiceLines).values({
          invoiceId: inserted.id,
          description: line.description,
          qty: line.qty,
          unitPriceFcfa: line.unitPriceFcfa,
          lineTotalFcfa: line.qty * line.unitPriceFcfa,
        });
      }
      for (const allocation of allocations) {
        await txDb.insert(supplierInvoiceReceiptAllocations).values({
          invoiceId: inserted.id,
          receiptId: allocation.receiptId,
          amountFcfa: allocation.amountFcfa,
        });
      }
      await recordAudit(
        {
          actor,
          action: 'SUPPLIER_INVOICE_CREATED',
          entityType: 'supplier_invoice',
          entityId: inserted.id,
          summary: `Facture ${data.reference} créée en brouillon (total ${totalFcfa} FCFA)`,
          metadata: { supplierId: data.supplierId, totalFcfa, allocationsCount: allocations.length },
        },
        txDb
      );
      return ok({ invoiceId: inserted.id });
    });
  } catch (error) {
    if (error instanceof BusinessRuleError) return fail(error.message);
    return fail('Création de la facture impossible pour le moment.');
  }
}

const invoiceIdSchema = z.object({ invoiceId: z.uuid('Facture invalide.') });

/** Validation propriétaire : BROUILLON → VALIDÉE (+ écriture INVOICE au journal). Idempotent. */
export async function validateSupplierInvoice(
  actor: Actor,
  input: unknown
): Promise<Result<{ invoiceId: string; alreadyValidated: boolean }>> {
  try {
    assertPermission(actor, 'SUPPLIER_INVOICE_MANAGE');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = invoiceIdSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Facture invalide.');

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;
      const [invoice] = await txDb
        .select()
        .from(supplierInvoices)
        .where(and(eq(supplierInvoices.id, parsed.data.invoiceId), eq(supplierInvoices.organizationId, actor.organizationId)))
        .limit(1);
      if (!invoice) throw new BusinessRuleError('Facture introuvable dans votre organisation.');
      if (invoice.status === 'VALIDATED' || invoice.status === 'PAID') {
        return ok({ invoiceId: invoice.id, alreadyValidated: true });
      }
      if (invoice.status === 'CANCELLED') {
        throw new BusinessRuleError('Cette facture est annulée et ne peut pas être validée.');
      }
      await txDb
        .update(supplierInvoices)
        .set({
          status: invoice.totalFcfa === 0 ? 'PAID' : 'VALIDATED',
          validatedBy: actor.id,
          validatedAt: sql`now()`,
          updatedAt: sql`now()`,
        })
        .where(eq(supplierInvoices.id, invoice.id));
      if (invoice.totalFcfa > 0) {
        await appendAccountEntry(txDb, actor, {
          supplierId: invoice.supplierId,
          entryType: 'INVOICE',
          amountFcfa: invoice.totalFcfa,
          label: `Facture ${invoice.reference}`,
          invoiceId: invoice.id,
        });
      }
      await recordAudit(
        {
          actor,
          action: 'SUPPLIER_INVOICE_VALIDATED',
          entityType: 'supplier_invoice',
          entityId: invoice.id,
          summary: `Facture ${invoice.reference} validée (dette ${invoice.totalFcfa} FCFA)`,
          metadata: { totalFcfa: invoice.totalFcfa },
        },
        txDb
      );
      return ok({ invoiceId: invoice.id, alreadyValidated: false });
    });
  } catch (error) {
    if (error instanceof BusinessRuleError) return fail(error.message);
    return fail('Validation impossible pour le moment.');
  }
}

const cancelInvoiceSchema = z.object({
  invoiceId: z.uuid('Facture invalide.'),
  reason: z.string().trim().min(3, 'Un motif d’annulation est requis.').max(400),
});

/**
 * Annulation propriétaire : un brouillon s'annule sans effet ; une facture
 * validée non réglée s'annule avec écriture inverse ADJUSTMENT. Si des
 * paiements ont déjà été ventilés, il faut d'abord les annuler.
 */
export async function cancelSupplierInvoice(
  actor: Actor,
  input: unknown
): Promise<Result<{ invoiceId: string }>> {
  try {
    assertPermission(actor, 'SUPPLIER_INVOICE_MANAGE');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = cancelInvoiceSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Annulation invalide.');

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;
      const [invoice] = await txDb
        .select()
        .from(supplierInvoices)
        .where(and(eq(supplierInvoices.id, parsed.data.invoiceId), eq(supplierInvoices.organizationId, actor.organizationId)))
        .limit(1);
      if (!invoice) throw new BusinessRuleError('Facture introuvable dans votre organisation.');
      if (invoice.status === 'CANCELLED') return ok({ invoiceId: invoice.id });

      const [paidRow] = await txDb
        .select({ total: sql<number>`coalesce(sum(${supplierPaymentAllocations.amountFcfa}), 0)` })
        .from(supplierPaymentAllocations)
        .innerJoin(supplierPayments, eq(supplierPaymentAllocations.paymentId, supplierPayments.id))
        .where(and(eq(supplierPaymentAllocations.invoiceId, invoice.id), eq(supplierPayments.status, 'RECORDED')))
        .limit(1);
      if (Number(paidRow?.total ?? 0) > 0) {
        throw new BusinessRuleError('Cette facture a déjà des paiements : annulez-les d’abord.');
      }

      await txDb
        .update(supplierInvoices)
        .set({
          status: 'CANCELLED',
          cancelledBy: actor.id,
          cancelledAt: sql`now()`,
          cancelReason: parsed.data.reason,
          updatedAt: sql`now()`,
        })
        .where(eq(supplierInvoices.id, invoice.id));
      if ((invoice.status === 'VALIDATED' || invoice.status === 'PAID') && invoice.totalFcfa > 0) {
        await appendAccountEntry(txDb, actor, {
          supplierId: invoice.supplierId,
          entryType: 'ADJUSTMENT',
          amountFcfa: -invoice.totalFcfa,
          label: `Annulation facture ${invoice.reference} : ${parsed.data.reason}`,
          invoiceId: invoice.id,
        });
      }
      await recordAudit(
        {
          actor,
          action: 'SUPPLIER_INVOICE_CANCELLED',
          entityType: 'supplier_invoice',
          entityId: invoice.id,
          summary: `Facture ${invoice.reference} annulée : ${parsed.data.reason}`,
          metadata: { reason: parsed.data.reason },
        },
        txDb
      );
      return ok({ invoiceId: invoice.id });
    });
  } catch (error) {
    if (error instanceof BusinessRuleError) return fail(error.message);
    return fail('Annulation impossible pour le moment.');
  }
}
