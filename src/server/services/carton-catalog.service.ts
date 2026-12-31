import 'server-only';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import { productPackagingVariants, products } from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission } from '../policies/permissions';
import { recordAudit } from './audit.service';
import { fail, ok, type Result } from './result';

/**
 * Catalogue des formats de cartons (Phase 1 de la migration cartons).
 *
 * Un produit (ex. tilapia) se décline en plusieurs variantes commerciales
 * indépendantes (carton 12 kg, carton 15 kg…), chacune avec sa référence,
 * son poids net nominal et (Phase 1, voir carton-pricing.service.ts) son prix.
 *
 * Règles de conception :
 * - le poids nominal et la référence d'une variante ne se modifient jamais :
 *   un nouveau format = une nouvelle variante (les opérations passées
 *   conservent leurs instantanés) ;
 * - seule la désignation, la description et le nombre indicatif de poissons
 *   sont ajustables sur une variante existante ;
 * - aucune suppression physique : la désactivation (isActive) suffit, les
 *   prix et opérations historiques restent référencés.
 */

const variantCreateSchema = z.object({
  productId: z.uuid('Produit requis.'),
  sku: z
    .string()
    .trim()
    .min(2, 'Référence requise.')
    .max(32, 'Référence trop longue (32 caractères maximum).')
    .transform((value) => value.toUpperCase()),
  label: z.string().trim().min(1, 'Libellé requis.').max(80),
  netWeightGrams: z
    .number()
    .int('Le poids net doit être un nombre entier de grammes.')
    .min(1, 'Le poids net doit être strictement positif.')
    .max(1_000_000),
  piecesCount: z
    .number()
    .int('Le nombre de poissons doit être entier.')
    .min(1, 'Le nombre de poissons doit être positif.')
    .max(10_000)
    .nullable()
    .optional(),
  description: z.string().trim().max(300).default(''),
});

const variantUpdateSchema = z
  .object({
    variantId: z.uuid('Format requis.'),
    label: z.string().trim().min(1, 'Libellé requis.').max(80).optional(),
    description: z.string().trim().max(300).optional(),
    piecesCount: z
      .number()
      .int('Le nombre de poissons doit être entier.')
      .min(1, 'Le nombre de poissons doit être positif.')
      .max(10_000)
      .nullable()
      .optional(),
  })
  .refine(
    (data) =>
      data.label !== undefined || data.description !== undefined || data.piecesCount !== undefined,
    'Aucune modification fournie.'
  );

/** Variante d'un format appartenant à l'organisation de l'acteur (null si absente). */
export async function findVariantForOrg(db: Database, actor: Actor, variantId: string) {
  const [row] = await db
    .select()
    .from(productPackagingVariants)
    .where(
      and(
        eq(productPackagingVariants.id, variantId),
        eq(productPackagingVariants.organizationId, actor.organizationId)
      )
    )
    .limit(1);
  return row ?? null;
}

/**
 * Création d'un format de carton pour un produit (propriétaire, via
 * PACKAGING_MANAGE). Le SKU est unique dans l'organisation (insensible à la
 * casse) : un doublon est refusé avant écriture.
 */
