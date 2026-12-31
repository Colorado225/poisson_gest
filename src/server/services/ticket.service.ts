import 'server-only';
import { and, asc, eq } from 'drizzle-orm';
import { getDb } from '../db/client';
import { organizations, saleLines, sales, sites, users } from '../db/schema';
import type { Actor } from '../policies/permissions';
import type { StockUnit } from '@/lib/erp/types';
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
  unit: StockUnit;
  qty: number;
  normalUnitPriceFcfa: number;
  finalUnitPriceFcfa: number;
  lineDiscountTotalFcfa: number;
  lineTotalFcfa: number;
  promotionName: string | null;
  /** Format carton acheté (instantanés figés de la ligne) ; vides pour les lignes legacy PIECE/KG. */
  packagingLabel: string;
  packagingSku: string;
  /**
   * Vente au kilogramme : tarif kg figé et poids réel total des cartons
   * vendus (`Prix_carton = Poids_réel × Prix_kg`). `null` sur les lignes
   * historiques tarifées au carton.
   */
  pricePerKgFcfa: number | null;
  totalWeightGrams: number | null;
};

export type SaleTicket = {
  saleId: string;
  reference: string;
  issuedAt: string;
  status: 'COMPLETED' | 'REFUNDED';
  paymentMethod: 'CASH' | 'MOBILE_MONEY';
  refundReason: string | null;
  refundedAt: string | null;
  organizationId: string;
  organizationName: string;
  siteId: string;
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

/** Chargement brut d'un ticket par identifiant (le contrôle d'accès est fait au-dessus). */
async function loadTicket(saleId: string): Promise<Result<SaleTicket>> {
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
      .where(eq(sales.id, saleId))
      .limit(1);

    if (!row) return fail('Vente introuvable.');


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
      organizationId: row.sale.organizationId,
      organizationName: row.organizationName,
      siteId: row.sale.siteId,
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
        packagingLabel: line.packagingLabelSnapshot,
        packagingSku: line.packagingSkuSnapshot,
        pricePerKgFcfa: line.pricePerKgFcfaSnapshot,
        totalWeightGrams: line.totalWeightGramsSnapshot,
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

/**
 * Lecture authentifiée : le contrôle d'accès s'appuie sur l'établissement réel
 * de la vente (vendeur = sa boutique, propriétaire = tout, entrepôt = refus).
 */
export async function getSaleTicket(actor: Actor, saleId: string): Promise<Result<SaleTicket>> {
  const ticket = await loadTicket(saleId);
  if (!ticket.ok) return ticket;
  if (ticket.data.organizationId !== actor.organizationId) return fail('Vente introuvable.');
  try {
    assertPermission(actor, 'SALE_READ', ticket.data.siteId);
  } catch (error) {
    return fail(toUserMessage(error));
  }
  return ticket;
}

/**
 * Lecture par lien signé : réservée à la page `/tickets/[id]?share=…` après
 * vérification HMAC + échéance. Aucune donnée d'un autre ticket n'est lisible
 * et aucune action n'est possible avec ce jeton.
 */
export async function getSharedTicket(saleId: string): Promise<Result<SaleTicket>> {
  return loadTicket(saleId);
}
