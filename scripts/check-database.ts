/**
 * Preflight base distante : vérifie que l'instance PostgreSQL (Supabase) est
 * joignable, migrée et exploitable par l'application — avant tout déploiement.
 *
 *   npm run db:preflight            # utilise DATABASE_URL_UNPOOLED, sinon DATABASE_URL
 *
 * Code retour non nul au premier contrôle en échec (utilisable en CI/CD).
 */
import { config as loadEnv } from 'dotenv';
import { Pool } from 'pg';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';

// Next.js lit `.env.local` en premier ; on reproduit cet ordre pour le script.
loadEnv({ path: '.env.local', quiet: true });
loadEnv({ quiet: true });

type Check = { label: string; ok: boolean; detail: string };

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
  if (!url) {
    console.error('✖ DATABASE_URL (ou DATABASE_URL_UNPOOLED) est absent : rien à vérifier.');
    process.exit(1);
  }

  const pooled = /\.pooler\.supabase\.com/.test(url) || /-pooler/.test(url);
  const checks: Check[] = [];
  // TLS piloté par `sslmode=require` dans l'URL de connexion.
  const pool = new Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 10_000 });
  const db = drizzle(pool);

  try {
    const started = Date.now();
    const version = await db.execute<{ version: string }>(sql`select version() as version`);
    checks.push({
      label: 'Connexion PostgreSQL',
      ok: true,
      detail: `${Date.now() - started} ms — ${String(version.rows[0]?.version ?? '').split(',')[0]}`,
    });

    const tables = await db.execute<{ table_name: string }>(
      sql`select table_name from information_schema.tables where table_schema = 'public'`
    );
    checks.push({
      label: 'Schéma applicatif',
      ok: tables.rows.length > 0,
      detail: `${tables.rows.length} tables publiques`,
    });

    // La table de suivi Drizzle ne contient que (id, hash, created_at) : compter
    // les lignes suffit. `to_regclass` évite une erreur SQL si le schéma est absent
    // (base neuve), afin de rapporter un diagnostic explicite plutôt qu'un échec
    // de connexion trompeur.
    const migrations = await db.execute<{ applied: string | null }>(
      sql`select case
            when to_regclass('drizzle.__drizzle_migrations') is null then null
            else (select count(*)::text from drizzle.__drizzle_migrations)
          end as applied`
    );
    const appliedRaw = migrations.rows[0]?.applied ?? null;
    const applied = appliedRaw === null ? 0 : Number(appliedRaw);
    checks.push({
      label: 'Migrations Drizzle',
      ok: appliedRaw !== null && applied >= 3,
      detail: appliedRaw === null ? 'table de suivi absente — lancer db:migrate' : `${applied} migration(s) appliquée(s)`,
    });

    const sales = await db.execute<{ count: string }>(sql`select count(*)::text as count from sales`);
    checks.push({
      label: 'Données métier',
      ok: true,
      detail: `${sales.rows[0]?.count ?? '0'} vente(s) en base`,
    });

    const cartons = await db.execute<{ count: string | null }>(
      sql`select case
            when to_regclass('public.inventory_cartons') is null then null
            else (select count(*)::text from public.inventory_cartons)
          end as count`
    );
    const cartonCount = cartons.rows[0]?.count ?? null;
    checks.push({
      label: 'Cartons physiques (prix au kg)',
      ok: cartonCount !== null,
      detail:
        cartonCount === null
          ? 'tables de la refonte cartons absentes — migration 0022_carton_physical_kg requise'
          : `${cartonCount} carton(s) tracé(s)`,
    });

    checks.push({
      label: 'Chaîne de connexion',
      ok: true,
      detail: pooled ? 'poolée (Supavisor, port 6543) — appropriée au runtime applicatif' : 'directe (port 5432) — appropriée aux migrations',
    });
  } catch (error) {
    checks.push({
      label: 'Connexion PostgreSQL',
      ok: false,
      detail: error instanceof Error ? error.message : 'erreur inconnue',
    });
  } finally {
    await pool.end();
  }

  for (const check of checks) {
    console.log(`${check.ok ? '✔' : '✖'} ${check.label} : ${check.detail}`);
  }

  if (pooled) {
    console.log('ℹ Les migrations doivent tourner sur la connexion directe (DATABASE_URL_UNPOOLED).');
  }
  process.exit(checks.every((check) => check.ok) ? 0 : 1);
}

main().catch((error) => {
  console.error('✖ Preflight interrompu :', error instanceof Error ? error.message : error);
  process.exit(1);
});
