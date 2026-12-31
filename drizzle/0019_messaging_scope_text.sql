-- Phase 8 (R10) : scope de conversation enum -> texte libre.
-- L'enum conversation_scope figeait les codes 'SHOP_A'/'SHOP_B' en dur :
-- une boutique créée avec un autre code ne pouvait pas recevoir de message
-- ciblé. Les valeurs existantes (ALL, CENTRAL, SHOP_A, SHOP_B, DIRECT)
-- sont conservées telles quelles ; les nouvelles valeurs SHOP sont le
-- code fonctionnel de la boutique visée.
ALTER TABLE "conversations" ALTER COLUMN "scope" SET DATA TYPE text USING "scope"::text;--> statement-breakpoint
DROP TYPE "public"."conversation_scope";