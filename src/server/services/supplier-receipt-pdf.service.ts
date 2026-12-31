import 'server-only';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { and, asc, eq } from 'drizzle-orm';
import { getDb } from '../db/client';
import {
  organizations,
  productPackagingVariants,
  products,
  sites,
  supplierDocuments,
  supplierReceiptLines,
  supplierReceipts,
  suppliers,
  users,
} from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission, BusinessRuleError } from '../policies/permissions';
import { fail, ok, type Result } from './result';

/**
 * Bon de réception fournisseur au format PDF (Phase 5), généré côté
 * serveur avec pdf-lib à partir des écritures figées de la réception :
 * référence REC, fournisseur, lignes par format avec coûts déclarés,
 * totaux et liste des documents rattachés. L'accès suit la même
 * permission que les documents (SUPPLIER_DOCUMENT_READ : propriétaire et
 * responsable central) — le vendeur ne peut jamais obtenir ce document,
 * qui expose les coûts d'achat. Polices standard WinAnsi : tous les
 * libellés sont translittérés (ligatures, espaces fines, guillemets).
 */

function sanitizePdfText(value: string): string {
  const replacements: Record<string, string> = {
    '\u0153': 'oe', '\u0152': 'OE', '\u00e6': 'ae', '\u00c6': 'AE',
    '\u2018': "'", '\u2019': "'", '\u201a': "'", '\u201b': "'",
    '\u201c': '"', '\u201d': '"', '\u201e': '"',
    '\u2014': '-', '\u2013': '-', '\u2026': '...',
    '\u202f': ' ', '\u00a0': ' ', '\u2009': ' ', '\u200b': '',
  };
  let out = '';
  for (const char of value) {
    if (replacements[char] !== undefined) {
      out += replacements[char];
    } else if (char.codePointAt(0)! <= 0xff) {
      out += char;
    } else {
      out += '?';
    }
  }
  return out;
}

function formatFcfaPlain(amount: number): string {
  return `${amount.toLocaleString('fr-FR').replace(/\u202f/g, ' ')} FCFA`;
}

