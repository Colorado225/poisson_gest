import "dotenv/config";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "../src/server/db/schema";

async function main() {
  const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL requis.");
    process.exit(1);
  }

  const pool = new Pool({
    connectionString: url,
    max: 1,
    ssl: { rejectUnauthorized: false },
  });

  try {
    const db = drizzle(pool, { schema });

    console.log("Vérification des tables existantes...");
    const tables = await pool.query(`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'public' 
      AND table_type = 'BASE TABLE'
    `);
    console.log(
      "Tables existantes:",
      tables.rows.map((r: any) => r.table_name).join(", "),
    );

    console.log("\nCréation de la table users...");
    await pool.query(`
      CREATE TABLE IF NOT EXISTS "users" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "organization_id" uuid NOT NULL,
        "name" text NOT NULL,
        "email" text NOT NULL,
        "password_hash" text NOT NULL,
        "role" text NOT NULL,
        "assigned_site_id" uuid,
        "session_version" integer DEFAULT 1 NOT NULL,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
        "last_login_at" timestamp with time zone
      )
    `);
    console.log("✅ Table users créée");

    console.log("\nCréation de la table organizations...");
    await pool.query(`
      CREATE TABLE IF NOT EXISTS "organizations" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "name" text NOT NULL,
        "timezone" text DEFAULT 'Africa/Abidjan' NOT NULL,
        "currency" text DEFAULT 'XOF' NOT NULL,
        "fiscal_country" text DEFAULT 'CI' NOT NULL,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
      )
    `);
    console.log("✅ Table organizations créée");

    console.log("\nCréation de la table sites...");
    await pool.query(`
      CREATE TABLE IF NOT EXISTS "sites" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "organization_id" uuid NOT NULL,
        "code" text NOT NULL,
        "name" text NOT NULL,
        "type" text NOT NULL,
        "location" text,
        "is_active" boolean DEFAULT true NOT NULL,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
        UNIQUE("organization_id", "code")
      )
    `);
    console.log("✅ Table sites créée");

    console.log("\n✅ Schéma de base créé avec succès !");
  } catch (error) {
    console.error("Erreur :", error);
    throw error;
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error("Échec :", error);
  process.exit(1);
});
