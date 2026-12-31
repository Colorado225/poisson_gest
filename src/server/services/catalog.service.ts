import 'server-only';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import { productCategories, productPackagingVersions, productPriceVersions, products } from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission } from '../policies/permissions';
import { recordAudit } from './audit.service';
import { fail, ok, type Result } from './result';

const stockUnitSchema = z.enum(['PIECE', 'KG']); // Aucune unité « CUT » n'existe.

const categorySchema = z.object({
  name: z.string().trim().min(2, 'Le nom doit contenir au moins 2 caractères.').max(80),
  description: z.string().trim().max(300).default(''),
});

const updateCategorySchema = categorySchema.extend({ categoryId: z.uuid() });

const priceSchema = z.number().int().min(100, 'Prix minimum 100 FCFA.').max(5_000_000);

const productSchema = z.object({
  categoryId: z.uuid('Catégorie requise.'),
  sku: z.string().trim().min(2, 'Référence requise.').max(32),
  name: z.string().trim().min(2, 'Nom commercial requis.').max(100),
  description: z.string().trim().max(300).default(''),
  // Unité PHYSIQUE de stockage canonique (comptée en pièces ou pesée en grammes).
  stockUnit: stockUnitSchema,
  piecesPerCarton: z.number().int().min(1, 'Au moins 1 pièce par carton.').max(500),
  // Double tarification obligatoire : un prix par PIÈCE et un prix par KG.
  // L'ancien champ unique `priceAmountFcfa` couvre l'unité de stock (compat).
  priceAmountFcfa: priceSchema.optional(),
  priceByPieceFcfa: priceSchema.optional(),
  priceByKgFcfa: priceSchema.optional(),
  // Poids physique moyen mesuré (g/pièce) pour la conversion vente <-> stock.
  referenceWeightGramsPerPiece: z.number().int().min(0).max(1_000_000).default(0),
});

const updateProductSchema = z.object({
  productId: z.uuid(),
  categoryId: z.uuid(),
  sku: z.string().trim().min(2).max(32),
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(300).default(''),
});

export async function createCategory(actor: Actor, input: unknown): Promise<Result<{ categoryId: string }>> {
  assertPermission(actor, 'CATALOG_MANAGE');
  const parsed = categorySchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Catégorie invalide.');

  const db = await getDb();
  const duplicate = await db
    .select({ id: productCategories.id })
    .from(productCategories)
    .where(
      and(
        eq(productCategories.organizationId, actor.organizationId),
        sql`lower(${productCategories.name}) = ${parsed.data.name.toLowerCase()}`
      )
    )
    .limit(1);
  if (duplicate.length > 0) return fail('Une catégorie porte déjà ce nom.');

  const [created] = await db
    .insert(productCategories)
    .values({
      organizationId: actor.organizationId,
      name: parsed.data.name,
      description: parsed.data.description,
      createdBy: actor.id,
      displayOrder: 0,
    })
    .returning({ id: productCategories.id });
  if (!created) return fail('Création de la catégorie impossible.');

  await recordAudit({
    actor,
    action: 'CATEGORY_CREATED',
    entityType: 'product_category',
    entityId: created.id,
    summary: `Catégorie « ${parsed.data.name} » créée.`,
  });
  return ok({ categoryId: created.id });
}

export async function updateCategory(actor: Actor, input: unknown): Promise<Result<null>> {
  assertPermission(actor, 'CATALOG_MANAGE');
  const parsed = updateCategorySchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Catégorie invalide.');

  const db = await getDb();
  const [updated] = await db
    .update(productCategories)
    .set({ name: parsed.data.name, description: parsed.data.description, updatedAt: new Date() })
    .where(
      and(eq(productCategories.id, parsed.data.categoryId), eq(productCategories.organizationId, actor.organizationId))
    )
    .returning({ id: productCategories.id });
  if (!updated) return fail('Catégorie introuvable.');

  await recordAudit({
    actor,
    action: 'CATEGORY_UPDATED',
    entityType: 'product_category',
    entityId: updated.id,
    summary: `Catégorie renommée « ${parsed.data.name} ».`,
  });
  return ok(null);
}

export async function toggleCategoryActive(actor: Actor, categoryId: string): Promise<Result<{ isActive: boolean }>> {
  assertPermission(actor, 'CATALOG_MANAGE');
  const db = await getDb();
  const [category] = await db
    .select()
    .from(productCategories)
    .where(and(eq(productCategories.id, categoryId), eq(productCategories.organizationId, actor.organizationId)))
    .limit(1);
  if (!category) return fail('Catégorie introuvable.');

  const [updated] = await db
    .update(productCategories)
    .set({ isActive: !category.isActive, updatedAt: new Date() })
    .where(eq(productCategories.id, categoryId))
    .returning({ isActive: productCategories.isActive });
  if (!updated) return fail('Mise à jour impossible.');

  await recordAudit({
    actor,
    action: updated.isActive ? 'CATEGORY_ACTIVATED' : 'CATEGORY_DEACTIVATED',
    entityType: 'product_category',
    entityId: categoryId,
    summary: `Catégorie « ${category.name} » ${updated.isActive ? 'activée' : 'désactivée'}.`,
  });
  return ok({ isActive: updated.isActive });
}

export const productInputSchema = productSchema;

async function insertPackagingVersion(
  tx: Database,
  productId: string,
  piecesPerCarton: number,
  actorId: string,
  effectiveFrom = new Date()
): Promise<void> {
  await tx.insert(productPackagingVersions).values({
    productId,
    piecesPerCarton,
    effectiveFrom,
    createdBy: actorId,
  });
}

