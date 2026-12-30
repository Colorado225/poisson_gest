import { rowsToCsv } from './csv';
import { fetchExportPage } from '@/server/actions/export.actions';

/** Plafond de sécurité côté client : 40 pages × 2 000 lignes. */
const MAX_PAGES = 40;

function saveCsv(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * Export complet assemblé page par page depuis le serveur.
 *
 * Contrairement à l'export instantané (limité à l'instantané chargé), ce
 * parcours interroge la base par lots bornés : il reste utilisable sur des
 * dizaines de milliers de lignes.
 */
export async function downloadDatasetCsv(
  dataset: 'sales' | 'expenses' | 'stock' | 'audit',
  onProgress?: (loaded: number, total: number) => void
): Promise<{ ok: boolean; error?: string; rows?: number }> {
  const rows: (string | number)[][] = [];
  let columns: string[] = [];
  let page = 1;
  let total = 0;
  let hasMore = true;

  while (hasMore && page <= MAX_PAGES) {
    const response = await fetchExportPage({ dataset, page });
    if (!response.ok) return { ok: false, error: response.error };
    if (!columns.length) columns = response.page.columns;
    rows.push(...response.page.rows);
    total = response.page.total;
    hasMore = response.page.hasMore;
    onProgress?.(rows.length, total);
    page += 1;
  }

  if (hasMore) {
    return { ok: false, error: `Export trop volumineux (plus de ${MAX_PAGES * 500} lignes) : affinez la période.` };
  }
  saveCsv(`poissonneriepro-${dataset}-${new Date().toISOString().slice(0, 10)}.csv`, rowsToCsv(columns, rows));
  return { ok: true, rows: rows.length };
}
