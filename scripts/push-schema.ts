import "dotenv/config";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "../src/server/db/schema";
import { migrate } from "drizzle-orm/node-postgres/migrator";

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
    console.log("Poussée du schéma vers la base de données...");

    await migrate(db, { migrationsFolder: "drizzle" });
    console.log("✅ Schéma synchronisé avec succès !");
  } catch (error) {
    console.error("Erreur lors de la synchronisation :", error);
    throw error;
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error("Échec :", error);
  process.exit(1);
});
