import 'server-only';
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import { organizations, sites } from '../db/schema';
import type { Site } from '@/lib/erp/types';
import type { Actor } from '../policies/permissions';
import { assertPermission } from '../policies/permissions';
import { recordAudit } from './audit.service';
import { fail, ok, toUserMessage, type Result } from './result';

export const DEFAULT_ORGANIZATION = {
  name: 'PoissonneriePro CI',
  country: 'Côte d’Ivoire',
  city: 'Abidjan',
  currency: 'FCFA',
} as const;

/**
 * Mentions portées par les documents de vente.
 *
 * Les prix du système sont **TTC** : le taux de TVA sert uniquement à extraire
 * la part de taxe déjà comprise dans le total net. Un taux à 0 affiche le
 * document sans ventilation de TVA.
 */
const fiscalSettingsSchema = z
  .object({
    legalName: z.string().trim().max(120, 'Raison sociale trop longue.'),
    taxId: z.string().trim().toUpperCase().max(20, 'NCC trop long.'),
    tradeRegister: z.string().trim().toUpperCase().max(40, 'RCCM trop long.'),
    phone: z.string().trim().max(30, 'Téléphone trop long.'),
    address: z.string().trim().max(180, 'Adresse trop longue.'),
    vatRatePercent: z.number().int().min(0, 'Taux de TVA invalide.').max(30, 'Taux de TVA invalide.'),
    receiptFooter: z.string().trim().max(220, 'Mention de pied de ticket trop longue.'),
  })
  .refine((value) => value.taxId === '' || /^\d{7,9}[A-Z]$/.test(value.taxId), {
    message: 'NCC invalide : 7 à 9 chiffres suivis d’une lettre (ex. 1959311M).',
    path: ['taxId'],
  })
  .refine((value) => value.tradeRegister === '' || /^CI-[A-Z]{3}-\d{4}-[A-Z]-\d{4,6}$/.test(value.tradeRegister), {
    message: 'RCCM invalide : format attendu CI-ABJ-2021-B-04217.',
    path: ['tradeRegister'],
  })
  .refine((value) => value.phone === '' || /^\+?[0-9 ]{8,20}$/.test(value.phone), {
    message: 'Téléphone invalide : chiffres, espaces et « + » uniquement.',
    path: ['phone'],
  });

/** Met à jour les mentions fiscales de l'organisation (propriétaire seul). */
export async function updateFiscalSettings(actor: Actor, input: unknown): Promise<Result<null>> {
  try {
    assertPermission(actor, 'ORG_SETTINGS_MANAGE');
  } catch (error) {
    return fail(toUserMessage(error));
  }

  const parsed = fiscalSettingsSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Mentions invalides.');

  try {
    const db = await getDb();
    await db
      .update(organizations)
      .set({
        legalName: parsed.data.legalName,
        taxId: parsed.data.taxId,
        tradeRegister: parsed.data.tradeRegister,
        phone: parsed.data.phone,
        address: parsed.data.address,
        vatRatePercent: parsed.data.vatRatePercent,
        receiptFooter: parsed.data.receiptFooter,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, actor.organizationId));

    await recordAudit({
      actor,
      action: 'ORG_SETTINGS_UPDATED',
      entityType: 'organization',
      entityId: actor.organizationId,
      summary: `Mentions fiscales mises à jour (NCC ${parsed.data.taxId || 'non renseigné'}, TVA ${parsed.data.vatRatePercent} %).`,
      metadata: { ...parsed.data },
    });
    return ok(null);
  } catch (error) {
    return fail(toUserMessage(error));
  }
}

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
