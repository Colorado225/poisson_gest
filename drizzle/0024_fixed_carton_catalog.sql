-- Le catalogue accepte les nouveaux produits stockés en cartons.
-- Les unités des anciennes écritures ne sont pas converties : leur quantité
-- ne permet pas de déduire un nombre de cartons ni un poids de format fiable.
ALTER TABLE "products" DROP CONSTRAINT "products_unit_allowed";--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_unit_allowed"
  CHECK ("stock_unit" IN ('PIECE', 'KG', 'CARTON'));
