/**
 * Création sécurisée du premier compte propriétaire.
 *
 * Aucun mot de passe n'est présent dans le dépôt : il est lu depuis
 * OWNER_PASSWORD, ou généré aléatoirement puis affiché une seule fois.
 *
 * Usage :
 *   OWNER_EMAIL=... OWNER_NAME=... OWNER_PASSWORD=... npm run db:create-owner
 */
import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { ensureOrganization } from '../src/server/services/organization.service';
import { hashPassword } from '../src/server/auth/password';
import { users } from '../src/server/db/schema';
import { eq } from 'drizzle-orm';

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL (ou DATABASE_URL_UNPOOLED) est requis.');
    process.exit(1);
  }

  const email = (process.env.OWNER_EMAIL ?? '').trim().toLowerCase();
  const name = (process.env.OWNER_NAME ?? '').trim();
  if (!email || !name) {
    console.error('OWNER_EMAIL et OWNER_NAME sont requis.');
    process.exit(1);
  }

  let password = process.env.OWNER_PASSWORD ?? '';
  let generated = false;
  if (!password) {
    password = randomBytes(15).toString('base64url');
    generated = true;
  }
  if (password.length < 10) {
    console.error('OWNER_PASSWORD doit contenir au moins 10 caractères.');
    process.exit(1);
  }

  const pool = new Pool({ connectionString: url, max: 1, ...(/neon\.tech/.test(url) ? { ssl: { rejectUnauthorized: false } } : {}) });
  try {
    const db = drizzle(pool);
    await migrate(db, { migrationsFolder: 'drizzle' });
    const organization = await ensureOrganization(db as never);

    const [existingOwner] = await db.select().from(users).where(eq(users.role, 'OWNER')).limit(1);
    if (existingOwner) {
      console.error('Un compte propriétaire existe déjà.');
      process.exit(1);
    }
    const [existingEmail] = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    if (existingEmail) {
      console.error('Cette adresse email est déjà utilisée.');
      process.exit(1);
    }

    const [created] = await db
      .insert(users)
      .values({
        organizationId: organization.id,
        name,
        email,
        passwordHash: await hashPassword(password),
        role: 'OWNER',
        assignedSiteId: null,
      })
      .returning({ id: users.id });

    console.log('Compte propriétaire créé :', created?.id);
    if (generated) {
      console.log('Mot de passe temporaire (affiché une seule fois) :', password);
      console.log('Changez-le après la première connexion.');
    }
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error('Échec de la création du propriétaire :', error);
  process.exit(1);
});
