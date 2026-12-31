-- 0023 : vocabulaire « fournisseur » — les arrivages ne parlent plus du port.
--
-- Renommage EN PLACE (aucune donnée perdue, aucun DROP/CREATE) :
--   port_receipts       → supplier_arrivals
--   port_receipt_lines  → supplier_arrival_lines
-- Les contraintes, index et valeurs d'énumération suivent le même vocabulaire :
--   stock_movement_type.PORT_RECEIPT → SUPPLIER_ARRIVAL
--   anomaly_source.PORT_RECEIPT      → SUPPLIER_ARRIVAL
--
-- Les journaux immuables (audit_logs, stock_movements) ne sont jamais réécrits :
-- la renommage d'une valeur d'énumération est un changement de catalogue, pas un
-- UPDATE, et les actions d'audit historiques restent lisibles telles quelles.
ALTER TABLE "port_receipts" RENAME TO "supplier_arrivals";
--> statement-breakpoint
ALTER TABLE "port_receipt_lines" RENAME TO "supplier_arrival_lines";
--> statement-breakpoint
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT t.relname AS tbl, c.conname AS name
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname IN ('supplier_arrivals', 'supplier_arrival_lines', 'inventory_lots')
      AND c.conname LIKE '%port_receipt%'
  LOOP
    EXECUTE format(
      'ALTER TABLE public.%I RENAME CONSTRAINT %I TO %I',
      r.tbl,
      r.name,
      replace(
        replace(replace(r.name, 'port_receipt_lines', 'supplier_arrival_lines'), 'port_receipts', 'supplier_arrivals'),
        'port_receipt',
        'supplier_arrival'
      )
    );
  END LOOP;
END $$;
--> statement-breakpoint
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT indexname AS name
    FROM pg_indexes
    WHERE schemaname = 'public' AND indexname LIKE '%port_receipt%'
  LOOP
    EXECUTE format(
      'ALTER INDEX public.%I RENAME TO %I',
      r.name,
      replace(
        replace(replace(r.name, 'port_receipt_lines', 'supplier_arrival_lines'), 'port_receipts', 'supplier_arrivals'),
        'port_receipt',
        'supplier_arrival'
      )
    );
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TYPE "public"."stock_movement_type" RENAME VALUE 'PORT_RECEIPT' TO 'SUPPLIER_ARRIVAL';
--> statement-breakpoint
ALTER TYPE "public"."anomaly_source" RENAME VALUE 'PORT_RECEIPT' TO 'SUPPLIER_ARRIVAL';
