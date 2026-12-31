import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import {
  createExpense,
  createExpenseCategory,
  createRecurringExpense,
  payRecurringExpense,
} from '@/server/services/expense.service';
import { createSite } from '@/server/services/organization.service';
import { sendMessage } from '@/server/services/messaging.service';
import { buildSnapshot } from '@/server/dal/snapshot';
import { conversationMembers, conversations, expenseAllocations } from '@/server/db/schema';
import { bootstrap, uniqKey, type TestContext } from './helpers/context';

let ctx: TestContext;
let categoryId = '';
let shopCId = '';

async function allocationsOf(expenseId: string) {
  return ctx.db.select().from(expenseAllocations).where(eq(expenseAllocations.expenseId, expenseId));
}

beforeAll(async () => {
  ctx = await bootstrap();

  const category = await createExpenseCategory(ctx.owner, { name: `Charges AB ${uniqKey()}` });
  if (!category.ok) throw new Error(category.error);
  categoryId = category.data.categoryId;

  // Troisième boutique réelle : la ventilation CUSTOM doit la supporter.
  const site = await createSite(ctx.owner, {
    name: 'Boutique C',
    code: 'SHOP_C',
    type: 'SHOP',
    location: 'Plateau',
  });
  if (!site.ok) throw new Error(site.error);
  shopCId = site.data.siteId;
});

afterAll(async () => {
  await ctx.close();
});

