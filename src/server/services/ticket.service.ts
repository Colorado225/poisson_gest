import 'server-only';
import { and, asc, eq } from 'drizzle-orm';
import { getDb } from '../db/client';
import { organizations, saleLines, sales, sites, users } from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission } from '../policies/permissions';
import { fail, ok, toUserMessage, type Result } from './result';

/**
 * Ticket de caisse / facture simplifiée.
 *
 * Le document est un instantané : il est reconstruit uniquement à partir des
 * montants figés de la vente (`sale_lines`), jamais des prix courants. Son
 * numéro est la référence de vente, unique par organisation — aucune
 * numérotation parallèle ne peut donc diverger du journal.
 */
export type TicketLine = {
  id: string;
  productName: string;
  unit: 'PIECE' | 'KG';
  qty: number;
  normalUnitPriceFcfa: number;
  finalUnitPriceFcfa: number;
  lineDiscountTotalFcfa: number;
  lineTotalFcfa: number;
  promotionName: string | null;
};

export type SaleTicket = {
  saleId: string;
  reference: string;
  issuedAt: string;
  status: 'COMPLETED' | 'REFUNDED';
  paymentMethod: 'CASH' | 'MOBILE_MONEY';
  refundReason: string | null;
  refundedAt: string | null;
  organizationName: string;
  siteName: string;
  siteCode: string;
  siteLocation: string;
  sellerName: string;
  subtotalNormalFcfa: number;
  discountTotalFcfa: number;
  netTotalFcfa: number;
  lines: TicketLine[];
};

const PAYMENT_LABEL: Record<'CASH' | 'MOBILE_MONEY', string> = {
  CASH: 'Espèces',
  MOBILE_MONEY: 'Mobile Money',
};

export function paymentMethodLabel(method: 'CASH' | 'MOBILE_MONEY'): string {
  return PAYMENT_LABEL[method];
}

/** Lecture d'un ticket : le vendeur ne voit que sa boutique, le propriétaire tout. */
export async function getSaleTicket(actor: Actor, saleId: string): Promise<Result<SaleTicket>> {
  const db = await getDb();
  try {
    const [row] = await db
      .select({
        sale: sales,
        siteName: sites.name,
        siteCode: sites.code,
        siteLocation: sites.location,
        sellerName: users.name,
        organizationName: organizations.name,
      })
      .from(sales)
      .innerJoin(sites, eq(sites.id, sales.siteId))
      .innerJoin(users, eq(users.id, sales.sellerId))
      .innerJoin(organizations, eq(organizations.id, sales.organizationId))
      .where(and(eq(sales.id, saleId), eq(sales.organizationId, actor.organizationId)))
      .limit(1);

    if (!row) return fail('Vente introuvable.');

    // Le contrôle d'accès s'appuie sur l'établissement réel de la vente.
    assertPermission(actor, 'SALE_READ', row.sale.siteId);

    const lineRows = await db
      .select()
      .from(saleLines)
      .where(eq(saleLines.saleId, row.sale.id))
      .orderBy(asc(saleLines.createdAt), asc(saleLines.productNameSnapshot));

    return ok({
      saleId: row.sale.id,
      reference: row.sale.reference,
      issuedAt: row.sale.createdAt.toISOString(),
      status: row.sale.status,
      paymentMethod: row.sale.paymentMethod,
      refundReason: row.sale.refundReason,
      refundedAt: row.sale.refundedAt ? row.sale.refundedAt.toISOString() : null,
      organizationName: row.organizationName,
      siteName: row.siteName,
      siteCode: row.siteCode,
      siteLocation: row.siteLocation,
      sellerName: row.sellerName,
      subtotalNormalFcfa: row.sale.subtotalNormal,
      discountTotalFcfa: row.sale.discountTotal,
      netTotalFcfa: row.sale.netTotal,
      lines: lineRows.map((line) => ({
        id: line.id,
        productName: line.productNameSnapshot,
        unit: line.unit,
        qty: line.qty,
        normalUnitPriceFcfa: line.normalUnitPrice,
        finalUnitPriceFcfa: line.finalUnitPrice,
        lineDiscountTotalFcfa: line.lineDiscountTotal,
        lineTotalFcfa: line.lineTotal,
        promotionName: line.promotionNameSnapshot,
      })),
    });
  } catch (error) {
    return fail(toUserMessage(error));
  }
}