function formatDateFr(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;
const MARGIN = 48;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;

type Layout = { page: PDFPage; y: number };

export async function generateSupplierReceiptPdf(
  actor: Actor,
  receiptId: string
): Promise<Result<{ bytes: Uint8Array; reference: string }>> {
  try {
    assertPermission(actor, 'SUPPLIER_DOCUMENT_READ');
  } catch (error) {
    return fail((error as Error).message);
  }

  const db = await getDb();
  const [receipt] = await db
    .select()
    .from(supplierReceipts)
    .where(and(eq(supplierReceipts.id, receiptId), eq(supplierReceipts.organizationId, actor.organizationId)))
    .limit(1);
  if (!receipt) return fail('Réception introuvable dans votre organisation.');
  if (actor.role === 'CENTRAL_MANAGER' && receipt.siteId !== actor.siteId) {
    return fail('Cette réception ne concerne pas votre établissement.');
  }

  try {
    const [org] = await db
      .select({ name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, receipt.organizationId))
      .limit(1);
    const [supplier] = await db
      .select({ code: suppliers.code })
      .from(suppliers)
      .where(eq(suppliers.id, receipt.supplierId))
      .limit(1);
    const [site] = await db
      .select({ name: sites.name })
      .from(sites)
      .where(eq(sites.id, receipt.siteId))
      .limit(1);
    const validatorName = receipt.validatedBy
      ? (await db.select({ name: users.name }).from(users).where(eq(users.id, receipt.validatedBy)).limit(1))[0]?.name
      : null;

    const lineRows = await db
      .select({
        qtyCartons: supplierReceiptLines.qtyCartons,
        unitCostFcfa: supplierReceiptLines.unitCostFcfa,
        expiryDate: supplierReceiptLines.expiryDate,
        productName: products.name,
        variantLabel: productPackagingVariants.label,
        variantSku: productPackagingVariants.sku,
      })
      .from(supplierReceiptLines)
      .innerJoin(products, eq(supplierReceiptLines.productId, products.id))
      .innerJoin(productPackagingVariants, eq(supplierReceiptLines.packagingVariantId, productPackagingVariants.id))
      .where(eq(supplierReceiptLines.receiptId, receipt.id))
      .orderBy(asc(supplierReceiptLines.createdAt));

    const documentRows = await db
      .select()
      .from(supplierDocuments)
      .where(eq(supplierDocuments.supplierReceiptId, receipt.id))
      .orderBy(asc(supplierDocuments.createdAt));

    const pdf = await PDFDocument.create();
    pdf.setTitle(`Bon de réception ${receipt.reference}`);
    pdf.setProducer('PoissonneriePro CI');
    pdf.setCreator('PoissonneriePro CI');
    const regular = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const ink = rgb(0.09, 0.13, 0.2);
    const muted = rgb(0.36, 0.42, 0.5);
    const accent = rgb(0.05, 0.36, 0.55);
    const lineColor = rgb(0.82, 0.86, 0.9);

    const draw = (page: PDFPage, text: string, x: number, y: number, font: PDFFont, size: number, color = ink) => {
      page.drawText(sanitizePdfText(text), { x, y, size, font, color });
    };
    const drawRight = (page: PDFPage, text: string, rightX: number, y: number, font: PDFFont, size: number, color = ink) => {
      const clean = sanitizePdfText(text);
      const width = font.widthOfTextAtSize(clean, size);
      page.drawText(clean, { x: rightX - width, y, size, font, color });
    };
    const truncateToWidth = (text: string, font: PDFFont, size: number, maxWidth: number): string => {
      const clean = sanitizePdfText(text);
      if (font.widthOfTextAtSize(clean, size) <= maxWidth) return clean;
      let truncated = clean;
      while (truncated.length > 3 && font.widthOfTextAtSize(`${truncated}...`, size) > maxWidth) {
        truncated = truncated.slice(0, -1);
      }
      return `${truncated}...`;
    };

    const statusText =
      receipt.status === 'VALIDATED'
        ? 'VALIDEE - stock cree'
        : receipt.status === 'REJECTED'
          ? 'REFUSEE par le proprietaire'
          : 'EN ATTENTE DE VALIDATION DU PROPRIETAIRE';

    let layout: Layout = { page: pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]), y: PAGE_HEIGHT - MARGIN };
    const ensureSpace = (needed: number) => {
      if (layout.y - needed < MARGIN + 30) {
        layout = { page: pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]), y: PAGE_HEIGHT - MARGIN };
      }
    };

    // En-tête
    draw(layout.page, sanitizePdfText(org?.name ?? 'PoissonneriePro CI'), MARGIN, layout.y, bold, 16, accent);
    layout.y -= 22;
    draw(layout.page, `Bon de reception fournisseur - ${receipt.reference}`, MARGIN, layout.y, bold, 13);
    layout.y -= 18;
    drawRight(layout.page, statusText, PAGE_WIDTH - MARGIN, layout.y, bold, 10, receipt.status === 'VALIDATED' ? rgb(0.05, 0.45, 0.3) : receipt.status === 'REJECTED' ? rgb(0.72, 0.15, 0.2) : rgb(0.78, 0.5, 0.05));
    layout.y -= 20;

    const metaLines: Array<[string, string]> = [
      ['Reference', receipt.reference],
      ['Fournisseur', `${receipt.supplierNameSnapshot}${supplier?.code ? ` (${supplier.code})` : ''}`],
      ['Recue le', formatDateFr(receipt.receivedAt)],
      ['Entrepot', site?.name ?? '-'],
    ];
    if (receipt.status === 'VALIDATED') {
      metaLines.push(['Validee le', receipt.validatedAt ? formatDateFr(receipt.validatedAt) : '-']);
      if (validatorName) metaLines.push(['Validee par', validatorName]);
    }
    if (receipt.validationNote) metaLines.push(['Note de decision', receipt.validationNote]);
    if (receipt.notes) metaLines.push(['Observations', receipt.notes]);
    for (const [label, value] of metaLines) {
      draw(layout.page, `${label} :`, MARGIN, layout.y, bold, 10, muted);
      draw(layout.page, truncateToWidth(value, regular, 10, CONTENT_WIDTH - 120), MARGIN + 120, layout.y, regular, 10);
      layout.y -= 15;
    }
    layout.y -= 6;

    // Tableau des lignes
    const colDesc = MARGIN;
    const colQtyRight = MARGIN + 300;
    const colUnitRight = MARGIN + 410;
    const colTotalRight = PAGE_WIDTH - MARGIN;
    const drawTableHeader = () => {
      layout.page.drawLine({ start: { x: MARGIN, y: layout.y + 4 }, end: { x: PAGE_WIDTH - MARGIN, y: layout.y + 4 }, thickness: 0.8, color: lineColor });
      draw(layout.page, 'Produit - format', colDesc, layout.y - 10, bold, 9.5, muted);
      drawRight(layout.page, 'Cartons', colQtyRight, layout.y - 10, bold, 9.5, muted);
      drawRight(layout.page, 'Cout / carton', colUnitRight, layout.y - 10, bold, 9.5, muted);
      drawRight(layout.page, 'Total', colTotalRight, layout.y - 10, bold, 9.5, muted);
      layout.y -= 16;
      layout.page.drawLine({ start: { x: MARGIN, y: layout.y + 4 }, end: { x: PAGE_WIDTH - MARGIN, y: layout.y + 4 }, thickness: 0.8, color: lineColor });
      layout.y -= 8;
    };
    ensureSpace(60);
    drawTableHeader();

    let grandTotal = 0;
    for (const line of lineRows) {
      ensureSpace(22);
      const lineTotal = line.qtyCartons * line.unitCostFcfa;
      grandTotal += lineTotal;
      const description = `${line.productName} - ${line.variantLabel} (${line.variantSku})${line.expiryDate ? ` - peremption ${formatDateFr(line.expiryDate).slice(0, 10)}` : ''}`;
      draw(layout.page, truncateToWidth(description, regular, 10, 290), colDesc, layout.y, regular, 10);
      drawRight(layout.page, String(line.qtyCartons), colQtyRight, layout.y, regular, 10);
      drawRight(layout.page, formatFcfaPlain(line.unitCostFcfa), colUnitRight, layout.y, regular, 10);
      drawRight(layout.page, formatFcfaPlain(lineTotal), colTotalRight, layout.y, regular, 10);
      layout.y -= 16;
    }

    layout.y -= 2;
    layout.page.drawLine({ start: { x: MARGIN, y: layout.y + 4 }, end: { x: PAGE_WIDTH - MARGIN, y: layout.y + 4 }, thickness: 1.1, color: accent });
    layout.y -= 14;
    drawRight(layout.page, 'Total de la reception', colUnitRight, layout.y, bold, 11);
    drawRight(layout.page, formatFcfaPlain(grandTotal), colTotalRight, layout.y, bold, 11);
    layout.y -= 26;

    // Documents rattachés
    ensureSpace(40);
    draw(layout.page, 'Documents rattaches', MARGIN, layout.y, bold, 11, accent);
    layout.y -= 16;
    if (documentRows.length === 0) {
      draw(layout.page, 'Aucun document numerise rattache a cette reception.', MARGIN, layout.y, regular, 10, muted);
      layout.y -= 15;
    } else {
      const typeLabels: Record<string, string> = {
        DELIVERY_NOTE: 'Bordereau de livraison',
        INVOICE: 'Facture fournisseur',
        PAYMENT_PROOF: 'Justificatif de paiement',
        OTHER: 'Autre piece',
      };
      for (const doc of documentRows) {
        ensureSpace(16);
        const voidSuffix = doc.voidedAt ? ' (ANNULE)' : '';
        const text = `${typeLabels[doc.documentType] ?? doc.documentType} v${doc.version} - ${doc.fileName} - ${formatDateFr(doc.createdAt)}${voidSuffix}`;
        draw(layout.page, truncateToWidth(text, regular, 9.5, CONTENT_WIDTH), MARGIN, layout.y, regular, 9.5, doc.voidedAt ? muted : ink);
        layout.y -= 14;
      }
    }

    // Pieds de page numérotés (deuxième passe)
    const pages = pdf.getPages();
    pages.forEach((page, index) => {
      const footer = `PoissonneriePro CI - ${receipt.reference} - document genere electroniquement le ${formatDateFr(new Date())} - page ${index + 1}/${pages.length}`;
      const width = regular.widthOfTextAtSize(sanitizePdfText(footer), 8);
      page.drawText(sanitizePdfText(footer), {
        x: (PAGE_WIDTH - width) / 2,
        y: 28,
        size: 8,
        font: regular,
        color: muted,
      });
    });

    const bytes = await pdf.save();
    return ok({ bytes, reference: receipt.reference });
  } catch (error) {
    if (error instanceof BusinessRuleError) return fail(error.message);
    return fail('Generation du PDF impossible pour le moment.');
  }
}
