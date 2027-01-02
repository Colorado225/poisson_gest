import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readMigrationFiles } from 'drizzle-orm/migrator';

describe('Phase 4b1 — reprise d’une base existante à 0027', () => {
  it('0028 préserve les lignes LEGACY et RESERVED sans fabriquer d’expédition', async () => {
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
      for (const statement of migrations[27]!.sql) if (statement.trim()) await client.exec(statement);
      const owner=await client.query<{id:string}>("INSERT INTO users(organization_id,name,email,password_hash,role) VALUES($1,'Owner test','owner-upgrade@example.invalid','fixture-only','OWNER') RETURNING id",[organizationId]);
      const variant=await client.query<{id:string}>("INSERT INTO product_packaging_variants(organization_id,product_id,sku,label,net_weight_grams) VALUES($1,$2,'PHYS','Format physique',12000) RETURNING id",[organizationId,product.rows[0]!.id]);
      const lot=await client.query<{id:string}>("INSERT INTO inventory_lots(organization_id,lot_code,product_id,site_id,packaging_variant_id,received_at,unit,received_qty,available_qty,unit_cost,total_weight_grams) VALUES($1,'LOT-PHYS',$2,$3,$4,now(),'CARTON',1,1,9000,17000) RETURNING id",[organizationId,product.rows[0]!.id,site.rows[0]!.id,variant.rows[0]!.id]);
      const measured=await client.query<{id:string}>("INSERT INTO inventory_cartons(organization_id,product_id,packaging_variant_id,inventory_lot_id,carton_reference,net_weight_grams,current_site_id,status,weight_source,weight_verified_by,weight_verified_at) VALUES($1,$2,$3,$4,'MESURE-AVANT-0028',17000,$5,'RESERVED','MEASURED',$6,now()) RETURNING id",[organizationId,product.rows[0]!.id,variant.rows[0]!.id,lot.rows[0]!.id,site.rows[0]!.id,owner.rows[0]!.id]);
      const namedRequest=await client.query<{id:string}>("INSERT INTO replenishment_requests(organization_id,reference,source_site_id,target_site_id,product_id,packaging_variant_id,unit,proposed_qty,approved_qty,status,proposed_by,decided_by) VALUES($1,'REQ-NOMINATIVE',$2,$3,$4,$5,'CARTON',1,1,'APPROVED',$6,$7) RETURNING id",[organizationId,site.rows[0]!.id,shop.rows[0]!.id,product.rows[0]!.id,variant.rows[0]!.id,user.rows[0]!.id,owner.rows[0]!.id]);
      await client.query("INSERT INTO replenishment_approvals(request_id,decision,proposed_qty,approved_qty,decided_by) VALUES($1,'APPROVE',1,1,$2)",[namedRequest.rows[0]!.id,owner.rows[0]!.id]);
      const namedTransfer=await client.query<{id:string}>("INSERT INTO stock_transfers(organization_id,reference,replenishment_request_id,source_site_id,destination_site_id,product_id,packaging_variant_id,unit,approved_qty) VALUES($1,'TRF-NOMINATIF',$2,$3,$4,$5,$6,'CARTON',1) RETURNING id",[organizationId,namedRequest.rows[0]!.id,site.rows[0]!.id,shop.rows[0]!.id,product.rows[0]!.id,variant.rows[0]!.id]);
      await client.query("INSERT INTO stock_transfer_carton_items(transfer_id,inventory_carton_id,source_lot_id,reservation_status,reserved_at,carton_reference_snapshot,net_weight_grams_snapshot) VALUES($1,$2,$3,'RESERVED',now(),'MESURE-AVANT-0028',17000)",[namedTransfer.rows[0]!.id,measured.rows[0]!.id,lot.rows[0]!.id]);
      const beforeItems=await client.query<Record<string,unknown>>('SELECT * FROM stock_transfer_carton_items ORDER BY id');
      const before=await client.query<Record<string,unknown>>('SELECT * FROM inventory_cartons ORDER BY id');
      const beforeTransfers=await client.query<Record<string,unknown>>('SELECT * FROM stock_transfers ORDER BY id');
      await client.exec('BEGIN');
      try {
        for (const statement of migrations[28]!.sql) if (statement.trim()) await client.exec(statement);
        await client.exec('COMMIT');
      } catch (error) {
        await client.exec('ROLLBACK');
        throw error;
      }
      const after=await client.query<Record<string,unknown>>('SELECT * FROM inventory_cartons ORDER BY id');expect(after.rows).toEqual(before.rows);
      const afterItems=await client.query<Record<string,unknown>>('SELECT * FROM stock_transfer_carton_items ORDER BY id');
      expect(afterItems.rows.map(({dispatched_at,...row})=>{expect(dispatched_at).toBeNull();return row;})).toEqual(beforeItems.rows);
      expect(afterItems.rows.map(r=>r.reservation_status).sort()).toEqual(['LEGACY','RESERVED']);
      const transfers=await client.query<Record<string,unknown>>('SELECT * FROM stock_transfers ORDER BY id');
      expect(transfers.rows.map(({dispatch_note,...row})=>{expect(dispatch_note).toBe('');return row;})).toEqual(beforeTransfers.rows);
      await expect(client.exec("UPDATE stock_transfers SET status='DISPATCHED',dispatched_qty=1")).rejects.toThrow();
      await expect(client.exec("DELETE FROM stock_transfer_carton_items")).rejects.toThrow();
    } finally {
      await client.close();
    }
  });
});
