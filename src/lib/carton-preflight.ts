import { sql } from 'drizzle-orm';
import type { Database } from '../server/db/client';

/** Diagnostic administratif en lecture seule, jamais appelé par un écran vendeur. */
export async function collectCartonPreflight(db: Pick<Database, 'execute'>) {
  const structure = await db.execute<{ cartons: string | null; migrations: string | null }>(sql`
    SELECT to_regclass('public.inventory_cartons')::text AS cartons,
           to_regclass('drizzle.__drizzle_migrations')::text AS migrations
  `);
  const blockers: string[] = [];
  if (!structure.rows[0]?.cartons) return { ready: false, blockers: ['Table inventory_cartons absente.'], appliedMigrations: null, counts: null, projections: [] };
  const applied = structure.rows[0]?.migrations
    ? await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`)
    : null;
  const columns = await db.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'inventory_cartons'
    AND column_name IN ('weight_source', 'weight_verified_at', 'weight_verified_by')
  `);
  const hasEvidence = columns.rows[0]?.n === 3;
  const cartonCounts = await db.execute<{ total: number; unsold: number; unverified: number }>(sql`
    SELECT count(*)::int AS total,
      count(*) FILTER (WHERE status IN ('IN_STOCK', 'RETURNED', 'RESERVED', 'IN_TRANSIT'))::int AS unsold,
      count(*) FILTER (WHERE status IN ('IN_STOCK', 'RETURNED', 'RESERVED', 'IN_TRANSIT')
        AND ${hasEvidence ? sql`(weight_source <> 'MEASURED' OR weight_verified_at IS NULL OR weight_verified_by IS NULL)` : sql`true`})::int AS unverified
    FROM inventory_cartons
  `);
  const legacy = await db.execute<{ lots: number; movements: number; open_transfers: number; receipts: number }>(sql`
    SELECT
      (SELECT count(*)::int FROM inventory_lots WHERE unit <> 'CARTON' AND available_qty > 0) AS lots,
      (SELECT count(*)::int FROM stock_movements WHERE unit <> 'CARTON') AS movements,
      (SELECT count(*)::int FROM stock_transfers WHERE status NOT IN ('COMPLETED', 'CANCELLED', 'RECEIVED')) AS open_transfers,
      (SELECT count(*)::int FROM supplier_receipts WHERE status = 'PENDING_OWNER_VALIDATION') AS receipts
  `);
  // Comparaison par format ET par état : des écarts opposés ne s’annulent pas.
  const projections = await db.execute<{ organization_id: string; site_id: string; product_id: string; packaging_variant_id: string | null; available_qty: number; physical_qty: number }>(sql`
    WITH projected AS (
      SELECT organization_id, site_id, product_id, packaging_variant_id,
        available_qty::bigint AS qty, available_weight_grams::bigint AS grams,
        reserved_qty::bigint AS reserved, reserved_weight_grams::bigint AS reserved_grams,
        in_transit_qty::bigint AS transit, in_transit_weight_grams::bigint AS transit_grams
      FROM stock_balances WHERE packaging_variant_id IS NOT NULL
    ), physical AS (
      SELECT organization_id, current_site_id AS site_id, product_id, packaging_variant_id,
        count(*) FILTER (WHERE status IN ('IN_STOCK','RETURNED')) AS qty,
        coalesce(sum(net_weight_grams) FILTER (WHERE status IN ('IN_STOCK','RETURNED')),0) AS grams,
        count(*) FILTER (WHERE status = 'RESERVED') AS reserved,
        coalesce(sum(net_weight_grams) FILTER (WHERE status = 'RESERVED'),0) AS reserved_grams,
        count(*) FILTER (WHERE status = 'IN_TRANSIT') AS transit,
        coalesce(sum(net_weight_grams) FILTER (WHERE status = 'IN_TRANSIT'),0) AS transit_grams
      FROM inventory_cartons GROUP BY organization_id, current_site_id, product_id, packaging_variant_id
    )
    SELECT coalesce(p.organization_id,c.organization_id) AS organization_id,
      coalesce(p.site_id,c.site_id) AS site_id, coalesce(p.product_id,c.product_id) AS product_id,
      coalesce(p.packaging_variant_id,c.packaging_variant_id) AS packaging_variant_id,
      coalesce(p.qty,0) AS available_qty, coalesce(c.qty,0) AS physical_qty,
      coalesce(p.grams,0) AS available_grams, coalesce(c.grams,0) AS physical_grams,
      coalesce(p.reserved,0) AS reserved_qty, coalesce(c.reserved,0) AS physical_reserved_qty,
      coalesce(p.transit,0) AS transit_qty, coalesce(c.transit,0) AS physical_transit_qty
    FROM projected p FULL JOIN physical c ON p.organization_id=c.organization_id AND p.site_id=c.site_id
      AND p.product_id=c.product_id AND p.packaging_variant_id IS NOT DISTINCT FROM c.packaging_variant_id
    WHERE coalesce(p.qty,0)<>coalesce(c.qty,0) OR coalesce(p.grams,0)<>coalesce(c.grams,0)
      OR coalesce(p.reserved,0)<>coalesce(c.reserved,0) OR coalesce(p.reserved_grams,0)<>coalesce(c.reserved_grams,0)
      OR coalesce(p.transit,0)<>coalesce(c.transit,0) OR coalesce(p.transit_grams,0)<>coalesce(c.transit_grams,0)
    ORDER BY 1,2,3,4
  `);
  const lotReconciliation = await db.execute<{ divergent_carton_lots: number }>(sql`
    SELECT count(*)::int AS divergent_carton_lots FROM inventory_lots l WHERE l.unit='CARTON' AND (
      l.total_weight_grams IS NULL OR l.available_qty <> (SELECT count(*) FROM inventory_cartons c WHERE c.inventory_lot_id=l.id AND c.status IN ('IN_STOCK','RETURNED','RESERVED','IN_TRANSIT'))
      OR l.total_weight_grams <> (SELECT coalesce(sum(c.net_weight_grams),0) FROM inventory_cartons c WHERE c.inventory_lot_id=l.id AND c.status IN ('IN_STOCK','RETURNED','RESERVED','IN_TRANSIT'))
    )
  `);
  const prices = await db.execute<{ unpriced_products: number; overlapping_prices: number }>(sql`
    SELECT
      (SELECT count(DISTINCT c.product_id)::int FROM inventory_cartons c
        WHERE c.status IN ('IN_STOCK', 'RETURNED', 'RESERVED', 'IN_TRANSIT') AND NOT EXISTS (
          SELECT 1 FROM product_kg_price_versions p WHERE p.product_id = c.product_id
            AND p.organization_id = c.organization_id AND p.effective_from <= now()
            AND (p.effective_to IS NULL OR p.effective_to > now())
        )) AS unpriced_products,
      (SELECT count(*)::int FROM product_kg_price_versions p JOIN product_kg_price_versions q
        ON p.product_id = q.product_id AND p.id < q.id
        AND (p.effective_to IS NULL OR q.effective_from < p.effective_to)
        AND (q.effective_to IS NULL OR p.effective_from < q.effective_to)) AS overlapping_prices
  `);
  const reservationColumns = await db.execute<{ n:number }>(sql`
    SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema='public'
      AND ((table_name='stock_transfer_carton_items' AND column_name IN ('reservation_status','dispatched_at'))
        OR (table_name='replenishment_requests' AND column_name='source_site_id'))
  `);
  const reservations = reservationColumns.rows[0]?.n===3 ? await db.execute<{ untracked_transfers:number; orphan_reserved_cartons:number; untracked_dispatched_transfers:number; orphan_transit_cartons:number }>(sql`
    SELECT
      (SELECT count(*)::int FROM stock_transfers t WHERE t.status='PREPARING' AND
        (SELECT count(*) FROM stock_transfer_carton_items i WHERE i.transfer_id=t.id AND i.reservation_status='RESERVED')<>t.approved_qty) AS untracked_transfers,
      (SELECT count(*)::int FROM inventory_cartons c WHERE c.status='RESERVED' AND NOT EXISTS
        (SELECT 1 FROM stock_transfer_carton_items i WHERE i.inventory_carton_id=c.id AND i.reservation_status='RESERVED')) AS orphan_reserved_cartons,
      (SELECT count(*)::int FROM stock_transfers t WHERE t.status='DISPATCHED' AND
        (SELECT count(*) FROM stock_transfer_carton_items i WHERE i.transfer_id=t.id AND i.reservation_status='DISPATCHED')<>t.dispatched_qty) AS untracked_dispatched_transfers,
      (SELECT count(*)::int FROM inventory_cartons c WHERE c.status='IN_TRANSIT' AND NOT EXISTS
        (SELECT 1 FROM stock_transfer_carton_items i JOIN stock_transfers t ON t.id=i.transfer_id
         WHERE i.inventory_carton_id=c.id AND i.reservation_status='DISPATCHED' AND t.status='DISPATCHED'
           AND t.source_site_id=c.current_site_id AND c.inventory_lot_id=i.source_lot_id
           AND c.net_weight_grams=i.net_weight_grams_snapshot)) AS orphan_transit_cartons
  `) : null;
  if (!reservations) blockers.push('Migration des réservations nominatives absente : aucune bascule logistique autorisée.');
  if ((reservations?.rows[0]?.untracked_transfers ?? 0)>0) blockers.push(`${reservations!.rows[0]!.untracked_transfers} transfert(s) en préparation sans réservation nominative complète.`);
  if ((reservations?.rows[0]?.orphan_reserved_cartons ?? 0)>0) blockers.push(`${reservations!.rows[0]!.orphan_reserved_cartons} carton(s) réservés sans ligne nominative active.`);
  if ((reservations?.rows[0]?.untracked_dispatched_transfers ?? 0)>0) blockers.push(`${reservations!.rows[0]!.untracked_dispatched_transfers} transfert(s) expédiés sans sélection nominative complète.`);
  if ((reservations?.rows[0]?.orphan_transit_cartons ?? 0)>0) blockers.push(`${reservations!.rows[0]!.orphan_transit_cartons} carton(s) en transit sans expédition nominative cohérente.`);
  const counts = { ...cartonCounts.rows[0]!, ...legacy.rows[0]!, ...prices.rows[0]!, ...lotReconciliation.rows[0]!, ...(reservations?.rows[0] ?? { untracked_transfers:0, orphan_reserved_cartons:0, untracked_dispatched_transfers:0, orphan_transit_cartons:0 }) };
  if (counts.divergent_carton_lots > 0) blockers.push(`${counts.divergent_carton_lots} lot(s) cartons avec quantité/poids divergents ou poids absent.`);
  if (counts.unpriced_products > 0) blockers.push(`${counts.unpriced_products} poisson(s) en stock sans tarif/kg applicable.`);
  if (counts.overlapping_prices > 0) blockers.push(`${counts.overlapping_prices} chevauchement(s) tarifaire(s) à résoudre avant publication.`);
  if (!hasEvidence) blockers.push('Provenance des poids absente : migration de fiabilité nécessaire.');
  if (counts.unverified > 0) blockers.push(`${counts.unverified} carton(s) doivent être pesés et vérifiés avant commercialisation.`);
  if (counts.lots > 0) blockers.push(`${counts.lots} lot(s) avec stock historique non réconcilié.`);
  if (counts.open_transfers > 0) blockers.push(`${counts.open_transfers} transfert(s) ouverts à rapprocher individuellement.`);
  if (projections.rows.length > 0) blockers.push(`${projections.rows.length} projection(s) de stock divergent des cartons physiques.`);
  if (!applied) blockers.push('Journal des migrations absent : version de la base non établie.');
  return { ready: blockers.length === 0, blockers, appliedMigrations: applied?.rows[0]?.n ?? null, counts, projections: projections.rows };
}
