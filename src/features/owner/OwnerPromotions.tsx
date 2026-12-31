import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Layers, Plus, StopCircle, Tag } from 'lucide-react';
import { useErp } from '../../lib/erp/store';
import { EASE_PREMIUM, formatDateTime, formatFcfa, formatQty } from '../../lib/erp/format';
import { EmptyState, Field, Modal, MotionCard, MotionGrid, PageHeader, StatusText } from '../../components/ui/Primitives';
import type { DiscountType } from '../../lib/erp/types';

export function OwnerPromotionsView() {
  const { state, getSiteName, getProductName, getActivePrice, getActivePrices, createPromotion, stopPromotion } = useErp();
  const shops = state.sites.filter((s) => s.type === 'SHOP');
  const activeProducts = useMemo(() => state.products.filter((p) => p.isActive), [state.products]);
  const activeCategories = useMemo(() => state.categories.filter((c) => c.isActive), [state.categories]);
  const [open, setOpen] = useState(false);

  const initialForm = () => ({
    name: '',
    description: '',
    discountType: 'PERCENTAGE' as DiscountType,
    discountValue: '15',
    targetScope: 'PRODUCTS' as 'PRODUCTS' | 'CATEGORY',
    targetProductIds: activeProducts[0] ? [activeProducts[0].id] : [],
    targetCategoryId: activeCategories[0]?.id ?? '',
    targetSiteIds: shops[1] ? [shops[1].id] : [],
    quotaPieceDisplay: '30',
    quotaKgDisplay: '15',
    quotaCartonDisplay: '20',
    includeFutureRestocks: false,
  });

  const [form, setForm] = useState(initialForm);

  const targetedProducts = useMemo(() => {
    if (form.targetScope === 'CATEGORY') {
      return activeProducts.filter((p) => p.categoryId === form.targetCategoryId);
    }
    return activeProducts.filter((p) => form.targetProductIds.includes(p.id));
  }, [form.targetScope, form.targetCategoryId, form.targetProductIds, activeProducts]);

  const hasPieceTargets = targetedProducts.some((p) => p.stockUnit === 'PIECE');
  const hasKgTargets = targetedProducts.some((p) => p.stockUnit === 'KG');

  const valNum = Number(form.discountValue) || 0;

  const toggleSite = (siteId: string) => {
    setForm((prev) => ({
      ...prev,
      targetSiteIds: prev.targetSiteIds.includes(siteId)
        ? prev.targetSiteIds.filter((id) => id !== siteId)
        : [...prev.targetSiteIds, siteId],
    }));
  };

  const toggleProduct = (productId: string) => {
    setForm((prev) => ({
      ...prev,
      targetProductIds: prev.targetProductIds.includes(productId)
        ? prev.targetProductIds.filter((id) => id !== productId)
        : [...prev.targetProductIds, productId],
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const pieceQuota = Math.round(Number(form.quotaPieceDisplay.replace(',', '.')));
    const kgGramsQuota = Math.round(Number(form.quotaKgDisplay.replace(',', '.')) * 1000);
    const cartonQuota = Math.round(Number(form.quotaCartonDisplay.replace(',', '.')) || 0);

    if (
      await createPromotion({
        name: form.name,
        description: form.description,
        discountType: form.discountType,
        discountValue: valNum,
        targetScope: form.targetScope,
        targetProductIds: form.targetScope === 'PRODUCTS' ? form.targetProductIds : undefined,
        targetCategoryId: form.targetScope === 'CATEGORY' ? form.targetCategoryId : null,
        targetSiteIds: form.targetSiteIds,
        quotaPiecePerSite: hasPieceTargets ? pieceQuota : undefined,
        quotaKgGramsPerSite: hasKgTargets ? kgGramsQuota : undefined,
        quotaCartonsPerSite: cartonQuota > 0 ? cartonQuota : undefined,
        includeFutureRestocks: form.includeFutureRestocks,
      })
    ) {
      setOpen(false);
      setForm(initialForm());
    }
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader
        title="Moteur de promotions"
        description="Remises automatiques par produit, multi-produits ou catégorie entière. Quotas pièces, kilogrammes et cartons séparés — les quotas cartons s’appliquent aux ventes par formats des boutiques activées."
        actions={
          <button onClick={() => setOpen(true)} className="erp-btn-primary w-full sm:w-auto">
            <Plus className="w-4 h-4" />
            Nouvelle promotion
          </button>
        }
      />

      {state.promotions.length === 0 ? (
        <EmptyState
          title="Aucune promotion configurée"
          description="Créez une remise ciblée par boutique sur un produit, plusieurs produits ou une catégorie entière."
          action={
            <button onClick={() => setOpen(true)} className="erp-btn-primary">
              Créer une promotion
            </button>
          }
        />
      ) : (
        <MotionGrid className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
          {state.promotions.map((promo) => {
            const category = promo.targetCategoryId
              ? state.categories.find((c) => c.id === promo.targetCategoryId)
              : null;
            const firstProduct = state.products.find((p) => p.id === promo.targetProductIds[0]);
            const showSinglePrice =
              promo.targetScope === 'PRODUCTS' && promo.targetProductIds.length === 1 && firstProduct;
            const dualPrices = showSinglePrice && firstProduct ? getActivePrices(firstProduct.id) : null;
            const priceAfter = (unitPrice: number) => {
              const disc =
                promo.discountType === 'PERCENTAGE'
                  ? Math.round((unitPrice * promo.discountValue) / 100)
                  : Math.min(promo.discountValue, unitPrice);
              return Math.max(0, unitPrice - disc);
            };

            return (
              <MotionCard key={promo.id} className="p-4 sm:p-5 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      {promo.targetScope === 'CATEGORY' ? (
                        <Layers className="w-4 h-4 text-sky-700 dark:text-sky-400 shrink-0" />
                      ) : (
                        <Tag className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
                      )}
                      <h3 className="text-base font-bold text-slate-900 dark:text-slate-50">
                        {promo.name}
                      </h3>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      {promo.targetScope === 'CATEGORY'
                        ? `Catégorie : ${category?.name ?? '—'} (${promo.targetProductIds.length} produits)`
                        : promo.targetProductIds.length > 1
                          ? `${promo.targetProductIds.length} produits ciblés`
                          : promo.description || `${firstProduct?.name ?? ''}`}
                    </p>
                  </div>
                  <StatusText
                    tone={
                      promo.status === 'ACTIVE'
                        ? 'success'
                        : promo.status === 'EXHAUSTED'
                          ? 'warning'
                          : 'neutral'
                    }
                  >
                    {promo.status === 'ACTIVE'
                      ? 'Active'
                      : promo.status === 'EXHAUSTED'
                        ? 'Épuisée'
                        : 'Terminée'}
                  </StatusText>
                </div>

                {showSinglePrice && dualPrices ? (
                  <div className="py-3 border-y border-[var(--border-subtle)] text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">
                        À la pièce · remise{' '}
                        <span className="font-semibold text-teal-700 dark:text-teal-300">
                          {promo.discountType === 'PERCENTAGE'
                            ? `-${promo.discountValue} %`
                            : `-${formatFcfa(promo.discountValue)}`}
                        </span>
                      </span>
                      <span className="font-mono-num shrink-0">
                        <span className="text-slate-500">{formatFcfa(dualPrices.PIECE)}</span>{' '}
                        <span className="font-bold text-slate-900 dark:text-slate-50">→ {formatFcfa(priceAfter(dualPrices.PIECE))}</span>
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">Au kilogramme</span>
                      <span className="font-mono-num shrink-0">
                        <span className="text-slate-500">{formatFcfa(dualPrices.KG)}</span>{' '}
                        <span className="font-bold text-slate-900 dark:text-slate-50">→ {formatFcfa(priceAfter(dualPrices.KG))}</span>
                      </span>
                    </div>
                    {state.packagingVariants
                      .filter((v) => v.productId === firstProduct.id && v.isActive)
                      .map((v) => {
                        const variantPrice =
                          state.cartonPriceVersions.find(
                            (pv) => pv.packagingVariantId === v.id && pv.effectiveTo === null
                          )?.priceAmountFcfa ?? 0;
                        if (variantPrice <= 0) return null;
                        return (
                          <div key={v.id} className="flex items-center justify-between gap-2">
                            <span className="text-slate-500">
                              Carton {v.label} <span className="font-mono-num">({v.sku})</span>
                            </span>
                            <span className="font-mono-num shrink-0">
                              <span className="text-slate-500">{formatFcfa(variantPrice)}</span>{' '}
                              <span className="font-bold text-slate-900 dark:text-slate-50">→ {formatFcfa(priceAfter(variantPrice))}</span>
                            </span>
                          </div>
                        );
                      })}
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2 py-3 border-y border-[var(--border-subtle)] text-xs">
                    <span className="text-slate-500">Remise automatique sur produits éligibles</span>
                    <span className="font-mono-num font-bold text-teal-700 dark:text-teal-300 shrink-0">
                      {promo.discountType === 'PERCENTAGE'
                        ? `-${promo.discountValue} %`
                        : `-${formatFcfa(promo.discountValue)}`}
                    </span>
                  </div>
                )}

                <div className="space-y-3 max-h-56 overflow-y-auto pr-1">
                  {promo.allocations.map((alloc) => {
                    const pct =
                      alloc.initialQuota > 0
                        ? Math.round((alloc.consumedQuota / alloc.initialQuota) * 100)
                        : 0;
                    return (
                      <div key={`${alloc.siteId}_${alloc.productId}_${alloc.unit}`} className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs gap-2">
                          <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                            {getSiteName(alloc.siteId)} · {getProductName(alloc.productId)}
                          </span>
                          <span className="font-mono-num text-slate-600 dark:text-slate-400 shrink-0">
                            {formatQty(alloc.consumedQuota, alloc.unit)} · reste{' '}
                            {formatQty(alloc.remainingQuota, alloc.unit)}
                          </span>
                        </div>
                        <div className="w-full h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden shadow-inner">
                          <motion.div
                            initial={{ width: 0 }}
                            animate={{ width: `${Math.min(100, pct)}%` }}
                            transition={{ duration: 0.6, ease: EASE_PREMIUM }}
                            className={`h-full rounded-full ${
                              alloc.remainingQuota === 0
                                ? 'bg-amber-500'
                                : 'bg-gradient-to-r from-teal-500 to-sky-500'
                            }`}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 text-[11px] text-slate-500">
                  <span className="truncate">
                    {formatDateTime(promo.startsAt)} ·{' '}
                    {promo.includeFutureRestocks ? 'Inclut réappros futurs' : 'Stock actuel'}
                  </span>
                  {promo.status === 'ACTIVE' && (
                    <button
                      onClick={() => stopPromotion(promo.id)}
                      className="text-rose-700 dark:text-rose-400 font-bold hover:underline flex items-center gap-1 cursor-pointer shrink-0 min-h-[36px]"
                    >
                      <StopCircle className="w-3.5 h-3.5" />
                      Arrêter
                    </button>
                  )}
                </div>
              </MotionCard>
            );
          })}
        </MotionGrid>
      )}

      {/* Usage History */}
      <div className="erp-card overflow-hidden">
        <div className="px-4 sm:px-5 py-4 border-b border-[var(--border-subtle)]">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-50">
            Historique de consommation promotionnelle
          </h2>
        </div>
        {state.promotionUsages.length === 0 ? (
          <div className="p-6 text-xs text-slate-500">Aucune utilisation enregistrée pour le moment.</div>
        ) : (
          <>
            <div className="md:hidden divide-y divide-[var(--border-subtle)]">
              {state.promotionUsages.map((u) => (
                <div key={u.id} className="p-4 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 dark:text-slate-100 truncate">
                      {getProductName(u.productId)}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {getSiteName(u.siteId)} · {formatQty(u.qty, u.unit)} · {formatDateTime(u.usedAt)}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono-num font-bold text-teal-700 dark:text-teal-300">
                      -{formatFcfa(u.discountAmountFcfa)}
                    </div>
                    {u.reversed ? (
                      <StatusText tone="warning">Restituée</StatusText>
                    ) : (
                      <StatusText tone="success">Consommée</StatusText>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-muted)] text-slate-500">
                    <th className="py-3 px-4 font-semibold">Date</th>
                    <th className="py-3 px-4 font-semibold">Produit</th>
                    <th className="py-3 px-4 font-semibold">Boutique</th>
                    <th className="py-3 px-4 font-semibold text-right">Quantité</th>
                    <th className="py-3 px-4 font-semibold text-right">Remise accordée</th>
                    <th className="py-3 px-4 font-semibold">État</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {state.promotionUsages.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/35 transition-colors">
                      <td className="py-3 px-4 text-slate-500 whitespace-nowrap">{formatDateTime(u.usedAt)}</td>
                      <td className="py-3 px-4 font-semibold text-slate-900 dark:text-slate-100">{getProductName(u.productId)}</td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-400">{getSiteName(u.siteId)}</td>
                      <td className="py-3 px-4 text-right font-mono-num">{formatQty(u.qty, u.unit)}</td>
                      <td className="py-3 px-4 text-right font-mono-num font-bold text-teal-700 dark:text-teal-300">
                        -{formatFcfa(u.discountAmountFcfa)}
                      </td>
                      <td className="py-3 px-4">
                        {u.reversed ? <StatusText tone="warning">Restituée (retour)</StatusText> : <StatusText tone="success">Consommée</StatusText>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Create Promotion Modal */}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Créer une promotion à quota"
        description="Ciblez un ou plusieurs produits ou une catégorie entière. Les quotas pièces, kilogrammes et cartons sont suivis séparément par produit."
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <Field label="Nom de la promotion">
            <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="erp-input" placeholder="Ex : Semaine Poissons de mer -10 %" />
          </Field>
          <Field label="Description">
            <textarea rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="erp-input" />
          </Field>

          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">Périmètre</div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setForm({ ...form, targetScope: 'PRODUCTS' })}
                className={`min-h-[42px] px-3 py-2 rounded-xl text-xs font-bold border-[1.5px] transition-colors cursor-pointer ${
                  form.targetScope === 'PRODUCTS'
                    ? 'bg-sky-700 text-white border-sky-700 shadow-md'
                    : 'bg-[var(--bg-surface-muted)] text-slate-700 dark:text-slate-200 border-[var(--border-card)]'
                }`}
              >
                Produit(s)
              </button>
              <button
                type="button"
                onClick={() => setForm({ ...form, targetScope: 'CATEGORY' })}
                className={`min-h-[42px] px-3 py-2 rounded-xl text-xs font-bold border-[1.5px] transition-colors cursor-pointer ${
                  form.targetScope === 'CATEGORY'
                    ? 'bg-sky-700 text-white border-sky-700 shadow-md'
                    : 'bg-[var(--bg-surface-muted)] text-slate-700 dark:text-slate-200 border-[var(--border-card)]'
                }`}
              >
                Catégorie entière
              </button>
            </div>
          </div>

          {form.targetScope === 'CATEGORY' ? (
            <Field label="Catégorie ciblée">
              <select
                value={form.targetCategoryId}
                onChange={(e) => setForm({ ...form, targetCategoryId: e.target.value })}
                className="erp-input"
              >
                {activeCategories.map((c) => {
                  const count = activeProducts.filter((p) => p.categoryId === c.id).length;
                  return (
                    <option key={c.id} value={c.id}>
                      {c.name} ({count} produits actifs)
                    </option>
                  );
                })}
              </select>
            </Field>
          ) : (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Produits ciblés ({form.targetProductIds.length})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto p-1">
                {activeProducts.map((p) => {
                  const selected = form.targetProductIds.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => toggleProduct(p.id)}
                      className={`min-h-[48px] px-3 py-2 rounded-xl text-left text-xs border-[1.5px] transition-colors cursor-pointer ${
                        selected
                          ? 'bg-sky-50 dark:bg-sky-950/50 border-sky-600 text-sky-900 dark:text-sky-100 font-bold shadow-sm'
                          : 'bg-[var(--bg-surface)] border-[var(--border-card)] text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <div className="truncate">{p.name}</div>
                      <div className="text-[11px] font-mono-num text-slate-500">
                        Pièce {formatFcfa(getActivePrices(p.id).PIECE)} · Kilo {formatFcfa(getActivePrices(p.id).KG)}
                        {state.packagingVariants.some((v) => v.productId === p.id && v.isActive)
                          ? ` · ${state.packagingVariants.filter((v) => v.productId === p.id && v.isActive).length} format(s) carton`
                          : ''}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Type de remise">
              <select value={form.discountType} onChange={(e) => setForm({ ...form, discountType: e.target.value as DiscountType })} className="erp-input">
                <option value="PERCENTAGE">Pourcentage (%)</option>
                <option value="FIXED_AMOUNT">Montant fixe (FCFA)</option>
              </select>
            </Field>
            <Field label={form.discountType === 'PERCENTAGE' ? 'Pourcentage (%)' : 'Remise fixe (FCFA)'}>
              <input type="number" min="1" required value={form.discountValue} onChange={(e) => setForm({ ...form, discountValue: e.target.value })} className="erp-input font-mono-num" />
            </Field>
          </div>

          {(hasPieceTargets || hasKgTargets) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {hasPieceTargets && (
                <Field label="Quota par produit / boutique (pièces)">
                  <input type="number" step="1" min="1" required value={form.quotaPieceDisplay} onChange={(e) => setForm({ ...form, quotaPieceDisplay: e.target.value })} className="erp-input font-mono-num" />
                </Field>
              )}
              {hasKgTargets && (
                <Field label="Quota par produit / boutique (kg)">
                  <input type="number" step="0.5" min="0.5" required value={form.quotaKgDisplay} onChange={(e) => setForm({ ...form, quotaKgDisplay: e.target.value })} className="erp-input font-mono-num" />
                </Field>
              )}
            </div>
          )}

          <Field
            label="Quota par produit / boutique (cartons)"
            hint="Boutiques activées : finance les remises sur les ventes par formats de cartons. 0 = aucun quota carton."
          >
            <input type="number" step="1" min="0" value={form.quotaCartonDisplay} onChange={(e) => setForm({ ...form, quotaCartonDisplay: e.target.value })} className="erp-input font-mono-num" />
          </Field>

          {targetedProducts.length > 0 && (
            <div className="p-3.5 rounded-2xl bg-sky-50 dark:bg-sky-950/35 border-[1.5px] border-sky-300/70 dark:border-sky-800/50 space-y-1.5 text-xs">
              <div className="font-bold text-sky-900 dark:text-sky-200">
                Aperçu calcul automatique ({targetedProducts.length} produit{targetedProducts.length > 1 ? 's' : ''})
              </div>
              {targetedProducts.slice(0, 4).map((p) => {
                const prices = getActivePrices(p.id);
                const after = (unitPrice: number) => {
                  const disc =
                    form.discountType === 'PERCENTAGE'
                      ? Math.round((unitPrice * valNum) / 100)
                      : Math.min(valNum, unitPrice);
                  return Math.max(0, unitPrice - disc);
                };
                const formats = state.packagingVariants.filter((v) => v.productId === p.id && v.isActive);
                const cartonPriceOf = (variantId: string) =>
                  state.cartonPriceVersions.find((pv) => pv.packagingVariantId === variantId && pv.effectiveTo === null)
                    ?.priceAmountFcfa ?? 0;
                return (
                  <div key={p.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-sky-900 dark:text-sky-100">
                    <span className="truncate">{p.name}</span>
                    <span className="font-mono-num shrink-0">
                      pièce {formatFcfa(prices.PIECE)} → <strong>{formatFcfa(after(prices.PIECE))}</strong>
                      {' · '}
                      kg {formatFcfa(prices.KG)} → <strong>{formatFcfa(after(prices.KG))}</strong>
                      {formats.length > 0 && (
                        <>
                          <br />
                          {formats
                            .map(
                              (v) =>
                                `carton ${v.label} ${formatFcfa(cartonPriceOf(v.id))} → ${formatFcfa(after(cartonPriceOf(v.id)))}`
                            )
                            .join(' · ')}
                        </>
                      )}
                    </span>
                  </div>
                );
              })}
              {targetedProducts.length > 4 && (
                <div className="text-[11px] text-sky-700 dark:text-sky-300">
                  + {targetedProducts.length - 4} autre(s) produit(s) inclus.
                </div>
              )}
            </div>
          )}

          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">Boutiques ciblées</div>
            <div className="flex flex-wrap gap-2">
              {shops.map((shop) => {
                const selected = form.targetSiteIds.includes(shop.id);
                return (
                  <button
                    key={shop.id}
                    type="button"
                    onClick={() => toggleSite(shop.id)}
                    className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-bold border-[1.5px] transition-colors cursor-pointer ${
                      selected
                        ? 'bg-sky-700 text-white border-sky-700 shadow-md'
                        : 'bg-[var(--bg-surface-muted)] text-slate-700 dark:text-slate-200 border-[var(--border-card)]'
                    }`}
                  >
                    {shop.name}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer min-h-[36px]">
            <input
              type="checkbox"
              checked={form.includeFutureRestocks}
              onChange={(e) => setForm({ ...form, includeFutureRestocks: e.target.checked })}
              className="w-4 h-4 rounded border-slate-300"
            />
            Inclure les futurs réapprovisionnements de l’entrepôt central
          </label>

          <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2 pt-2">
            <button type="button" onClick={() => setOpen(false)} className="erp-btn-secondary">
              Annuler
            </button>
            <button type="submit" className="erp-btn-primary">
              Activer
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
