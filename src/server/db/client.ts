import 'server-only';
import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { drizzle as drizzleNodePg, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

/**
 * Type unique utilisé par tous les services.
 *
 * Le dialecte SQL est identique entre Neon (protocole PostgreSQL) et le moteur
 * embarqué PGlite utilisé pour le développement local et les tests. On expose
 * donc la signature `NodePgDatabase` aux services : une seule API typée, deux
 * moteurs, aucun `any`.
 */
export type Database = NodePgDatabase<typeof schema>;

export type DatabaseMode = 'neon' | 'embedded';

type DbGlobal = {
  __ppDb?: Database;
  __ppPool?: Pool;
  __ppPglite?: PGlite;
  __ppInit?: Promise<Database>;
  __ppMode?: DatabaseMode;
};

const globalForDb = globalThis as unknown as DbGlobal;

export function databaseMode(): DatabaseMode {
  return process.env.DATABASE_URL ? 'neon' : 'embedded';
}

export function databaseUrl(): string | null {
  return process.env.DATABASE_URL ?? null;
}

function createPool(url: string): Pool {
  const isNeon = /neon\.tech/.test(url);
  return new Pool({
    connectionString: url,
    max: Number(process.env.DATABASE_POOL_MAX ?? 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
    // Neon : le pooler impose TLS ; le certificat est vérifié par le pooler.
    ...(isNeon ? { ssl: { rejectUnauthorized: false } } : {}),
  });
}

/**
 * Vercel Fluid compute : le pool `pg` est attaché au cycle de vie de l'instance
 * (les connexions sont réutilisées entre requêtes et libérées proprement à la
 * mise en veille). No-op hors Vercel — voir la compétence `neon-postgres`.
 */
async function attachPoolToRuntime(pool: Pool): Promise<void> {
  try {
    const { attachDatabasePool } = await import('@vercel/functions');
    attachDatabasePool(pool);
  } catch {
    // Hors Vercel (dev local, tests, autre hébergeur) : rien à attacher.
  }
}

async function createDatabase(): Promise<Database> {
  const url = databaseUrl();

  if (url) {
    const pool = createPool(url);
    if (process.env.VERCEL) await attachPoolToRuntime(pool);
    globalForDb.__ppPool = pool;
    const db = drizzleNodePg(pool, { schema, casing: 'snake_case' });
    return db as unknown as Database;
  }

  // ── Développement local : moteur PostgreSQL embarqué (WASM) ────────────────
  // Aucune donnée de production n'y transite. Les migrations Drizzle y sont
  // appliquées automatiquement au démarrage.
  const configuredDir = process.env.PGLITE_DATA_DIR ?? '.data/pglite';
  // PGlite crée son répertoire sans `recursive` : on le prépare en absolu.
  let dataDir = configuredDir;
  if (!/^(memory|idb|opfs):/.test(configuredDir)) {
    const { mkdir } = await import('node:fs/promises');
    const { resolve } = await import('node:path');
    dataDir = resolve(configuredDir);
    await mkdir(dataDir, { recursive: true });
  }
  const client = new PGlite(dataDir);
  globalForDb.__ppPglite = client;
  const db = drizzlePglite(client, { schema, casing: 'snake_case' }) as unknown as Database;

  const { migrate } = await import('drizzle-orm/pglite/migrator');
  await migrate(db as never, { migrationsFolder: 'drizzle' });

  if (process.env.SEED_DEMO_DATA !== 'false') {
    const { seedDemoDataIfEmpty } = await import('./seed');
    await seedDemoDataIfEmpty(db);
  }

  return db;
}

/**
 * Retourne l'instance Drizzle unique du processus (singleton) après avoir
 * garanti que le schéma de développement est à jour.
 */
export async function getDb(): Promise<Database> {
  if (globalForDb.__ppDb) return globalForDb.__ppDb;
  if (!globalForDb.__ppInit) {
    globalForDb.__ppMode = databaseMode();
    globalForDb.__ppInit = createDatabase().then((db) => {
      globalForDb.__ppDb = db;
      return db;
    });
  }
  return globalForDb.__ppInit;
}

/** Fermeture propre (tests, scripts). */
export async function closeDb(): Promise<void> {
  const pool = globalForDb.__ppPool;
  const client = globalForDb.__ppPglite;
  globalForDb.__ppDb = undefined;
  globalForDb.__ppInit = undefined;
  if (pool) await pool.end();
  if (client) await client.close();
  globalForDb.__ppPool = undefined;
  globalForDb.__ppPglite = undefined;
}

export { schema };
