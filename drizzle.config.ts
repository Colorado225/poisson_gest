import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';

// DATABASE_URL_UNPOOLED is preferred for schema push/migration because DDL needs
// a direct (non transaction-pooled) connection on Supabase.
const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;

export default defineConfig({
  schema: './src/server/db/schema/index.ts',
  out: './drizzle',
  dialect: 'postgresql',
  verbose: true,
  strict: true,
  ...(url ? { dbCredentials: { url } } : {}),
});
