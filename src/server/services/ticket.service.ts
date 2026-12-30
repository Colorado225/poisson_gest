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
  /** Mentions fiscales de l'organisation au moment de l'impression. */
  fiscal: {
    legalName: string;
    taxId: string;
    tradeRegister: string;
    phone: string;
    address: string;
    footer: string;
    vatRatePercent: number;
  };
  /** Les prix sont TTC : la TVA est extraite du total net, jamais ajoutée. */
  vatAmountFcfa: number;
  amountExVatFcfa: number;
  isFiscalDocument: boolean;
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
        organizationLegalName: organizations.legalName,
        organizationTaxId: organizations.taxId,
        organizationTradeRegister: organizations.tradeRegister,
        organizationPhone: organizations.phone,
        organizationAddress: organizations.address,
        organizationFooter: organizations.receiptFooter,
        organizationVatRate: organizations.vatRatePercent,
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

    const vatRatePercent = row.organizationVatRate;
    const vatAmountFcfa =
      vatRatePercent > 0 ? Math.round((row.sale.netTotal * vatRatePercent) / (100 + vatRatePercent)) : 0;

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
      fiscal: {
        legalName: row.organizationLegalName,
        taxId: row.organizationTaxId,
        tradeRegister: row.organizationTradeRegister,
        phone: row.organizationPhone,
        address: row.organizationAddress,
        footer: row.organizationFooter,
        vatRatePercent,
      },
      vatAmountFcfa,
      amountExVatFcfa: row.sale.netTotal - vatAmountFcfa,
      isFiscalDocument: row.organizationTaxId.length > 0,
    });
  } catch (error) {
    return fail(toUserMessage(error));
  }
}
