import 'server-only';
import { and, eq, gte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import {
  expenseAllocations,
  expenseCategories,
  expenses,
  recurringExpenseTemplates,
  sales,
  sites,
} from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission, BusinessRuleError } from '../policies/permissions';
import { recordAudit } from './audit.service';
import { fail, ok, type Result } from './result';

const categorySchema = z.object({ name: z.string().trim().min(2, 'Nom requis.').max(80) });

export async function createExpenseCategory(actor: Actor, input: unknown): Promise<Result<{ categoryId: string }>> {
  try {
    assertPermission(actor, 'EXPENSE_MANAGE');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = categorySchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Catégorie invalide.');

  const db = await getDb();
  const duplicate = await db
    .select({ id: expenseCategories.id })
    .from(expenseCategories)
    .where(
      and(
        eq(expenseCategories.organizationId, actor.organizationId),
        sql`lower(${expenseCategories.name}) = ${parsed.data.name.toLowerCase()}`
      )
    )
    .limit(1);
  if (duplicate.length > 0) return fail('Cette catégorie de charge existe déjà.');

  const [created] = await db
    .insert(expenseCategories)
    .values({ organizationId: actor.organizationId, name: parsed.data.name })
    .returning({ id: expenseCategories.id });
  if (!created) return fail('Création impossible.');

  await recordAudit({
    actor,
    action: 'EXPENSE_CATEGORY_CREATED',
    entityType: 'expense_category',
    entityId: created.id,
    summary: `Catégorie de charge « ${parsed.data.name} » créée.`,
  });
  return ok({ categoryId: created.id });
}

const recurringSchema = z.object({
  title: z.string().trim().min(2, 'Libellé requis.').max(120),
  categoryId: z.uuid(),
  siteScope: z.string().min(1),
  plannedAmountFcfa: z.number().int().min(0).max(100_000_000),
  recurrence: z.enum(['WEEKLY', 'MONTHLY', 'QUARTERLY', 'ANNUAL']),
  nextDueDate: z.string().datetime(),
  allocationMethod: z.enum(['DIRECT', 'EQUAL', 'REVENUE_SHARE', 'CUSTOM']).default('DIRECT'),
});

async function resolveScope(txDb: Database, organizationId: string, siteScope: string) {
  if (siteScope === 'COMPANY') return { siteScope: 'COMPANY' as const, site: null };
  const [site] = await txDb
    .select()
    .from(sites)
    .where(and(eq(sites.id, siteScope), eq(sites.organizationId, organizationId)))
    .limit(1);
  if (!site) throw new BusinessRuleError('Établissement de la charge introuvable.');
  return { siteScope: site.id as string, site };
}

export async function createRecurringExpense(actor: Actor, input: unknown): Promise<Result<{ templateId: string }>> {
  try {
    assertPermission(actor, 'EXPENSE_MANAGE');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = recurringSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Charge récurrente invalide.');

  const db = await getDb();
  try {
    const scope = await resolveScope(db, actor.organizationId, parsed.data.siteScope);
    const [category] = await db
      .select()
      .from(expenseCategories)
      .where(
        and(
          eq(expenseCategories.id, parsed.data.categoryId),
          eq(expenseCategories.organizationId, actor.organizationId)
        )
      )
      .limit(1);
    if (!category) return fail('Catégorie de charge introuvable.');

    const [created] = await db
      .insert(recurringExpenseTemplates)
      .values({
        organizationId: actor.organizationId,
        title: parsed.data.title,
        categoryId: category.id,
        siteScope: scope.siteScope,
        plannedAmount: parsed.data.plannedAmountFcfa,
        recurrence: parsed.data.recurrence,
        nextDueDate: new Date(parsed.data.nextDueDate),
        allocationMethod: parsed.data.allocationMethod,
        createdBy: actor.id,
      })
      .returning({ id: recurringExpenseTemplates.id });
    if (!created) return fail('Création impossible.');

    await recordAudit({
      actor,
      action: 'RECURRING_EXPENSE_CREATED',
      entityType: 'recurring_expense_template',
      entityId: created.id,
      summary: `Charge récurrente « ${parsed.data.title} » programmée (${parsed.data.recurrence}).`,
      siteId: scope.site?.id ?? null,
    });
    return ok({ templateId: created.id });
  } catch (error) {
    return fail((error as Error).message);
  }
}

const expenseSchema = z.object({
  title: z.string().trim().min(2, 'Libellé requis.').max(120),
  categoryId: z.uuid(),
  siteScope: z.string().min(1),
  amountFcfa: z.number().int().min(1, 'Montant requis.').max(100_000_000),
  paymentMethod: z.enum(['CASH', 'MOBILE_MONEY']),
  allocationMethod: z.enum(['DIRECT', 'EQUAL', 'REVENUE_SHARE', 'CUSTOM']).default('DIRECT'),
  customPercents: z.record(z.uuid(), z.number().int().min(0).max(100)).optional(),
  notes: z.string().trim().max(300).default(''),
  recurringTemplateId: z.uuid().nullable().optional(),
});

/**
 * Charge commune : la ventilation est toujours explicite (méthode choisie par
 * le propriétaire), jamais arbitraire. Les transferts internes ne sont jamais
 * comptés comme des charges.
 */
async function computeAllocations(
  txDb: Database,
  actor: Actor,
  input: { amountFcfa: number; siteScope: string; allocationMethod: string; customPercents?: Record<string, number> }
): Promise<{ siteId: string; amountFcfa: number; percentage: number }[]> {
  if (input.siteScope !== 'COMPANY') {
    return [{ siteId: input.siteScope, amountFcfa: input.amountFcfa, percentage: 100 }];
  }

  const shops = await txDb
    .select()
    .from(sites)
    .where(and(eq(sites.organizationId, actor.organizationId), eq(sites.type, 'SHOP')));
  if (shops.length === 0) throw new BusinessRuleError('Aucune boutique pour ventiler la charge commune.');

  if (input.allocationMethod === 'EQUAL') {
    const base = Math.floor(input.amountFcfa / shops.length);
    return shops.map((shop, index) => {
      const amount = index === 0 ? input.amountFcfa - base * (shops.length - 1) : base;
      return { siteId: shop.id, amountFcfa: amount, percentage: Math.round(100 / shops.length) };
    });
  }

  if (input.allocationMethod === 'CUSTOM') {
    // Suite Phase 8 : pourcentages explicites par boutique SHOP (toute
    // organisation, tout nombre de boutiques), somme obligatoirement 100.
    // Les boutiques absentes de la carte valent 0 %. L'arrondi est ajusté
    // sur les plus grosses parts : la somme ventilée égale toujours le
    // montant, et aucune part ne passe sous zéro.
    const percents = input.customPercents;
    if (!percents) {
      throw new BusinessRuleError('Ventilation personnalisée : les pourcentages par boutique sont requis.');
    }
    const shopById = new Map(shops.map((shop) => [shop.id, shop]));
    for (const siteId of Object.keys(percents)) {
      if (!shopById.has(siteId)) {
        throw new BusinessRuleError('Ventilation personnalisée : boutique inconnue ou non commerciale dans la répartition.');
      }
    }
    const totalPercent = shops.reduce((sum, shop) => sum + (percents[shop.id] ?? 0), 0);
    if (totalPercent !== 100) {
      throw new BusinessRuleError(
        `Ventilation personnalisée : les pourcentages doivent totaliser 100 (actuel : ${totalPercent}).`
      );
    }
    const shares = shops.map((shop) => {
      const percentage = percents[shop.id] ?? 0;
      return { siteId: shop.id, amountFcfa: Math.round((input.amountFcfa * percentage) / 100), percentage };
    });
    let remaining = input.amountFcfa - shares.reduce((sum, share) => sum + share.amountFcfa, 0);
    if (remaining !== 0) {
      const order = shares
        .map((_, index) => index)
        .sort((x, y) => (shares[y]?.amountFcfa ?? 0) - (shares[x]?.amountFcfa ?? 0));
      for (const index of order) {
        if (remaining === 0) break;
        const share = shares[index];
        if (!share) continue;
        const adjusted = Math.max(0, share.amountFcfa + remaining);
        remaining -= adjusted - share.amountFcfa;
        share.amountFcfa = adjusted;
      }
    }
    return shares;
  }

  // REVENUE_SHARE : prorata du chiffre d'affaires des 30 derniers jours.
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const revenueRows = await txDb
    .select({ siteId: sales.siteId, total: sql<number>`sum(${sales.netTotal})::int` })
    .from(sales)
    .where(
      and(
        eq(sales.organizationId, actor.organizationId),
        eq(sales.status, 'COMPLETED'),
        gte(sales.createdAt, since)
      )
    )
    .groupBy(sales.siteId);

  const totalRevenue = revenueRows.reduce((sum, row) => sum + (row.total ?? 0), 0);
  if (totalRevenue <= 0) {
    // Aucune activité mesurable : répartition égale explicitement choisie.
    const base = Math.floor(input.amountFcfa / shops.length);
    return shops.map((shop, index) => ({
      siteId: shop.id,
      amountFcfa: index === 0 ? input.amountFcfa - base * (shops.length - 1) : base,
      percentage: Math.round(100 / shops.length),
    }));
  }

  const shares = shops.map((shop) => {
    const revenue = revenueRows.find((row) => row.siteId === shop.id)?.total ?? 0;
    return { shop, revenue };
  });
  let allocated = 0;
  return shares.map((entry, index) => {
    const amount =
      index === shares.length - 1
        ? input.amountFcfa - allocated
        : Math.round((input.amountFcfa * entry.revenue) / totalRevenue);
    allocated += amount;
    return {
      siteId: entry.shop.id,
      amountFcfa: amount,
      percentage: Math.round((entry.revenue / totalRevenue) * 100),
    };
  });
}

export async function createExpense(actor: Actor, input: unknown): Promise<Result<{ expenseId: string }>> {
  try {
    assertPermission(actor, 'EXPENSE_MANAGE');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = expenseSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Dépense invalide.');

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;

      // Un règlement de charge récurrente suit les règles du modèle (montant
      // prévu, catégorie, affectation) : une seule logique de règlement.
      if (parsed.data.recurringTemplateId) {
        const settled = await settleRecurringTemplate(txDb, {
          actor,
          templateId: parsed.data.recurringTemplateId,
          amountFcfa: parsed.data.amountFcfa,
          paymentMethod: parsed.data.paymentMethod,
          note: parsed.data.notes,
        });
        return ok({ expenseId: settled });
      }

      const scope = await resolveScope(txDb, actor.organizationId, parsed.data.siteScope);

      const [category] = await txDb
        .select()
        .from(expenseCategories)
        .where(
          and(
            eq(expenseCategories.id, parsed.data.categoryId),
            eq(expenseCategories.organizationId, actor.organizationId)
          )
        )
        .limit(1);
      if (!category) throw new BusinessRuleError('Catégorie de charge introuvable.');

      const allocations = await computeAllocations(txDb, actor, {
        amountFcfa: parsed.data.amountFcfa,
        siteScope: scope.siteScope,
        allocationMethod: parsed.data.allocationMethod,
        customPercents: parsed.data.customPercents,
      });

      const [expense] = await txDb
        .insert(expenses)
        .values({
          organizationId: actor.organizationId,
          title: parsed.data.title,
          categoryId: category.id,
          siteScope: scope.siteScope,
          amount: parsed.data.amountFcfa,
          date: new Date(),
          paymentMethod: parsed.data.paymentMethod,
          notes: parsed.data.notes,
          allocationMethod: parsed.data.allocationMethod,
          recurringTemplateId: parsed.data.recurringTemplateId ?? null,
          createdBy: actor.id,
        })
        .returning({ id: expenses.id });
      if (!expense) throw new BusinessRuleError('Enregistrement de la dépense impossible.');

      for (const allocation of allocations) {
        await txDb.insert(expenseAllocations).values({
          expenseId: expense.id,
          siteId: allocation.siteId,
          amount: allocation.amountFcfa,
          percentage: allocation.percentage,
        });
      }

      await recordAudit(
        {
          actor,
          action: 'EXPENSE_RECORDED',
          entityType: 'expense',
          entityId: expense.id,
          summary: `Dépense « ${parsed.data.title} » de ${parsed.data.amountFcfa} FCFA (${parsed.data.allocationMethod}).`,
          siteId: scope.site?.id ?? null,
        },
        txDb
      );

      return ok({ expenseId: expense.id });
    });
  } catch (error) {
    return fail((error as Error).message);
  }
}

