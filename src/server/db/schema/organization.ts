import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { roleEnum, siteTypeEnum } from './enums';

/** Entreprise propriétaire du système (mono-organisation au périmètre initial). */
export const organizations = pgTable(
  'organizations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    country: text('country').notNull().default('Côte d’Ivoire'),
    city: text('city').notNull().default('Abidjan'),
    currency: text('currency').notNull().default('FCFA'),
    // Mentions portées par les documents de vente (ticket / facture simplifiée).
    legalName: text('legal_name').notNull().default(''),
    taxId: text('tax_id').notNull().default(''),
    tradeRegister: text('trade_register').notNull().default(''),
    phone: text('phone').notNull().default(''),
    address: text('address').notNull().default(''),
    vatRatePercent: integer('vat_rate_percent').notNull().default(0),
    receiptFooter: text('receipt_footer').notNull().default(''),
    /**
     * Bascule du modèle carton : tant que cette date est NULL, le nouveau POS
     * carton ne peut pas être utilisé en production ; une fois renseignée
     * (validation propriétaire, Phase 8), les nouvelles ventes KG/PIECE sont
     * rejetées par le serveur. Posée dès la Phase 1 pour éviter une migration
     * ultérieure dédiée.
     */
    cartonSalesActivatedAt: timestamp('carton_sales_activated_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('organization_vat_rate_range', sql`${table.vatRatePercent} >= 0 AND ${table.vatRatePercent} <= 30`),
  ]
);

/** Établissements : un entrepôt central + des boutiques de détail. */
export const sites = pgTable(
  'sites',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    type: siteTypeEnum('type').notNull(),
    location: text('location').notNull().default(''),
    isActive: boolean('is_active').notNull().default(true),
    // Phase 8 : bascule POS carton boutique par boutique. Renseignée quand
    // le propriétaire active la vente de cartons sur cette boutique :
    // dès lors createCartonSale est autorisé et les nouvelles ventes
    // legacy PIECE/KG sont refusées sur CE site uniquement. Toujours NULL
    // pour l'entrepôt central (pas de caisse). La colonne organisation
    // carton_sales_activated_at (Phase 3) est conservée pour l'historique.
    cartonSalesActivatedAt: timestamp('carton_sales_activated_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('sites_org_code_uq').on(table.organizationId, table.code),
    // Un seul entrepôt central par organisation (MAJ.md §14.1).
    uniqueIndex('sites_single_central_uq')
      .on(table.organizationId)
      .where(sql`${table.type} = 'CENTRAL_WAREHOUSE'`),
  ]
);

/** Comptes utilisateurs. Le hash de mot de passe n'est jamais exposé au client. */
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    role: roleEnum('role').notNull(),
    assignedSiteId: uuid('assigned_site_id').references(() => sites.id, { onDelete: 'restrict' }),
    isActive: boolean('is_active').notNull().default(true),
    // Incrémenté à chaque changement de mot de passe / désactivation profonde :
    // invalide instantanément toutes les sessions ouvertes.
    sessionVersion: integer('session_version').notNull().default(1),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('users_email_uq').on(sql`lower(${table.email})`),
    index('users_org_role_idx').on(table.organizationId, table.role),
    check(
      'users_site_required_for_operational_roles',
      sql`(${table.role} = 'OWNER' AND ${table.assignedSiteId} IS NULL)
          OR (${table.role} = 'CENTRAL_MANAGER' AND ${table.assignedSiteId} IS NOT NULL)
          OR (${table.role} = 'SELLER' AND ${table.assignedSiteId} IS NOT NULL)`
    ),
  ]
);

/** Historique des affectations d'un utilisateur à un établissement. */
export const siteUserAssignments = pgTable(
  'site_user_assignments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'restrict' }),
    assignedAt: timestamp('assigned_at', { withTimezone: true }).notNull().defaultNow(),
    releasedAt: timestamp('released_at', { withTimezone: true }),
  },
  (table) => [index('site_user_assignments_user_idx').on(table.userId)]
);

/** Sessions serveur : jetons opaques hachés, révocables. */
export const userSessions = pgTable(
  'user_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    sessionVersion: integer('session_version').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    userAgent: text('user_agent').notNull().default(''),
    ipAddress: text('ip_address').notNull().default(''),
  },
  (table) => [
    uniqueIndex('user_sessions_token_uq').on(table.tokenHash),
    index('user_sessions_user_idx').on(table.userId),
  ]
);

/** Limitation de débit des opérations exposées (connexion, actions sensibles). */
export const rateLimitHits = pgTable(
  'rate_limit_hits',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    bucket: text('bucket').notNull(),
    identifier: text('identifier').notNull(),
    hits: integer('hits').notNull().default(1),
    windowStart: timestamp('window_start', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [uniqueIndex('rate_limit_bucket_uq').on(table.bucket, table.identifier)]
);

/** Journal d'audit immuable (append-only côté application). */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    actorName: text('actor_name').notNull(),
    actorRole: roleEnum('actor_role').notNull(),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    summary: text('summary').notNull(),
    siteId: uuid('site_id').references(() => sites.id, { onDelete: 'set null' }),
    metadata: jsonb('metadata').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('audit_logs_created_idx').on(table.createdAt),
    index('audit_logs_entity_idx').on(table.entityType, table.entityId),
  ]
);

/** Clés d'idempotence pour les mutations sensibles (vente, clôture, expédition). */
export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    scope: text('scope').notNull(),
    key: text('key').notNull(),
    requestHash: text('request_hash').notNull().default(''),
    resultRef: text('result_ref').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('idempotency_scope_key_uq').on(table.organizationId, table.scope, table.key)]
);
