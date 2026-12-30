import "dotenv/config";
import { Pool } from "pg";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

async function checkTables() {
  const client = await pool.connect();
  try {
    console.log("Vérification des tables Neon Auth...\n");

    const tables = await client.query(`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'neon_auth'
      ORDER BY table_name
    `);

    console.log("Tables existantes dans neon_auth:");
    if (tables.rows.length === 0) {
      console.log("Aucune table trouvée dans le schéma neon_auth");
    } else {
      tables.rows.forEach((t) => console.log(`- ${t.table_name}`));
    }

    const rateLimitExists = await client.query(`
      SELECT EXISTS (
        SELECT FROM information_schema.tables 
        WHERE table_schema = 'neon_auth' 
        AND table_name = 'rate_limit_hits'
      )
    `);

    console.log(
      "\nTable rate_limit_hits existe:",
      rateLimitExists.rows[0].exists,
    );

    if (!rateLimitExists.rows[0].exists) {
      console.log("\nCréation de la table rate_limit_hits...");
      await client.query(`
        CREATE TABLE IF NOT EXISTS neon_auth.rate_limit_hits (
          id SERIAL PRIMARY KEY,
          bucket TEXT NOT NULL,
          count INTEGER DEFAULT 1,
          expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
        )
      `);
      console.log("✅ Table rate_limit_hits créée avec succès");
    }

    await client.query("COMMIT");
    console.log("\n✅ Vérification terminée");
  } catch (error) {
    console.error("Erreur:", error);
  } finally {
    client.release();
    await pool.end();
  }
}

checkTables();
