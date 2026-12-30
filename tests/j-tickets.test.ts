import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSale, refundSale } from '@/server/services/sales.service';
import { updatePrice } from '@/server/services/pricing.service';
import { getSaleTicket } from '@/server/services/ticket.service';
import { bootstrap, uniqKey, type TestContext } from './helpers/context';

let ctx: TestContext;
let saleId = '';
let saleReference = '';

beforeAll(async () => {
  ctx = await bootstrap();
  const sale = await createSale(ctx.sellerB, {
    siteId: ctx.sites.shopB,
    paymentMethod: 'CASH',
    idempotencyKey: uniqKey('ticket'),
    items: [
      { productId: ctx.products.tilapia.id, qty: 2 },
      { productId: ctx.products.maquereau.id, qty: 3 },
    ],
  });
  if (!sale.ok) throw new Error(sale.error);
  saleId = sale.data.saleId;
  saleReference = sale.data.reference;
});

afterAll(async () => {
  await ctx.close();
});

describe('J. Ticket de caisse imprimable', () => {
  it('J1 — le vendeur obtient le ticket de sa boutique, montants figés et cohérents', async () => {
    const ticket = await getSaleTicket(ctx.sellerB, saleId);
    expect(ticket.ok).toBe(true);
    if (!ticket.ok) return;

    expect(ticket.data.reference).toBe(saleReference);
    expect(ticket.data.saleId).toBe(saleId);
    expect(ticket.data.siteName.length).toBeGreaterThan(0);
    expect(ticket.data.sellerName).toBe(ctx.sellerB.name);
    expect(ticket.data.lines.length).toBe(2);

    // Le ticket est un instantané : Σ lignes = net, sous-total − remises = net.
    const linesTotal = ticket.data.lines.reduce((total, line) => total + line.lineTotalFcfa, 0);
    expect(linesTotal).toBe(ticket.data.netTotalFcfa);
    expect(ticket.data.subtotalNormalFcfa - ticket.data.discountTotalFcfa).toBe(ticket.data.netTotalFcfa);
    expect(ticket.data.status).toBe('COMPLETED');
    expect(ticket.data.lines.every((line) => line.qty > 0 && line.finalUnitPriceFcfa > 0)).toBe(true);
  });

  it('J2 — un vendeur ne peut pas lire le ticket d’une autre boutique', async () => {
    const other = await getSaleTicket(ctx.sellerA, saleId);
    expect(other.ok).toBe(false);
    if (!other.ok) expect(other.error).toContain('Accès refusé');
  });

  it('J3 — le propriétaire lit tous les tickets, l’entrepôt aucun', async () => {
    const owner = await getSaleTicket(ctx.owner, saleId);
    expect(owner.ok).toBe(true);

    const central = await getSaleTicket(ctx.central, saleId);
    expect(central.ok).toBe(false);
    if (!central.ok) expect(central.error).toContain('SALE_READ');
  });

  it('J4 — un identifiant inconnu ne produit aucun ticket', async () => {
    const missing = await getSaleTicket(ctx.owner, '00000000-0000-0000-0000-000000000000');
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error).toContain('introuvable');
  });

  it('J5 — un changement de tarif ne réécrit jamais un ticket déjà émis', async () => {
    const before = await getSaleTicket(ctx.owner, saleId);
    expect(before.ok).toBe(true);
    if (!before.ok) return;
    const tilapiaLine = before.data.lines.find((line) => line.productName.includes('Tilapia'));
    expect(tilapiaLine).toBeDefined();

    const priced = await updatePrice(ctx.owner, {
      productId: ctx.products.tilapia.id,
      priceAmountFcfa: tilapiaLine!.finalUnitPriceFcfa + 1_000,
      reason: 'Hausse de test (vérification des tickets figés).',
    });
    expect(priced.ok).toBe(true);

    const after = await getSaleTicket(ctx.owner, saleId);
    expect(after.ok).toBe(true);
    if (!after.ok) return;
    expect(after.data.lines).toEqual(before.data.lines);
    expect(after.data.netTotalFcfa).toBe(before.data.netTotalFcfa);
  });

  it('J6 — un ticket remboursé reste consultable et porte la mention de remboursement', async () => {
    const refund = await refundSale(ctx.owner, { saleId, reason: 'Test ticket remboursé.' });
    expect(refund.ok).toBe(true);

    const ticket = await getSaleTicket(ctx.sellerB, saleId);
    expect(ticket.ok).toBe(true);
    if (!ticket.ok) return;
    expect(ticket.data.status).toBe('REFUNDED');
    expect(ticket.data.refundReason).toContain('Test ticket remboursé');
    expect(ticket.data.refundedAt).not.toBeNull();
    // Le montant d'origine est conservé : un remboursement n'efface pas la vente.
    expect(ticket.data.lines.length).toBe(2);
  });
});
