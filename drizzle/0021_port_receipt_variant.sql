-- Arrivages du port alignés sur le modèle carton-first : la ligne
-- d'arrivage référence le format de carton réceptionné ; le lot créé est
-- compté en cartons entiers (unité CARTON), comme les réceptions fournisseurs.
-- Colonne nullable : les anciennes lignes (packaging_version_id, lots
-- physiques) restent lisibles et aucune donnée n'est réécrite.
ALTER TABLE "port_receipt_lines" ADD COLUMN "packaging_variant_id" uuid;
--> statement-breakpoint
ALTER TABLE "port_receipt_lines" ADD CONSTRAINT "port_receipt_lines_packaging_variant_id_product_packaging_variants_id_fk" FOREIGN KEY ("packaging_variant_id") REFERENCES "product_packaging_variants"("id") ON DELETE SET NULL;
