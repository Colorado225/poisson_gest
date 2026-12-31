import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import {
  createPackagingVariant,
  togglePackagingVariant,
  updatePackagingVariant,
} from '@/server/services/carton-catalog.service';
import { buildSnapshot } from '@/server/dal/snapshot';
import { auditLogs, productPackagingVariants } from '@/server/db/schema';
import { bootstrap, type TestContext } from './helpers/context';

let ctx: TestContext;
let variant12Id = '';
let variant15Id = '';

beforeAll(async () => {
  ctx = await bootstrap();
});

afterAll(async () => {
  await ctx.close();
});

describe('Q. Catalogue des formats de cartons (Phase 1)', () => {
  it('Q1 — le propriétaire crée un format 12 kg pour le tilapia', async () => {
    const result = await createPackagingVariant(ctx.owner, {
      productId: ctx.products.tilapia.id,
      sku: 'til-12kg-q',
      label: 'Carton 12 kg',
      netWeightGrams: 12_000,
      piecesCount: 24,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    variant12Id = result.data.variantId;

    const [row] = await ctx.db
      .select()
      .from(productPackagingVariants)
      .where(eq(productPackagingVariants.id, variant12Id));
    expect(row?.sku).toBe('TIL-12KG-Q'); // normalisée en majuscules côté serveur
    expect(row?.label).toBe('Carton 12 kg');
    expect(row?.netWeightGrams).toBe(12_000);
    expect(row?.piecesCount).toBe(24);
    expect(row?.isActive).toBe(true);
    expect(row?.productId).toBe(ctx.products.tilapia.id);
  });

  it('Q2 — un second format 15 kg coexiste indépendamment du premier', async () => {
    const result = await createPackagingVariant(ctx.owner, {
      productId: ctx.products.tilapia.id,
      sku: 'TIL-15KG-Q',
      label: 'Carton 15 kg',
      netWeightGrams: 15_000,
      piecesCount: null,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    variant15Id = result.data.variantId;

    const rows = await ctx.db
      .select()
      .from(productPackagingVariants)
      .where(eq(productPackagingVariants.productId, ctx.products.tilapia.id));
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows.map((r) => r.sku)).toEqual(expect.arrayContaining(['TIL-12KG-Q', 'TIL-15KG-Q']));
  });

  it('Q3 — SKU dupliqué dans l’organisation refusé, même pour un autre produit et en minuscules', async () => {
    const result = await createPackagingVariant(ctx.owner, {
      productId: ctx.products.maquereau.id,
      sku: 'til-12kg-q',
      label: 'Carton concurrent',
      netWeightGrams: 10_000,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain('déjà utilisée');
  });

  it('Q4 — poids nul ou négatif et nombre de poissons nul refusés', async () => {
    const zeroWeight = await createPackagingVariant(ctx.owner, {
      productId: ctx.products.tilapia.id,
      sku: 'TIL-0KG-Q',
      label: 'Carton impossible',
      netWeightGrams: 0,
    });
    expect(zeroWeight.ok).toBe(false);

    const zeroPieces = await createPackagingVariant(ctx.owner, {
      productId: ctx.products.tilapia.id,
      sku: 'TIL-ZERO-Q',
      label: 'Carton impossible aussi',
      netWeightGrams: 5_000,
      piecesCount: 0,
    });
    expect(zeroPieces.ok).toBe(false);
  });

  it('Q5 — un vendeur ou le responsable central ne peuvent pas créer de format', async () => {
    const input = {
      productId: ctx.products.tilapia.id,
      sku: 'TIL-99KG-Q',
      label: 'Tentative interdite',
      netWeightGrams: 99_000,
    };
    await expect(createPackagingVariant(ctx.sellerA, input)).rejects.toThrow();
    await expect(createPackagingVariant(ctx.central, input)).rejects.toThrow();
  });

  it('Q6 — libellé ajustable, mais poids nominal et référence immuables', async () => {
    const result = await updatePackagingVariant(ctx.owner, {
      variantId: variant12Id,
      label: 'Carton 12 kg — premium',
      description: 'Description ajustée',
      // Champs ignorés par le schéma : un changement de format crée une variante.
      netWeightGrams: 9_999,
      sku: 'HACKED',
    });
    expect(result.ok).toBe(true);

    const [row] = await ctx.db
      .select()
      .from(productPackagingVariants)
      .where(eq(productPackagingVariants.id, variant12Id));
    expect(row?.label).toBe('Carton 12 kg — premium');
    expect(row?.netWeightGrams).toBe(12_000);
    expect(row?.sku).toBe('TIL-12KG-Q');
  });

  it('Q7 — désactivation puis réactivation, création auditée', async () => {
    const off = await togglePackagingVariant(ctx.owner, variant15Id);
    expect(off.ok && off.data.isActive).toBe(false);
    const on = await togglePackagingVariant(ctx.owner, variant15Id);
    expect(on.ok && on.data.isActive).toBe(true);

    const audits = await ctx.db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, 'PACKAGING_VARIANT_CREATED'),
          eq(auditLogs.entityId, variant12Id)
        )
      );
    expect(audits.length).toBeGreaterThanOrEqual(1);
  });

  it('Q8 — produit hors organisation : création refusée', async () => {
    const result = await createPackagingVariant(ctx.owner, {
      productId: '0192b5c0-0000-7000-8000-000000000000',
      sku: 'FANTOME-Q',
      label: 'Produit fantôme',
      netWeightGrams: 1_000,
    });
    expect(result.ok).toBe(false);
  });

  it('Q9 — snapshot vendeur : formats inactifs masqués et aucun coût d’achat exposé', async () => {
    await togglePackagingVariant(ctx.owner, variant15Id);
    try {
      const sellerSnap = await buildSnapshot(ctx.sellerA);
      const sellerVariantIds = sellerSnap.packagingVariants.map((v) => v.id);
      expect(sellerVariantIds).toContain(variant12Id);
      expect(sellerVariantIds).not.toContain(variant15Id);
      // Aucun coût d'achat ne transite dans le DTO du vendeur.
      expect(sellerSnap.lots.every((lot) => lot.unitCostFcfa === 0)).toBe(true);
      expect(sellerSnap.transfers.every((t) => t.lotAllocations.every((a) => a.unitCostFcfa === 0))).toBe(true);

      const ownerSnap = await buildSnapshot(ctx.owner);
      expect(ownerSnap.packagingVariants.map((v) => v.id)).toContain(variant15Id);
    } finally {
      await togglePackagingVariant(ctx.owner, variant15Id);
    }
  });
});
