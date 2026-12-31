import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { AlertTriangle, ArrowLeftRight, CheckCircle2, PackageX, Scale, Warehouse } from 'lucide-react';
import { useErp } from '../../lib/erp/store';
import { formatFcfa, formatQty } from '../../lib/erp/format';
import { ProductThumb } from '../../components/ui/Primitives';
import type { Product, StockUnit } from '../../lib/erp/types';
import {
  ShopCard,
  ShopEmpty,
  ShopFilterChip,
  ShopHeader,
  ShopNotice,
  ShopPill,
  ShopScope,
  ShopSearch,
  ShopStat,
} from './boutique-ui';

type StockStateKey = 'ALL' | 'OK' | 'LOW' | 'OUT' | 'IN_TRANSIT';

type StockRow = {
  key: string;
  product: Product;
  title: string;
  subtitle: string;
  priceLine: string;
  available: number;
  threshold: number;
  inTransit: number;
  stateKey: 'OK' | 'LOW' | 'OUT';
  unit: StockUnit;
  /** Poids réel disponible en grammes (boutiques activées, sinon null). */
  availableWeightGrams: number | null;
  searchText: string;
};

function stockStateFor(available: number, threshold: number): 'OK' | 'LOW' | 'OUT' {
  if (available <= 0) return 'OUT';
  if (available <= threshold) return 'LOW';
  return 'OK';
}

const stateMeta = {
  OK: { label: 'Disponible', tone: 'lagoon' as const, bar: 'bg-teal-500' },
  LOW: { label: 'Stock bas', tone: 'gold' as const, bar: 'bg-amber-500' },
  OUT: { label: 'Rupture', tone: 'coral' as const, bar: 'bg-rose-500' },
};

function StockLevelBar({ available, threshold, state }: { available: number; threshold: number; state: 'OK' | 'LOW' | 'OUT' }) {
  const ref = Math.max(threshold * 2, available, 1);
  const pct = Math.max(0, Math.min(100, (available / ref) * 100));
  return (
    <div aria-hidden>
      <div className="h-2 overflow-hidden rounded-full bg-[var(--shop-surface-2)]">
        <motion.div
          initial={{ width: 0 }}
          animate={{ width: `${pct}%` }}
          transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
          className={`h-full rounded-full ${stateMeta[state].bar}`}
        />
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-[var(--shop-muted)]">
        <span className="font-mono-num">Seuil d’alerte : {threshold > 0 ? 'défini' : '—'}</span>
        <span>{pct < 100 ? 'sous le double du seuil' : 'au-dessus du double du seuil'}</span>
      </div>
    </div>
  );
}

