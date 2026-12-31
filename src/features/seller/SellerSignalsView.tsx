import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { AlertTriangle, BellRing, CheckCircle2, Flame, Send, Siren } from 'lucide-react';
import { useErp } from '../../lib/erp/store';
import { formatDateTime, formatQty } from '../../lib/erp/format';
import { ProductThumb } from '../../components/ui/Primitives';
import {
  ShopCard,
  ShopCardHeader,
  ShopEmpty,
  ShopField,
  ShopHeader,
  ShopNotice,
  ShopPill,
  ShopScope,
} from './boutique-ui';

const urgencyOptions = [
  {
    value: 'NORMAL' as const,
    label: 'Normale',
    hint: 'À traiter au prochain réapprovisionnement',
    icon: <BellRing className="h-4 w-4" />,
    activeCls: 'border-teal-600 bg-teal-50 text-teal-900 shadow-teal-600/15 dark:bg-teal-950/50 dark:text-teal-200',
  },
  {
    value: 'URGENT' as const,
    label: 'Urgente',
    hint: 'Rupture imminente sur la boutique',
    icon: <Siren className="h-4 w-4" />,
    activeCls: 'border-rose-500 bg-rose-50 text-rose-900 shadow-rose-500/15 dark:bg-rose-950/50 dark:text-rose-200',
  },
];

