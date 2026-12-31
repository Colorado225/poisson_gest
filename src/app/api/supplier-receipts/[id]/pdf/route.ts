import { getActor } from '@/server/auth/session';
import { generateSupplierReceiptPdf } from '@/server/services/supplier-receipt-pdf.service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Bon de réception fournisseur (PDF) — GET /api/supplier-receipts/[id]/pdf
 * Authentification par la session existante (cookie httpOnly) ; la
 * permission SUPPLIER_DOCUMENT_READ est appliquée dans le service.
 * Le document expose les coûts d'achat : jamais au vendeur.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await getActor();
  if (!actor) {
    return new Response('Authentification requise.', { status: 401 });
  }
  const { id } = await params;
  const result = await generateSupplierReceiptPdf(actor, id);
  if (!result.ok) {
    return new Response(result.error, { status: 403 });
  }
  const fileName = `bon-reception-${result.data.reference}.pdf`;
  return new Response(Buffer.from(result.data.bytes), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${fileName}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
