import 'server-only';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import {
  supplierInvoices,
  supplierPaymentAllocations,
  supplierPayments,
  suppliers,
} from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission, BusinessRuleError } from '../policies/permissions';
import { recordAudit } from './audit.service';
import { appendAccountEntry } from './supplier-account.service';
import { fail, ok, type Result } from './result';

/**
 * Paiements fournisseurs (Phase 6) : sorties réglées par le propriétaire,
 * ventilées sur les factures VALIDÉES du même fournisseur sans jamais
 * dépasser ni le montant du paiement ni le reste dû de chaque facture.
 * L'enregistrement écrit l'entrée PAYMENT du journal (−montant) ; une
 * facture entièrement couverte passe PAID. L'annulation (motif requis)
 * écrit l'écriture inverse ADJUSTMENT et rouvre les factures concernées.
 * La ventilation peut être partielle : le solde non ventilé est une
 * avance, toujours comptabilisée au journal pour son montant intégral.
 */

export const METHOD_LABELS: Record<string, string> = {
  CASH: 'Espèces',
  BANK_TRANSFER: 'Virement',
  MOBILE_MONEY: 'Mobile Money',
  CHEQUE: 'Chèque',
  OTHER: 'Autre',
};

/** Montant réglé (paiements RECORDED uniquement) ventilé sur une facture. */
export async function paidAmountForInvoice(db: Database, invoiceId: string): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`coalesce(sum(${supplierPaymentAllocations.amountFcfa}), 0)` })
    .from(supplierPaymentAllocations)
    .innerJoin(supplierPayments, eq(supplierPaymentAllocations.paymentId, supplierPayments.id))
    .where(and(eq(supplierPaymentAllocations.invoiceId, invoiceId), eq(supplierPayments.status, 'RECORDED')))
    .limit(1);
  return Number(row?.total ?? 0);
}

/** Recalcule VALIDATED/PAID d'une facture selon sa couverture de paiement. */
async function refreshInvoicePaymentStatus(txDb: Database, invoiceId: string): Promise<void> {
  const [invoice] = await txDb
    .select({ status: supplierInvoices.status, totalFcfa: supplierInvoices.totalFcfa })
    .from(supplierInvoices)
    .where(eq(supplierInvoices.id, invoiceId))
    .limit(1);
  if (!invoice || invoice.status === 'DRAFT' || invoice.status === 'CANCELLED') return;
  const paid = await paidAmountForInvoice(txDb, invoiceId);
  const nextStatus = invoice.totalFcfa > 0 && paid >= invoice.totalFcfa ? 'PAID' : 'VALIDATED';
  if (nextStatus !== invoice.status) {
    await txDb
      .update(supplierInvoices)
      .set({ status: nextStatus, updatedAt: sql`now()` })
      .where(eq(supplierInvoices.id, invoiceId));
  }
}

const recordPaymentSchema = z.object({
  supplierId: z.uuid('Fournisseur invalide.'),
  amountFcfa: z.number().int().positive('Montant positif requis.').max(1_000_000_000_000),
  method: z.enum(['CASH', 'BANK_TRANSFER', 'MOBILE_MONEY', 'CHEQUE', 'OTHER']),
  paidAt: z.coerce.date().optional(),
  reference: z.string().trim().max(80).default(''),
  notes: z.string().trim().max(500).default(''),
  allocations: z
    .array(
      z.object({
        invoiceId: z.uuid(),
        amountFcfa: z.number().int().positive('Montant ventilé positif requis.').max(1_000_000_000_000),
      })
    )
    .max(100)
    .optional()
    .default([]),
});