const payRecurringSchema = z.object({
  templateId: z.uuid(),
  amountFcfa: z.number().int().min(1, 'Montant requis.').max(100_000_000).optional(),
  paymentMethod: z.enum(['CASH', 'MOBILE_MONEY']).default('CASH'),
  note: z.string().trim().max(300).default(''),
});

type SettleInput = {
  actor: Actor;
  templateId: string;
  amountFcfa?: number;
  paymentMethod: 'CASH' | 'MOBILE_MONEY';
  note?: string;
};

/**
 * Règlement d'une échéance de charge récurrente.
 *
 * - Une prévision n'est jamais comptée comme payée : le règlement crée une
 *   dépense réelle (VALIDATED) et une ventilation explicite.
 * - Un cycle déjà réglé ne peut pas être payé deux fois : le modèle passe
 *   `PAID` et son échéance avance d'une période.
 * - Charge ponctuelle (`ONE_TIME`) : statut `PAID` définitif.
 */
async function settleRecurringTemplate(txDb: Database, input: SettleInput): Promise<string> {
  const now = new Date();
  const [template] = await txDb
    .select()
    .from(recurringExpenseTemplates)
    .where(
      and(
        eq(recurringExpenseTemplates.id, input.templateId),
        eq(recurringExpenseTemplates.organizationId, input.actor.organizationId)
      )
    )
    .for('update')
    .limit(1);
  if (!template) throw new BusinessRuleError('Charge récurrente introuvable.');

  const cycleAlreadyPaid = template.status === 'PAID' && template.nextDueDate.getTime() > now.getTime();
  if (cycleAlreadyPaid) {
    throw new BusinessRuleError(
      `Cette charge est déjà réglée pour le cycle en cours (prochaine échéance : ${template.nextDueDate.toISOString().slice(0, 10)}).`
    );
  }

  const amount = input.amountFcfa ?? template.plannedAmount;
  if (amount <= 0) {
    throw new BusinessRuleError('Montant de règlement invalide : renseignez le montant réellement payé.');
  }

  const allocations = await computeAllocations(txDb, input.actor, {
    amountFcfa: amount,
    siteScope: template.siteScope,
    // Une charge récurrente commune en répartition personnalisée revient à un
    // partage égal explicite par défaut, jamais à une répartition arbitraire.
    allocationMethod: template.allocationMethod === 'CUSTOM' ? 'EQUAL' : template.allocationMethod,
  });

  const [expense] = await txDb
    .insert(expenses)
    .values({
      organizationId: input.actor.organizationId,
      title: template.title,
      categoryId: template.categoryId,
      siteScope: template.siteScope,
      amount,
      date: now,
      paymentMethod: input.paymentMethod,
      notes: input.note ?? `Règlement de la charge récurrente « ${template.title} ».`,
      allocationMethod: template.allocationMethod,
      recurringTemplateId: template.id,
      createdBy: input.actor.id,
    })
    .returning({ id: expenses.id });
  if (!expense) throw new BusinessRuleError('Enregistrement du règlement impossible.');

  for (const allocation of allocations) {
    await txDb.insert(expenseAllocations).values({
      expenseId: expense.id,
      siteId: allocation.siteId,
      amount: allocation.amountFcfa,
      percentage: allocation.percentage,
    });
  }

  const nextDueDate =
    template.recurrence === 'ONE_TIME'
      ? template.nextDueDate
      : nextOccurrence(template.nextDueDate, template.recurrence);

  await txDb
    .update(recurringExpenseTemplates)
    .set({
      status: 'PAID',
      lastPaidDate: now,
      nextDueDate,
    })
    .where(eq(recurringExpenseTemplates.id, template.id));

  await recordAudit(
    {
      actor: input.actor,
      action: 'EXPENSE_RECORDED',
      entityType: 'expense',
      entityId: expense.id,
      summary: `Règlement de la charge récurrente « ${template.title} » : ${amount} FCFA.`,
      siteId: template.siteScope === 'COMPANY' ? null : template.siteScope,
    },
    txDb
  );
  await recordAudit(
    {
      actor: input.actor,
      action: 'RECURRING_EXPENSE_PAID',
      entityType: 'recurring_expense_template',
      entityId: template.id,
      summary: `Charge récurrente « ${template.title} » réglée (${amount} FCFA). Prochaine échéance : ${nextDueDate.toISOString().slice(0, 10)}.`,
      siteId: template.siteScope === 'COMPANY' ? null : template.siteScope,
    },
    txDb
  );

  return expense.id;
}

/** Règlement d'une échéance de charge récurrente depuis l'interface. */
export async function payRecurringExpense(
  actor: Actor,
  input: unknown
): Promise<Result<{ expenseId: string }>> {
  try {
    assertPermission(actor, 'EXPENSE_MANAGE');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = payRecurringSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Règlement invalide.');

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;
      const expenseId = await settleRecurringTemplate(txDb, {
        actor,
        templateId: parsed.data.templateId,
        amountFcfa: parsed.data.amountFcfa,
        paymentMethod: parsed.data.paymentMethod,
        note: parsed.data.note,
      });
      return ok({ expenseId });
    });
  } catch (error) {
    return fail((error as Error).message);
  }
}

export function nextOccurrence(from: Date, recurrence: 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'ANNUAL'): Date {
  const next = new Date(from);
  switch (recurrence) {
    case 'WEEKLY':
      next.setDate(next.getDate() + 7);
      break;
    case 'MONTHLY':
      next.setMonth(next.getMonth() + 1);
      break;
    case 'QUARTERLY':
      next.setMonth(next.getMonth() + 3);
      break;
    case 'ANNUAL':
      next.setFullYear(next.getFullYear() + 1);
      break;
  }
  return next;
}
