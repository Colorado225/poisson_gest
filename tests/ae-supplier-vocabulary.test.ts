import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { runCommand } from '@/server/services/commands';
import { ROLE_PERMISSIONS } from '@/server/policies/permissions';
import { createPackagingVariant } from '@/server/services/carton-catalog.service';
import { buildSnapshot } from '@/server/dal/snapshot';
import { stockMovements, supplierArrivals } from '@/server/db/schema';
import { bootstrap, type TestContext } from './helpers/context';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await bootstrap();
});

afterAll(async () => {
  await ctx.close();
});

/** Lit une liste de colonnes `text` via une requête SQL brute (DDL/énumérations). */
async function textRows(query: ReturnType<typeof sql>): Promise<string[]> {
  const result = (await ctx.db.execute(query)) as unknown as { rows?: Record<string, unknown>[] };
  const rows = result.rows ?? [];
  return rows.map((row) => String(Object.values(row)[0] ?? ''));
}

describe('AE. Vocabulaire « fournisseur » : plus aucune référence portuaire', () => {
  it('AE1 — les tables d’arrivage sont renommées et les anciennes n’existent plus', async () => {
    const tables = await textRows(
      sql`select table_name from information_schema.tables where table_schema = 'public'`
    );
    expect(tables).toContain('supplier_arrivals');
    expect(tables).toContain('supplier_arrival_lines');
    expect(tables).not.toContain('port_receipts');
    expect(tables).not.toContain('port_receipt_lines');

    const indexes = await textRows(
      sql`select indexname from pg_indexes where schemaname = 'public' and tablename in ('supplier_arrivals', 'supplier_arrival_lines')`
    );
    expect(indexes).toContain('supplier_arrivals_org_ref_uq');
    expect(indexes).toContain('supplier_arrivals_received_idx');
    expect(indexes).toContain('supplier_arrival_lines_product_idx');
    expect(indexes.some((name) => name.includes('port_receipt'))).toBe(false);
  });

  it('AE2 — les valeurs d’énumération PORT_RECEIPT deviennent SUPPLIER_ARRIVAL', async () => {
    const movementTypes = await textRows(
      sql`select e.enumlabel from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'stock_movement_type'`
    );
    expect(movementTypes).toContain('SUPPLIER_ARRIVAL');
    expect(movementTypes).not.toContain('PORT_RECEIPT');

    const anomalySources = await textRows(
      sql`select e.enumlabel from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'anomaly_source'`
    );
    expect(anomalySources).toContain('SUPPLIER_ARRIVAL');
    expect(anomalySources).not.toContain('PORT_RECEIPT');
  });

  it('AE3 — la commande RECORD_SUPPLIER_ARRIVAL crée un arrivage et un mouvement SUPPLIER_ARRIVAL', async () => {
    const variant = await createPackagingVariant(ctx.owner, {
      productId: ctx.products.maquereau.id,
      sku: `TEST-ARR-${Date.now()}`,
      label: 'Carton arrivage fournisseur',
      netWeightGrams: 18_000,
    });
    expect(variant.ok).toBe(true);
    if (!variant.ok) return;

    const result = await runCommand(ctx.central, {
      type: 'RECORD_SUPPLIER_ARRIVAL',
      input: {
        supplierName: 'Fournisseur Atlantique SARL',
        origin: 'Abidjan',
        packagingVariantId: variant.data.variantId,
        cartonsReceived: 4,
        cartonsCounted: 4,
        unitCostFcfa: 30_000,
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const receiptId = (result.data as { receiptId?: string }).receiptId ?? '';

    const [arrival] = await ctx.db.select().from(supplierArrivals).where(eq(supplierArrivals.id, receiptId));
    expect(arrival?.reference.startsWith('ARR-')).toBe(true);

    const movements = await ctx.db
      .select()
      .from(stockMovements)
      .where(and(eq(stockMovements.businessRef, arrival?.reference ?? ''), eq(stockMovements.type, 'SUPPLIER_ARRIVAL')));
    expect(movements).toHaveLength(1);
    expect(movements[0]?.qty).toBe(4);

    const snapshot = await buildSnapshot(ctx.central);
    expect(snapshot.supplierArrivals.some((entry) => entry.id === receiptId)).toBe(true);
    expect((snapshot as unknown as Record<string, unknown>).portReceipts).toBeUndefined();
  });

  it('AE4 — l’ancienne commande RECORD_PORT_RECEIPT est définitivement refusée', async () => {
    const result = await runCommand(ctx.central, { type: 'RECORD_PORT_RECEIPT', input: {} });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('Commande inconnue');
  });

  it('AE5 — la permission d’arrivage suit la nouvelle matrice', async () => {
    expect(ROLE_PERMISSIONS.OWNER).toContain('SUPPLIER_ARRIVAL_CREATE');
    expect(ROLE_PERMISSIONS.CENTRAL_MANAGER).toContain('SUPPLIER_ARRIVAL_CREATE');
    expect(ROLE_PERMISSIONS.SELLER).not.toContain('SUPPLIER_ARRIVAL_CREATE');
    expect(ROLE_PERMISSIONS.OWNER).not.toContain('PORT_RECEIPT_CREATE' as never);
  });
});