describe('Suite Phase 8 — charges communes personnalisées multi-boutiques & messagerie central', () => {
  it('AB1 : CUSTOM sur 3 boutiques — montants exacts par boutique', async () => {
    const expense = await createExpense(ctx.owner, {
      title: 'Loyer entrepôts AB1',
      categoryId,
      siteScope: 'COMPANY',
      amountFcfa: 100_000,
      paymentMethod: 'CASH',
      allocationMethod: 'CUSTOM',
      customPercents: { [ctx.sites.shopA]: 50, [ctx.sites.shopB]: 30, [shopCId]: 20 },
      notes: 'Ventilation 50/30/20.',
    });
    expect(expense.ok).toBe(true);
    if (!expense.ok) return;

    const allocations = await allocationsOf(expense.data.expenseId);
    expect(allocations).toHaveLength(3);
    expect(allocations.reduce((s, a) => s + a.amount, 0)).toBe(100_000);
    expect(allocations.find((a) => a.siteId === ctx.sites.shopA)).toMatchObject({ amount: 50_000, percentage: 50 });
    expect(allocations.find((a) => a.siteId === ctx.sites.shopB)).toMatchObject({ amount: 30_000, percentage: 30 });
    expect(allocations.find((a) => a.siteId === shopCId)).toMatchObject({ amount: 20_000, percentage: 20 });
  });

  it('AB2 : arrondi — la somme ventilée égale toujours le montant, jamais de négatif', async () => {
    const expense = await createExpense(ctx.owner, {
      title: 'Frais bancaires AB2',
      categoryId,
      siteScope: 'COMPANY',
      amountFcfa: 101,
      paymentMethod: 'CASH',
      allocationMethod: 'CUSTOM',
      customPercents: { [ctx.sites.shopA]: 33, [ctx.sites.shopB]: 33, [shopCId]: 34 },
      notes: 'Arrondi au FCFA.',
    });
    expect(expense.ok).toBe(true);
    if (!expense.ok) return;

    const allocations = await allocationsOf(expense.data.expenseId);
    expect(allocations.reduce((s, a) => s + a.amount, 0)).toBe(101);
    expect(allocations.every((a) => a.amount >= 0)).toBe(true);
    // 33/33/34 -> arrondis 33/33/34 (somme 100), reliquat +1 sur la plus grosse part (34 -> 35)
    expect(allocations.find((a) => a.siteId === shopCId)?.amount).toBe(35);
  });

  it('AB3 : somme des pourcentages ≠ 100 refusée', async () => {
    const expense = await createExpense(ctx.owner, {
      title: 'Charge AB3 refusée',
      categoryId,
      siteScope: 'COMPANY',
      amountFcfa: 10_000,
      paymentMethod: 'CASH',
      allocationMethod: 'CUSTOM',
      customPercents: { [ctx.sites.shopA]: 50, [ctx.sites.shopB]: 30 },
      notes: '',
    });
    expect(expense.ok).toBe(false);
    if (!expense.ok) expect(expense.error).toContain('100');
  });

  it('AB4 : boutique inconnue ou centrale dans la répartition refusées', async () => {
    const unknown = await createExpense(ctx.owner, {
      title: 'Charge AB4a refusée',
      categoryId,
      siteScope: 'COMPANY',
      amountFcfa: 10_000,
      paymentMethod: 'CASH',
      allocationMethod: 'CUSTOM',
      customPercents: { '00000000-0000-0000-0000-000000000000': 100 },
      notes: '',
    });
    expect(unknown.ok).toBe(false);

    const central = await createExpense(ctx.owner, {
      title: 'Charge AB4b refusée',
      categoryId,
      siteScope: 'COMPANY',
      amountFcfa: 10_000,
      paymentMethod: 'CASH',
      allocationMethod: 'CUSTOM',
      customPercents: { [ctx.sites.central]: 100 },
      notes: '',
    });
    expect(central.ok).toBe(false);
  });

  it('AB5 : CUSTOM sans pourcentages refusé', async () => {
    const expense = await createExpense(ctx.owner, {
      title: 'Charge AB5 refusée',
      categoryId,
      siteScope: 'COMPANY',
      amountFcfa: 10_000,
      paymentMethod: 'CASH',
      allocationMethod: 'CUSTOM',
      notes: '',
    });
    expect(expense.ok).toBe(false);
  });

  it('AB6 : template récurrent CUSTOM — règlement en parts égales explicites', async () => {
    const template = await createRecurringExpense(ctx.owner, {
      title: 'Assurance AB6',
      categoryId,
      siteScope: 'COMPANY',
      plannedAmountFcfa: 90_000,
      recurrence: 'MONTHLY',
      nextDueDate: new Date().toISOString(),
      allocationMethod: 'CUSTOM',
    });
    expect(template.ok).toBe(true);
    if (!template.ok) return;

    const paid = await payRecurringExpense(ctx.owner, {
      templateId: template.data.templateId,
      amountFcfa: 90_000,
      paymentMethod: 'CASH',
      note: 'Règlement AB6.',
    });
    expect(paid.ok).toBe(true);
    if (!paid.ok) return;

    const allocations = await allocationsOf(paid.data.expenseId);
    expect(allocations).toHaveLength(3);
    expect(allocations.every((a) => a.amount === 30_000)).toBe(true);
  });

  it('AB7 : messagerie CENTRAL — seuls l’équipe centrale, le propriétaire et l’expéditeur sont membres', async () => {
    const subject = `Central AB7 ${uniqKey()}`;
    const sent = await sendMessage(ctx.sellerA, {
      recipientScope: 'CENTRAL',
      subject,
      body: 'Message AB7 pour l’équipe centrale.',
    });
    expect(sent.ok).toBe(true);

    const [conversation] = await ctx.db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, ctx.organizationId),
          eq(conversations.scope, 'CENTRAL'),
          eq(conversations.siteId, ctx.sites.central)
        )
      );
    expect(conversation).toBeDefined();
    if (!conversation) return;

    const members = await ctx.db
      .select()
      .from(conversationMembers)
      .where(eq(conversationMembers.conversationId, conversation.id));
    const memberIds = new Set(members.map((m) => m.userId));
    expect(memberIds.has(ctx.central.id)).toBe(true);
    expect(memberIds.has(ctx.owner.id)).toBe(true);
    expect(memberIds.has(ctx.sellerA.id)).toBe(true);
    expect(memberIds.has(ctx.sellerB.id)).toBe(false);

    // Snapshot : l’expéditeur voit son message, le vendeur de l’autre boutique ne le voit pas.
    const sellerASnapshot = await buildSnapshot(ctx.sellerA);
    expect(sellerASnapshot.messages.some((m) => m.subject === subject)).toBe(true);
    const sellerBSnapshot = await buildSnapshot(ctx.sellerB);
    expect(sellerBSnapshot.messages.some((m) => m.subject === subject)).toBe(false);
  });

  it('AB8 : seed démo carton — variantes, prix ouverts et stocks initiaux présents (aucune boutique activée)', async () => {
    const snapshot = await buildSnapshot(ctx.owner);
    const demoVariant = snapshot.packagingVariants.find((v) => v.sku === 'TIL-12KG-DEMO');
    expect(demoVariant).toBeDefined();
    const openPrice = snapshot.cartonPriceVersions.find(
      (p) => p.packagingVariantId === demoVariant?.id && p.effectiveTo === null
    );
    expect(openPrice?.priceAmountFcfa).toBe(30_000);
    const shopABalance = snapshot.balances.find(
      (b) => b.siteId === ctx.sites.shopA && b.packagingVariantId === demoVariant?.id
    );
    expect(shopABalance?.availableQty).toBe(25);
    // Le seed ne prononce aucune activation : le POS démo reste en legacy.
    expect(snapshot.sites.every((s) => s.cartonSalesActivatedAt === null)).toBe(true);
  });
});
