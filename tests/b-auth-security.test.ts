import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { signIn, signInDemo, provisionOwner, changePassword } from '@/server/auth/auth.service';
import { assertPasswordStrength, hashPassword, verifyPassword } from '@/server/auth/password';
import { createUser, toggleUserActive } from '@/server/services/user.service';
import { userSessions, users } from '@/server/db/schema';
import { bootstrap, type TestContext } from './helpers/context';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await bootstrap();
});

afterAll(async () => {
  await ctx.close();
});

describe('B. Authentification et sécurité', () => {
  it('B1 — les mots de passe sont hachés (bcrypt) et vérifiables', async () => {
    const hash = await hashPassword('MotDePasse2026');
    expect(hash).not.toContain('MotDePasse2026');
    expect(hash.startsWith('$2')).toBe(true);
    expect(await verifyPassword('MotDePasse2026', hash)).toBe(true);
    expect(await verifyPassword('MotDePasse2027', hash)).toBe(false);
  });

  it('B2 — la robustesse du mot de passe est contrôlée', () => {
    expect(() => assertPasswordStrength('court')).toThrow();
    expect(() => assertPasswordStrength('sanschiffreuniquement')).toThrow();
    expect(() => assertPasswordStrength('MotDePasse2026')).not.toThrow();
  });

  it('B3 — un second propriétaire ne peut pas être provisionné', async () => {
    const result = await provisionOwner({
      email: 'autre.proprietaire@poissonnerie.ci',
      name: 'Autre propriétaire',
      password: 'MotDePasse2026',
    });
    expect(result.ok).toBe(false);
  });

  it('B4 — provisionOwner refuse un mot de passe faible sans lever d’exception', async () => {
    const result = await provisionOwner({ email: 'x@poissonnerie.ci', name: 'X', password: 'faible' });
    expect(result.ok).toBe(false);
  });

  it('B5 — seul le propriétaire crée des comptes, avec mot de passe temporaire unique', async () => {
    const refused = await createUser(ctx.sellerA, {
      name: 'Vendeur pirate',
      email: 'pirate@poissonnerie.ci',
      role: 'SELLER',
      assignedSiteId: ctx.sites.shopA,
    });
    expect(refused.ok).toBe(false);

    const created = await createUser(ctx.owner, {
      name: 'Nouvelle vendeuse',
      email: 'nouvelle.vendeuse@poissonnerie.ci',
      role: 'SELLER',
      assignedSiteId: ctx.sites.shopA,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.data.temporaryPassword.length).toBeGreaterThanOrEqual(10);

    const [row] = await ctx.db.select().from(users).where(eq(users.id, created.data.userId));
    expect(row?.passwordHash).toBeTruthy();
    expect(row?.passwordHash).not.toBe(created.data.temporaryPassword);
  });

  it('B6 — la connexion limite les tentatives répétées', async () => {
    const email = `inconnu-${Date.now()}@poissonnerie.ci`;
    let blocked = false;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const result = await signIn({ email, password: 'MauvaisMotDePasse1' });
      expect(result.ok).toBe(false);
      if (!result.ok && result.error.includes('Trop de tentatives')) {
        blocked = true;
        break;
      }
      if (!result.ok) expect(result.error).toBe('Adresse email ou mot de passe incorrect.');
    }
    expect(blocked).toBe(true);
  });

  it('B7 — la connexion de démonstration est désactivée hors moteur embarqué', async () => {
    const previous = process.env.DATABASE_URL;
    process.env.DATABASE_URL = 'postgres://demo:demo@localhost:5432/demo';
    try {
      const result = await signInDemo(ctx.owner.id);
      expect(result.ok).toBe(false);
    } finally {
      if (previous === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previous;
    }
  });

  it('B8 — la désactivation d’un compte révoque ses sessions', async () => {
    const created = await createUser(ctx.owner, {
      name: 'Vendeur temporaire',
      email: `temporaire-${Date.now()}@poissonnerie.ci`,
      role: 'SELLER',
      assignedSiteId: ctx.sites.shopB,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    await ctx.db.insert(userSessions).values({
      userId: created.data.userId,
      tokenHash: `hash-${Date.now()}`,
      sessionVersion: 1,
      expiresAt: new Date(Date.now() + 3_600_000),
    });

    const toggled = await toggleUserActive(ctx.owner, created.data.userId);
    expect(toggled.ok).toBe(true);
    const sessions = await ctx.db
      .select()
      .from(userSessions)
      .where(eq(userSessions.userId, created.data.userId));
    expect(sessions.filter((session) => session.revokedAt === null)).toHaveLength(0);
  });

  it('B9 — le changement de mot de passe exige l’ancien et révoque les sessions', async () => {
    const created = await createUser(ctx.owner, {
      name: 'Compte rotation',
      email: `rotation-${Date.now()}@poissonnerie.ci`,
      role: 'SELLER',
      assignedSiteId: ctx.sites.shopA,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const refused = await changePassword(created.data.userId, {
      currentPassword: 'mauvais',
      newPassword: 'NouveauMotDePasse2026',
    });
    expect(refused.ok).toBe(false);

    const accepted = await changePassword(created.data.userId, {
      currentPassword: created.data.temporaryPassword,
      newPassword: 'NouveauMotDePasse2026',
    });
    expect(accepted.ok).toBe(true);

    const [row] = await ctx.db.select().from(users).where(eq(users.id, created.data.userId));
    expect(row?.sessionVersion).toBe(2);
  });
});