export function SellerStockView() {
  const { state, currentUser, getSiteName, getActivePrices } = useErp();
  const siteId = currentUser?.assignedSiteId ?? '';
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<StockStateKey>('ALL');

  const site = state.sites.find((s) => s.id === siteId);
  const cartonMode = Boolean(site?.cartonSalesActivatedAt);
  const priceByVariant = useMemo(() => {
    const map = new Map<string, number>();
    for (const version of state.cartonPriceVersions) {
      if (version.effectiveTo === null) map.set(version.packagingVariantId, version.priceAmountFcfa);
    }
    return map;
  }, [state.cartonPriceVersions]);

  const rows = useMemo<StockRow[]>(() => {
    if (cartonMode) {
      // Boutique activée : le stock se lit en cartons, par format.
      return state.packagingVariants
        .filter((v) => v.isActive)
        .flatMap((variant) => {
          const product = state.products.find((p) => p.id === variant.productId);
          if (!product) return [];
          const bal = state.balances.find((b) => b.siteId === siteId && b.packagingVariantId === variant.id);
          const threshold =
            state.thresholds.find((t) => t.siteId === siteId && t.packagingVariantId === variant.id)?.minQty ?? 0;
          const available = bal?.availableQty ?? 0;
          const price = priceByVariant.get(variant.id) ?? 0;
          const kgPrice = state.kgPriceVersions.find(
            (version) => version.productId === product.id && version.effectiveTo === null
          );
          const category = state.categories.find((c) => c.id === product.categoryId)?.name;
          return [
            {
              key: variant.id,
              product,
              title: product.name,
              subtitle: [category, variant.label, variant.sku].filter(Boolean).join(' · '),
              priceLine: kgPrice
                ? `${formatFcfa(kgPrice.pricePerKgFcfa)} / kg (carton au poids réel)`
                : price > 0
                  ? `${formatFcfa(price)} / carton`
                  : 'Tarif non publié',
              available,
              threshold,
              inTransit: bal?.inTransitQty ?? 0,
              stateKey: stockStateFor(available, threshold),
              unit: 'CARTON' as StockUnit,
              availableWeightGrams: bal?.availableWeightGrams ?? 0,
              searchText: `${product.name} ${product.sku} ${variant.label} ${variant.sku}`,
            },
          ];
        });
    }
    return state.products.map((p: Product) => {
      const bal = state.balances.find(
        (b) => b.siteId === siteId && b.productId === p.id && b.packagingVariantId === null
      );
      const threshold =
        state.thresholds.find(
          (t) => t.siteId === siteId && t.productId === p.id && (t.packagingVariantId ?? null) === null
        )?.minQty ?? 0;
      const available = bal?.availableQty ?? 0;
      const category = state.categories.find((c) => c.id === p.categoryId)?.name;
      const prices = getActivePrices(p.id);
      return {
        key: p.id,
        product: p,
        title: p.name,
        subtitle: [category, p.sku].filter(Boolean).join(' · '),
        priceLine: `${prices.PIECE > 0 ? `${formatFcfa(prices.PIECE)} / pièce` : '—'} · ${prices.KG > 0 ? `${formatFcfa(prices.KG)} / kg` : '—'}`,
        available,
        threshold,
        inTransit: bal?.inTransitQty ?? 0,
        stateKey: stockStateFor(available, threshold),
        unit: p.stockUnit,
        availableWeightGrams: null,
        searchText: `${p.name} ${p.sku} ${p.description ?? ''}`,
      };
    });
  }, [
    cartonMode,
    state.packagingVariants,
    state.products,
    state.balances,
    state.thresholds,
    state.categories,
    siteId,
    priceByVariant,
    state.kgPriceVersions,
    getActivePrices,
  ]);

  const counts = useMemo(
    () => ({
      total: rows.length,
      ok: rows.filter((r) => r.stateKey === 'OK').length,
      low: rows.filter((r) => r.stateKey === 'LOW').length,
      out: rows.filter((r) => r.stateKey === 'OUT').length,
      inTransit: rows.filter((r) => r.inTransit > 0).length,
    }),
    [rows]
  );

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (filter === 'IN_TRANSIT' ? r.inTransit <= 0 : filter !== 'ALL' && r.stateKey !== filter) return false;
      if (q && !r.searchText.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [rows, filter, query]);

  const filters: { key: StockStateKey; label: string; count: number }[] = [
    { key: 'ALL', label: 'Tous', count: counts.total },
    { key: 'OK', label: 'Disponibles', count: counts.ok },
    { key: 'LOW', label: 'Stock bas', count: counts.low },
    { key: 'OUT', label: 'Ruptures', count: counts.out },
    { key: 'IN_TRANSIT', label: 'En transit', count: counts.inTransit },
  ];

  return (
    <ShopScope>
      <ShopHeader
        eyebrow="Boutique · Stock"
        title={`Stock boutique — ${getSiteName(siteId)}`}
        description={`Lecture seule. Le stock ne peut jamais être modifié manuellement par un vendeur : il bouge uniquement par les ventes et les réceptions.${cartonMode ? ' Boutique activée aux ventes cartons : le stock est lu en cartons, par format.' : ''}`}
        icon={<Warehouse className="h-5 w-5" />}
      />

      <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4 sm:gap-4">
        <ShopStat label={cartonMode ? 'Formats au catalogue' : 'Produits au catalogue'} value={String(counts.total)} icon={<Warehouse className="h-4 w-4" />} />
        <ShopStat label="Disponibles" value={String(counts.ok)} icon={<CheckCircle2 className="h-4 w-4" />} />
        <ShopStat label="Stock bas" value={String(counts.low)} icon={<AlertTriangle className="h-4 w-4" />} accent="gold" />
        <ShopStat label={counts.inTransit ? 'En réception en transit' : 'Ruptures'} value={String(counts.inTransit ? counts.inTransit : counts.out)} icon={counts.inTransit ? <ArrowLeftRight className="h-4 w-4" /> : <PackageX className="h-4 w-4" />} accent={counts.inTransit ? 'neutral' : 'coral'} />
      </div>

      <ShopNotice tone="lagoon" icon={<Warehouse className="mt-0.5 h-4 w-4 shrink-0" />}>
        Un produit en « Stock bas » ou en rupture ? Utilisez l’onglet <strong>Signaler un manque</strong> pour alerter
        l’entrepôt central et le propriétaire.
      </ShopNotice>

      <div className="space-y-3">
        <ShopSearch value={query} onChange={setQuery} placeholder="Rechercher un produit du stock…" className="max-w-md" />
        <div className="shop-no-scrollbar flex gap-2 overflow-x-auto pb-1">
          {filters.map((f) => (
            <ShopFilterChip key={f.key} active={filter === f.key} onClick={() => setFilter(f.key)}>
              {f.label}
              <span className="font-mono-num opacity-80">({f.count})</span>
            </ShopFilterChip>
          ))}
        </div>
      </div>

      {visible.length === 0 ? (
        <ShopEmpty
          title="Aucun produit dans ce filtre"
          description="Aucun produit ne correspond à votre recherche ou au statut choisi."
          action={
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setFilter('ALL');
              }}
              className="shop-btn-ghost"
            >
              Réinitialiser les filtres
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {visible.map((row) => {
            const { product: p, available, threshold, inTransit, stateKey } = row;
            const meta = stateMeta[stateKey];
            return (
              <motion.article
                key={row.key}
                layout
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                className="shop-card shop-card-lift flex flex-col gap-3 p-4"
              >
                <div className="flex items-start gap-3">
                  <ProductThumb src={p.imageUrl} alt={p.name} className="h-14 w-14 rounded-2xl shadow-sm" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="truncate text-sm font-extrabold text-[var(--shop-ink)]">{row.title}</h3>
                      <ShopPill tone={meta.tone}>{meta.label}</ShopPill>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-[var(--shop-muted)]">
                      {row.subtitle}
                    </p>
                    <p className="font-mono-num mt-1 text-xs font-bold text-teal-700 dark:text-teal-300">
                      {row.priceLine}
                    </p>
                  </div>
                </div>

                <p className="line-clamp-2 min-h-[28px] text-[11px] leading-snug text-[var(--shop-muted)]">
                  {p.description}
                </p>

                <StockLevelBar available={available} threshold={threshold} state={stateKey} />

                <div className="mt-auto flex items-end justify-between border-t border-[var(--shop-line)] pt-3">
                  <div>
                    <div className="text-[10px] font-bold tracking-wide text-[var(--shop-muted)] uppercase">
                      Disponible
                    </div>
                    <div className="font-mono-num text-xl leading-tight font-extrabold text-[var(--shop-ink)]">
                      {formatQty(available, row.unit)}
                    </div>
                    {row.availableWeightGrams !== null && (
                      <div className="font-mono-num text-[11px] font-semibold text-[var(--shop-muted)]">
                        soit {row.availableWeightGrams / 1000} kg réels
                      </div>
                    )}
                  </div>
                  {inTransit > 0 ? (
                    <ShopPill tone="violet" icon={<ArrowLeftRight className="h-3 w-3" />}>
                      En transit : {formatQty(inTransit, row.unit)}
                    </ShopPill>
                  ) : (
                    <span className="font-mono-num text-[11px] text-[var(--shop-muted)]">
                      Seuil : {formatQty(threshold, row.unit)}
                    </span>
                  )}
                </div>
              </motion.article>
            );
          })}
        </div>
      )}

      <ShopCard className="px-4 py-3.5 text-[11px] leading-relaxed text-[var(--shop-muted)] sm:px-5">
        Tarifs affichés : prix central en vigueur pour votre boutique. <strong>Lecture de la barre</strong> :
        remplissage par rapport au double du seuil d’alerte — rouge en rupture, orange en stock bas, lagune au-delà.
      </ShopCard>
    </ShopScope>
  );
}
