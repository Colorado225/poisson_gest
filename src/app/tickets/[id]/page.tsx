import React from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, ReceiptText } from 'lucide-react';
import { requirePageActor } from '@/server/auth/guards';
import { getSaleTicket, getSharedTicket, paymentMethodLabel } from '@/server/services/ticket.service';
import { verifyShareToken } from '@/server/tickets/share';
import { toEscPosInput } from '@/lib/escpos-ticket';
import { PrintButton } from '@/components/ui/PrintButton';
import { ThermalPrintButton } from '@/components/tickets/ThermalPrintButton';
import { ShareTicketButton } from '@/components/tickets/ShareTicketButton';
import { formatDateTime, formatFcfa, formatQty } from '@/lib/erp/format';
import { homeForRole } from '@/lib/routes';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Ticket de caisse — PoissonneriePro CI' };

type PageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ format?: string; share?: string }>;
};

/**
 * Ticket de caisse / facture simplifiée imprimable.
 * Page volontairement hors de la coquille applicative : seule la vente est
 * imprimée, jamais la navigation. Le format dépend du besoin physique
 * (ticket 80 mm par défaut, facture A4 sur demande).
 */
export default async function TicketPage({ params, searchParams }: PageProps) {
  const { id } = await params;
  const { format, share } = await searchParams;

  // Deux portes d'entrée : session authentifiée, ou lien signé de courte durée.
  const shared = verifyShareToken(id, share);
  const actor = shared ? null : await requirePageActor();
  const result = shared ? await getSharedTicket(id) : await getSaleTicket(actor!, id);
  if (!result.ok) notFound();

  const ticket = result.data;
  const isInvoice = format === 'a4';
  const isNarrow = format === '58';
  const pageCss = isInvoice
    ? '@page { size: A4; margin: 14mm; }'
    : isNarrow
      ? '@page { size: 58mm auto; margin: 3mm; }'
      : '@page { size: 80mm auto; margin: 4mm; }';
  const widthClass = isInvoice
    ? 'max-w-[190mm] p-10'
    : isNarrow
      ? 'w-[54mm] p-2.5 text-[10px]'
      : 'w-[76mm] p-4';

  return (
    <div className="min-h-screen bg-slate-100 print:bg-white">
      <style>{pageCss}</style>

      <div className="no-print mx-auto max-w-3xl px-4 pt-6 flex flex-wrap items-center justify-between gap-3">
        {actor ? (
          <Link
            href={homeForRole(actor.role)}
            className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="w-4 h-4" />
            Retour à mon espace
          </Link>
        ) : (
          <span className="text-xs font-semibold text-slate-500">
            Ticket partagé — lecture seule, lien signé.
          </span>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {(['58', '80', 'a4'] as const).map((kind) => {
            const active = kind === format || (!format && kind === '80');
            const label = kind === 'a4' ? 'Facture A4' : `Ticket ${kind} mm`;
            return (
              <Link
                key={kind}
                href={`/tickets/${ticket.saleId}${kind === '80' ? '' : `?format=${kind}`}`}
                className={
                  active
                    ? 'erp-btn-primary !py-2 !px-3 !text-xs'
                    : 'erp-btn-secondary !py-2 !px-3 !text-xs'
                }
              >
                {label}
              </Link>
            );
          })}
          <PrintButton />
          <ThermalPrintButton input={toEscPosInput(ticket)} paperWidthMm={isNarrow ? 58 : 80} />
          {actor && <ShareTicketButton saleId={ticket.saleId} />}
        </div>
      </div>

      <main
        className={`bg-white text-slate-900 mx-auto my-6 shadow-sm print:my-0 print:w-auto print:max-w-none print:p-0 print:shadow-none ${widthClass}`}
      >
        <header className="text-center border-b border-dashed border-slate-300 pb-3">
          <div className="font-bold uppercase tracking-wide text-sm">
            {ticket.fiscal.legalName || ticket.organizationName}
          </div>
          {ticket.fiscal.address && <div className="text-[10px] leading-snug mt-0.5">{ticket.fiscal.address}</div>}
          {ticket.fiscal.phone && <div className="text-[10px] leading-snug">Tél. {ticket.fiscal.phone}</div>}
          <div className="text-[11px] leading-snug mt-0.5">
            {ticket.siteName} ({ticket.siteCode})
            {ticket.siteLocation ? ` — ${ticket.siteLocation}` : ''}
          </div>
          <div className="text-[10px] uppercase tracking-widest mt-2 font-semibold">
            {isInvoice ? 'Facture simplifiée' : 'Ticket de caisse'}
          </div>
          <div className="text-[11px] font-mono mt-0.5">N° {ticket.reference}</div>
          <div className="text-[10px] mt-0.5">{formatDateTime(ticket.issuedAt)}</div>
          {(ticket.fiscal.taxId || ticket.fiscal.tradeRegister) && (
            <div className="text-[9px] leading-snug mt-1 font-mono">
              {ticket.fiscal.taxId && <div>NCC : {ticket.fiscal.taxId}</div>}
              {ticket.fiscal.tradeRegister && <div>RCCM : {ticket.fiscal.tradeRegister}</div>}
            </div>
          )}
        </header>

        <section className="py-3 text-[11px] space-y-2">
          {ticket.lines.map((line) => (
            <div key={line.id} className="flex justify-between gap-2">
              <div className="min-w-0">
                <div className="font-semibold leading-tight">{line.productName}</div>
                {line.packagingLabel && (
                  <div className="text-[10px] text-slate-600">
                    {line.packagingLabel}
                    {line.packagingSku ? ` (${line.packagingSku})` : ''}
                  </div>
                )}
                <div className="text-[10px] text-slate-600 font-mono">
                  {formatQty(line.qty, line.unit)} × {formatFcfa(line.finalUnitPriceFcfa)}
                </div>
                {line.lineDiscountTotalFcfa > 0 && (
                  <div className="text-[10px] text-emerald-700">
                    {line.promotionName ? `${line.promotionName} — ` : ''}
                    remise −{formatFcfa(line.lineDiscountTotalFcfa)}
                  </div>
                )}
              </div>
              <div className="font-mono font-semibold whitespace-nowrap">{formatFcfa(line.lineTotalFcfa)}</div>
            </div>
          ))}
        </section>

        <section className="border-t border-dashed border-slate-300 pt-2 text-[11px] space-y-1 font-mono">
          <div className="flex justify-between">
            <span>Sous-total</span>
            <span>{formatFcfa(ticket.subtotalNormalFcfa)}</span>
          </div>
          {ticket.discountTotalFcfa > 0 && (
            <div className="flex justify-between">
              <span>Remises</span>
              <span>−{formatFcfa(ticket.discountTotalFcfa)}</span>
            </div>
          )}
          <div className="flex justify-between font-bold text-sm pt-1 border-t border-slate-300">
            <span>Total net</span>
            <span>{formatFcfa(ticket.netTotalFcfa)}</span>
          </div>
          {ticket.fiscal.vatRatePercent > 0 && (
            <>
              <div className="flex justify-between text-[10px]">
                <span>Montant HT</span>
                <span>{formatFcfa(ticket.amountExVatFcfa)}</span>
              </div>
              <div className="flex justify-between text-[10px]">
                <span>TVA {ticket.fiscal.vatRatePercent} % (incluse)</span>
                <span>{formatFcfa(ticket.vatAmountFcfa)}</span>
              </div>
            </>
          )}
          <div className="flex justify-between">
            <span>Paiement</span>
            <span>{paymentMethodLabel(ticket.paymentMethod)}</span>
          </div>
        </section>

        {ticket.status === 'REFUNDED' && (
          <section className="mt-3 border border-slate-400 px-2 py-1 text-[10px] uppercase font-bold text-center">
            Vente remboursée
            {ticket.refundedAt ? ` le ${formatDateTime(ticket.refundedAt)}` : ''}
            {ticket.refundReason ? ` — ${ticket.refundReason}` : ''}
          </section>
        )}

        <footer className="mt-3 border-t border-dashed border-slate-300 pt-2 text-[10px] text-center space-y-0.5">
          <div>Servi par {ticket.sellerName}</div>
          <div className="font-mono">
            {ticket.lines.length} article(s) · {ticket.reference}
          </div>
          {ticket.fiscal.footer && <div>{ticket.fiscal.footer}</div>}
          <div className="flex items-center justify-center gap-1 pt-1">
            <ReceiptText className="w-3 h-3" />
            Merci de votre visite — {ticket.siteName}
          </div>
          <div>Aucun échange sans ce ticket.</div>
          {!ticket.isFiscalDocument && (
            <div className="pt-1 font-semibold uppercase tracking-wide">Document non fiscal</div>
          )}
        </footer>
      </main>
    </div>
  );
}
