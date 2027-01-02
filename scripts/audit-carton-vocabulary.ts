/** Inventaire textuel reproductible, sans accès à une base de données. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';

const base = process.argv[2] ?? '40e1aca6f13a0f1813ebe1956006b96b17f39a05';
const folder = 'docs/audits/carton-fixed-pricing';
mkdirSync(folder, { recursive: true });
const pattern = /pi[eèé]ce/giu;
const csv = (value: string | number) => `"${String(value).replaceAll('"', '""')}"`;
type Row = { file: string; line: number; count: number; text: string };
function collect(files: string[], read: (file: string) => string): Row[] {
  return files.filter(file => !file.startsWith(folder + '/') && file !== 'scripts/audit-carton-vocabulary.ts').flatMap(file => {
    let text: string;
    try { text = read(file); } catch { return []; }
    if (text.includes('\0')) return [];
    return text.split(/\r?\n/).flatMap((line, index) => {
      const count = [...line.matchAll(pattern)].length;
      return count ? [{ file, line: index + 1, count, text: line.trim() }] : [];
    });
  });
}
function save(name: string, rows: Row[]) {
  writeFileSync(`${folder}/${name}.csv`, '\uFEFF' + ['fichier,ligne,occurrences,texte', ...rows.map(r => [r.file, r.line, r.count, r.text].map(csv).join(','))].join('\n') + '\n');
  const files = new Set(rows.map(r => r.file));
  const sourceRows = rows.filter(r => r.file.startsWith('src/'));
  return { files: files.size, matchingLines: rows.length, occurrences: rows.reduce((sum, r) => sum + r.count, 0), sourceFiles: new Set(sourceRows.map(r => r.file)).size, sourceOccurrences: sourceRows.reduce((sum, r) => sum + r.count, 0) };
}
const oldFiles = execFileSync('git', ['ls-tree', '-r', '--name-only', base], { encoding: 'utf8' }).trim().split('\n');
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' }).trim().split('\n').filter(existsSync);
const before = save('inventaire-initial', collect(oldFiles, file => execFileSync('git', ['show', `${base}:${file}`], { encoding: 'utf8', maxBuffer: 10_000_000 })));
const after = save('references-restantes', collect(files, file => readFileSync(file, 'utf8')));
const summary = { base, pattern: 'pi[eèé]ce (insensible à la casse ; mots et identifiants)', excluded: [folder, 'scripts/audit-carton-vocabulary.ts', 'fichiers binaires', 'fichiers ignorés par Git'], before, after };
writeFileSync(`${folder}/synthese.json`, JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify(summary, null, 2));
