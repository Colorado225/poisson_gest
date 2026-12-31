import 'server-only';
import { createHash } from 'node:crypto';
import { and, asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import {
  idempotencyKeys,
  sites,
  supplierReceiptEvents,
  supplierReceiptLines,
  supplierReceipts,
  suppliers,
} from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission, BusinessRuleError } from '../policies/permissions';
import { recordAudit } from './audit.service';
import { findVariantForOrg } from './carton-catalog.service';
import { notify } from './notification.service';
import { fail, ok, type Result } from './result';
import { applyBalanceDelta, createLot, recordMovement } from './stock.service';

/**
 * Fournisseurs externes et réceptions multilignes (Phase 4).
 *
 * Un fournisseur est une fiche déclarative de l'organisation — aucun compte
 * utilisateur, aucun accès applicatif. Une réception est enregistrée par le
 * responsable central (ou le propriétaire) avec les quantités en cartons
 * entiers par format et le coût d'achat déclaré par carton ; elle reste
 * `PENDING_OWNER_VALIDATION` sans aucun effet de stock. La VALIDATION par le
 * propriétaire seul crée atomiquement, pour chaque ligne, le lot traçable,
 * le crédit du solde du format et le mouvement `SUPPLIER_RECEIPT`. Un refus
 * ne crée rien. Les documents/bordereaux seront rattachés en Phase 5.
 */

const supplierCreateSchema = z.object({
  name: z.string().trim().min(2, 'Nom du fournisseur requis.').max(120),
  code: z
    .string()
    .trim()
    .max(32)
    .transform((value) => (value ? value.toUpperCase() : ''))
    .optional(),
  origin: z.string().trim().max(120).default(''),
  contact: z.string().trim().max(120).default(''),
  phone: z.string().trim().max(40).default(''),
  email: z.string().trim().email('Adresse e-mail invalide.').or(z.literal('')).default(''),
  address: z.string().trim().max(300).default(''),
  taxId: z.string().trim().max(60).default(''),
  tradeRegister: z.string().trim().max(60).default(''),
  paymentTerms: z.string().trim().max(300).default(''),
  notes: z.string().trim().max(500).default(''),
});

export async function createSupplier(actor: Actor, input: unknown): Promise<Result<{ supplierId: string }>> {
  try {
    assertPermission(actor, 'SUPPLIER_MANAGE');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = supplierCreateSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Fournisseur invalide.');
  const data = parsed.data;

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;

      const [sameName] = await txDb
        .select({ id: suppliers.id })
        .from(suppliers)
        .where(and(eq(suppliers.organizationId, actor.organizationId), sql`lower(${suppliers.name}) = lower(${data.name})`))
        .limit(1);
      if (sameName) throw new BusinessRuleError('Un fournisseur porte déjà ce nom dans votre organisation.');

      if (data.code) {
        const [sameCode] = await txDb
          .select({ id: suppliers.id })
          .from(suppliers)
          .where(and(eq(suppliers.organizationId, actor.organizationId), sql`lower(${suppliers.code}) = lower(${data.code})`))
          .limit(1);
        if (sameCode) throw new BusinessRuleError('Ce code fournisseur est déjà utilisé dans votre organisation.');
      }

      const [created] = await txDb
        .insert(suppliers)
        .values({
          organizationId: actor.organizationId,
          name: data.name,
          code: data.code || null,
          origin: data.origin,
          contact: data.contact,
          phone: data.phone,
          email: data.email,
          address: data.address,
          taxId: data.taxId,
          tradeRegister: data.tradeRegister,
          paymentTerms: data.paymentTerms,
          notes: data.notes,
        })
        .returning({ id: suppliers.id });
      if (!created) throw new BusinessRuleError('Création du fournisseur impossible.');

      await recordAudit(
        {
          actor,
          action: 'SUPPLIER_CREATED',
          entityType: 'supplier',
          entityId: created.id,
          summary: `Fournisseur ${data.name}${data.code ? ` (${data.code})` : ''} créé.`,
        },
        txDb
      );

      return ok({ supplierId: created.id });
    });
  } catch (error) {
    return fail((error as Error).message);
  }
}

const receiptCreateSchema = z.object({
  supplierId: z.uuid('Fournisseur requis.'),
  siteId: z.uuid('Entrepôt requis.'),
  receivedAt: z.string().datetime({ message: 'Date de réception invalide.' }).optional(),
  notes: z.string().trim().max(500).default(''),
  idempotencyKey: z.string().trim().min(8, "Clé d'idempotence requise (8 caractères minimum).").max(120),
  lines: z
    .array(
      z.object({
        packagingVariantId: z.uuid('Format de carton requis.'),
        qtyCartons: z
          .number()
          .int('La quantité doit être un nombre entier de cartons.')
          .min(1, 'Quantité strictement positive requise.')
          .max(50_000_000),
        unitCostFcfa: z
          .number()
          .int("Le coût d'achat doit être un montant entier en FCFA.")
          .min(0, "Le coût d'achat ne peut pas être négatif.")
          .max(50_000_000),
        expiryDate: z.string().datetime({ message: 'Date de péremption invalide.' }).optional(),
      })
    )
    .min(1, 'Au moins une ligne est requise.')
    .max(100, 'Réception limitée à 100 lignes.'),
});

