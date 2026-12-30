import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  createExpense,
  createExpenseCategory,
  createRecurringExpense,
  payRecurringExpense,
} from '@/server/services/expense.service';
import { getAnalyticsSummary } from '@/server/services/analytics.service';
import { buildSnapshot } from '@/server/dal/snapshot';
import { auditLogs, expenseAllocations, expenses, recurringExpenseTemplates } from '@/server/db/schema';
import { bootstrap, type TestContext } from './helpers/context';

let ctx: TestContext;
let categoryId: string;
let templateId: string;
let plannedAmount = 120_000;

beforeAll(async () => {
  ctx = await bootstrap();
  const category = await createExpenseCategory(ctx.owner, { name: `Loyer test ${Date.now()}` });
  if (!category.ok) throw new Error(category.error);
  categoryId = category.data.categoryId;
});

afterAll(async () => {
  await ctx.close();
});

describe('I. Charges récurrentes : prévision ≠ paiement', () => {
  it('I1 — une prévision échue est réglée et comptabilisée, avec ventilation complète', async () => {
    const created = await createRecurringExpense(ctx.owner, {
      title: 'Loyer entrepôt (test)',
      categoryId,
      siteScope: 'COMPANY',
      plannedAmountFcfa: plannedAmount,
      recurrence: 'MONTHLY',
      nextDueDate: new Date(Date.now() - 2 * 86_400_000).toISOString(),
      allocationMethod: 'EQUAL',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    templateId = created.data.templateId;

    // Une prévision non réglée n'apparaît dans aucune charge comptable.
    const before = await getAnalyticsSummary(ctx.owner, {});
    expect(before.ok).toBe(true);
    const expensesBefore = before.ok ? before.data.expensesFcfa : 0;

    const paid = await payRecurringExpense(ctx.owner, {
      templateId,
      amountFcfa: plannedAmount,
      paymentMethod: 'CASH',
      note: 'Loyer réglé par virement interne.',
    });
    expect(paid.ok).toBe(true);
    if (!paid.ok) return;

    const [expense] = await ctx.db.select().from(expenses).where(eq(expenses.id, paid.data.expenseId));
    expect(expense?.status).toBe('VALIDATED');
    expect(expense?.amount).toBe(plannedAmount);
    expect(expense?.recurringTemplateId).toBe(templateId);

    const allocations = await ctx.db
      .select()
      .from(expenseAllocations)
      .where(eq(expenseAllocations.expenseId, paid.data.expenseId));
    expect(allocations.length).toBe(2);
    expect(allocations.reduce((total, line) => total + line.amount, 0)).toBe(plannedAmount);

    const [template] = await ctx.db
      .select()
      .from(recurringExpenseTemplates)
      .where(eq(recurringExpenseTemplates.id, templateId));
    expect(template?.status).toBe('PAID');
    expect(template?.lastPaidDate).not.toBeNull();
    expect(template?.nextDueDate.getTime()).toBeGreaterThan(Date.now());

    const after = await getAnalyticsSummary(ctx.owner, {});
    expect(after.ok).toBe(true);
    if (after.ok) expect(after.data.expensesFcfa).toBe(expensesBefore + plannedAmount);

    const logs = await ctx.db.select().from(auditLogs).where(eq(auditLogs.action, 'RECURRING_EXPENSE_PAID'));
    expect(logs.length).toBeGreaterThan(0);
  });

  it('I2 — un même cycle ne peut pas être réglé deux fois', async () => {
    const duplicate = await payRecurringExpense(ctx.owner, { templateId });
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) expect(duplicate.error).toContain('déjà réglée');

    // Le passage par la création de dépense applique exactement la même règle.
    const viaForm = await createExpense(ctx.owner, {
      title: 'Loyer entrepôt (test)',
      categoryId,
      siteScope: 'COMPANY',
      amountFcfa: plannedAmount,
      paymentMethod: 'CASH',
      allocationMethod: 'EQUAL',
      notes: 'Tentative de double règlement.',
      recurringTemplateId: templateId,
    });
    expect(viaForm.ok).toBe(false);
  });

  it('I3 — un non-propriétaire ne peut pas régler une charge', async () => {
    const seller = await payRecurringExpense(ctx.sellerA, { templateId });
    expect(seller.ok).toBe(false);
    const central = await payRecurringExpense(ctx.central, { templateId });
    expect(central.ok).toBe(false);
  });

  it('I4 — le cycle suivant redevient exigible et réglable', async () => {
    // On force l'échéance dans le passé pour simuler le cycle suivant.
    await ctx.db
      .update(recurringExpenseTemplates)
      .set({ nextDueDate: new Date(Date.now() - 86_400_000) })
      .where(eq(recurringExpenseTemplates.id, templateId));

    const snapshot = await buildSnapshot(ctx.owner);
    const recurring = snapshot.recurringExpenses.find((item) => item.id === templateId);
    expect(recurring?.status).toBe('DUE');

    const paidAgain = await payRecurringExpense(ctx.owner, {
      templateId,
      amountFcfa: plannedAmount + 5_000,
      paymentMethod: 'MOBILE_MONEY',
    });
    expect(paidAgain.ok).toBe(true);

    const [template] = await ctx.db
      .select()
      .from(recurringExpenseTemplates)
      .where(eq(recurringExpenseTemplates.id, templateId));
    expect(template?.status).toBe('PAID');
    expect(template?.nextDueDate.getTime()).toBeGreaterThan(Date.now());
  });

  it('I5 — un montant de règlement nul ou absent est refusé', async () => {
    const created = await createRecurringExpense(ctx.owner, {
      title: 'Charge sans montant prévu',
      categoryId,
      siteScope: 'COMPANY',
      plannedAmountFcfa: 0,
      recurrence: 'WEEKLY',
      nextDueDate: new Date(Date.now() - 3_600_000).toISOString(),
      allocationMethod: 'EQUAL',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const refused = await payRecurringExpense(ctx.owner, { templateId: created.data.templateId });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error).toContain('Montant');
  });
});
