import { formatDateTime, formatFcfa, formatQty } from './erp/format';
import type { EscPosTicketInput } from './escpos';

/** Données minimales d'un ticket nécessaires au flux ESC/POS. */
export type EscPosSourceTicket = {
  reference: string;
  issuedAt: string;
  status: 'COMPLETED' | 'REFUNDED';
  paymentMethod: 'CASH' | 'MOBILE_MONEY';
  refundReason: string | null;
  refundedAt: string | null;
  organizationName: string;
  siteName: string;
  siteCode: string;
  sellerName: string;
  subtotalNormalFcfa: number;
  discountTotalFcfa: number;
  netTotalFcfa: number;
  vatAmountFcfa: number;
  amountExVatFcfa: number;
  isFiscalDocument: boolean;
  fiscal: {
    legalName: string;
    taxId: string;
    tradeRegister: string;
    phone: string;
    address: string;
    footer: string;
    vatRatePercent: number;
  };
  lines: {
    productName: string;
    packagingLabel?: string;
    unit: 'PIECE' | 'KG' | 'CARTON';
    qty: number;
    finalUnitPriceFcfa: number;
    lineDiscountTotalFcfa: number;
    lineTotalFcfa: number;
  }[];
};

const PAYMENT_LABEL: Record<'CASH' | 'MOBILE_MONEY', string> = {
  CASH: 'Especes',
  MOBILE_MONEY: 'Mobile Money',
};

/** Traduit un ticket applicatif en données ESC/POS (montants et unités réels). */
export function toEscPosInput(ticket: EscPosSourceTicket): EscPosTicketInput {
  return {
    legalName: ticket.fiscal.legalName || ticket.organizationName,
    address: ticket.fiscal.address,
    phone: ticket.fiscal.phone,
    taxId: ticket.fiscal.taxId,
    tradeRegister: ticket.fiscal.tradeRegister,
    siteName: `${ticket.siteName} (${ticket.siteCode})`,
    reference: ticket.reference,
    issuedAt: formatDateTime(ticket.issuedAt),
    sellerName: ticket.sellerName,
    paymentLabel: PAYMENT_LABEL[ticket.paymentMethod],
    lines: ticket.lines.map((line) => ({
      name: line.packagingLabel ? `${line.productName} — ${line.packagingLabel}` : line.productName,
      quantity: formatQty(line.qty, line.unit),
      unitPrice: formatFcfa(line.finalUnitPriceFcfa),
      total: formatFcfa(line.lineTotalFcfa),
      discount: line.lineDiscountTotalFcfa > 0 ? formatFcfa(line.lineDiscountTotalFcfa) : null,
    })),
    subtotal: formatFcfa(ticket.subtotalNormalFcfa),
    discountTotal: ticket.discountTotalFcfa > 0 ? formatFcfa(ticket.discountTotalFcfa) : null,
    total: formatFcfa(ticket.netTotalFcfa),
    vat:
      ticket.fiscal.vatRatePercent > 0
        ? {
            ratePercent: ticket.fiscal.vatRatePercent,
            amount: formatFcfa(ticket.vatAmountFcfa),
            exVat: formatFcfa(ticket.amountExVatFcfa),
          }
        : null,
    footer: ticket.fiscal.footer,
    refundedNote:
      ticket.status === 'REFUNDED'
        ? `VENTE REMBOURSEE${ticket.refundedAt ? ` le ${formatDateTime(ticket.refundedAt)}` : ''}${ticket.refundReason ? ` - ${ticket.refundReason}` : ''}`
        : null,
    isFiscal: ticket.isFiscalDocument,
  };
}
