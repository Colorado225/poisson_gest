import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { cartonDiscountAssignmentStatusEnum, cartonDiscountBatchStatusEnum, discountTypeEnum } from './enums';
import { organizations, sites, users } from './organization';
import { inventoryCartons } from './stock';

/** Affectation physique distincte des anciennes promotions agrégées. */
export const cartonDiscountBatches = pgTable('carton_discount_batches', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'restrict' }),
  name: text('name').notNull(),
  reason: text('reason').notNull(),
  discountType: discountTypeEnum('discount_type').notNull(),
  discountValue: integer('discount_value').notNull(),
  sourceSiteId: uuid('source_site_id').notNull().references(() => sites.id, { onDelete: 'restrict' }),
  targetSiteId: uuid('target_site_id').notNull().references(() => sites.id, { onDelete: 'restrict' }),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  endsAt: timestamp('ends_at', { withTimezone: true }),
  status: cartonDiscountBatchStatusEnum('status').notNull().default('DRAFT'),
  createdBy: uuid('created_by').notNull().references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  check('carton_discount_value_valid', sql`${t.discountValue} > 0 AND (${t.discountType} <> 'PERCENTAGE' OR ${t.discountValue} <= 100)`),
  check('carton_discount_period_valid', sql`${t.endsAt} IS NULL OR ${t.endsAt} > ${t.startsAt}`),
  index('carton_discount_target_status_idx').on(t.organizationId, t.targetSiteId, t.status),
]);

export const cartonDiscountAssignments = pgTable('carton_discount_assignments', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'restrict' }),
  discountBatchId: uuid('discount_batch_id').notNull().references(() => cartonDiscountBatches.id, { onDelete: 'restrict' }),
  inventoryCartonId: uuid('inventory_carton_id').notNull().references(() => inventoryCartons.id, { onDelete: 'restrict' }),
  targetSiteId: uuid('target_site_id').notNull().references(() => sites.id, { onDelete: 'restrict' }),
  status: cartonDiscountAssignmentStatusEnum('status').notNull().default('ACTIVE'),
  appliedAt: timestamp('applied_at', { withTimezone: true }).notNull().defaultNow(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex('carton_discount_one_active_uq').on(t.inventoryCartonId).where(sql`${t.status} = 'ACTIVE'`),
  uniqueIndex('carton_discount_batch_carton_uq').on(t.discountBatchId, t.inventoryCartonId),
  index('carton_discount_assignment_target_idx').on(t.organizationId, t.targetSiteId, t.status),
  check('carton_discount_assignment_timestamps', sql`(${t.status} = 'ACTIVE' AND ${t.consumedAt} IS NULL AND ${t.cancelledAt} IS NULL) OR (${t.status} = 'CONSUMED' AND ${t.consumedAt} IS NOT NULL AND ${t.cancelledAt} IS NULL) OR (${t.status} = 'CANCELLED' AND ${t.consumedAt} IS NULL AND ${t.cancelledAt} IS NOT NULL)`),
]);