export type RecordSupplierReceiptResult = {
  receiptId: string;
  reference: string;
  status: 'PENDING_OWNER_VALIDATION' | 'VALIDATED' | 'REJECTED';
  duplicate: boolean;
};

/** Référence REC via la séquence PostgreSQL dédiée (atomique, cf. audit R4). */
async function nextReceiptReference(tx: Database): Promise<string> {
  const result = await tx.execute<{ n: number }>(sql`select nextval('supplier_receipt_seq')::int as n`);
  const rows = (result as unknown as { rows?: { n: number }[] }).rows ?? [];
  const sequence = rows[0]?.n ?? 0;
  if (!sequence) throw new BusinessRuleError('Génération de la référence de réception impossible.');
  return `REC-${new Date().getFullYear()}-${String(sequence).padStart(6, '0')}`;
}

export async function recordSupplierReceipt(actor: Actor, input: unknown): Promise<Result<RecordSupplierReceiptResult>> {
  const parsed = receiptCreateSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Réception invalide.');
  const data = parsed.data;

  try {
    assertPermission(actor, 'SUPPLIER_RECEIPT_CREATE', data.siteId);
  } catch (error) {
    return fail((error as Error).message);
  }

  const requestHash = createHash('sha256')
    .update(
      JSON.stringify({
        supplierId: data.supplierId,
        siteId: data.siteId,
        receivedAt: data.receivedAt ?? null,
        lines: data.lines,
      })
    )
    .digest('hex');

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;

      const [existingKey] = await txDb
        .select()
        .from(idempotencyKeys)
        .where(
          and(
            eq(idempotencyKeys.organizationId, actor.organizationId),
            eq(idempotencyKeys.scope, 'SUPPLIER_RECEIPT_CREATE'),
            eq(idempotencyKeys.key, data.idempotencyKey)
          )
        )
        .limit(1);
      if (existingKey) {
        if (existingKey.requestHash !== requestHash) {
          throw new BusinessRuleError(
            "Clé d'idempotence déjà utilisée avec une charge différente : cette réception a déjà été enregistrée."
          );
        }
        const [existing] = await txDb
          .select()
          .from(supplierReceipts)
          .where(eq(supplierReceipts.id, existingKey.resultRef))
          .limit(1);
        if (!existing) throw new BusinessRuleError('Réception introuvable pour cette clé.');
        return ok({
          receiptId: existing.id,
          reference: existing.reference,
          status: existing.status,
          duplicate: true,
        });
      }

      const [site] = await txDb
        .select()
        .from(sites)
        .where(and(eq(sites.id, data.siteId), eq(sites.organizationId, actor.organizationId)))
        .limit(1);
      if (!site) throw new BusinessRuleError('Établissement introuvable.');
      if (site.type !== 'CENTRAL_WAREHOUSE') {
        throw new BusinessRuleError('Les réceptions fournisseurs arrivent à l’entrepôt central.');
      }

      const [supplier] = await txDb
        .select()
        .from(suppliers)
        .where(and(eq(suppliers.id, data.supplierId), eq(suppliers.organizationId, actor.organizationId)))
        .limit(1);
      if (!supplier) throw new BusinessRuleError('Fournisseur introuvable.');
      if (!supplier.isActive) throw new BusinessRuleError('Ce fournisseur est désactivé.');

      const resolvedLines: { productId: string; packagingVariantId: string; qtyCartons: number; unitCostFcfa: number; expiryDate: Date | null }[] = [];
      for (const line of data.lines) {
        const variant = await findVariantForOrg(txDb, actor, line.packagingVariantId);
        if (!variant) throw new BusinessRuleError('Format de carton introuvable dans votre organisation.');
        if (!variant.isActive) {
          throw new BusinessRuleError(`Le format ${variant.label} (${variant.sku}) est désactivé : réception impossible.`);
        }
        resolvedLines.push({
          productId: variant.productId,
          packagingVariantId: variant.id,
          qtyCartons: line.qtyCartons,
          unitCostFcfa: line.unitCostFcfa,
          expiryDate: line.expiryDate ? new Date(line.expiryDate) : null,
        });
      }

      const reference = await nextReceiptReference(txDb);

      const [receipt] = await txDb
        .insert(supplierReceipts)
        .values({
          organizationId: actor.organizationId,
          reference,
          supplierId: supplier.id,
          supplierNameSnapshot: supplier.name,
          siteId: site.id,
          receivedAt: data.receivedAt ? new Date(data.receivedAt) : new Date(),
          notes: data.notes,
          createdBy: actor.id,
        })
        .returning({ id: supplierReceipts.id });
      if (!receipt) throw new BusinessRuleError('Enregistrement de la réception impossible.');

      for (const line of resolvedLines) {
        await txDb.insert(supplierReceiptLines).values({
          receiptId: receipt.id,
          productId: line.productId,
          packagingVariantId: line.packagingVariantId,
          qtyCartons: line.qtyCartons,
          unitCostFcfa: line.unitCostFcfa,
          expiryDate: line.expiryDate,
        });
      }

      await txDb.insert(supplierReceiptEvents).values({
        receiptId: receipt.id,
        actorId: actor.id,
        actorName: actor.name,
        action: 'RECORDED',
        note: `${resolvedLines.length} ligne(s) enregistrée(s), validation propriétaire requise.`,
        fromStatus: null,
        toStatus: 'PENDING_OWNER_VALIDATION',
      });

      await txDb.insert(idempotencyKeys).values({
        organizationId: actor.organizationId,
        scope: 'SUPPLIER_RECEIPT_CREATE',
        key: data.idempotencyKey,
        requestHash,
        resultRef: receipt.id,
      });

      const totalCartons = resolvedLines.reduce((sum, l) => sum + l.qtyCartons, 0);
      await notify(
        {
          organizationId: actor.organizationId,
          type: 'SUPPLIER_RECEIPT_PENDING',
          title: 'Réception fournisseur à valider',
          description: `${reference} — ${supplier.name} : ${totalCartons} carton(s) sur ${resolvedLines.length} ligne(s). Validation propriétaire requise avant entrée en stock.`,
          targetRoles: ['OWNER'],
          targetSiteId: site.id,
          businessRef: reference,
        },
        txDb
      );

      await recordAudit(
        {
          actor,
          action: 'SUPPLIER_RECEIPT_RECORDED',
          entityType: 'supplier_receipt',
          entityId: receipt.id,
          summary: `Réception ${reference} enregistrée (${supplier.name}, ${totalCartons} carton(s)) — en attente de validation.`,
          siteId: site.id,
        },
        txDb
      );

      return ok({ receiptId: receipt.id, reference, status: 'PENDING_OWNER_VALIDATION', duplicate: false });
    });
  } catch (error) {
    return fail((error as Error).message);
  }
}

