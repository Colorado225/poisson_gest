import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildEscPosTicket, escPosToText, justify, sanitizeEscPos, type EscPosTicketInput } from '@/lib/escpos';
import { toEscPosInput } from '@/lib/escpos-ticket';
import { createSale } from '@/server/services/sales.service';
import { getSaleTicket, getSharedTicket } from '@/server/services/ticket.service';
import { createShareToken, verifyShareToken, SHARE_TOKEN_TTL_MS } from '@/server/tickets/share';
import { bootstrap, uniqKey, type TestContext } from './helpers/context';

let ctx: TestContext;
let input: EscPosTicketInput;
let saleId = '';

beforeAll(async () => {
  ctx = await bootstrap();
  const sale = await createSale(ctx.sellerA, {
    siteId: ctx.sites.shopA,
    paymentMethod: 'CASH',
    idempotencyKey: uniqKey('escpos'),
    items: [{ productId: ctx.products.tilapia.id, qty: 2 }],
  });
  if (!sale.ok) throw new Error(sale.error);
  saleId = sale.data.saleId;
  const ticket = await getSaleTicket(ctx.owner, saleId);
  if (!ticket.ok) throw new Error(ticket.error);
  input = toEscPosInput(ticket.data);
});

afterAll(async () => {
  await ctx.close();
});

describe('L. Impression thermique ESC/POS et partage signé', () => {
  it('L1 — le flux ESC/POS est initialisé, cadré et coupé', () => {
    const bytes = buildEscPosTicket(input, { paperWidthMm: 80, cut: true });
    const text = escPosToText(bytes);

    expect(bytes[0]).toBe(0x1b);
    expect(bytes[1]).toBe(0x40); // ESC @ : initialisation
    expect(text).toContain('TOTAL NET');
    expect(text).toContain(input.reference);
    expect(text).toContain('PoissonneriePro CI SARL');
    expect(text).toContain('NCC : 1959311M');
    // Coupe papier : GS V 66 0
    const tail = Array.from(bytes.slice(-4));
    expect(tail).toEqual([0x1d, 0x56, 0x42, 0x00]);
  });

  it('L2 — les accents sont translittérés (imprimante CP437)', () => {
    expect(sanitizeEscPos('Échéance — Tilapia entier')).toBe('Echeance - Tilapia entier');
    const bytes = buildEscPosTicket({ ...input, footer: 'Merci de votre visite — conservez le ticket.' });
    expect(escPosToText(bytes)).not.toMatch(/[^\x20-\x7e\n]/);
  });

  it('L3 — la largeur de papier change le cadrage (32 vs 48 colonnes)', () => {
    const narrow = escPosToText(buildEscPosTicket(input, { paperWidthMm: 58 }));
    const wide = escPosToText(buildEscPosTicket(input, { paperWidthMm: 80 }));
    // Les marqueurs de contrôle sont ignorés : seule la largeur imprimée compte.
    const maxLen = (text: string) =>
      Math.max(
        ...text
          .split('\n')
          .map((line) => line.replace(/<(ESC|GS)>/g, '').length)
      );
    expect(maxLen(narrow)).toBeLessThanOrEqual(32);
    expect(maxLen(wide)).toBeLessThanOrEqual(48);
    expect(narrow.length).not.toBe(wide.length);
    expect(justify('TOTAL', '1 000', 32)).toBe('TOTAL                      1 000');
  });

  it('L4 — un ticket remboursé porte la mention et l’ouverture tiroir est optionnelle', () => {
    const refunded = buildEscPosTicket({ ...input, refundedNote: 'VENTE REMBOURSEE le 30/12/2026 - test' }, { openCashDrawer: true });
    const text = escPosToText(refunded);
    expect(text).toContain('VENTE REMBOURSEE');
    expect(Array.from(refunded.slice(-5))).toEqual([0x1b, 0x70, 0x00, 0x19, 0xfa]);
  });

  it('L5 — un lien de partage signé n’ouvre que son ticket, et expire', async () => {
    const token = createShareToken(saleId);
    expect(verifyShareToken(saleId, token)).toBe(true);
    expect(verifyShareToken('00000000-0000-0000-0000-000000000000', token)).toBe(false);
    expect(verifyShareToken(saleId, token.slice(0, -2) + 'xx')).toBe(false);
    expect(verifyShareToken(saleId, null)).toBe(false);

    const expired = createShareToken(saleId, -1000);
    expect(verifyShareToken(saleId, expired)).toBe(false);
    expect(SHARE_TOKEN_TTL_MS).toBe(7 * 24 * 60 * 60 * 1000);

    const shared = await getSharedTicket(saleId);
    expect(shared.ok).toBe(true);
    if (shared.ok) {
      expect(shared.data.reference).toBe(input.reference);
      expect(shared.data.saleId).toBe(saleId);
    }
  });

  it('L6 — le partage ne contourne pas le cloisonnement des boutiques', async () => {
    // Avant le partage, le vendeur de l'autre boutique n'a aucun droit.
    const forbidden = await getSaleTicket(ctx.sellerB, saleId);
    expect(forbidden.ok).toBe(false);
    // Le lien signé, lui, est valable quel que soit l'utilisateur — il est
    // volontairement restreint au seul ticket concerné.
    const shared = await getSharedTicket(saleId);
    expect(shared.ok).toBe(true);
    if (shared.ok) expect(shared.data.siteId).toBe(ctx.sites.shopA);
  });
});
