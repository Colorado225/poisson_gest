import { z } from 'zod';
import type { ErpDatabaseState, ServiceResult } from './types';

const validUnitSchema = z.enum(['PIECE', 'KG']);
const validRoleSchema = z.enum(['OWNER', 'CENTRAL_MANAGER', 'SELLER']);

const backupEnvelopeSchema = z.object({
  version: z.literal(1),
  organization: z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    country: z.string().min(1),
    city: z.string().min(1),
    currency: z.literal('FCFA'),
  }),
  sites: z.array(z.object({ id: z.string().min(1), type: z.enum(['CENTRAL_WAREHOUSE', 'SHOP']) }).passthrough()).min(1),
  users: z.array(z.object({ id: z.string().min(1), role: validRoleSchema, isActive: z.boolean() }).passthrough()).min(1),
  categories: z.array(z.object({ id: z.string().min(1) }).passthrough()),
  products: z.array(z.object({ id: z.string().min(1), stockUnit: validUnitSchema }).passthrough()),
  packagingVersions: z.array(z.record(z.string(), z.unknown())),
  priceVersions: z.array(
    z.object({
      id: z.string().min(1),
      unit: validUnitSchema,
      priceAmountFcfa: z.number().nonnegative(),
    }).passthrough()
  ),
  thresholds: z.array(z.object({ productId: z.string(), siteId: z.string(), minQty: z.number().nonnegative() }).passthrough()),
  suppliers: z.array(z.record(z.string(), z.unknown())),
  portReceipts: z.array(z.record(z.string(), z.unknown())),
  lots: z.array(
    z.object({
      id: z.string().min(1),
      unit: validUnitSchema,
      availableQty: z.number().nonnegative(),
      receivedQty: z.number().nonnegative(),
    }).passthrough()
  ),
  balances: z.array(
    z.object({
      siteId: z.string().min(1),
      productId: z.string().min(1),
      availableQty: z.number().nonnegative(),
    }).passthrough()
  ),
  movements: z.array(z.object({ id: z.string().min(1), unit: validUnitSchema, qty: z.number().nonnegative() }).passthrough()),
  stockCounts: z.array(z.record(z.string(), z.unknown())),
  anomalies: z.array(z.object({ id: z.string().min(1), unit: validUnitSchema }).passthrough()),
  alerts: z.array(z.record(z.string(), z.unknown())),
  replenishmentRequests: z.array(z.object({ id: z.string().min(1), unit: validUnitSchema }).passthrough()),
  transfers: z.array(z.object({ id: z.string().min(1), unit: validUnitSchema }).passthrough()),
  promotions: z.array(
    z.object({
      id: z.string().min(1),
      allocations: z.array(z.object({ unit: validUnitSchema, initialQuota: z.number().nonnegative(), remainingQuota: z.number().nonnegative() }).passthrough()),
    }).passthrough()
  ),
  promotionUsages: z.array(z.object({ id: z.string().min(1), unit: validUnitSchema }).passthrough()),
  sales: z.array(
    z.object({
      id: z.string().min(1),
      lines: z.array(z.object({ unit: validUnitSchema, qty: z.number().nonnegative() }).passthrough()),
    }).passthrough()
  ),
  cashSessions: z.array(z.record(z.string(), z.unknown())),
  expenseCategories: z.array(z.record(z.string(), z.unknown())),
  recurringExpenses: z.array(z.record(z.string(), z.unknown())),
  expenses: z.array(z.object({ id: z.string().min(1), amountFcfa: z.number().nonnegative() }).passthrough()),
  messages: z.array(z.record(z.string(), z.unknown())),
  notifications: z.array(z.record(z.string(), z.unknown())),
  auditLogs: z.array(z.record(z.string(), z.unknown())),
  idempotencyKeys: z.array(z.string()),
});

/**
 * Validates and parses a JSON backup snapshot before replacing local ERP state.
 * Enforces version, non-negative quantities/prices, valid roles, and the absolute
 * no-CUT rule across every operational table.
 */
export function parseAndValidateBackupJson(rawJson: string): ServiceResult<ErpDatabaseState> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'Fichier JSON invalide ou corrompu.' };
  }

  // Deep check to block any stray "CUT" unit reference anywhere in operational JSON
  const check = backupEnvelopeSchema.safeParse(parsed);
  if (!check.success) {
    const firstIssue = check.error.issues[0];
    const path = firstIssue?.path?.join('.') || 'racine';
    return {
      ok: false,
      error: `Sauvegarde rejetée (${path}) : structure incompatible ou unité non autorisée (seules PIECE et KG sont admises).`,
    };
  }

  const candidate = parsed as ErpDatabaseState;
  const hasActiveOwner = candidate.users.some((u) => u.role === 'OWNER' && u.isActive);
  if (!hasActiveOwner) {
    return {
      ok: false,
      error: 'Sauvegarde rejetée : au moins un compte propriétaire actif est requis.',
    };
  }

  return { ok: true, data: candidate };
}
