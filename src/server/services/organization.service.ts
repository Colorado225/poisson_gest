import 'server-only';
import { and, asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import { organizations, sites, users } from '../db/schema';
import type { Site } from '@/lib/erp/types';
import type { Actor } from '../policies/permissions';
import { assertPermission, BusinessRuleError } from '../policies/permissions';
import { recordAudit } from './audit.service';
import { insertUserWithSideEffects } from './user.service';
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
  { code: 'CENTRAL', name: 'Entrepôt central — Vridi', type: 'CENTRAL_WAREHOUSE' as const, location: 'Vridi, Abidjan' },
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
    cartonSalesActivatedAt: row.cartonSalesActivatedAt?.toISOString() ?? null,
  }));
}

/**
 * Établissements actifs affichés publiquement (page de connexion).
 * Lecture seule : contrairement à `ensureOrganization`, cette fonction ne
 * crée jamais les établissements par défaut — la liste reflète exactement
 * ceux que le propriétaire a créés.
 */
export async function listPublicSites(): Promise<Site[]> {
  const db = await getDb();
  const [organization] = await db.select({ id: organizations.id }).from(organizations).limit(1);
  if (!organization) return [];
  const all = await listSites(organization.id);
  return all.filter((site) => site.isActive);
}

export async function requireSiteByCode(organizationId: string, code: string): Promise<Site> {
  const all = await listSites(organizationId);
  const site = all.find((item) => item.code === code);
  if (!site) throw new Error(`Établissement introuvable : ${code}.`);
  return site;
}

export async function requireCentralWarehouse(organizationId: string): Promise<Site> {
  const all = await listSites(organizationId);
  const site = all.find((item) => item.type === 'CENTRAL_WAREHOUSE');
  if (!site) throw new Error('Entrepôt central introuvable.');
  return site;
}

const createSiteSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Nom de l’établissement requis (2 caractères minimum).')
    .max(120, 'Nom trop long (120 caractères maximum).'),
  // Code fonctionnel : convention CENTRAL / SHOP_A / SHOP_B… normalisé en majuscules.
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(
      /^[A-Z][A-Z0-9_]{1,19}$/,
      'Code invalide : 2 à 20 caractères (lettres majuscules, chiffres et _), en commençant par une lettre.'
    ),
  type: z.enum(['CENTRAL_WAREHOUSE', 'SHOP']),
  location: z.string().trim().max(180, 'Localisation trop longue (180 caractères maximum).').optional().default(''),
  // Responsable créé dans la même transaction (recommandé) : seule son
  // identité est fournie — le rôle est déduit du type d'établissement côté
  // serveur et le mot de passe temporaire est généré automatiquement.
  manager: z
    .object({
      name: z.string().trim().min(2, 'Nom du responsable requis (2 caractères minimum).').max(80),
      email: z.string().trim().toLowerCase().email('Adresse email du responsable invalide.'),
    })
    .optional(),
});

/**
 * Création d'un établissement par le propriétaire, avec création atomique et
 * optionnelle du compte de son responsable dans la même transaction.
 *
 * Règles métier (les index uniques en base font office de dernier rempart en
 * cas d'écritures concurrentes) : code unique au sein de l'organisation et un
 * seul entrepôt central par organisation. La dépendance va de
 * l'établissement vers le compte (un responsable exige un établissement de
 * rattachement, revérifié ici) : le responsable peut donc être créé dans la
 * même opération, sans jamais pouvoir la précéder. En cas d'échec sur le
 * responsable (email déjà utilisé…), l'établissement n'est pas créé.
 */
