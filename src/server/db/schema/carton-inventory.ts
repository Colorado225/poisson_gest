import { integer, pgTable, text, timestamp, uniqueIndex, uuid, index } from 'drizzle-orm/pg-core';
import { organizations, sites, users } from './organization';
import { inventoryCartons } from './stock';
import { cartonWeightSourceEnum } from './enums';

/** Journal physique append-only ; contraintes métier complémentaires dans 0026. */
export const cartonInventoryEvents = pgTable('carton_inventory_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'restrict' }),
  inventoryCartonId: uuid('inventory_carton_id').notNull().references(() => inventoryCartons.id, { onDelete: 'restrict' }),
  siteId: uuid('site_id').notNull().references(() => sites.id, { onDelete: 'restrict' }),
  action: text('action').notNull(),
  oldWeightGrams: integer('old_weight_grams').notNull(),
  newWeightGrams: integer('new_weight_grams').notNull(),
  oldWeightSource: cartonWeightSourceEnum('old_weight_source').notNull(),
  newWeightSource: cartonWeightSourceEnum('new_weight_source').notNull(),
  oldVerifiedAt: timestamp('old_verified_at', { withTimezone: true }),
  oldVerifiedBy: uuid('old_verified_by').references(() => users.id, { onDelete: 'restrict' }),
  newVerifiedAt: timestamp('new_verified_at', { withTimezone: true }),
  newVerifiedBy: uuid('new_verified_by').references(() => users.id, { onDelete: 'restrict' }),
  oldStatus: text('old_status').notNull(),
  newStatus: text('new_status').notNull(),
  reason: text('reason').notNull(),
  evidence: text('evidence').notNull(),
  actorId: uuid('actor_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  idempotencyKey: text('idempotency_key').notNull(),
  requestHash: text('request_hash').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex('carton_inventory_events_org_key_uq').on(t.organizationId, t.idempotencyKey), index('carton_inventory_events_carton_idx').on(t.inventoryCartonId, t.createdAt)]);
