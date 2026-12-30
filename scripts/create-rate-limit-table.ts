import "dotenv/config";
import { Pool } from "pg";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

async function createRateLimitTable() {
  const client = await pool.connect();
  try {
    console.log(
      "Création de la table rate_limit_hits dans le schéma public...\n",
    );

    await client.query(`
      CREATE TABLE IF NOT EXISTS rate_limit_hits (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        bucket TEXT NOT NULL,
        identifier TEXT NOT NULL,
        hits INTEGER NOT NULL DEFAULT 1,
        window_start TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
        expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
        UNIQUE (bucket, identifier)
      )
    `);

    console.log("✅ Table rate_limit_hits créée avec succès");

    const indexes = await client.query(`
      SELECT indexname FROM pg_indexes WHERE tablename = 'rate_limit_hits'
    `);
    console.log(
      "\nIndex existants:",
      indexes.rows.map((i) => i.indexname),
    );

    console.log("\n✅ Opération terminée avec succès");
  } catch (error) {
    console.error("❌ Erreur:", error);
  } finally {
    client.release();
    await pool.end();
  }
}

createRateLimitTable();