export async function createPackagingVariant(
  actor: Actor,
  input: unknown
): Promise<Result<{ variantId: string }>> {
  assertPermission(actor, 'PACKAGING_MANAGE');
  const parsed = variantCreateSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Format invalide.');

  const data = parsed.data;
  const db = await getDb();
  return db.transaction(async (tx) => {
    const txDb = tx as unknown as Database;
    const [product] = await txDb
      .select()
      .from(products)
      .where(and(eq(products.id, data.productId), eq(products.organizationId, actor.organizationId)))
      .limit(1);
    if (!product) return fail('Produit introuvable dans votre organisation.');

    const [duplicate] = await txDb
      .select({ id: productPackagingVariants.id })
      .from(productPackagingVariants)
      .where(
        and(
          eq(productPackagingVariants.organizationId, actor.organizationId),
          sql`lower(${productPackagingVariants.sku}) = lower(${data.sku})`
        )
      )
      .limit(1);
    if (duplicate) return fail(`La référence ${data.sku} est déjà utilisée pour un autre format.`);

    const [created] = await txDb
      .insert(productPackagingVariants)
      .values({
        organizationId: actor.organizationId,
        productId: product.id,
        sku: data.sku,
        label: data.label,
        netWeightGrams: data.netWeightGrams,
        piecesCount: data.piecesCount ?? null,
        description: data.description,
        isActive: true,
        createdBy: actor.id,
      })
      .returning({ id: productPackagingVariants.id });
    if (!created) return fail('Création du format impossible.');

    await recordAudit(
      {
        actor,
        action: 'PACKAGING_VARIANT_CREATED',
        entityType: 'packaging_variant',
        entityId: created.id,
        summary: `Format carton créé pour ${product.name} : ${data.label} (${data.sku}, ${data.netWeightGrams} g net).`,
      },
      txDb
    );
    return ok({ variantId: created.id });
  });
}

/**
 * Ajustement limité d'une variante existante : libellé, description et nombre
 * indicatif de poissons. Ni la référence, ni le produit, ni le poids nominal
 * ne sont modifiables — un changement de format crée une nouvelle variante.
 */
export async function updatePackagingVariant(
  actor: Actor,
  input: unknown
): Promise<Result<null>> {
  assertPermission(actor, 'PACKAGING_MANAGE');
  const parsed = variantUpdateSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Format invalide.');

  const data = parsed.data;
  const db = await getDb();
  return db.transaction(async (tx) => {
    const txDb = tx as unknown as Database;
    const variant = await findVariantForOrg(txDb, actor, data.variantId);
    if (!variant) return fail('Format de carton introuvable.');

    const updates: {
      label?: string;
      description?: string;
      piecesCount?: number | null;
      updatedAt: Date;
    } = { updatedAt: new Date() };
    if (data.label !== undefined) updates.label = data.label;
    if (data.description !== undefined) updates.description = data.description;
    if (data.piecesCount !== undefined) updates.piecesCount = data.piecesCount;

    await txDb
      .update(productPackagingVariants)
      .set(updates)
      .where(eq(productPackagingVariants.id, variant.id));

    await recordAudit(
      {
        actor,
        action: 'PACKAGING_VARIANT_UPDATED',
        entityType: 'packaging_variant',
        entityId: variant.id,
        summary: `Format ${variant.sku} ajusté (${updates.label ?? variant.label}).`,
      },
      txDb
    );
    return ok(null);
  });
}

/**
 * Activation/désactivation d'un format. Un format inactif ne peut plus
 * recevoir de nouveau prix (voir carton-pricing), ni — à partir des Phases 2/3
 * — être approvisionné ou vendu. L'historique reste consultable.
 */
export async function togglePackagingVariant(
  actor: Actor,
  variantId: string
): Promise<Result<{ isActive: boolean }>> {
  assertPermission(actor, 'PACKAGING_MANAGE');
  const db = await getDb();
  return db.transaction(async (tx) => {
    const txDb = tx as unknown as Database;
    const variant = await findVariantForOrg(txDb, actor, variantId);
    if (!variant) return fail('Format de carton introuvable.');

    const nextActive = !variant.isActive;
    await txDb
      .update(productPackagingVariants)
      .set({ isActive: nextActive, updatedAt: new Date() })
      .where(eq(productPackagingVariants.id, variant.id));

    await recordAudit(
      {
        actor,
        action: 'PACKAGING_VARIANT_TOGGLED',
        entityType: 'packaging_variant',
        entityId: variant.id,
        summary: `Format ${variant.sku} (${variant.label}) ${nextActive ? 'réactivé' : 'désactivé'}.`,
      },
      txDb
    );
    return ok({ isActive: nextActive });
  });
}
