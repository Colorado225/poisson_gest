-- 0003 — Double tarification (prix pièce + prix kg par produit).
-- 1. L'index unique ouvert passe de (product_id) à (product_id, unit) : un
--    tarif actif PIECE et un tarif actif KG peuvent coexister par produit.
-- 2. reference_weight_grams_per_piece : poids physique moyen mesuré, clé de
--    conversion vente cross-unit <-> unité de stock canonique (defaut 0).
-- Backfill NON automatique, volontairement : aucune conversion inventee
-- (1 piece != 1 kg) et aucun second tarif fabrique. Le proprietaire
-- configure, pour chaque produit existant, le tarif manquant et le poids de
-- reference (ecran Catalogue et tarification) ; d'ici la, les ventes dans
-- l'unite non configuree sont refusees par le serveur. Les lignes de vente
-- historiques (sale_lines.unit/qty/prix fige) ne sont jamais touchees.
DROP INDEX "price_open_version_uq";--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "reference_weight_grams_per_piece" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "price_open_version_uq" ON "product_price_versions" USING btree ("product_id","unit") WHERE "product_price_versions"."effective_to" IS NULL;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "reference_weight_non_negative" CHECK ("products"."reference_weight_grams_per_piece" >= 0);