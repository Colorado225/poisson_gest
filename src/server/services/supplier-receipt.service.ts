import 'server-only';
import { createHash } from 'node:crypto';
import { and, asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import {
  idempotencyKeys,
  products,
  productPackagingVariants,
  users,
  sites,
  supplierReceiptCartons,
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
import { createInventoryCartons } from './carton-stock.service';
import { sumWeightGrams } from '@/lib/money';
import { MAX_FCFA_AMOUNT, sumCartonAmounts } from '@/lib/carton-pricing';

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

export const receiptCreateSchema = z.object({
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
          .max(2_000),
        unitCostFcfa: z
          .number()
          .int("Le coût d'achat doit être un montant entier en FCFA.")
          .min(0, "Le coût d'achat ne peut pas être négatif.")
          .max(50_000_000),
        expiryDate: z.string().datetime({ message: 'Date de péremption invalide.' }).optional(),
        /** Déclaration de pesée obligatoire : jamais de poids nominal de secours. */
        cartonWeightsGrams: z
          .array(
            z
              .number()
              .int('Chaque poids doit être un nombre entier de grammes.')
              .min(100, 'Poids de carton invalide (minimum 100 g).')
              .max(10_000_000, 'Poids de carton déraisonnable.')
          )
          .min(1, 'Une pesée par carton est obligatoire.')
          .max(2_000, 'Réception limitée à 2 000 cartons pesés par ligne.'),
      }).strict().refine(line => line.cartonWeightsGrams.length === line.qtyCartons, { message: 'Pesées incohérentes : une pesée par carton est obligatoire.', path: ['cartonWeightsGrams'] })
    )
    .min(1, 'Au moins une ligne est requise.')
    .max(100, 'Réception limitée à 100 lignes.'),
}).strict().refine(data => data.lines.reduce((n, line) => n + line.qtyCartons, 0) <= 2000, { message: 'Réception limitée à 2 000 cartons au total.' });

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
        notes: data.notes,
        lines: data.lines,
      })
    )
    .digest('hex');

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;

      await assertReceiptAuthor(txDb, actor, data.siteId);
      const [supplier] = await txDb.select().from(suppliers).where(and(
        eq(suppliers.id, data.supplierId), eq(suppliers.organizationId, actor.organizationId)
      )).for('update').limit(1);
      if (!supplier || !supplier.isActive) throw new BusinessRuleError('Fournisseur introuvable ou désactivé.');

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
      if (!site || !site.isActive) throw new BusinessRuleError('Établissement introuvable ou désactivé.');
      if (site.type !== 'CENTRAL_WAREHOUSE') {
        throw new BusinessRuleError('Les réceptions fournisseurs arrivent à l’entrepôt central.');
      }

      const resolvedLines: {
        productId: string;
        packagingVariantId: string;
        qtyCartons: number;
        unitCostFcfa: number;
        expiryDate: Date | null;
        cartonWeightsGrams: number[];
      }[] = [];
      for (const line of data.lines) {
        const variant = await findVariantForOrg(txDb, actor, line.packagingVariantId);
        if (!variant) throw new BusinessRuleError('Format de carton introuvable dans votre organisation.');
        const [product] = await txDb.select({ isActive: products.isActive }).from(products).where(and(eq(products.id, variant.productId), eq(products.organizationId, actor.organizationId))).limit(1);
        if (!product?.isActive) throw new BusinessRuleError('Poisson introuvable ou désactivé.');
        if (!variant.isActive) {
          throw new BusinessRuleError(`Le format ${variant.label} (${variant.sku}) est désactivé : réception impossible.`);
        }

        // Pesées individuelles : une valeur par carton — ni plus, ni moins.
        const weights = line.cartonWeightsGrams;
        if (weights.length !== line.qtyCartons) {
          throw new BusinessRuleError(
            `Pesées incohérentes pour ${variant.label} (${variant.sku}) : ${weights.length} poids déclaré(s) pour ${line.qtyCartons} carton(s).`
          );
        }

        resolvedLines.push({
          productId: variant.productId,
          packagingVariantId: variant.id,
          qtyCartons: line.qtyCartons,
          unitCostFcfa: line.unitCostFcfa,
          expiryDate: line.expiryDate ? new Date(line.expiryDate) : null,
          cartonWeightsGrams: weights,
        });
      }

      sumCartonAmounts(resolvedLines.map(line => line.qtyCartons * line.unitCostFcfa));
      const totalDeclaredWeight = sumWeightGrams(resolvedLines.flatMap(line => line.cartonWeightsGrams));
      if (totalDeclaredWeight > MAX_FCFA_AMOUNT) throw new BusinessRuleError('Poids total hors limite de stockage.');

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

      for (let lineIndex = 0; lineIndex < resolvedLines.length; lineIndex += 1) {
        const line = resolvedLines[lineIndex]!;
        const [createdLine] = await txDb
          .insert(supplierReceiptLines)
          .values({
            receiptId: receipt.id,
            productId: line.productId,
            packagingVariantId: line.packagingVariantId,
            qtyCartons: line.qtyCartons,
            unitCostFcfa: line.unitCostFcfa,
            expiryDate: line.expiryDate,
          })
          .returning({ id: supplierReceiptLines.id });
        if (!createdLine) throw new BusinessRuleError('Enregistrement de la ligne de réception impossible.');

        // Une pesée = un carton physique. Les cartons physiques eux-mêmes sont
        // créés à la validation propriétaire (aucun stock avant validation).
        for (let index = 0; index < line.cartonWeightsGrams.length; index += 1) {
          await txDb.insert(supplierReceiptCartons).values({
            receiptId: receipt.id,
            lineId: createdLine.id,
            productId: line.productId,
            packagingVariantId: line.packagingVariantId,
            cartonReference: `${reference}-L${lineIndex + 1}-P${index + 1}`,
            netWeightGrams: line.cartonWeightsGrams[index]!,
            unitCostFcfa: line.unitCostFcfa,
          });
        }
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

export const receiptDecisionSchema = z.object({
  receiptId: z.uuid('Réception requise.'),
  decision: z.enum(['VALIDATE', 'REJECT']),
  note: z.string().trim().max(300).default(''),
  confirmMeasuredWeights: z.boolean().default(false),
}).strict();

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

      await assertReceiptAuthor(txDb, actor);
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
        if (parsed.data.decision !== 'VALIDATE') throw new BusinessRuleError('Une réception validée ne peut pas être refusée.');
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

      if (!parsed.data.confirmMeasuredWeights) throw new BusinessRuleError('Confirmez la vérification des pesées individuelles avant validation.');
      const [site] = await txDb.select().from(sites).where(and(eq(sites.id, receipt.siteId), eq(sites.organizationId, actor.organizationId))).for('update').limit(1);
      if (!site?.isActive || site.type !== 'CENTRAL_WAREHOUSE') throw new BusinessRuleError('Entrepôt central introuvable ou désactivé.');
      const [supplier] = await txDb.select().from(suppliers).where(and(eq(suppliers.id, receipt.supplierId), eq(suppliers.organizationId, actor.organizationId))).limit(1);
      if (!supplier?.isActive) throw new BusinessRuleError('Fournisseur introuvable ou désactivé.');

      const lines = await txDb
        .select()
        .from(supplierReceiptLines)
        .where(eq(supplierReceiptLines.receiptId, receipt.id))
        .orderBy(asc(supplierReceiptLines.productId), asc(supplierReceiptLines.id)).for('update');
      if (lines.length === 0) throw new BusinessRuleError('Cette réception ne contient aucune ligne.');
      if (lines.reduce((n, l) => n + l.qtyCartons, 0) > 2000) throw new BusinessRuleError('Réception ancienne trop volumineuse : réconciliation requise.');

      // Ordre déterministe des verrous produits, partagé avec la publication tarifaire.
      for (const productId of [...new Set(lines.map(line => line.productId))].sort()) {
        const [product] = await txDb.select().from(products).where(and(eq(products.id, productId), eq(products.organizationId, actor.organizationId))).for('update').limit(1);
        if (!product?.isActive) throw new BusinessRuleError('Un poisson de la réception est introuvable ou désactivé.');
      }
      sumCartonAmounts(lines.map(line => line.qtyCartons * line.unitCostFcfa));

      const lotIds: string[] = [];
      let index = 0;
      for (const line of lines) {
        index += 1;

        if (line.lotId) throw new BusinessRuleError('Cette ligne possède déjà un lot : réconciliation requise.');
        const [variant] = await txDb.select().from(productPackagingVariants).where(and(eq(productPackagingVariants.id, line.packagingVariantId), eq(productPackagingVariants.organizationId, actor.organizationId))).for('update').limit(1);
        if (!variant?.isActive || variant.productId !== line.productId) throw new BusinessRuleError('Format désactivé ou incompatible avec le poisson.');
        const declared = await txDb.select().from(supplierReceiptCartons)
          .where(and(eq(supplierReceiptCartons.lineId, line.id), eq(supplierReceiptCartons.receiptId, receipt.id)))
          .orderBy(asc(supplierReceiptCartons.cartonReference)).for('update');
        if (declared.length !== line.qtyCartons || declared.some(c => c.productId !== line.productId || c.packagingVariantId !== line.packagingVariantId || c.inventoryCartonId !== null || c.unitCostFcfa !== line.unitCostFcfa)) {
          throw new BusinessRuleError('Pesées absentes, incomplètes ou incohérentes : réception bloquée sans poids nominal de repli.');
        }
        const cartonWeights = declared.map(carton => carton.netWeightGrams);
        const totalWeightGrams = sumWeightGrams(cartonWeights);
        if (totalWeightGrams > MAX_FCFA_AMOUNT) throw new BusinessRuleError('Poids de lot hors limite de stockage.');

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
          totalWeightGrams,
          expiryDate: line.expiryDate,
          receivedAt: receipt.receivedAt,
        });
        lotIds.push(lot.id);

        await txDb
          .update(supplierReceiptLines)
          .set({ lotId: lot.id })
          .where(eq(supplierReceiptLines.id, line.id));

        // Un carton physique par carton reçu : poids réel, référence unique,
        // lot d'origine — la traçabilité remonte jusqu'au fournisseur.
        const createdCartons = await createInventoryCartons(
          txDb,
          actor.organizationId,
          cartonWeights.map((netWeightGrams, cartonIndex) => ({
            productId: line.productId,
            packagingVariantId: line.packagingVariantId,
            cartonReference: declared[cartonIndex]!.cartonReference,
            supplierReceiptId: receipt.id,
            supplierReceiptLineId: line.id,
            inventoryLotId: lot.id,
            netWeightGrams,
            weightSource: 'MEASURED',
            weightVerifiedAt: now,
            weightVerifiedBy: actor.id,
            currentSiteId: receipt.siteId,
            receivedAt: receipt.receivedAt,
          }))
        );

        for (let cartonIndex = 0; cartonIndex < declared.length; cartonIndex += 1) {
          const declaredCarton = declared[cartonIndex]!;
          const createdCarton = createdCartons[cartonIndex];
          if (!createdCarton) continue;
          await txDb
            .update(supplierReceiptCartons)
            .set({
              inventoryCartonId: createdCarton.id,
              cartonReference: createdCarton.cartonReference,
            })
            .where(eq(supplierReceiptCartons.id, declaredCarton.id));
        }

        await applyBalanceDelta(txDb, actor.organizationId, {
          siteId: receipt.siteId,
          productId: line.productId,
          packagingVariantId: line.packagingVariantId,
          availableDelta: line.qtyCartons,
          availableWeightDelta: totalWeightGrams ?? 0,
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
          note: `Réception fournisseur ${receipt.reference} validée — lot ${lot.lotCode}${
            totalWeightGrams ? `, ${totalWeightGrams} g pesés` : ''
          }.`,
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
          metadata: { confirmMeasuredWeights: true, weightVerifiedBy: actor.id, weightVerifiedAt: now.toISOString(), lotIds },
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

/** Relire le compte évite qu’une session obsolète valide après désactivation/changement de rôle. */
async function assertReceiptAuthor(db: Database, actor: Actor, siteId?: string) {
  const [user] = await db.select().from(users).where(and(eq(users.id, actor.id), eq(users.organizationId, actor.organizationId))).for('share').limit(1);
  if (!user?.isActive || user.role !== actor.role || !['OWNER', 'CENTRAL_MANAGER'].includes(user.role)) {
    throw new BusinessRuleError('Compte actif autorisé introuvable.');
  }
  if (user.role === 'CENTRAL_MANAGER' && (!siteId || user.assignedSiteId !== siteId)) {
    throw new BusinessRuleError('Le responsable central doit être affecté à cet entrepôt.');
  }
}
