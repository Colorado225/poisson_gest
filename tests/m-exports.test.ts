import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { count, eq } from 'drizzle-orm';
import { exportPage, EXPORT_MAX_ROWS } from '@/server/services/export.service';
import { rowsToCsv } from '@/lib/erp/csv';
import { auditLogs, expenses, sales, stockBalances } from '@/server/db/schema';
import { bootstrap, type TestContext } from './helpers/context';

let ctx: TestContext;

async function countOf(table: typeof sales | typeof expenses | typeof stockBalances | typeof auditLogs): Promise<number> {
  const [row] = await ctx.db.select({ value: count() }).from(table).where(eq(table.organizationId, ctx.organizationId));
  return Number(row?.value ?? 0);
}

beforeAll(async () => {
  ctx = await bootstrap();
});

afterAll(async () => {
  await ctx.close();
});

describe('M. Exports serveur paginés', () => {
  it('M1 — la pagination couvre exactement le volume, sans doublon', async () => {
    const total = await countOf(sales);
    expect(total).toBeGreaterThan(2);

    const seen: string[] = [];
    let page = 1;
    let hasMore = true;
    while (hasMore) {
      const result = await exportPage(ctx.owner, { dataset: 'sales', page, pageSize: 2 });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.data.page).toBe(page);
      expect(result.data.pageSize).toBe(2);
      expect(result.data.total).toBe(total);
      expect(result.data.rows.length).toBeLessThanOrEqual(2);
      seen.push(...result.data.rows.map((row) => String(row[0])));
      hasMore = result.data.hasMore;
      page += 1;
      if (page > 100) break;
    }
    expect(seen.length).toBe(total);
    expect(new Set(seen).size).toBe(total);
  });

  it('M2 — une page au-delà de la fin renvoie zéro ligne mais le total réel', async () => {
    const total = await countOf(sales);
    const result = await exportPage(ctx.owner, { dataset: 'sales', page: 999, pageSize: 50 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.rows).toHaveLength(0);
    expect(result.data.hasMore).toBe(false);
    expect(result.data.total).toBe(total);
  });

  it('M3 — stocks et charges exportent les valeurs réelles de la base', async () => {
    const stockTotal = await countOf(stockBalances);
    const stock = await exportPage(ctx.owner, { dataset: 'stock', page: 1, pageSize: 1000 });
    expect(stock.ok).toBe(true);
    if (stock.ok) {
      expect(stock.data.total).toBe(stockTotal);
      expect(stock.data.columns).toContain('Disponible');
      expect(stock.data.columns).toContain('Format');
      expect(typeof stock.data.rows[0]?.[4]).toBe('number');
      // Les soldes par format sont exportés dans leur vraie unité, jamais en kg/pièces.
      expect(stock.data.rows.some((r) => r[3] === 'CARTON')).toBe(true);
    }

    const expenseTotal = await countOf(expenses);
    const charges = await exportPage(ctx.owner, { dataset: 'expenses', page: 1, pageSize: 1000 });
    expect(charges.ok).toBe(true);
    if (charges.ok) {
      expect(charges.data.total).toBe(expenseTotal);
      expect(charges.data.columns[0]).toBe('Date');
    }
  });

  it('M4 — seuls les rôles habilités exportent (FINANCE_VIEW)', async () => {
    const seller = await exportPage(ctx.sellerA, { dataset: 'sales', page: 1 });
    expect(seller.ok).toBe(false);
    if (!seller.ok) expect(seller.error).toContain('FINANCE_VIEW');

    const central = await exportPage(ctx.central, { dataset: 'audit', page: 1 });
    expect(central.ok).toBe(false);
  });

  it('M5 — jeu de données inconnu refusé, pagination bornée', async () => {
    const unknown = await exportPage(ctx.owner, { dataset: 'inconnu', page: 1 });
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.error).toContain('inconnu');

    const clamped = await exportPage(ctx.owner, { dataset: 'stock', page: 0, pageSize: 999_999 });
    expect(clamped.ok).toBe(true);
    if (clamped.ok) {
      expect(clamped.data.page).toBe(1);
      expect(clamped.data.pageSize).toBeLessThanOrEqual(2000);
    }
    expect(EXPORT_MAX_ROWS).toBe(20_000);
  });

  it('M6 — le CSV est sûr : BOM, séparateur, guillemets et formules neutralisées', () => {
    const csv = rowsToCsv(['Champ', 'Valeur'], [
      ['Nom', 'Maquereau "frais"'],
      ['Formule', '=HYPERLINK("x")'],
      ['Vide', null],
    ]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    // Le BOM est retiré avant de comparer les lignes.
    const lines = csv.replace(/^\uFEFF/, '').split('\r\n');
    expect(lines[0]).toBe('"Champ";"Valeur"');
    expect(lines[1]).toBe('"Nom";"Maquereau ""frais"""');
    // Une formule commence par une apostrophe : Excel ne l'exécute pas.
    expect(lines[2]).toBe('"Formule";"\'=HYPERLINK(""x"")"');
    expect(lines[3]).toBe('"Vide";""');
  });
});
