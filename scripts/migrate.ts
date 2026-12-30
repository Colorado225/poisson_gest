/**
 * Application des migrations Drizzle sur la base cible.
 *
 * Utilise DATABASE_URL_UNPOOLED (connexion directe) lorsqu'elle est disponible :
 * les opérations DDL sont plus fiables hors pooler sur Neon.
 */
import 'dotenv/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL (ou DATABASE_URL_UNPOOLED) est requis pour migrer.');
    process.exit(1);
  }
  const pool = new Pool({
    connectionString: url,
    max: 1,
    ...(/neon\.tech/.test(url) ? { ssl: { rejectUnauthorized: false } } : {}),
  });
  try {
    const db = drizzle(pool);
    await migrate(db, { migrationsFolder: 'drizzle' });
    console.log('Migrations appliquées.');
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error('Échec des migrations :', error);
  process.exit(1);
});