export async function createSite(
  actor: Actor,
  input: unknown
): Promise<Result<{ siteId: string; code: string; managerUserId?: string; temporaryPassword?: string }>> {
  try {
    assertPermission(actor, 'ORG_SETTINGS_MANAGE');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = createSiteSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Établissement invalide.');

  const db = await getDb();
  const { code, type, manager } = parsed.data;

  const [duplicate] = await db
    .select({ id: sites.id })
    .from(sites)
    .where(and(eq(sites.organizationId, actor.organizationId), eq(sites.code, code)))
    .limit(1);
  if (duplicate) {
    return fail(`Le code « ${code} » est déjà utilisé par un établissement de l’organisation.`);
  }

  if (type === 'CENTRAL_WAREHOUSE') {
    const [existingCentral] = await db
      .select({ id: sites.id, name: sites.name })
      .from(sites)
      .where(and(eq(sites.organizationId, actor.organizationId), eq(sites.type, 'CENTRAL_WAREHOUSE')))
      .limit(1);
    if (existingCentral) {
      return fail(
        `Un entrepôt central existe déjà (« ${existingCentral.name} ») : un seul entrepôt central est autorisé par organisation.`
      );
    }
  }

  if (manager) {
    const [duplicateEmail] = await db
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.email}) = ${manager.email}`)
      .limit(1);
    if (duplicateEmail) return fail('Cette adresse email est déjà utilisée.');
  }

  try {
    return await db.transaction(async (tx) => {
      const [createdSite] = await tx
        .insert(sites)
        .values({
          organizationId: actor.organizationId,
          code,
          name: parsed.data.name,
          type,
          location: parsed.data.location,
          isActive: true,
        })
        .returning({ id: sites.id });
      if (!createdSite) throw new BusinessRuleError('Création de l’établissement impossible.');

      await recordAudit(
        {
          actor,
          action: 'SITE_CREATED',
          entityType: 'site',
          entityId: createdSite.id,
          summary: `Établissement ${parsed.data.name} (${code}, ${type === 'CENTRAL_WAREHOUSE' ? 'entrepôt central' : 'boutique'}) créé.`,
        },
        tx
      );

      if (!manager) return ok({ siteId: createdSite.id, code });

      // Rôle déduit du type d'établissement — jamais fourni par l'appelant.
      const role = type === 'CENTRAL_WAREHOUSE' ? 'CENTRAL_MANAGER' : 'SELLER';
      const createdManager = await insertUserWithSideEffects(tx, actor, {
        name: manager.name,
        email: manager.email,
        role,
        assignedSiteId: createdSite.id,
      });

      return ok({
        siteId: createdSite.id,
        code,
        managerUserId: createdManager.userId,
        temporaryPassword: createdManager.temporaryPassword,
      });
    });
  } catch (error) {
    // Course concurrente : les index uniques en base tranchent, on traduit.
    // La transaction est annulée dans son ensemble (établissement compris).
    const detail = `${(error as Error).message} ${((error as { cause?: { message?: string } }).cause?.message ?? '')}`;
    if (detail.includes('sites_org_code_uq')) {
      return fail(`Le code « ${code} » est déjà utilisé par un établissement de l’organisation.`);
    }
    if (detail.includes('sites_single_central_uq')) {
      return fail('Un entrepôt central existe déjà : un seul entrepôt central est autorisé par organisation.');
    }
    if (detail.includes('users_email_uq')) {
      return fail('Cette adresse email est déjà utilisée.');
    }
    return fail((error as Error).message);
  }
}

const cartonActivationSchema = z.object({
  siteId: z.uuid(),
  activated: z.boolean(),
  reason: z.string().trim().max(300).default(''),
});

/**
 * Phase 8 — bascule POS carton boutique par boutique (propriétaire seul).
 *
 * Activer une boutique : createCartonSale y devient autorisé et les
 * NOUVELLES ventes legacy PIECE/KG y sont refusées (createSale) ; le stock
 * initial ne peut plus y être ouvert. Désactiver = retour arrière documenté
 * de l'audit : la boutique rouvre les ventes legacy et referme le POS carton.
 * L'historique des deux modes reste toujours consultable. Idempotent.
 */
export async function setSiteCartonSalesActivation(
  actor: Actor,
  input: unknown
): Promise<Result<{ siteId: string; activated: boolean; activatedAt: string | null }>> {
  try {
    assertPermission(actor, 'CARTON_SALES_ACTIVATE');
  } catch (error) {
    return fail((error as Error).message);
  }
  if (typeof input === 'object' && input !== null && 'activated' in input && input.activated === false) return fail('Le modèle cartons entiers est obligatoire et ne peut pas être désactivé.');
  const parsed = cartonActivationSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Activation invalide.');

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;
      const [site] = await txDb
        .select()
        .from(sites)
        .where(and(eq(sites.id, parsed.data.siteId), eq(sites.organizationId, actor.organizationId)))
        .limit(1);
      if (!site) throw new BusinessRuleError('Établissement introuvable dans votre organisation.');
      if (site.type !== 'SHOP') {
        throw new BusinessRuleError(
          'L’entrepôt central n’a pas de caisse : seules les boutiques peuvent basculer vers les ventes en cartons.'
        );
      }

      const currentlyActivated = site.cartonSalesActivatedAt !== null;
      if (parsed.data.activated === currentlyActivated) {
        return ok({
          siteId: site.id,
          activated: currentlyActivated,
          activatedAt: site.cartonSalesActivatedAt?.toISOString() ?? null,
        });
      }
      if (parsed.data.activated && !site.isActive) {
        throw new BusinessRuleError(
          `La boutique ${site.name} est inactive : réactivez-la avant d’activer les ventes en cartons.`
        );
      }

      const nextDate = parsed.data.activated ? new Date() : null;
      await txDb
        .update(sites)
        .set({ cartonSalesActivatedAt: nextDate })
        .where(eq(sites.id, site.id));

      const reasonSuffix = parsed.data.reason ? ` Motif : ${parsed.data.reason}` : '';
      await recordAudit(
        {
          actor,
          action: parsed.data.activated ? 'SITE_CARTON_SALES_ACTIVATED' : 'SITE_CARTON_SALES_DEACTIVATED',
          entityType: 'site',
          entityId: site.id,
          summary: parsed.data.activated
            ? `Ventes en cartons activées pour la boutique ${site.name} (${site.code}) : POS carton ouvert, nouvelles ventes pièce/kilo fermées.${reasonSuffix}`
            : `Ventes en cartons désactivées pour la boutique ${site.name} (${site.code}) : retour aux ventes pièce/kilo, POS carton fermé.${reasonSuffix}`,
        },
        txDb
      );
      return ok({
        siteId: site.id,
        activated: parsed.data.activated,
        activatedAt: nextDate?.toISOString() ?? null,
      });
    });
  } catch (error) {
    return fail(toUserMessage(error));
  }
}
