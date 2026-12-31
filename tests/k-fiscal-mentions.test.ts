import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { updateFiscalSettings } from '@/server/services/organization.service';
import { createSale } from '@/server/services/sales.service';
import { getSaleTicket } from '@/server/services/ticket.service';
import { buildSnapshot } from '@/server/dal/snapshot';
import { auditLogs, organizations } from '@/server/db/schema';
import { bootstrap, uniqKey, type TestContext } from './helpers/context';

let ctx: TestContext;
let saleId = '';
let netTotal = 0;

const validSettings = {
  legalName: 'PoissonneriePro CI SARL',
  taxId: '1959311M',
  tradeRegister: 'CI-ABJ-2021-B-04217',
  phone: '+225 27 21 76 45 90',
  address: 'Zone industrielle de Vridi, Abidjan',
  vatRatePercent: 18,
  receiptFooter: 'Merci de votre visite — conservez ce ticket.',
};

beforeAll(async () => {
  ctx = await bootstrap();
  const sale = await createSale(ctx.sellerA, {
    siteId: ctx.sites.shopA,
    paymentMethod: 'CASH',
    idempotencyKey: uniqKey('fiscal'),
    items: [{ productId: ctx.products.maquereau.id, qty: 4 }],
  });
  if (!sale.ok) throw new Error(sale.error);
  saleId = sale.data.saleId;
  netTotal = sale.data.netTotalFcfa;
});

afterAll(async () => {
  await ctx.close();
});

describe('K. Mentions fiscales et ventilation de TVA', () => {
  it('K1 — le propriétaire enregistre les mentions, elles sont auditées et exposées', async () => {
    const saved = await updateFiscalSettings(ctx.owner, validSettings);
    expect(saved.ok).toBe(true);

    const [row] = await ctx.db.select().from(organizations).where(eq(organizations.id, ctx.organizationId));
    expect(row?.taxId).toBe('1959311M');
    expect(row?.tradeRegister).toBe('CI-ABJ-2021-B-04217');
    expect(row?.vatRatePercent).toBe(18);

    const snapshot = await buildSnapshot(ctx.owner);
    expect(snapshot.organization.legalName).toBe('PoissonneriePro CI SARL');
    expect(snapshot.organization.taxId).toBe('1959311M');
    expect(snapshot.organization.vatRatePercent).toBe(18);

    const logs = await ctx.db.select().from(auditLogs).where(eq(auditLogs.action, 'ORG_SETTINGS_UPDATED'));
    expect(logs.length).toBeGreaterThan(0);
  });

  it('K2 — la TVA est extraite du total TTC, jamais ajoutée', async () => {
    const ticket = await getSaleTicket(ctx.owner, saleId);
    expect(ticket.ok).toBe(true);
    if (!ticket.ok) return;

    expect(ticket.data.netTotalFcfa).toBe(netTotal);
    expect(ticket.data.fiscal.vatRatePercent).toBe(18);
    expect(ticket.data.vatAmountFcfa).toBe(Math.round((netTotal * 18) / 118));
    expect(ticket.data.amountExVatFcfa + ticket.data.vatAmountFcfa).toBe(netTotal);
    expect(ticket.data.isFiscalDocument).toBe(true);
    expect(ticket.data.fiscal.footer.length).toBeGreaterThan(0);
  });

  it('K3 — seuls le propriétaire peut modifier les mentions', async () => {
    const seller = await updateFiscalSettings(ctx.sellerA, validSettings);
    expect(seller.ok).toBe(false);
    const central = await updateFiscalSettings(ctx.central, validSettings);
    expect(central.ok).toBe(false);
  });

  it('K4 — NCC, RCCM et téléphone sont validés avant écriture', async () => {
    const badNcc = await updateFiscalSettings(ctx.owner, { ...validSettings, taxId: 'ABC123' });
    expect(badNcc.ok).toBe(false);
    if (!badNcc.ok) expect(badNcc.error).toContain('NCC');

    const badRccm = await updateFiscalSettings(ctx.owner, { ...validSettings, tradeRegister: 'RCCM-2021' });
    expect(badRccm.ok).toBe(false);
    if (!badRccm.ok) expect(badRccm.error).toContain('RCCM');

    const badPhone = await updateFiscalSettings(ctx.owner, { ...validSettings, phone: 'appelle-moi' });
    expect(badPhone.ok).toBe(false);

    const badVat = await updateFiscalSettings(ctx.owner, { ...validSettings, vatRatePercent: 45 });
    expect(badVat.ok).toBe(false);

    // Aucun rejet n'a altéré les mentions valides.
    const [row] = await ctx.db.select().from(organizations).where(eq(organizations.id, ctx.organizationId));
    expect(row?.taxId).toBe('1959311M');
  });

  it('K5 — sans NCC, le document est marqué « non fiscal » et sans TVA', async () => {
    const cleared = await updateFiscalSettings(ctx.owner, {
      ...validSettings,
      taxId: '',
      tradeRegister: '',
      vatRatePercent: 0,
    });
    expect(cleared.ok).toBe(true);

    const ticket = await getSaleTicket(ctx.owner, saleId);
    expect(ticket.ok).toBe(true);
    if (!ticket.ok) return;
    expect(ticket.data.isFiscalDocument).toBe(false);
    expect(ticket.data.vatAmountFcfa).toBe(0);
    expect(ticket.data.amountExVatFcfa).toBe(netTotal);
  });
});
