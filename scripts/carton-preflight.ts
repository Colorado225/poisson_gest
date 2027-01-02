/** Aucun DDL, aucune migration automatique, aucun seed. Connexion explicitement READ ONLY. */
import { config } from 'dotenv';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { collectCartonPreflight } from '../src/lib/carton-preflight';

config({ path: '.env.local', quiet: true });
config({ quiet: true });
const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
if (!url) {
  console.error('Diagnostic non exécuté : DATABASE_URL_UNPOOLED ou DATABASE_URL absent. Aucune donnée cible vérifiée.');
  process.exitCode = 1;
} else {
  const pool = new Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 10000 });
  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN READ ONLY');
      const report = await collectCartonPreflight(drizzle(client));
      console.log(JSON.stringify(report, null, 2));
      if (!report.ready) process.exitCode = 2;
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  } catch {
    console.error('Diagnostic de la base cible impossible. Vérifiez la connexion et les migrations requises. Aucune correction automatique effectuée.');
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
