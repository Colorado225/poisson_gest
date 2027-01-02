import {
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import {
  replenishmentDecisionEnum,
  replenishmentStatusEnum,
  stockUnitEnum,
} from './enums';
import { organizations, sites, users } from './organization';
import { productPackagingVariants, products } from './catalog';
import { replenishmentAlerts } from './stock';

/**
 * Demande de réapprovisionnement d'une boutique.
 *
 * Décision de modélisation documentée (docs/database-schema.md) : une demande
 * porte sur un seul produit, car le workflow d'approbation propriétaire est
 * décidé produit par produit (quantité proposée / quantité autorisée). Les
 * quantités sont donc portées par l'en-tête, et non dupliquées dans une table
 * de lignes artificielle 1:1.
 */
export const replenishmentRequests = pgTable(
  'replenishment_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    reference: text('reference').notNull(),
    sourceSiteId: uuid('source_site_id').references(() => sites.id, { onDelete: 'restrict' }),
    targetSiteId: uuid('target_site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'restrict' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    // Phase 2 : demande par format de carton (NULL = demande legacy produit).
    packagingVariantId: uuid('packaging_variant_id').references(() => productPackagingVariants.id, {
      onDelete: 'restrict',
    }),
    unit: stockUnitEnum('unit').notNull(),
    alertId: uuid('alert_id').references(() => replenishmentAlerts.id, { onDelete: 'set null' }),
    proposedQty: integer('proposed_qty').notNull(),
    approvedQty: integer('approved_qty'),
    status: replenishmentStatusEnum('status').notNull().default('NEED_REVIEW'),
    reason: text('reason').notNull().default(''),
    centralNote: text('central_note').notNull().default(''),
    ownerNote: text('owner_note').notNull().default(''),
    proposedBy: uuid('proposed_by').notNull().references(() => users.id, { onDelete: 'restrict' }),
    proposedAt: timestamp('proposed_at', { withTimezone: true }).notNull().defaultNow(),
    decidedBy: uuid('decided_by').references(() => users.id, { onDelete: 'restrict' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('replenishment_requests_org_ref_uq').on(table.organizationId, table.reference),
    check('replenishment_proposed_positive', sql`${table.proposedQty} > 0`),
    check('replenishment_approved_positive', sql`${table.approvedQty} IS NULL OR ${table.approvedQty} > 0`),
    index('replenishment_requests_status_idx').on(table.status, table.targetSiteId),
  ]
);

/** Décisions enregistrées (le responsable central ne peut jamais approuver). */
export const replenishmentApprovals = pgTable(
  'replenishment_approvals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    requestId: uuid('request_id')
      .notNull()
      .references(() => replenishmentRequests.id, { onDelete: 'cascade' }),
    decision: replenishmentDecisionEnum('decision').notNull(),
    proposedQty: integer('proposed_qty').notNull(),
    approvedQty: integer('approved_qty'),
    note: text('note').notNull().default(''),
    decidedBy: uuid('decided_by').notNull().references(() => users.id, { onDelete: 'restrict' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('replenishment_approvals_request_idx').on(table.requestId)]
);

/** Historique complet des transitions du workflow. */
export const replenishmentEvents = pgTable(
  'replenishment_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    requestId: uuid('request_id')
      .notNull()
      .references(() => replenishmentRequests.id, { onDelete: 'cascade' }),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    actorName: text('actor_name').notNull().default(''),
    action: text('action').notNull(),
    note: text('note').notNull().default(''),
    fromStatus: replenishmentStatusEnum('from_status'),
    toStatus: replenishmentStatusEnum('to_status').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('replenishment_events_request_idx').on(table.requestId, table.createdAt)]
);
