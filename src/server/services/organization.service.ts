import 'server-only';
import { asc, eq } from 'drizzle-orm';
import { getDb, type Database } from '../db/client';
import { organizations, sites } from '../db/schema';
import type { Site } from '@/lib/erp/types';

export const DEFAULT_ORGANIZATION = {
  name: 'PoissonneriePro CI',
  country: 'Côte d’Ivoire',
  city: 'Abidjan',
  currency: 'FCFA',
} as const;

export const DEFAULT_SITES = [
  { code: 'CENTRAL', name: 'Entrepôt central — Vridi', type: 'CENTRAL_WAREHOUSE' as const, location: 'Zone portuaire de Vridi, Abidjan' },
  { code: 'SHOP_A', name: 'Boutique A — Cocody', type: 'SHOP' as const, location: 'Cocody Angré, Abidjan' },
  { code: 'SHOP_B', name: 'Boutique B — Yopougon', type: 'SHOP' as const, location: 'Yopougon Niangon, Abidjan' },
];

/**
 * Garantit l'existence de l'organisation et de ses trois établissements.
 * Idempotent : utilisé par l'initialisation, la commande propriétaire et le seed.
 */
export async function ensureOrganization(dbOverride?: Database): Promise<{ id: string }> {
  const db = dbOverride ?? (await getDb());
  const existing = await db.select().from(organizations).limit(1);
  if (existing[0]) {
    await ensureSites(db, existing[0].id);
    return { id: existing[0].id };
  }
  const [created] = await db.insert(organizations).values({ ...DEFAULT_ORGANIZATION }).returning({ id: organizations.id });
  if (!created) throw new Error('Création de l’organisation impossible.');
  await ensureSites(db, created.id);
  return { id: created.id };
}

async function ensureSites(db: Database, organizationId: string): Promise<void> {
  const rows = await db.select().from(sites).where(eq(sites.organizationId, organizationId));
  for (const definition of DEFAULT_SITES) {
    if (rows.some((row) => row.code === definition.code)) continue;
    await db.insert(sites).values({
      organizationId,
      code: definition.code,
      name: definition.name,
      type: definition.type,
      location: definition.location,
    });
  }
}

export async function listSites(organizationId: string): Promise<Site[]> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(sites)
    .where(eq(sites.organizationId, organizationId))
    .orderBy(asc(sites.type), asc(sites.name));
  return rows.map((row) => ({
    id: row.id,
    organizationId: row.organizationId,
    code: row.code as Site['code'],
    name: row.name,
    type: row.type,
    location: row.location,
    isActive: row.isActive,
  }));
}

export async function requireSiteByCode(organizationId: string, code: string): Promise<Site> {
  const all = await listSites(organizationId);
  const site = all.find((item) => item.code === code);
  if (!site) throw new Error(`Établissement introuvable : ${code}.`);
  return site;
}

export async function requireCentralWarehouse(organizationId: string): Promise<Site> {
  return requireSiteByCode(organizationId, 'CENTRAL');
}
