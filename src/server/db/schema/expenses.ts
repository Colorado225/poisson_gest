import {
  boolean,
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
  allocationMethodEnum,
  expenseRecurrenceEnum,
  expenseStatusEnum,
  paymentMethodEnum,
  recurringExpenseStatusEnum,
} from './enums';
import { organizations, sites, users } from './organization';

/** Catégories de charges configurables par le propriétaire. */
export const expenseCategories = pgTable(
  'expense_categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('expense_categories_org_name_uq').on(table.organizationId, sql`lower(${table.name})`),
  ]
);

/**
 * Charges récurrentes : distinguent toujours le montant prévu du montant réel.
 * Une charge prévue n'est jamais considérée comme payée automatiquement.
 */
export const recurringExpenseTemplates = pgTable(
  'recurring_expense_templates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    title: text('title').notNull(),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => expenseCategories.id, { onDelete: 'restrict' }),
    /** Identifiant de site, ou littéral `COMPANY` pour une charge commune. */
    siteScope: text('site_scope').notNull(),
    plannedAmount: integer('planned_amount').notNull(),
    recurrence: expenseRecurrenceEnum('recurrence').notNull(),
    nextDueDate: timestamp('next_due_date', { withTimezone: true }).notNull(),
    lastPaidDate: timestamp('last_paid_date', { withTimezone: true }),
    status: recurringExpenseStatusEnum('status').notNull().default('UPCOMING'),
    allocationMethod: allocationMethodEnum('allocation_method').notNull().default('DIRECT'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('recurring_expense_amount_non_negative', sql`${table.plannedAmount} >= 0`),
    index('recurring_expense_due_idx').on(table.nextDueDate, table.status),
  ]
);

/** Dépense réelle validée (propriétaire uniquement). */
export const expenses = pgTable(
  'expenses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    title: text('title').notNull(),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => expenseCategories.id, { onDelete: 'restrict' }),
    siteScope: text('site_scope').notNull(),
    amount: integer('amount').notNull(),
    date: timestamp('date', { withTimezone: true }).notNull(),
    paymentMethod: paymentMethodEnum('payment_method').notNull(),
    reference: text('reference').notNull().default(''),
    notes: text('notes').notNull().default(''),
    status: expenseStatusEnum('status').notNull().default('VALIDATED'),
    allocationMethod: allocationMethodEnum('allocation_method').notNull().default('DIRECT'),
    recurringTemplateId: uuid('recurring_template_id').references(
      () => recurringExpenseTemplates.id,
      { onDelete: 'set null' }
    ),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('expense_amount_positive', sql`${table.amount} > 0`),
    index('expenses_date_idx').on(table.date),
    index('expenses_scope_idx').on(table.siteScope),
  ]
);

/** Ventilation explicite des charges communes (aucune répartition arbitraire). */
export const expenseAllocations = pgTable(
  'expense_allocations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    expenseId: uuid('expense_id')
      .notNull()
      .references(() => expenses.id, { onDelete: 'cascade' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'restrict' }),
    amount: integer('amount').notNull(),
    percentage: integer('percentage').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('expense_allocations_uq').on(table.expenseId, table.siteId),
    check('expense_allocation_non_negative', sql`${table.amount} >= 0 AND ${table.percentage} >= 0`),
  ]
);

/**
 * Pièces jointes : métadonnées uniquement. Le binaire est stocké hors base
 * (stockage privé) et n'est accessible qu'aux rôles autorisés via le serveur.
 */
export const expenseAttachments = pgTable(
  'expense_attachments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    expenseId: uuid('expense_id')
      .notNull()
      .references(() => expenses.id, { onDelete: 'cascade' }),
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    storageKey: text('storage_key').notNull(),
    sizeBytes: integer('size_bytes').notNull().default(0),
    uploadedBy: uuid('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check('expense_attachment_size_non_negative', sql`${table.sizeBytes} >= 0`)]
);
