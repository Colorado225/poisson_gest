import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readMigrationFiles } from 'drizzle-orm/migrator';

describe('Phase 3b — reprise d’une base existante à 0025', () => {
  it('0026 préserve le carton estimé et ne fabrique aucun événement ni preuve', async () => {
    const client = new PGlite();
    try {
      const migrations = readMigrationFiles({ migrationsFolder: 'drizzle' });
      expect(migrations.length).toBe(29);
      for (const migration of migrations.slice(0, 26)) {
        for (const statement of migration.sql) if (statement.trim()) await client.exec(statement);
      }
      const org = await client.query<{ id: string }>("INSERT INTO organizations(name) VALUES ('Migration locale') RETURNING id");
      const organizationId = org.rows[0]!.id;
      const site = await client.query<{ id: string }>("INSERT INTO sites(organization_id, code, name, type) VALUES ($1, 'CENTRAL', 'Central', 'CENTRAL_WAREHOUSE') RETURNING id", [organizationId]);
      const category = await client.query<{ id: string }>("INSERT INTO product_categories(organization_id, name) VALUES ($1, 'Poissons') RETURNING id", [organizationId]);
      const product = await client.query<{ id: string }>("INSERT INTO products(organization_id, category_id, sku, name, stock_unit) VALUES ($1, $2, 'UPGRADE', 'Tilapia', 'CARTON') RETURNING id", [organizationId, category.rows[0]!.id]);
      await client.query("INSERT INTO inventory_cartons(organization_id, product_id, carton_reference, net_weight_grams, current_site_id) VALUES ($1, $2, 'ESTIME-AVANT-0026', 17500, $3)", [organizationId, product.rows[0]!.id, site.rows[0]!.id]);
      const before = await client.query<Record<string, unknown>>('SELECT * FROM inventory_cartons');
      await client.exec('BEGIN');
      try {
        for (const statement of migrations[26]!.sql) if (statement.trim()) await client.exec(statement);
        await client.exec('COMMIT');
      } catch (error) {
        await client.exec('ROLLBACK');
        throw error;
      }
      const after = await client.query<Record<string, unknown>>('SELECT * FROM inventory_cartons');
      expect(after.rows).toHaveLength(1);
      expect(after.rows).toEqual(before.rows);
      expect(after.rows[0]!.weight_source).toBe('LEGACY_ESTIMATED');
      expect(after.rows[0]!.weight_verified_at).toBeNull();
      const events = await client.query<{ n: number }>('SELECT count(*)::int AS n FROM carton_inventory_events');
      expect(events.rows[0]!.n).toBe(0);
    } finally {
      await client.close();
    }
  });
});