async function insertPriceVersion(
  tx: Database,
  productId: string,
  unit: 'PIECE' | 'KG',
  priceAmount: number,
  actorId: string,
  reason: string,
  effectiveFrom = new Date()
): Promise<void> {
  await tx.insert(productPriceVersions).values({
    productId,
    unit,
    priceAmount,
    reason,
    effectiveFrom,
    createdBy: actorId,
  });
}

export async function createProduct(actor: Actor, input: unknown): Promise<Result<{ productId: string }>> {
  assertPermission(actor, 'CATALOG_MANAGE');
  const parsed = productSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Produit invalide.');

  // Double tarification : les DEUX tarifs sont obligatoires dès la création.
  const piecePrice =
    parsed.data.priceByPieceFcfa ??
    (parsed.data.stockUnit === 'PIECE' ? parsed.data.priceAmountFcfa : undefined);
  const kgPrice =
    parsed.data.priceByKgFcfa ??
    (parsed.data.stockUnit === 'KG' ? parsed.data.priceAmountFcfa : undefined);
  if (piecePrice === undefined || kgPrice === undefined) {
    return fail('Les deux tarifs sont obligatoires : prix à la pièce ET prix au kilogramme.');
  }

  const db = await getDb();
  return db.transaction(async (tx) => {
    const txDb = tx as unknown as Database;
    const [category] = await txDb
      .select({ id: productCategories.id })
      .from(productCategories)
      .where(
        and(
          eq(productCategories.id, parsed.data.categoryId),
          eq(productCategories.organizationId, actor.organizationId)
        )
      )
      .limit(1);
    if (!category) return fail('Catégorie introuvable.');

    const duplicate = await txDb
      .select({ id: products.id })
      .from(products)
      .where(
        and(
          eq(products.organizationId, actor.organizationId),
          sql`lower(${products.sku}) = ${parsed.data.sku.toLowerCase()}`
        )
      )
      .limit(1);
    if (duplicate.length > 0) return fail('Cette référence interne existe déjà.');

    const [created] = await txDb
      .insert(products)
      .values({
        organizationId: actor.organizationId,
        categoryId: parsed.data.categoryId,
        sku: parsed.data.sku,
        name: parsed.data.name,
        description: parsed.data.description,
        stockUnit: parsed.data.stockUnit,
        referenceWeightGramsPerPiece: parsed.data.referenceWeightGramsPerPiece,
      })
      .returning({ id: products.id });
    if (!created) return fail('Création du produit impossible.');

    await insertPackagingVersion(txDb, created.id, parsed.data.piecesPerCarton, actor.id);
    // Deux versions tarifaires ouvertes simultanément : PIECE et KG.
    await insertPriceVersion(txDb, created.id, 'PIECE', piecePrice, actor.id, 'Tarif initial à la création du produit');
    await insertPriceVersion(txDb, created.id, 'KG', kgPrice, actor.id, 'Tarif initial à la création du produit');

    await recordAudit(
      {
        actor,
        action: 'PRODUCT_CREATED',
        entityType: 'product',
        entityId: created.id,
        summary: `Produit « ${parsed.data.name} » (${parsed.data.stockUnit}) ajouté au catalogue.`,
      },
      txDb
    );
    return ok({ productId: created.id });
  });
}

export async function updateProduct(actor: Actor, input: unknown): Promise<Result<null>> {
  assertPermission(actor, 'CATALOG_MANAGE');
  const parsed = updateProductSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Produit invalide.');

  const db = await getDb();
  const [product] = await db
    .select()
    .from(products)
    .where(and(eq(products.id, parsed.data.productId), eq(products.organizationId, actor.organizationId)))
    .limit(1);
  if (!product) return fail('Produit introuvable.');

  const [updated] = await db
    .update(products)
    .set({
      categoryId: parsed.data.categoryId,
      sku: parsed.data.sku,
      name: parsed.data.name,
      description: parsed.data.description,
      updatedAt: new Date(),
    })
    .where(eq(products.id, product.id))
    .returning({ id: products.id });
  if (!updated) return fail('Mise à jour du produit impossible.');

  await recordAudit({
    actor,
    action: 'PRODUCT_UPDATED',
    entityType: 'product',
    entityId: product.id,
    summary: `Fiche produit « ${parsed.data.name} » mise à jour.`,
  });
  return ok(null);
}

export async function toggleProductActive(actor: Actor, productId: string): Promise<Result<{ isActive: boolean }>> {
  assertPermission(actor, 'CATALOG_MANAGE');
  const db = await getDb();
  const [product] = await db
    .select()
    .from(products)
    .where(and(eq(products.id, productId), eq(products.organizationId, actor.organizationId)))
    .limit(1);
  if (!product) return fail('Produit introuvable.');

  const [updated] = await db
    .update(products)
    .set({ isActive: !product.isActive, updatedAt: new Date() })
    .where(eq(products.id, productId))
    .returning({ isActive: products.isActive });
  if (!updated) return fail('Mise à jour impossible.');

  await recordAudit({
    actor,
    action: updated.isActive ? 'PRODUCT_ACTIVATED' : 'PRODUCT_DEACTIVATED',
    entityType: 'product',
    entityId: productId,
    summary: `Produit « ${product.name} » ${updated.isActive ? 'réactivé' : 'désactivé'}.`,
  });
  return ok({ isActive: updated.isActive });
}
