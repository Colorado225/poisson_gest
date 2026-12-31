import 'server-only';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import { supplierAccountEntries, suppliers } from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission, BusinessRuleError } from '../policies/permissions';
import { recordAudit } from './audit.service';
import { fail, ok, type Result } from './result';

/**
 * Journal de compte fournisseur (Phase 6) : écritures append-only à
 * montants signés — validation de facture (+total dû), paiement
 * (−montant réglé), ajustement libre (±). Le solde dû au fournisseur est
 * la somme de ses écritures ; rien ne se modifie jamais ici (trigger
 * d'immutabilité), les corrections sont des écritures inverses tracées.
 * Accès OWNER uniquement (informations financières sensibles).
 */

export type AccountEntryInput = {
  supplierId: string;
  entryType: 'INVOICE' | 'PAYMENT' | 'ADJUSTMENT';
  amountFcfa: number;
  label: string;
  invoiceId?: string | null;
  paymentId?: string | null;
  receiptId?: string | null;
};

/** Écrit une ligne de journal dans la transaction appelante. */
export async function appendAccountEntry(
  txDb: Database,
  actor: Actor,
  entry: AccountEntryInput
): Promise<string> {
  if (!Number.isInteger(entry.amountFcfa) || entry.amountFcfa === 0) {
    throw new BusinessRuleError('Montant d’écriture de journal invalide.');
  }
  const [inserted] = await txDb.insert(supplierAccountEntries).values({
    organizationId: actor.organizationId,
    supplierId: entry.supplierId,
    entryType: entry.entryType,
    amountFcfa: entry.amountFcfa,
    label: entry.label,
    invoiceId: entry.invoiceId ?? null,
    paymentId: entry.paymentId ?? null,
    receiptId: entry.receiptId ?? null,
    createdBy: actor.id,
  }).returning({ id: supplierAccountEntries.id });
  if (!inserted) throw new BusinessRuleError('Écriture de journal impossible.');
  return inserted.id;
}

/** Solde dû au fournisseur (positif = nous lui devons), en FCFA entiers. */
export async function getSupplierBalance(
  db: Database,
  organizationId: string,
  supplierId: string
): Promise<number> {
  const [row] = await db
    .select({ balance: sql<number>`coalesce(sum(${supplierAccountEntries.amountFcfa}), 0)` })
    .from(supplierAccountEntries)
    .where(
      and(
        eq(supplierAccountEntries.organizationId, organizationId),
        eq(supplierAccountEntries.supplierId, supplierId)
      )
    )
    .limit(1);
  return Number(row?.balance ?? 0);
}

const adjustmentSchema = z.object({
  supplierId: z.uuid('Fournisseur invalide.'),
  amountFcfa: z
    .number()
    .int('Montant entier requis.')
    .refine((v) => v !== 0, 'Le montant ne peut pas être zéro.')
    .refine((v) => Math.abs(v) <= 1_000_000_000_000, 'Montant irréaliste.'),
  reason: z.string().trim().min(3, 'Un motif est requis.').max(400),
});

/** Ajustement manuel du compte fournisseur (propriétaire seul, motif requis). */
export async function recordSupplierAdjustment(
  actor: Actor,
  input: unknown
): Promise<Result<{ entryId: string }>> {
  try {
    assertPermission(actor, 'SUPPLIER_ACCOUNT_ADJUST');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = adjustmentSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Ajustement invalide.');

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;
      const [supplier] = await txDb
        .select({ id: suppliers.id })
        .from(suppliers)
        .where(and(eq(suppliers.id, parsed.data.supplierId), eq(suppliers.organizationId, actor.organizationId)))
        .limit(1);
      if (!supplier) throw new BusinessRuleError('Fournisseur introuvable dans votre organisation.');
      const entryId = await appendAccountEntry(txDb, actor, {
        supplierId: parsed.data.supplierId,
        entryType: 'ADJUSTMENT',
        amountFcfa: parsed.data.amountFcfa,
        label: `Ajustement : ${parsed.data.reason}`,
      });
      await recordAudit(
        {
          actor,
          action: 'SUPPLIER_ACCOUNT_ADJUSTED',
          entityType: 'supplier',
          entityId: parsed.data.supplierId,
          summary: `Ajustement de compte fournisseur ${parsed.data.amountFcfa} FCFA : ${parsed.data.reason}`,
          metadata: { amountFcfa: parsed.data.amountFcfa, reason: parsed.data.reason },
        },
        txDb
      );
      return ok({ entryId });
    });
  } catch (error) {
    if (error instanceof BusinessRuleError) return fail(error.message);
    return fail('Ajustement impossible pour le moment.');
  }
}
