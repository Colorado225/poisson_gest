/**
 * Initialise un jeu de données de DÉMONSTRATION sur la base cible.
 * À réserver aux environnements de développement : refuse de s'exécuter si
 * APP_ENV=production ou si la base contient déjà des comptes.
 */
import 'dotenv/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { users } from '../src/server/db/schema';
import { seedDemoData } from '../src/server/db/seed';

async function main(): Promise<void> {
  if (process.env.APP_ENV === 'production' || process.env.NODE_ENV === 'production') {
    console.error('Seed de démonstration interdit sur un environnement de production.');
    process.exit(1);
  }
  const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL requis.');
    process.exit(1);
  }
  const pool = new Pool({ connectionString: url, max: 1, ...(/neon\.tech/.test(url) ? { ssl: { rejectUnauthorized: false } } : {}) });
  try {
    const db = drizzle(pool) as never as Parameters<typeof seedDemoData>[0];
    await migrate(drizzle(pool), { migrationsFolder: 'drizzle' });
    const existing = await drizzle(pool).select({ id: users.id }).from(users).limit(1);
    if (existing.length > 0) {
      console.log('La base contient déjà des comptes : seed ignoré.');
      return;
    }
    const result = await seedDemoData(db as never);
    console.log('Données de démonstration créées.', result);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error('Échec du seed :', error);
  process.exit(1);
});