const receiptDecisionSchema = z.object({
  receiptId: z.uuid('Réception requise.'),
  decision: z.enum(['VALIDATE', 'REJECT']),
  note: z.string().trim().max(300).default(''),
});

export type ValidateSupplierReceiptResult = {
  receiptId: string;
  reference: string;
  status: 'PENDING_OWNER_VALIDATION' | 'VALIDATED' | 'REJECTED';
  lotIds: string[];
  duplicate: boolean;
};

/**
 * Décision du propriétaire. La validation crée atomiquement lots, soldes et
 * mouvements ; elle est idempotente (une réception déjà validée ne recrée
 * aucun lot). Le refus ne crée jamais de stock.
 */
export async function validateSupplierReceipt(
  actor: Actor,
  input: unknown
): Promise<Result<ValidateSupplierReceiptResult>> {
  try {
    assertPermission(actor, 'SUPPLIER_RECEIPT_VALIDATE');
  } catch (error) {
    return fail((error as Error).message);
  }
  if (actor.role !== 'OWNER') {
    return fail('Seul le propriétaire peut valider ou refuser une réception fournisseur.');
  }
  const parsed = receiptDecisionSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Décision invalide.');

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;

      const [receipt] = await txDb
        .select()
        .from(supplierReceipts)
        .where(
          and(eq(supplierReceipts.id, parsed.data.receiptId), eq(supplierReceipts.organizationId, actor.organizationId))
        )
        .for('update')
        .limit(1);
      if (!receipt) throw new BusinessRuleError('Réception introuvable.');
      if (receipt.status === 'VALIDATED') {
        const lots = await txDb
          .select({ id: supplierReceiptLines.lotId })
          .from(supplierReceiptLines)
          .where(eq(supplierReceiptLines.receiptId, receipt.id));
        return ok({
          receiptId: receipt.id,
          reference: receipt.reference,
          status: 'VALIDATED',
          lotIds: lots.flatMap((l) => (l.id ? [l.id] : [])),
          duplicate: true,
        });
      }
      if (receipt.status === 'REJECTED') {
        throw new BusinessRuleError('Cette réception a déjà été refusée : aucun stock ne peut en provenir.');
      }

      const now = new Date();

      if (parsed.data.decision === 'REJECT') {
        await txDb
          .update(supplierReceipts)
          .set({
            status: 'REJECTED',
            validatedBy: actor.id,
            validatedAt: now,
            validationNote: parsed.data.note,
            updatedAt: now,
          })
          .where(eq(supplierReceipts.id, receipt.id));

        await txDb.insert(supplierReceiptEvents).values({
          receiptId: receipt.id,
          actorId: actor.id,
          actorName: actor.name,
          action: 'REJECTED',
          note: parsed.data.note,
          fromStatus: 'PENDING_OWNER_VALIDATION',
          toStatus: 'REJECTED',
        });

        await recordAudit(
          {
            actor,
            action: 'SUPPLIER_RECEIPT_REJECTED',
            entityType: 'supplier_receipt',
            entityId: receipt.id,
            summary: `Réception ${receipt.reference} refusée : ${parsed.data.note || 'sans motif.'}`,
            siteId: receipt.siteId,
          },
          txDb
        );

        return ok({ receiptId: receipt.id, reference: receipt.reference, status: 'REJECTED', lotIds: [], duplicate: false });
      }

      const lines = await txDb
        .select()
        .from(supplierReceiptLines)
        .where(eq(supplierReceiptLines.receiptId, receipt.id))
        .orderBy(asc(supplierReceiptLines.createdAt));
      if (lines.length === 0) throw new BusinessRuleError('Cette réception ne contient aucune ligne.');

      const lotIds: string[] = [];
      let index = 0;
      for (const line of lines) {
        index += 1;
        const lot = await createLot(txDb, {
          organizationId: actor.organizationId,
          lotCode: `${receipt.reference}-L${index}`,
          productId: line.productId,
          siteId: receipt.siteId,
          supplierReceiptId: receipt.id,
          supplierReceiptLineId: line.id,
          packagingVariantId: line.packagingVariantId,
          receivedQty: line.qtyCartons,
          unit: 'CARTON',
          unitCost: line.unitCostFcfa,
          expiryDate: line.expiryDate,
          receivedAt: receipt.receivedAt,
        });
        lotIds.push(lot.id);

        await txDb
          .update(supplierReceiptLines)
          .set({ lotId: lot.id })
          .where(eq(supplierReceiptLines.id, line.id));

        await applyBalanceDelta(txDb, actor.organizationId, {
          siteId: receipt.siteId,
          productId: line.productId,
          packagingVariantId: line.packagingVariantId,
          availableDelta: line.qtyCartons,
          touchReceipt: true,
        });

        await recordMovement(txDb, {
          organizationId: actor.organizationId,
          productId: line.productId,
          packagingVariantId: line.packagingVariantId,
          lotId: lot.id,
          destinationSiteId: receipt.siteId,
          qty: line.qtyCartons,
          unit: 'CARTON',
          type: 'SUPPLIER_RECEIPT',
          businessRef: receipt.reference,
          note: `Réception fournisseur ${receipt.reference} validée — lot ${lot.lotCode}.`,
          createdBy: actor.id,
        });
      }

      await txDb
        .update(supplierReceipts)
        .set({
          status: 'VALIDATED',
          validatedBy: actor.id,
          validatedAt: now,
          validationNote: parsed.data.note,
          updatedAt: now,
        })
        .where(eq(supplierReceipts.id, receipt.id));

      await txDb.insert(supplierReceiptEvents).values({
        receiptId: receipt.id,
        actorId: actor.id,
        actorName: actor.name,
        action: 'VALIDATED',
        note: parsed.data.note,
        fromStatus: 'PENDING_OWNER_VALIDATION',
        toStatus: 'VALIDATED',
      });

      await notify(
        {
          organizationId: actor.organizationId,
          type: 'SUPPLIER_RECEIPT_VALIDATED',
          title: 'Réception fournisseur validée',
          description: `${receipt.reference} validée : ${lines.reduce((sum, l) => sum + l.qtyCartons, 0)} carton(s) entrés en stock à l'entrepôt.`,
          targetRoles: ['CENTRAL_MANAGER'],
          targetSiteId: receipt.siteId,
          businessRef: receipt.reference,
        },
        txDb
      );

      await recordAudit(
        {
          actor,
          action: 'SUPPLIER_RECEIPT_VALIDATED',
          entityType: 'supplier_receipt',
          entityId: receipt.id,
          summary: `Réception ${receipt.reference} validée : ${lotIds.length} lot(s) créé(s) à l'entrepôt central.`,
          siteId: receipt.siteId,
        },
        txDb
      );

      return ok({ receiptId: receipt.id, reference: receipt.reference, status: 'VALIDATED', lotIds, duplicate: false });
    });
  } catch (error) {
    return fail((error as Error).message);
  }
}