export async function recordSupplierPayment(
  actor: Actor,
  input: unknown
): Promise<Result<{ paymentId: string }>> {
  try {
    assertPermission(actor, 'SUPPLIER_PAYMENT_MANAGE');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = recordPaymentSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Paiement invalide.');
  const data = parsed.data;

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

      const seenInvoices = new Set<string>();
      let allocationsTotal = 0;
      for (const allocation of data.allocations) {
        if (seenInvoices.has(allocation.invoiceId)) {
          throw new BusinessRuleError('Une facture est ventilée deux fois sur le même paiement.');
        }
        seenInvoices.add(allocation.invoiceId);
        allocationsTotal += allocation.amountFcfa;
        if (allocationsTotal > data.amountFcfa) {
          throw new BusinessRuleError('Le total des ventilations dépasse le montant du paiement.');
        }
        const [invoice] = await txDb
          .select()
          .from(supplierInvoices)
          .where(and(eq(supplierInvoices.id, allocation.invoiceId), eq(supplierInvoices.organizationId, actor.organizationId)))
          .limit(1);
        if (!invoice) throw new BusinessRuleError('Facture ventilée introuvable.');
        if (invoice.supplierId !== data.supplierId) {
          throw new BusinessRuleError(`La facture ${invoice.reference} concerne un autre fournisseur.`);
        }
        if (invoice.status !== 'VALIDATED') {
          throw new BusinessRuleError(
            invoice.status === 'PAID'
              ? `La facture ${invoice.reference} est déjà entièrement réglée.`
              : `La facture ${invoice.reference} n’est pas validée : ventilation impossible.`
          );
        }
        const paidSoFar = await paidAmountForInvoice(txDb, invoice.id);
        const outstanding = invoice.totalFcfa - paidSoFar;
        if (allocation.amountFcfa > outstanding) {
          throw new BusinessRuleError(
            `La ventilation dépasse le reste dû de la facture ${invoice.reference} (${outstanding} FCFA).`
          );
        }
      }

      const methodLabel = METHOD_LABELS[data.method] ?? data.method;
      const [inserted] = await txDb
        .insert(supplierPayments)
        .values({
          organizationId: actor.organizationId,
          supplierId: data.supplierId,
          amountFcfa: data.amountFcfa,
          method: data.method,
          paidAt: data.paidAt ?? new Date(),
          reference: data.reference,
          notes: data.notes,
          status: 'RECORDED',
          createdBy: actor.id,
        })
        .returning({ id: supplierPayments.id });
      if (!inserted) throw new BusinessRuleError('Enregistrement du paiement impossible.');

      for (const allocation of data.allocations) {
        await txDb.insert(supplierPaymentAllocations).values({
          paymentId: inserted.id,
          invoiceId: allocation.invoiceId,
          amountFcfa: allocation.amountFcfa,
        });
      }
      await appendAccountEntry(txDb, actor, {
        supplierId: data.supplierId,
        entryType: 'PAYMENT',
        amountFcfa: -data.amountFcfa,
        label: `Paiement ${methodLabel}${data.reference ? ` réf. ${data.reference}` : ''}`,
        paymentId: inserted.id,
      });
      for (const allocation of data.allocations) {
        await refreshInvoicePaymentStatus(txDb, allocation.invoiceId);
      }
      await recordAudit(
        {
          actor,
          action: 'SUPPLIER_PAYMENT_RECORDED',
          entityType: 'supplier_payment',
          entityId: inserted.id,
          summary: `Paiement fournisseur ${data.amountFcfa} FCFA (${methodLabel})`,
          metadata: { supplierId: data.supplierId, amountFcfa: data.amountFcfa, method: data.method },
        },
        txDb
      );
      return ok({ paymentId: inserted.id });
    });
  } catch (error) {
    if (error instanceof BusinessRuleError) return fail(error.message);
    return fail('Enregistrement du paiement impossible pour le moment.');
  }
}

const cancelPaymentSchema = z.object({
  paymentId: z.uuid('Paiement invalide.'),
  reason: z.string().trim().min(3, 'Un motif d’annulation est requis.').max(400),
});

/** Annulation propriétaire : écriture inverse au journal, factures rouvertes. Idempotent. */
export async function cancelSupplierPayment(
  actor: Actor,
  input: unknown
): Promise<Result<{ paymentId: string }>> {
  try {
    assertPermission(actor, 'SUPPLIER_PAYMENT_MANAGE');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = cancelPaymentSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Annulation invalide.');

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;
      const [payment] = await txDb
        .select()
        .from(supplierPayments)
        .where(and(eq(supplierPayments.id, parsed.data.paymentId), eq(supplierPayments.organizationId, actor.organizationId)))
        .limit(1);
      if (!payment) throw new BusinessRuleError('Paiement introuvable dans votre organisation.');
      if (payment.status === 'CANCELLED') return ok({ paymentId: payment.id });

      const allocations = await txDb
        .select({ invoiceId: supplierPaymentAllocations.invoiceId })
        .from(supplierPaymentAllocations)
        .where(eq(supplierPaymentAllocations.paymentId, payment.id));

      await txDb
        .update(supplierPayments)
        .set({
          status: 'CANCELLED',
          cancelledBy: actor.id,
          cancelledAt: sql`now()`,
          cancelReason: parsed.data.reason,
        })
        .where(eq(supplierPayments.id, payment.id));
      await appendAccountEntry(txDb, actor, {
        supplierId: payment.supplierId,
        entryType: 'ADJUSTMENT',
        amountFcfa: payment.amountFcfa,
        label: `Annulation paiement : ${parsed.data.reason}`,
        paymentId: payment.id,
      });
      for (const allocation of allocations) {
        await refreshInvoicePaymentStatus(txDb, allocation.invoiceId);
      }
      await recordAudit(
        {
          actor,
          action: 'SUPPLIER_PAYMENT_CANCELLED',
          entityType: 'supplier_payment',
          entityId: payment.id,
          summary: `Paiement fournisseur annulé : ${parsed.data.reason}`,
          metadata: { reason: parsed.data.reason, amountFcfa: payment.amountFcfa },
        },
        txDb
      );
      return ok({ paymentId: payment.id });
    });
  } catch (error) {
    if (error instanceof BusinessRuleError) return fail(error.message);
    return fail('Annulation impossible pour le moment.');
  }
}
