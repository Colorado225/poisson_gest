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
import { cashMovementTypeEnum, cashSessionStatusEnum } from './enums';
import { organizations, sites, users } from './organization';

/** Session de caisse d'un vendeur dans une boutique. */
export const cashSessions = pgTable(
  'cash_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'restrict' }),
    sellerId: uuid('seller_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    status: cashSessionStatusEnum('status').notNull().default('OPEN'),
    openingFloat: integer('opening_float').notNull().default(0),
    expectedCash: integer('expected_cash').notNull().default(0),
    mobileMoneyTotal: integer('mobile_money_total').notNull().default(0),
    countedCash: integer('counted_cash'),
    discrepancy: integer('discrepancy'),
    openingNote: text('opening_note').notNull().default(''),
    closingNote: text('closing_note').notNull().default(''),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('cash_sessions_single_open_uq')
      .on(table.sellerId)
      .where(sql`${table.status} = 'OPEN'`),
    index('cash_sessions_site_idx').on(table.siteId, table.openedAt),
    check('cash_session_amounts_non_negative', sql`${table.openingFloat} >= 0 AND ${table.expectedCash} >= 0`),
  ]
);

/** Mouvements de caisse : fond initial, encaissements, décaissements autorisés. */
export const cashMovements = pgTable(
  'cash_movements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => cashSessions.id, { onDelete: 'cascade' }),
    type: cashMovementTypeEnum('type').notNull(),
    amount: integer('amount').notNull(),
    reference: text('reference').notNull().default(''),
    note: text('note').notNull().default(''),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('cash_movement_amount_non_negative', sql`${table.amount} >= 0`),
    index('cash_movements_session_idx').on(table.sessionId),
  ]
);

/** Clôtures : montant théorique, montant compté, écart documenté. */
export const cashClosures = pgTable(
  'cash_closures',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => cashSessions.id, { onDelete: 'restrict' }),
    expectedCash: integer('expected_cash').notNull(),
    countedCash: integer('counted_cash').notNull(),
    discrepancy: integer('discrepancy').notNull(),
    note: text('note').notNull().default(''),
    closedBy: uuid('closed_by').references(() => users.id, { onDelete: 'set null' }),
    closedAt: timestamp('closed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('cash_closures_session_uq').on(table.sessionId)]
);
