import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readMigrationFiles } from 'drizzle-orm/migrator';

describe('Phase 4a — reprise d’une base existante à 0026', () => {
  it('0027 préserve un transfert historique sans fabriquer de réservation ni de source', async () => {
    const client = new PGlite();
    try {
      const migrations = readMigrationFiles({ migrationsFolder: 'drizzle' });
      expect(migrations.length).toBe(29);
      for (const migration of migrations.slice(0, 27)) {
        for (const statement of migration.sql) if (statement.trim()) await client.exec(statement);
      }
      const org = await client.query<{ id: string }>("INSERT INTO organizations(name) VALUES ('Migration locale') RETURNING id");
      const organizationId = org.rows[0]!.id;
      const site = await client.query<{ id: string }>("INSERT INTO sites(organization_id, code, name, type) VALUES ($1, 'CENTRAL', 'Central', 'CENTRAL_WAREHOUSE') RETURNING id", [organizationId]);
      const category = await client.query<{ id: string }>("INSERT INTO product_categories(organization_id, name) VALUES ($1, 'Poissons') RETURNING id", [organizationId]);
      const product = await client.query<{ id: string }>("INSERT INTO products(organization_id, category_id, sku, name, stock_unit) VALUES ($1, $2, 'UPGRADE', 'Tilapia', 'CARTON') RETURNING id", [organizationId, category.rows[0]!.id]);
      await client.query("INSERT INTO inventory_cartons(organization_id, product_id, carton_reference, net_weight_grams, current_site_id) VALUES ($1, $2, 'ESTIME-AVANT-0027', 17500, $3)", [organizationId, product.rows[0]!.id, site.rows[0]!.id]);
      const shop = await client.query<{id:string}>("INSERT INTO sites(organization_id,code,name,type) VALUES($1,'SHOP-UPGRADE','Boutique','SHOP') RETURNING id",[organizationId]);
      const user = await client.query<{id:string}>("INSERT INTO users(organization_id,name,email,password_hash,role,assigned_site_id) VALUES($1,'Central test','central-upgrade@example.invalid','fixture-only','CENTRAL_MANAGER',$2) RETURNING id",[organizationId,site.rows[0]!.id]);
      const request = await client.query<{id:string}>("INSERT INTO replenishment_requests(organization_id,reference,target_site_id,product_id,unit,proposed_qty,approved_qty,status,proposed_by) VALUES($1,'REQ-HISTORIQUE',$2,$3,'CARTON',1,1,'APPROVED',$4) RETURNING id",[organizationId,shop.rows[0]!.id,product.rows[0]!.id,user.rows[0]!.id]);
      const transfer = await client.query<{id:string}>("INSERT INTO stock_transfers(organization_id,reference,replenishment_request_id,source_site_id,destination_site_id,product_id,unit,approved_qty) VALUES($1,'TRF-HISTORIQUE',$2,$3,$4,$5,'CARTON',1) RETURNING id",[organizationId,request.rows[0]!.id,site.rows[0]!.id,shop.rows[0]!.id,product.rows[0]!.id]);
      const carton = await client.query<{id:string}>('SELECT id FROM inventory_cartons');
      await client.query("INSERT INTO stock_transfer_carton_items(transfer_id,inventory_carton_id,carton_reference_snapshot,net_weight_grams_snapshot) VALUES($1,$2,'ESTIME-AVANT-0027',17500)",[transfer.rows[0]!.id,carton.rows[0]!.id]);
      const beforeItems = await client.query<Record<string,unknown>>('SELECT * FROM stock_transfer_carton_items');
      const before = await client.query<Record<string, unknown>>('SELECT * FROM inventory_cartons');
      await client.exec('BEGIN');
      try {
        for (const statement of migrations[27]!.sql) if (statement.trim()) await client.exec(statement);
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
      const afterItems = await client.query<Record<string,unknown>>('SELECT * FROM stock_transfer_carton_items');
      const { source_lot_id, reservation_status, reserved_at, released_at, ...sameItem }=afterItems.rows[0]!;
      expect(sameItem).toEqual(beforeItems.rows[0]);
      expect(reservation_status).toBe('LEGACY');expect(source_lot_id).toBeNull();expect(reserved_at).toBeNull();expect(released_at).toBeNull();
      const requests = await client.query<{source_site_id:string|null}>('SELECT source_site_id FROM replenishment_requests');
      expect(requests.rows[0]!.source_site_id).toBeNull();
      await expect(client.exec('DELETE FROM stock_transfer_carton_items')).rejects.toThrow();
    } finally {
      await client.close();
    }
  });
});
