/** Inventaire lexical de dépendances ; KG peut être une mesure légitime, pas une anomalie. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const folder = 'docs/refonte-carton';
const base = 'origin/main';
const pattern = /\bPIECE\b|\bKG\b|stockUnit|stock_unit|piecesCount|pieces_count|piecesPerCarton|pieces_per_carton|referenceWeightGramsPerPiece|reference_weight_grams_per_piece|productPriceVersions|product_price_versions|productPackagingPriceVersions|product_packaging_price_versions|cartonSalesActivatedAt|carton_sales_activated_at|convertSaleQtyToStockQty|maxSaleQtyFromStock|quotaPiece|quotaKg|quotaPerSite|createSale\(|CREATE_SALE|updateCartonPrice/giu;
const excluded = (file: string) => file.startsWith(folder + '/') || file.startsWith('docs/audits/') || file === 'RefonteAlgoCarton.md' || file === 'scripts/audit-carton-dependencies.ts';
const quote = (s: string | number) => `"${String(s).replaceAll('"', '""')}"`;
function inventory(files: string[], read: (path: string) => string) {
  return files.filter(f => !excluded(f)).flatMap(file => {
    let content: string;
    try { content = read(file); } catch { return []; }
    if (content.includes('\0')) return [];
    return content.split(/\r?\n/).flatMap((text, i) => {
      const tokens = [...text.matchAll(pattern)].map(m => m[0]);
      return tokens.length ? [{ file, line: i + 1, tokens: tokens.join(' | '), text: text.trim() }] : [];
    });
  });
}
mkdirSync(folder, { recursive: true });
const oldFiles = execFileSync('git', ['ls-tree', '-r', '--name-only', base], { encoding: 'utf8' }).trim().split('\n');
const currentFiles = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' }).trim().split('\n').filter(existsSync);
const old = inventory(oldFiles, file => execFileSync('git', ['show', `${base}:${file}`], { encoding: 'utf8', maxBuffer: 10_000_000 }));
const current = inventory(currentFiles, file => readFileSync(file, 'utf8'));
for (const [name, rows] of [['dependances-main', old], ['dependances-branche', current]] as const) {
  writeFileSync(`${folder}/${name}.csv`, '\uFEFF' + ['fichier,ligne,correspondances,texte', ...rows.map(r => [r.file, r.line, r.tokens, r.text].map(quote).join(','))].join('\n') + '\n');
}
console.log(JSON.stringify({ main: { files: new Set(old.map(r => r.file)).size, lines: old.length }, branch: { files: new Set(current.map(r => r.file)).size, lines: current.length }, note: 'Inclut mesures KG et archives légitimes ; chaque référence doit être qualifiée avant suppression.' }, null, 2));
