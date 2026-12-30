-- Conversations directes : clé canonique de participants.
-- Deux binômes distincts ne doivent jamais partager un même fil, même au sein
-- d'un même établissement.
ALTER TABLE "conversations" ADD COLUMN IF NOT EXISTS "direct_key" text;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "conversations_direct_key_uq"
  ON "conversations" USING btree ("organization_id", "direct_key")
  WHERE "direct_key" IS NOT NULL;