export function SellerSignalsView() {
  const { state, currentUser, getProductName, createSellerSignal } = useErp();
  const siteId = currentUser?.assignedSiteId ?? '';
  const [productId, setProductId] = useState(state.products[0]?.id ?? '');
  const [packagingVariantId, setPackagingVariantId] = useState('');
  const [urgency, setUrgency] = useState<'NORMAL' | 'URGENT'>('URGENT');
  const [indicatedDisplay, setIndicatedDisplay] = useState('');
  const [note, setNote] = useState('');

  const prod = state.products.find((p) => p.id === productId);
  const site = state.sites.find((s) => s.id === siteId);
  const cartonMode = Boolean(site?.cartonSalesActivatedAt);
  const productVariants = state.packagingVariants.filter((v) => v.productId === productId && v.isActive);
  const selectedVariant = cartonMode
    ? (productVariants.find((v) => v.id === packagingVariantId) ?? productVariants[0] ?? null)
    : null;
  const mySignals = useMemo(
    () =>
      state.alerts
        .filter((a) => a.siteId === siteId)
        .slice()
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
    [state.alerts, siteId]
  );

  const liveStock = prod
    ? (state.balances.find(
        (b) =>
          b.siteId === siteId &&
          b.productId === prod.id &&
          (b.packagingVariantId ?? null) === (selectedVariant?.id ?? null)
      )?.availableQty ?? 0)
    : 0;
  const liveThreshold = prod
    ? (state.thresholds.find(
        (t) =>
          t.siteId === siteId &&
          t.productId === prod.id &&
          (t.packagingVariantId ?? null) === (selectedVariant?.id ?? null)
      )?.minQty ?? 0)
    : 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prod) return;
    const raw = indicatedDisplay ? Number(indicatedDisplay.replace(',', '.')) : null;
    const stored =
      raw !== null && Number.isFinite(raw)
        ? !selectedVariant && prod.stockUnit === 'KG'
          ? Math.round(raw * 1000)
          : Math.round(raw)
        : null;
    if (
      await createSellerSignal({
        productId: prod.id,
        packagingVariantId: selectedVariant?.id ?? null,
        siteId,
        urgency,
        indicatedQty: stored,
        note,
      })
    ) {
      setNote('');
      setIndicatedDisplay('');
    }
  };

  return (
    <ShopScope>
      <ShopHeader
        eyebrow="Boutique · Signalements"
        title="Signaler un manque ou une rupture"
        description="Ce signalement alerte le responsable central et le propriétaire. Il ne déclenche jamais un transfert automatique."
        icon={<AlertTriangle className="h-5 w-5" />}
      />

      <ShopNotice tone="lagoon" icon={<Flame className="mt-0.5 h-4 w-4 shrink-0" />}>
        Décrivez ce que vous voyez en boutique (stock restant, demande client du jour…). Le central proposera un
        réapprovisionnement, soumis à l’approbation du propriétaire.
      </ShopNotice>

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
        {/* Formulaire */}
        <ShopCard className="overflow-hidden lg:col-span-5">
          <ShopCardHeader
            title="Envoyer un signalement"
            subtitle="Produit, urgence et message libre"
            icon={<AlertTriangle className="h-4 w-4" />}
          />
          <form onSubmit={handleSubmit} className="space-y-4 p-4 sm:p-5">
            <ShopField label="Produit concerné">
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Produit concerné">
                {state.products.map((p) => {
                  const active = p.id === productId;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setProductId(p.id)}
                      className={`flex cursor-pointer items-center gap-2 rounded-2xl border p-2 text-left transition-all ${
                        active
                          ? 'border-teal-600 bg-teal-50 shadow-md shadow-teal-600/10 dark:bg-teal-950/50'
                          : 'border-[var(--shop-line)] bg-[var(--shop-surface)] hover:border-[var(--shop-line-strong)]'
                      }`}
                    >
                      <ProductThumb src={p.imageUrl} alt={p.name} className="h-9 w-9 rounded-xl" />
                      <span className="min-w-0">
                        <span className="block truncate text-xs font-extrabold text-[var(--shop-ink)]">{p.name}</span>
                        <span className="font-mono-num block text-[10px] text-[var(--shop-muted)]">
                          {cartonMode ? 'par format carton' : p.stockUnit === 'KG' ? 'au kg' : 'à la pièce'}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </ShopField>

            {prod && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--shop-surface-2)] px-3.5 py-2.5 text-xs">
                <span className="font-semibold text-[var(--shop-muted)]">
                  Stock actuel de <strong className="text-[var(--shop-ink)]">{prod.name}</strong>
                </span>
                <span className="flex items-center gap-2">
                  <span className="font-mono-num font-extrabold text-[var(--shop-ink)]">
                    {formatQty(liveStock, selectedVariant ? 'CARTON' : prod.stockUnit)}
                  </span>
                  {liveStock <= 0 ? (
                    <ShopPill tone="coral">Rupture</ShopPill>
                  ) : liveStock <= liveThreshold ? (
                    <ShopPill tone="gold">Stock bas</ShopPill>
                  ) : (
                    <ShopPill tone="lagoon">Correct</ShopPill>
                  )}
                </span>
              </div>
            )}

            {selectedVariant && (
              <ShopField label="Format carton concerné">
                <select
                  value={selectedVariant.id}
                  onChange={(e) => setPackagingVariantId(e.target.value)}
                  className="shop-input"
                >
                  {productVariants.map((v) => (
                    <option key={v.id} value={v.id}>{v.label} ({v.sku})</option>
                  ))}
                </select>
              </ShopField>
            )}

            <ShopField label="Urgence">
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Urgence">
                {urgencyOptions.map((option) => {
                  const active = urgency === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setUrgency(option.value)}
                      className={`cursor-pointer rounded-2xl border px-3 py-2.5 text-left transition-all ${
                        active
                          ? option.activeCls + ' border shadow-md'
                          : 'border-[var(--shop-line)] bg-[var(--shop-surface)] text-[var(--shop-muted)] hover:border-[var(--shop-line-strong)]'
                      }`}
                    >
                      <span className="flex items-center gap-1.5 text-xs font-extrabold">
                        {option.icon}
                        {option.label}
                      </span>
                      <span className="mt-0.5 block text-[10px] leading-snug opacity-80">{option.hint}</span>
                    </button>
                  );
                })}
              </div>
            </ShopField>

            <ShopField
              label={
                selectedVariant
                  ? `Cartons constatés ou souhaités — ${selectedVariant.label}`
                  : `Quantité constatée ou souhaitée (${prod?.stockUnit === 'KG' ? 'kg' : 'pcs'})`
              }
              hint="Indicatif : aidez le central à dimensionner la proposition."
            >
              <input
                type="number"
                min="1"
                inputMode="decimal"
                value={indicatedDisplay}
                onChange={(e) => setIndicatedDisplay(e.target.value)}
                className="shop-input font-mono-num"
                placeholder="Indicatif"
              />
            </ShopField>

            <ShopField label="Message">
              <textarea
                required
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className="shop-input"
                placeholder="Ex : Plus que 2 cartons de maquereau, forte demande ce week-end…"
              />
            </ShopField>

            <button type="submit" className="shop-btn-primary w-full !min-h-[50px]">
              <Send className="h-4 w-4" />
              Transmettre le signalement
            </button>
          </form>
        </ShopCard>

        {/* Historique */}
        <ShopCard className="overflow-hidden lg:col-span-7">
          <ShopCardHeader
            title="Historique des signalements boutique"
            subtitle={mySignals.length ? `${mySignals.length} signalement${mySignals.length > 1 ? 's' : ''}` : undefined}
            icon={<BellRing className="h-4 w-4" />}
          />
          {mySignals.length === 0 ? (
            <div className="p-4 sm:p-5">
              <ShopEmpty
                title="Aucun signalement pour le moment"
                description="Vos futurs signalements apparaîtront ici, avec leur avancement (en cours, proposition créée, résolu)."
                icon={<CheckCircle2 className="h-6 w-6" />}
              />
            </div>
          ) : (
            <ol className="relative space-y-0 px-4 py-2 sm:px-5">
              <span className="absolute top-3 bottom-3 left-[27px] w-px bg-[var(--shop-line)] sm:left-[31px]" aria-hidden />
              {mySignals.map((a) => {
                const product = state.products.find((p) => p.id === a.productId);
                const variant = a.packagingVariantId
                  ? state.packagingVariants.find((v) => v.id === a.packagingVariantId)
                  : null;
                return (
                  <motion.li
                    key={a.id}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="relative flex items-start gap-3 py-3.5"
                  >
                    <span
                      className={`z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border shadow-sm ${
                        a.status === 'ACTIVE'
                          ? 'border-amber-500/40 bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-300'
                          : 'border-teal-600/25 bg-teal-50 text-teal-600 dark:bg-teal-950/60 dark:text-teal-300'
                      }`}
                    >
                      {a.status === 'ACTIVE' ? <AlertTriangle className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-extrabold text-[var(--shop-ink)]">{getProductName(a.productId)}{variant ? ` — ${variant.label}` : ''}</span>
                        <ShopPill tone={a.urgency === 'URGENT' ? 'coral' : 'neutral'}>
                          {a.urgency === 'URGENT' ? 'Urgente' : 'Normale'}
                        </ShopPill>
                        <ShopPill tone={a.status === 'ACTIVE' ? 'gold' : 'lagoon'}>
                          {a.status === 'ACTIVE'
                            ? 'En cours'
                            : a.status === 'CONVERTED'
                              ? 'Proposition créée'
                              : 'Résolu'}
                        </ShopPill>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-[var(--shop-muted)]">{a.note}</p>
                      <p className="font-mono-num mt-1 text-[11px] text-[var(--shop-muted)]">
                        {formatDateTime(a.createdAt)}
                        {a.indicatedQty !== null && product
                          ? ` · Quantité indiquée : ${formatQty(a.indicatedQty, a.packagingVariantId ? 'CARTON' : product.stockUnit)}`
                          : ''}
                      </p>
                    </div>
                  </motion.li>
                );
              })}
            </ol>
          )}
        </ShopCard>
      </div>
    </ShopScope>
  );
}
