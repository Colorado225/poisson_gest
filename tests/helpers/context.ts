import { and, eq, isNull } from 'drizzle-orm';
import { getDb, closeDb, type Database } from '@/server/db/client';
import { seedDemoData } from '@/server/db/seed';
import { products, sites, stockBalances, users } from '@/server/db/schema';
import type { Actor } from '@/server/policies/permissions';

export type TestContext = {
  db: Database;
  organizationId: string;
  sites: { central: string; shopA: string; shopB: string };
  products: {
    tilapia: { id: string; unit: 'PIECE' | 'KG' };
    maquereau: { id: string; unit: 'PIECE' | 'KG' };
    thon: { id: string; unit: 'PIECE' | 'KG' };
    sardine: { id: string; unit: 'PIECE' | 'KG' };
  };
  owner: Actor;
  central: Actor;
  sellerA: Actor;
  sellerB: Actor;
  close: () => Promise<void>;
};

const DEMO_EMAILS = {
  owner: 'proprietaire@poissonnerie.ci',
  central: 'entrepot@poissonnerie.ci',
  sellerA: 'boutique.a@poissonnerie.ci',
  sellerB: 'boutique.b@poissonnerie.ci',
} as const;

/** Reconstitue l'acteur applicatif exactement comme `resolveActor` en production. */
export async function loadActor(db: Database, email: string): Promise<Actor> {
  const [row] = await db
    .select({
      id: users.id,
      organizationId: users.organizationId,
      name: users.name,
      email: users.email,
      role: users.role,
      siteId: users.assignedSiteId,
      isActive: users.isActive,
      siteType: sites.type,
      siteCode: sites.code,
    })
    .from(users)
    .leftJoin(sites, eq(sites.id, users.assignedSiteId))
    .where(eq(users.email, email))
    .limit(1);
  if (!row) throw new Error(`Compte de test introuvable : ${email}`);
  return {
    id: row.id,
    organizationId: row.organizationId,
    name: row.name,
    email: row.email,
    role: row.role,
    siteId: row.siteId,
    isActive: row.isActive,
    siteType: row.siteType ?? null,
    siteCode: row.siteCode ?? null,
  };
}

/** Base PGlite en mémoire migrée + jeu de démonstration complet. */
export async function bootstrap(): Promise<TestContext> {
  const db = await getDb();
  const seeded = await seedDemoData(db);
  const organizationId = seeded.organizationId;

  const siteRows = await db.select({ id: sites.id, code: sites.code }).from(sites);
  const siteIdByCode = new Map(siteRows.map((site) => [site.code, site.id]));

  const productRows = await db
    .select({ id: products.id, sku: products.sku, unit: products.stockUnit })
    .from(products);
  const productBySku = new Map(productRows.map((product) => [product.sku, product]));

  const pick = (sku: string) => {
    const product = productBySku.get(sku);
    if (!product) throw new Error(`Produit de démonstration introuvable : ${sku}`);
    // Les produits du seed sont créés en PIECE/KG (unité canonique historique).
    return { id: product.id, unit: (product.unit === 'KG' ? 'KG' : 'PIECE') as 'PIECE' | 'KG' };
  };

  return {
    db,
    organizationId,
    sites: {
      central: siteIdByCode.get('CENTRAL') as string,
      shopA: siteIdByCode.get('SHOP_A') as string,
      shopB: siteIdByCode.get('SHOP_B') as string,
    },
    products: {
      tilapia: pick('POI-TIL-001'),
      maquereau: pick('POI-MAQ-001'),
      thon: pick('POI-THO-001'),
      sardine: pick('POI-SAR-001'),
    },
    owner: await loadActor(db, DEMO_EMAILS.owner),
    central: await loadActor(db, DEMO_EMAILS.central),
    sellerA: await loadActor(db, DEMO_EMAILS.sellerA),
    sellerB: await loadActor(db, DEMO_EMAILS.sellerB),
    close: closeDb,
  };
}

export async function stockOf(db: Database, siteId: string, productId: string): Promise<number> {
  // Legacy uniquement (variante NULL) : depuis le seed carton Phase 8, un
  // même (site, produit) peut avoir un solde carton distinct — les
  // assertions historiques PIECE/KG ne doivent lire que le solde legacy.
  const [row] = await db
    .select({ availableQty: stockBalances.availableQty })
    .from(stockBalances)
    .where(
      and(
        eq(stockBalances.siteId, siteId),
        eq(stockBalances.productId, productId),
        isNull(stockBalances.packagingVariantId)
      )
    )
    .limit(1);
  return row?.availableQty ?? 0;
}

/** Clé d'idempotence unique par test (contrainte UNIQUE en base). */
export function uniqKey(prefix = 'test'): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
