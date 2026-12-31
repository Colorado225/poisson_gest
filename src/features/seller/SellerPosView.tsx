import React, { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowDown,
  Banknote,
  CheckCircle2,
  Minus,
  Package,
  Plus,
  Printer,
  ShoppingCart,
  Smartphone,
  Scale,
  Tag,
  Fish,
  Trash2,
  Wallet,
} from 'lucide-react';
import { useErp } from '../../lib/erp/store';
import {
  SPRING_SNAPPY,
  formatDateTime,
  formatFcfa,
  formatPricePerUnit,
  formatQty,
  isSameDay,
  uid,
} from '../../lib/erp/format';
import { findApplicablePromotion } from '../../lib/erp/promotions';
import { maxSaleQtyFromStock } from '../../lib/money';
import { Modal, ProductThumb } from '../../components/ui/Primitives';
import type { PaymentMethod, Product, Sale, StockUnit } from '../../lib/erp/types';
import {
  ShopCard,
  ShopCardHeader,
  ShopEmpty,
  ShopFilterChip,
  ShopHeader,
  ShopNotice,
  ShopPill,
  ShopScope,
  ShopSearch,
} from './boutique-ui';

type CartItem = { productId: string; qty: number; unit: StockUnit }; // pièces entières ou grammes entiers selon l'unité choisie
type Promo = NonNullable<ReturnType<typeof findApplicablePromotion>>;
type CartPreviewRow = {
  item: CartItem;
  prod: Product;
  normalPrice: number;
  promo: Promo | null;
  normalTotal: number;
  discountTotal: number;
  netTotal: number;
};

const KG_PRESETS = [0.5, 1, 2, 5];
const KG_STEP = 0.5; // pas des boutons +/− de la pesée (kg)

function promoBadgeLabel(promo: Promo): string {
  return promo.promotion.discountType === 'PERCENTAGE'
    ? `-${promo.promotion.discountValue} %`
    : `-${formatFcfa(promo.discountPerUnitFcfa)}`;
}

/** Formate une saisie kg au format français (virgule), sans zéros superflus. */
function formatKgInputValue(kg: number): string {
  const rounded = Math.round(kg * 1000) / 1000;
  return String(rounded).replace('.', ',');
}

/* ─── Panneau de pesée (produits vendus au kilo) ─────────────────────────────
   Zone dédiée, visuellement distincte sur la carte : presets rapides,
   steppers ±0,5 kg, saisie libre avec unité, estimation du montant en
   direct (promo incluse, quota plafonné comme au ticket) et garde-fou
   stock. L'estimation reste indicative : le serveur recalcule tout à
   l'encaissement. */

function KgWeighPanel({
  prod,
  available,
  inCartQty,
  normalPrice,
  promo,
  weightInput,
  onWeightChange,
  onAddKg,
  onRemoveLine,
}: {
  prod: Product;
  available: number; // grammes
  inCartQty: number; // grammes déjà au ticket
  normalPrice: number; // FCFA / kg
  promo: Promo | null;
  weightInput: string;
  onWeightChange: (value: string) => void;
  onAddKg: () => void;
  onRemoveLine: () => void;
}) {
  const remainingGrams = Math.max(0, available - inCartQty);
  const rawKg = Number(weightInput.replace(',', '.'));
  const grams = Number.isFinite(rawKg) ? Math.round(rawKg * 1000) : 0;
  const isValid = grams > 0;
  const exceedsStock = isValid && grams > remainingGrams;

  const unitPrice = promo ? promo.finalUnitPriceFcfa : normalPrice;
  const estimateNormal = isValid ? Math.round((grams / 1000) * normalPrice) : 0;
  const eligibleGrams = promo ? Math.min(grams, promo.remainingQuota) : 0;
  const estimateDiscount = promo ? Math.round((eligibleGrams / 1000) * promo.discountPerUnitFcfa) : 0;
  const estimateNet = estimateNormal - estimateDiscount;

  const stepBy = (deltaKg: number) => {
    const next = Math.max(0, (Number.isFinite(rawKg) ? rawKg : 0) + deltaKg);
    onWeightChange(formatKgInputValue(next));
  };

  return (
    <div className="space-y-2.5 rounded-2xl border border-[var(--shop-line)] bg-[var(--shop-surface-2)] p-3">
      {/* En-tête pesée : prix au kilo + stock restant */}
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-extrabold text-[var(--shop-ink)]">
          <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-teal-700 text-white">
            <Scale className="h-3.5 w-3.5" />
          </span>
          Vendu au poids
        </span>
        <span className="text-right leading-tight">
          <span className="font-mono-num block text-[13px] font-extrabold text-teal-800 dark:text-teal-200">
            {formatFcfa(unitPrice)}
            <span className="text-[10px] font-bold text-[var(--shop-muted)]"> / kg</span>
          </span>
          <span className="font-mono-num block text-[10px] text-[var(--shop-muted)]">
            Stock restant : {formatQty(remainingGrams, 'KG')}
          </span>
        </span>
      </div>

      {/* Presets rapides (désactivés au-delà du stock restant) */}
      <div className="grid grid-cols-4 gap-1.5" role="group" aria-label={`Poids rapides pour ${prod.name}`}>
        {KG_PRESETS.map((preset) => {
          const presetGrams = Math.round(preset * 1000);
          const exceeds = presetGrams > remainingGrams;
          const active = grams === presetGrams;
          return (
            <button
              key={preset}
              type="button"
              data-active={active}
              disabled={exceeds}
              onClick={() => onWeightChange(formatKgInputValue(preset))}
              aria-pressed={active}
              title={exceeds ? `Plus que ${formatQty(remainingGrams, 'KG')} en stock` : undefined}
              className={`font-mono-num min-h-[36px] cursor-pointer rounded-xl border text-xs font-extrabold transition-all disabled:cursor-not-allowed disabled:opacity-35 ${
                active
                  ? 'border-transparent bg-gradient-to-br from-teal-500 to-teal-700 text-white shadow-md shadow-teal-700/30'
                  : 'border-[var(--shop-line)] bg-[var(--shop-surface)] text-[var(--shop-ink)] hover:border-[var(--shop-line-strong)]'
              }`}
            >
              {formatKgInputValue(preset)} kg
            </button>
          );
        })}
      </div>

      {/* Stepper ±0,5 kg + saisie libre avec unité */}
      <div className="flex items-center gap-2">
        <motion.button
          whileTap={{ scale: 0.9 }}
          type="button"
          disabled={!isValid}
          onClick={() => stepBy(-KG_STEP)}
          aria-label="Moins 0,5 kg"
          className="shop-btn-ghost min-h-[46px] w-11 shrink-0 px-0 disabled:opacity-40"
        >
          <Minus className="h-4 w-4" />
        </motion.button>
        <div className="relative min-w-0 flex-1">
          <input
            type="number"
            step="0.1"
            min="0.1"
            inputMode="decimal"
            aria-label={`Poids en kilogrammes pour ${prod.name}`}
            placeholder="0,0"
            value={weightInput}
            onChange={(e) => onWeightChange(e.target.value)}
            aria-invalid={exceedsStock}
            className={`shop-input font-mono-num pr-10 text-center text-base font-extrabold ${
              exceedsStock ? '!border-rose-500 ring-2 ring-rose-500/25' : ''
            }`}
          />
          <span className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-xs font-extrabold text-[var(--shop-muted)]">
            kg
          </span>
        </div>
        <motion.button
          whileTap={{ scale: 0.9 }}
          type="button"
          disabled={grams >= remainingGrams}
          onClick={() => stepBy(KG_STEP)}
          aria-label="Plus 0,5 kg"
          className="shop-btn-ghost min-h-[46px] w-11 shrink-0 px-0 disabled:opacity-40"
        >
          <Plus className="h-4 w-4" />
        </motion.button>
      </div>

      {/* Estimation en direct / erreurs */}
      <p aria-live="polite" className="min-h-[18px] text-[11px] leading-snug">
        {!isValid ? (
          <span className="text-[var(--shop-muted)]">Saisissez ou touchez un poids pour estimer le montant.</span>
        ) : exceedsStock ? (
          <span className="font-bold text-rose-600 dark:text-rose-400" role="alert">
            Poids supérieur au stock restant ({formatQty(remainingGrams, 'KG')}).
          </span>
        ) : (
          <span className="flex flex-wrap items-baseline gap-x-1.5">
            <span className="text-[var(--shop-muted)]">Pour {formatQty(grams, 'KG')} ≈</span>
            <strong className="font-mono-num text-[13px] font-extrabold text-[var(--shop-ink)]">
              {formatFcfa(estimateNet)}
            </strong>
            {estimateDiscount > 0 && (
              <>
                <span className="font-mono-num text-[var(--shop-muted)] line-through">{formatFcfa(estimateNormal)}</span>
                <span className="font-bold text-teal-700 dark:text-teal-300">promo −{formatFcfa(estimateDiscount)}</span>
                {grams > eligibleGrams && promo && (
                  <span className="text-[var(--shop-muted)]">
                    (dont {formatQty(eligibleGrams, 'KG')} en promo)
                  </span>
                )}
              </>
            )}
          </span>
        )}
      </p>

      {/* Déjà au ticket : retrait direct de la ligne */}
      {inCartQty > 0 && (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-teal-700/10 px-3 py-2">
          <span className="flex items-center gap-1.5 text-[11px] font-extrabold text-teal-800 dark:text-teal-200">
            <ShoppingCart className="h-3.5 w-3.5" />
            {formatQty(inCartQty, 'KG')} au ticket
          </span>
          <button
            type="button"
            onClick={onRemoveLine}
            aria-label={`Retirer ${prod.name} du ticket`}
            className="flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg px-2 text-[11px] font-bold text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Retirer
          </button>
        </div>
      )}

      <button
        type="button"
        disabled={!isValid || exceedsStock}
        onClick={onAddKg}
        className="shop-btn-primary w-full !min-h-[48px]"
      >
        <Plus className="h-4 w-4" />
        {isValid && !exceedsStock
          ? `Ajouter ${formatQty(grams, 'KG')} · ${formatFcfa(estimateNet)}`
          : 'Ajouter au kilo'}
      </button>
    </div>
  );
}

/* ─── Tuile produit (composant boutique) ──────────────────────────────────── */

function PosProductTile({
  prod,
  available,
  threshold,
  prices,
  modeUnit,
  onModeUnitChange,
  normalPrice,
  promo,
  inCartQty,
  inCartQtyOtherUnit,
  categoryName,
  weightInput,
  onWeightChange,
  onAddPiece,
  onDecrementPiece,
  onAddKg,
  onRemoveLine,
}: {
  prod: Product;
  available: number;
  threshold: number;
  prices: { PIECE: number; KG: number };
  modeUnit: 'PIECE' | 'KG';
  onModeUnitChange: (unit: 'PIECE' | 'KG') => void;
  normalPrice: number;
  promo: Promo | null;
  inCartQty: number;
  inCartQtyOtherUnit: number;
  categoryName?: string;
  weightInput: string;
  onWeightChange: (value: string) => void;
  onAddPiece: () => void;
  onDecrementPiece: () => void;
  onAddKg: () => void;
  onRemoveLine: () => void;
}) {
  const outOfStock = available <= 0;
  const stockState = outOfStock
    ? { label: 'Rupture', tone: 'coral' as const }
    : available <= threshold
      ? { label: 'Stock bas', tone: 'gold' as const }
      : { label: 'Disponible', tone: 'lagoon' as const };
  const effectivePrice = promo ? promo.finalUnitPriceFcfa : normalPrice;
  const otherUnit: StockUnit = modeUnit === 'KG' ? 'PIECE' : 'KG';
  const crossUnitBlocked = modeUnit !== prod.stockUnit && prod.referenceWeightGramsPerPiece <= 0;
  const maxMode = maxSaleQtyFromStock({
    availableStockQty: available,
    stockUnit: prod.stockUnit,
    saleUnit: modeUnit,
    referenceWeightGramsPerPiece: prod.referenceWeightGramsPerPiece,
  });
  // Jauge de stock (cartes au kilo) : remplissage vs double du seuil d'alerte.
  const stockMeterPct = Math.max(
    0,
    Math.min(100, (available / Math.max(threshold * 2, available, 1)) * 100)
  );
  const stockMeterColor =
    stockState.tone === 'coral' ? 'bg-rose-500' : stockState.tone === 'gold' ? 'bg-amber-500' : 'bg-teal-500';

  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={SPRING_SNAPPY}
      className="shop-card shop-card-lift group flex flex-col overflow-hidden"
    >
      <div className="relative h-40 shrink-0 overflow-hidden bg-[var(--shop-surface-2)] sm:h-44">
        <ProductThumb
          src={prod.imageUrl}
          alt={prod.name}
          className="h-full w-full rounded-none transition-transform duration-500 ease-out group-hover:scale-[1.06]"
        />
        <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/45 to-transparent" />
        {promo && (
          <span className="absolute top-3 left-3 inline-flex items-center gap-1 rounded-full bg-amber-500 px-2.5 py-1 text-[11px] font-extrabold text-white shadow-lg shadow-amber-900/30">
            <Tag className="h-3 w-3" />
            {promoBadgeLabel(promo)}
          </span>
        )}
        {(inCartQty > 0 || inCartQtyOtherUnit > 0) && (
          <motion.span
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            transition={SPRING_SNAPPY}
            className="absolute top-3 right-3 inline-flex items-center gap-1 rounded-full bg-teal-700 px-2.5 py-1 text-[11px] font-bold text-white shadow-lg"
          >
            <ShoppingCart className="h-3 w-3" />
            {[inCartQty > 0 ? formatQty(inCartQty, modeUnit) : '', inCartQtyOtherUnit > 0 ? formatQty(inCartQtyOtherUnit, otherUnit) : '']
              .filter(Boolean)
              .join(' · ')}
          </motion.span>
        )}
        <span className="absolute bottom-3 left-3 text-[11px] font-bold tracking-wide text-white/90">
          {categoryName ?? ''}
          {prod.sku ? ` · ${prod.sku}` : ''}
        </span>
        <span className="absolute right-3 bottom-2.5">
          <ShopPill tone={stockState.tone}>{stockState.label}</ShopPill>
        </span>
      </div>

      <div className="flex flex-1 flex-col gap-2.5 p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="truncate text-[15px] font-extrabold text-[var(--shop-ink)]">{prod.name}</h3>
            <p className="mt-0.5 line-clamp-2 min-h-[30px] text-[11px] leading-snug text-[var(--shop-muted)]">
              {prod.description}
            </p>
          </div>
          <div className="shrink-0 text-right">
            {modeUnit === 'KG' ? (
              <div className="rounded-xl bg-teal-700/10 px-2.5 py-1.5">
                {promo && (
                  <div className="font-mono-num text-[10px] leading-tight text-[var(--shop-muted)] line-through">
                    {formatFcfa(normalPrice)} / kg
                  </div>
                )}
                <div
                  className={`font-mono-num text-[15px] leading-tight font-extrabold whitespace-nowrap ${
                    promo ? 'text-teal-700 dark:text-teal-300' : 'text-[var(--shop-ink)]'
                  }`}
                >
                  {formatFcfa(effectivePrice)}
                </div>
                <div className="text-[10px] leading-tight font-bold text-[var(--shop-muted)]">par kilo</div>
              </div>
            ) : promo ? (
              <>
                <div className="font-mono-num text-[11px] text-[var(--shop-muted)] line-through">
                  {formatFcfa(normalPrice)}
                </div>
                <div className="font-mono-num text-sm font-extrabold whitespace-nowrap text-teal-700 dark:text-teal-300">
                  {formatFcfa(promo.finalUnitPriceFcfa)} / pièce
                </div>
              </>
            ) : (
              <div className="font-mono-num text-sm font-extrabold whitespace-nowrap text-[var(--shop-ink)]">
                {formatFcfa(normalPrice)} / pièce
              </div>
            )}
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[var(--shop-muted)]">Stock boutique</span>
            <span className="font-mono-num font-extrabold text-teal-700 dark:text-teal-300">
              {formatQty(available, prod.stockUnit)}
            </span>
          </div>
          {prod.stockUnit === 'KG' && (
            <div
              className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--shop-surface-2)]"
              role="img"
              aria-label={`Niveau de stock : ${formatQty(available, 'KG')} disponibles`}
            >
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${stockMeterPct}%` }}
                transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                className={`h-full rounded-full ${stockMeterColor}`}
              />
            </div>
          )}
        </div>

        {promo && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-50 px-2.5 py-2 text-[11px] font-semibold text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            <span className="truncate">{promo.promotion.name}</span>
            <span className="font-mono-num shrink-0 font-bold">
              Reste {formatQty(promo.remainingQuota, modeUnit)}
            </span>
          </div>
        )}

        {/* Choix du mode de vente par ligne : à la pièce ou au kilo. */}
        <div className="grid grid-cols-2 gap-1 rounded-2xl bg-[var(--shop-surface-2)] p-1" role="radiogroup" aria-label={`Mode de vente pour ${prod.name}`}>
          {(['PIECE', 'KG'] as const).map((unit) => {
            const selected = modeUnit === unit;
            const unitPrice = prices[unit];
            return (
              <button
                key={unit}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => onModeUnitChange(unit)}
                className={`flex min-h-[44px] cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1.5 transition-all ${
                  selected
                    ? 'bg-teal-700 text-white shadow'
                    : 'text-[var(--shop-muted)] hover:text-[var(--shop-ink)]'
                }`}
              >
                <span className="flex items-center gap-1 text-[11px] font-extrabold">
                  {unit === 'KG' ? <Scale className="h-3.5 w-3.5" /> : <Fish className="h-3.5 w-3.5" />}
                  {unit === 'KG' ? 'Au kilo' : 'À la pièce'}
                </span>
                <span className={`font-mono-num text-[10px] ${selected ? 'text-teal-100' : ''}`}>
                  {unitPrice > 0 ? `${formatFcfa(unitPrice)} / ${unit === 'KG' ? 'kg' : 'pièce'}` : 'Non tarifé'}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-auto pt-1">
          {outOfStock ? (
            <button disabled className="shop-btn-ghost w-full opacity-70">
              Rupture de stock
            </button>
          ) : prices[modeUnit] <= 0 ? (
            <button disabled className="shop-btn-ghost w-full opacity-70">
              Tarif {modeUnit === 'KG' ? 'au kilo' : 'à la pièce'} non configuré
            </button>
          ) : crossUnitBlocked ? (
            <p className="flex items-center gap-2 rounded-2xl border border-rose-500/30 bg-rose-50 px-3 py-2.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300" role="alert">
              <Scale className="h-4 w-4 shrink-0" />
              Poids de référence non configuré : pesée impossible sur ce stock en pièces.
            </p>
          ) : modeUnit === 'PIECE' ? (
            inCartQty > 0 ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onDecrementPiece}
                  aria-label={`Retirer 1 ${prod.name}`}
                  className="shop-btn-ghost min-h-[46px] w-11 shrink-0 px-0"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <div className="flex min-h-[46px] flex-1 items-center justify-center rounded-[14px] bg-teal-700/10 font-mono-num text-sm font-extrabold text-teal-800 dark:text-teal-200">
                  {formatQty(inCartQty, 'PIECE')} au ticket
                </div>
                <button
                  type="button"
                  disabled={inCartQty + 1 > maxMode}
                  onClick={onAddPiece}
                  aria-label={`Ajouter 1 pièce de ${prod.name}`}
                  className="shop-btn-primary min-h-[46px] w-11 shrink-0 px-0 disabled:opacity-40"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <button type="button" disabled={available <= 0 || maxMode <= 0} onClick={onAddPiece} className="shop-btn-primary w-full disabled:opacity-40">
                <Plus className="h-4 w-4" />
                Ajouter 1 pièce
              </button>
            )
          ) : (
            <KgWeighPanel
              prod={prod}
              available={maxMode}
              inCartQty={inCartQty}
              normalPrice={normalPrice}
              promo={promo}
              weightInput={weightInput}
              onWeightChange={onWeightChange}
              onAddKg={onAddKg}
              onRemoveLine={onRemoveLine}
            />
          )}
        </div>
      </div>
    </motion.article>
  );
}

/* ─── Panneau ticket / encaissement ───────────────────────────────────────── */

function CartPanel({
  cartRef,
  rows,
  totals,
  paymentMethod,
  onPaymentChange,
  onClear,
  onRemove,
  onDecrementPiece,
  onCheckout,
  canCheckout,
  cashClosed,
}: {
  cartRef: React.RefObject<HTMLDivElement | null>;
  rows: CartPreviewRow[];
  totals: { normal: number; discount: number; net: number };
  paymentMethod: PaymentMethod;
  onPaymentChange: (method: PaymentMethod) => void;
  onClear: () => void;
  onRemove: (productId: string, unit: StockUnit) => void;
  onDecrementPiece: (productId: string) => void;
  onCheckout: () => void;
  canCheckout: boolean;
  cashClosed: boolean;
}) {
  const paymentOptions: {
    method: PaymentMethod;
    label: string;
    hint: string;
    icon: React.ReactNode;
  }[] = [
    { method: 'CASH', label: 'Espèces', hint: 'Cash immédiat', icon: <Banknote className="h-4 w-4" /> },
    { method: 'MOBILE_MONEY', label: 'Mobile Money', hint: 'Orange / MTN…', icon: <Smartphone className="h-4 w-4" /> },
  ];

  return (
    <motion.section
      ref={cartRef}
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={SPRING_SNAPPY}
      aria-label="Ticket en cours"
      className="shop-card scroll-mt-20 overflow-hidden xl:sticky xl:top-20"
    >
      <ShopCardHeader
        title={`Ticket en cours (${rows.length})`}
        subtitle={rows.length ? 'Vérifiez puis encaissez' : 'Aucun article pour le moment'}
        icon={<ShoppingCart className="h-4 w-4" />}
        action={
          rows.length > 0 ? (
            <button
              type="button"
              onClick={onClear}
              className="min-h-[36px] cursor-pointer px-2 text-xs font-bold text-rose-600 hover:underline dark:text-rose-400"
            >
              Vider
            </button>
          ) : undefined
        }
      />

      <div className="space-y-4 p-4 sm:p-5">
        {rows.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-[var(--shop-line)] bg-[var(--shop-surface-2)] px-4 py-8 text-center">
            <ShoppingCart className="h-6 w-6 text-[var(--shop-muted)]" />
            <p className="text-xs leading-relaxed text-[var(--shop-muted)]">
              Touchez « Ajouter » sur un produit pour composer le ticket du client.
            </p>
          </div>
        ) : (
          <ul className="max-h-[340px] divide-y divide-[var(--shop-line)] overflow-y-auto">
            <AnimatePresence initial={false}>
              {rows.map(({ item, prod, netTotal, discountTotal, normalPrice }) => (
                <motion.li
                  key={`${item.productId}:${item.unit ?? prod.stockUnit}`}
                  layout
                  initial={{ opacity: 0, x: -12 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 16, height: 0 }}
                  transition={SPRING_SNAPPY}
                  className="flex items-center gap-2.5 py-3 text-xs"
                >
                  <ProductThumb src={prod.imageUrl} alt={prod.name} className="h-10 w-10 rounded-xl" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-bold text-[var(--shop-ink)]">{prod.name}</div>
                    <div className="font-mono-num mt-0.5 text-[var(--shop-muted)]">
                      {formatQty(item.qty, item.unit ?? prod.stockUnit)} × {formatFcfa(normalPrice)}
                      {(item.unit ?? prod.stockUnit) === 'KG' ? ' / kg' : ' / pièce'}
                    </div>
                    {discountTotal > 0 && (
                      <div className="font-mono-num font-semibold text-teal-700 dark:text-teal-300">
                        Promo : -{formatFcfa(discountTotal)}
                      </div>
                    )}
                  </div>
                  <span className="font-mono-num shrink-0 font-extrabold text-[var(--shop-ink)]">
                    {formatFcfa(netTotal)}
                  </span>
                  {(item.unit ?? prod.stockUnit) === 'PIECE' && (
                    <motion.button
                      whileTap={{ scale: 0.85 }}
                      type="button"
                      onClick={() => onDecrementPiece(item.productId)}
                      className="flex min-h-[34px] min-w-[34px] cursor-pointer items-center justify-center rounded-lg border border-[var(--shop-line)] bg-[var(--shop-surface-2)] text-[var(--shop-ink)]"
                      aria-label="Retirer 1"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </motion.button>
                  )}
                  <motion.button
                    whileTap={{ scale: 0.85 }}
                    type="button"
                    onClick={() => onRemove(item.productId, item.unit ?? prod.stockUnit)}
                    className="flex min-h-[34px] min-w-[34px] cursor-pointer items-center justify-center rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                    aria-label="Supprimer ligne"
                  >
                    <Trash2 className="h-4 w-4" />
                  </motion.button>
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        )}

        <div className="space-y-1.5 border-t border-dashed border-[var(--shop-line)] pt-3 text-xs">
          <div className="flex justify-between text-[var(--shop-muted)]">
            <span>Sous-total tarif normal</span>
            <span className="font-mono-num">{formatFcfa(totals.normal)}</span>
          </div>
          {totals.discount > 0 && (
            <div className="flex justify-between font-semibold text-teal-700 dark:text-teal-300">
              <span>Remise promotionnelle</span>
              <span className="font-mono-num">-{formatFcfa(totals.discount)}</span>
            </div>
          )}
          <div className="flex items-baseline justify-between pt-1">
            <span className="font-bold text-[var(--shop-ink)]">Total à payer</span>
            <span className="font-mono-num text-xl font-extrabold text-[var(--shop-ink)]">
              {formatFcfa(totals.net)}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5" role="radiogroup" aria-label="Mode de paiement">
          {paymentOptions.map((option) => {
            const selected = paymentMethod === option.method;
            return (
              <motion.button
                key={option.method}
                whileTap={{ scale: 0.97 }}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => onPaymentChange(option.method)}
                className={`flex min-h-[54px] cursor-pointer flex-col items-center justify-center gap-0.5 rounded-2xl border px-3 py-2 transition-all ${
                  selected
                    ? 'border-teal-700 bg-gradient-to-br from-teal-600 to-teal-800 text-white shadow-lg shadow-teal-700/30'
                    : 'border-[var(--shop-line)] bg-[var(--shop-surface-2)] text-[var(--shop-ink)] hover:border-[var(--shop-line-strong)]'
                }`}
              >
                <span className="flex items-center gap-1.5 text-xs font-extrabold">
                  {option.icon}
                  {option.label}
                </span>
                <span className={`text-[10px] ${selected ? 'text-teal-100' : 'text-[var(--shop-muted)]'}`}>
                  {option.hint}
                </span>
              </motion.button>
            );
          })}
        </div>

        <button
          type="button"
          disabled={rows.length === 0 || !canCheckout}
          onClick={onCheckout}
          className="shop-btn-gold w-full !min-h-[54px] text-[15px]"
        >
          <CheckCircle2 className="h-5 w-5" />
          Encaisser la vente ({formatFcfa(totals.net)})
        </button>
        {cashClosed && rows.length > 0 && (
          <p className="text-center text-[11px] font-semibold text-amber-700 dark:text-amber-300">
            Ouvrez d’abord votre caisse pour encaisser.
          </p>
        )}
      </div>
    </motion.section>
  );
}

/* ─── Reçu après vente ────────────────────────────────────────────────────── */

function ReceiptDialog({
  sale,
  siteName,
  onClose,
}: {
  sale: Sale | null;
  siteName: string;
  onClose: () => void;
}) {
  return (
    <Modal
      open={Boolean(sale)}
      onClose={onClose}
      title="Vente enregistrée"
      description={sale ? `${sale.reference} · ${formatDateTime(sale.createdAt)}` : ''}
    >
      {sale && (
        <div className="space-y-4 text-xs">
          <div className="flex items-center gap-2.5 rounded-2xl bg-teal-700/10 px-3.5 py-3 text-teal-900 dark:text-teal-200">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-teal-600 dark:text-teal-300" />
            <p className="font-bold">Ticket validé — le stock et la caisse sont à jour.</p>
          </div>
          <div className="shop-scope space-y-2.5 rounded-2xl border border-dashed border-[var(--shop-line-strong)] bg-[var(--shop-surface-2)] p-4">
            <div className="border-b border-dashed border-[var(--shop-line)] pb-2 text-center">
              <div className="font-display text-sm font-extrabold text-[var(--shop-ink)]">PoissonneriePro CI</div>
              <div className="text-[var(--shop-muted)]">{siteName}</div>
            </div>
            {sale.lines.map((l) => (
              <div key={l.id} className="flex justify-between gap-2">
                <div>
                  <div className="font-semibold text-[var(--shop-ink)]">
                    {l.productNameSnapshot}
                    {l.packagingLabelSnapshot ? ` — ${l.packagingLabelSnapshot}` : ''}
                  </div>
                  <div className="font-mono-num text-[var(--shop-muted)]">
                    {formatQty(l.qty, l.unit)} × {formatFcfa(l.finalUnitPriceFcfa)}
                    {l.lineDiscountTotalFcfa > 0 ? ` (promo -${formatFcfa(l.lineDiscountTotalFcfa)})` : ''}
                  </div>
                </div>
                <div className="font-mono-num font-bold text-[var(--shop-ink)]">{formatFcfa(l.lineTotalFcfa)}</div>
              </div>
            ))}
            <div className="flex justify-between border-t border-dashed border-[var(--shop-line)] pt-2 text-sm font-extrabold text-[var(--shop-ink)]">
              <span>Total net ({sale.paymentMethod === 'CASH' ? 'Espèces' : 'Mobile Money'})</span>
              <span className="font-mono-num">{formatFcfa(sale.netTotalFcfa)}</span>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <Link href={`/tickets/${sale.id}`} target="_blank" rel="noopener noreferrer" className="shop-btn-ghost w-full">
              <Printer className="h-4 w-4" />
              Imprimer le ticket
            </Link>
            <button type="button" onClick={onClose} className="shop-btn-primary w-full">
              Nouvelle vente
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

/* ─── Historique des ventes récentes ──────────────────────────────────────── */

function RecentSalesList({
  sales,
  onViewReceipt,
}: {
  sales: Sale[];
  onViewReceipt: (sale: Sale) => void;
}) {
  return (
    <ShopCard className="overflow-hidden">
      <ShopCardHeader
        title="Mes ventes récentes"
        subtitle="Votre boutique uniquement"
        icon={<Printer className="h-4 w-4" />}
        action={<span className="font-mono-num text-xs text-[var(--shop-muted)]">{sales.length} op.</span>}
      />
      {sales.length === 0 ? (
        <p className="p-6 text-xs text-[var(--shop-muted)]">
          Aucune vente enregistrée sur votre boutique pour le moment.
        </p>
      ) : (
        <ul className="divide-y divide-[var(--shop-line)]">
          {sales.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 px-4 py-3.5 sm:px-5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-teal-700/10 text-teal-700 dark:text-teal-300">
                {s.paymentMethod === 'CASH' ? <Banknote className="h-4.5 w-4.5" /> : <Smartphone className="h-4.5 w-4.5" />}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono-num text-xs font-extrabold text-[var(--shop-ink)]">{s.reference}</span>
                  <ShopPill tone={s.status === 'COMPLETED' ? 'lagoon' : 'coral'}>
                    {s.status === 'COMPLETED' ? 'Validée' : 'Remboursée'}
                  </ShopPill>
                </div>
                <div className="mt-0.5 text-[11px] text-[var(--shop-muted)]">
                  {formatDateTime(s.createdAt)} · {s.paymentMethod === 'CASH' ? 'Espèces' : 'Mobile Money'}
                </div>
              </div>
              <div className="text-right">
                <div className="font-mono-num text-sm font-extrabold text-[var(--shop-ink)]">
                  {formatFcfa(s.netTotalFcfa)}
                </div>
                <div className="flex items-center justify-end gap-2 text-[11px] font-bold whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => onViewReceipt(s)}
                    className="cursor-pointer text-teal-700 hover:underline dark:text-teal-300"
                  >
                    Voir reçu
                  </button>
                  <span className="text-[var(--shop-line)]">·</span>
                  <Link
                    href={`/tickets/${s.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[var(--shop-muted)] hover:underline"
                  >
                    Ticket
                  </Link>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </ShopCard>
  );
}

/* ─── Vue principale : point de vente ─────────────────────────────────────── */

/* ─── POS cartons (Phase 3, bascule par boutique Phase 8) ───────────────────
   Affiché dès que les ventes cartons sont activées pour la boutique du
   vendeur (`sites.carton_sales_activated_at`). Cartons ENTIERS uniquement : steppers +/-1,
   prix par format lus dans le snapshot (version ouverte), aucun prix saisi
   par le vendeur. Le serveur recalcule tout à l'encaissement. */

/**
 * Point de vente cartons — refonte cartons/kilogrammes.
 *
 * Deux modes cohabitent, le serveur restant seul juge du prix :
 *  - tarif kg publié pour le produit → le vendeur choisit des CARTONS
 *    PHYSIQUES identifiés (poids réel affiché) et le prix se calcule au
 *    kilogramme : `Poids_réel × Prix_kg` ;
 *  - aucun tarif kg → ancien tarif par carton du format (historique).
 *
 * Dans les deux cas la vente porte sur un nombre ENTIER de cartons : aucun
 * demi-carton, aucune fraction, aucune vente au kilogramme sans carton.
 */
function CartonPosView() {
  const { state, currentUser, getSiteName, createCartonSale, notifyToast } = useErp();
  const siteId = currentUser?.assignedSiteId ?? '';
  const [cart, setCart] = useState<Record<string, number>>({});
  const [selectedCartonIds, setSelectedCartonIds] = useState<string[]>([]);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH');
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const openSession = state.cashSessions.find((cs) => cs.siteId === siteId && cs.status === 'OPEN');

  const priceByVariant = useMemo(() => {
    const map = new Map<string, number>();
    for (const version of state.cartonPriceVersions) {
      if (version.effectiveTo === null) map.set(version.packagingVariantId, version.priceAmountFcfa);
    }
    return map;
  }, [state.cartonPriceVersions]);

  const kgPriceByProduct = useMemo(() => {
    const map = new Map<string, number>();
    for (const version of state.kgPriceVersions) {
      if (version.effectiveTo === null) map.set(version.productId, version.pricePerKgFcfa);
    }
    return map;
  }, [state.kgPriceVersions]);

  const balanceFor = (variantId: string) =>
    state.balances.find((b) => b.siteId === siteId && b.packagingVariantId === variantId)?.availableQty ?? 0;

  const productNameFor = (productId: string) => state.products.find((p) => p.id === productId)?.name ?? 'Produit';

  // Cartons physiques réellement présents dans la boutique (poids réel).
  const cartonsInShop = state.inventoryCartons.filter(
    (carton) =>
      carton.currentSiteId === siteId && (carton.status === 'IN_STOCK' || carton.status === 'RETURNED')
  );

  const kgGroups = useMemo(() => {
    const groups = new Map<
      string,
      { productId: string; productName: string; pricePerKg: number; cartons: typeof cartonsInShop }
    >();
    for (const carton of cartonsInShop) {
      const pricePerKg = kgPriceByProduct.get(carton.productId) ?? 0;
      if (pricePerKg <= 0) continue;
      const existing = groups.get(carton.productId) ?? {
        productId: carton.productId,
        productName: productNameFor(carton.productId),
        pricePerKg,
        cartons: [],
      };
      existing.cartons.push(carton);
      groups.set(carton.productId, existing);
    }
    return [...groups.values()].map((group) => ({
      ...group,
      cartons: [...group.cartons].sort((a, b) => a.receivedAt.localeCompare(b.receivedAt)),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cartonsInShop, kgPriceByProduct, state.products]);

  const priceOfCarton = (weightGrams: number, pricePerKg: number) => Math.round((weightGrams * pricePerKg) / 1000);

  const legacyLines = state.packagingVariants
    .filter((v) => v.isActive && !kgPriceByProduct.has(v.productId))
    .map((variant) => {
      const qty = cart[variant.id] ?? 0;
      const price = priceByVariant.get(variant.id) ?? 0;
      // Aperçu promotionnel uniquement : le serveur recalcule et revalide
      // le quota CARTON à l'encaissement.
      const promoPreview =
        price > 0 ? findApplicablePromotion(state, siteId, variant.productId, price, 'CARTON') : null;
      const promoApplicable =
        promoPreview && qty > 0 && qty <= promoPreview.remainingQuota ? promoPreview : null;
      return {
        variant,
        productName: productNameFor(variant.productId),
        price,
        available: balanceFor(variant.id),
        qty,
        finalUnitPrice: promoApplicable ? promoApplicable.finalUnitPriceFcfa : price,
        promoName: promoApplicable?.promotion.name ?? null,
        promoQuotaShort: Boolean(promoPreview && qty > promoPreview.remainingQuota),
      };
    });

  const selectedKgItems = kgGroups
    .map((group) => {
      const selected = group.cartons.filter((carton) => selectedCartonIds.includes(carton.id));
      const weightGrams = selected.reduce((sum, carton) => sum + carton.netWeightGrams, 0);
      return {
        ...group,
        selected,
        weightGrams,
        // Aperçu : le serveur relit le tarif kg et recalcule chaque carton.
        totalFcfa: selected.reduce((sum, carton) => sum + priceOfCarton(carton.netWeightGrams, group.pricePerKg), 0),
      };
    })
    .filter((group) => group.selected.length > 0);

  const totalCartons =
    legacyLines.reduce((sum, l) => sum + l.qty, 0) +
    selectedKgItems.reduce((sum, group) => sum + group.selected.length, 0);
  const totalWeightGrams = selectedKgItems.reduce((sum, group) => sum + group.weightGrams, 0);
  const totalFcfa =
    legacyLines.reduce((sum, l) => sum + l.qty * l.finalUnitPrice, 0) +
    selectedKgItems.reduce((sum, group) => sum + group.totalFcfa, 0);
  const totalDiscount = legacyLines.reduce((sum, l) => sum + l.qty * (l.price - l.finalUnitPrice), 0);

  const adjust = (variantId: string, delta: number, available: number) => {
    setCart((prev) => {
      const next = Math.max(0, Math.min(available, (prev[variantId] ?? 0) + delta));
      return { ...prev, [variantId]: next };
    });
  };

  const toggleCarton = (cartonId: string) => {
    setSelectedCartonIds((prev) =>
      prev.includes(cartonId) ? prev.filter((id) => id !== cartonId) : [...prev, cartonId]
    );
  };

  const submit = async () => {
    if (!openSession) {
      notifyToast('error', 'Ouvrez votre caisse avant d’enregistrer une vente.');
      return;
    }
    const items = [
      ...selectedKgItems.map((group) => ({
        productId: group.productId,
        cartonIds: group.selected.map((carton) => carton.id),
      })),
      ...legacyLines
        .filter((l) => l.qty > 0)
        .map((l) => ({ packagingVariantId: l.variant.id, qty: l.qty })),
    ];
    if (items.length === 0) return;
    setSubmitting(true);
    const sale = await createCartonSale({
      siteId,
      paymentMethod,
      idempotencyKey: uid('carton-sale-'),
      items,
    });
    setSubmitting(false);
    if (sale) {
      setReceiptSale(sale);
      setCart({});
      setSelectedCartonIds([]);
    }
  };

  const kgLabel = (grams: number) => {
    const kg = grams / 1000;
    return `${Number.isInteger(kg) ? kg : kg.toFixed(3).replace(/0+$/, '').replace(/\.$/, '').replace('.', ',')} kg`;
  };

  const hasAnything = kgGroups.length > 0 || legacyLines.length > 0;

  return (
    <ShopScope>
      <ShopHeader
        eyebrow="Boutique · Point de vente cartons"
        title={`Point de vente — ${getSiteName(siteId)}`}
        description="Cartons entiers uniquement. Chaque carton physique a son poids réel : le prix se calcule au kilogramme (poids × tarif/kg). Aucun demi-carton, aucune vente au kilogramme sans carton."
        icon={<Package className="h-5 w-5" />}
      />

      {!openSession && (
        <ShopNotice tone="gold" icon={<Wallet className="mt-0.5 h-4 w-4 shrink-0" />}>
          Votre session de caisse est fermée. Ouvrez « Caisse » pour démarrer votre fond de caisse avant de valider
          une vente.
        </ShopNotice>
      )}

      {!hasAnything ? (
        <ShopEmpty
          title="Aucun carton vendable en boutique"
          description="Aucun carton physique n’est disponible et aucun format tarifé n’est actif. Contactez le propriétaire."
        />
      ) : (
        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-12">
          <div className="space-y-4 xl:col-span-8">
            {kgGroups.map((group) => (
              <div
                key={group.productId}
                className="space-y-3 rounded-3xl border border-[var(--shop-line)] bg-[var(--shop-card)] p-4 shadow-sm"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-display truncate text-base font-bold text-[var(--shop-ink)]">
                      {group.productName}
                    </p>
                    <p className="text-sm font-semibold text-teal-700 dark:text-teal-300">
                      {formatFcfa(group.pricePerKg)} / kg · {group.cartons.length} carton(s) pesé(s) en boutique
                    </p>
                    <p className="font-mono-num text-xs text-[var(--shop-muted)]">
                      Prix du carton = poids réel × {formatFcfa(group.pricePerKg)}/kg
                    </p>
                  </div>
                  <Scale className="h-6 w-6 shrink-0 text-teal-700 dark:text-teal-300" />
                </div>

                <div className="space-y-2">
                  {group.cartons.map((carton) => {
                    const selected = selectedCartonIds.includes(carton.id);
                    return (
                      <button
                        key={carton.id}
                        type="button"
                        onClick={() => toggleCarton(carton.id)}
                        aria-pressed={selected}
                        className={`flex w-full items-center justify-between gap-3 rounded-2xl border px-3 py-2 text-left transition ${
                          selected
                            ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/30'
                            : 'border-[var(--shop-line)] bg-[var(--shop-surface-2)]'
                        }`}
                      >
                        <span className="min-w-0">
                          <span className="font-mono-num block text-sm font-bold text-[var(--shop-ink)]">
                            {carton.cartonReference}
                          </span>
                          <span className="text-xs text-[var(--shop-muted)]">
                            Poids réel {kgLabel(carton.netWeightGrams)}
                          </span>
                        </span>
                        <span className="font-mono-num shrink-0 text-sm font-extrabold text-[var(--shop-ink)]">
                          {formatFcfa(priceOfCarton(carton.netWeightGrams, group.pricePerKg))}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}

            {legacyLines.length > 0 && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {legacyLines.map(
                  ({ variant, productName, price, finalUnitPrice, promoName, promoQuotaShort, available, qty }) => (
                    <div
                      key={variant.id}
                      className="space-y-3 rounded-3xl border border-[var(--shop-line)] bg-[var(--shop-card)] p-4 shadow-sm"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-display truncate text-base font-bold text-[var(--shop-ink)]">
                            {productName}
                          </p>
                          <p className="text-sm font-semibold text-teal-700 dark:text-teal-300">
                            {variant.label} · {formatFcfa(price)} / carton
                          </p>
                          {promoName && (
                            <p className="text-xs font-semibold text-teal-700 dark:text-teal-300">
                              Promo {promoName} : {formatFcfa(finalUnitPrice)} / carton
                            </p>
                          )}
                          {promoQuotaShort && (
                            <p className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                              Quota promotionnel insuffisant pour {qty} carton(s) — tarif normal appliqué.
                            </p>
                          )}
                          <p className="font-mono-num text-xs text-[var(--shop-muted)]">
                            {variant.sku} · {available} carton(s) en boutique
                          </p>
                        </div>
                        <Package className="h-6 w-6 shrink-0 text-teal-700 dark:text-teal-300" />
                      </div>
                      {price <= 0 ? (
                        <p className="text-xs font-semibold text-amber-600">
                          Tarif non publié : vente impossible pour ce format.
                        </p>
                      ) : (
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              aria-label="Retirer un carton"
                              onClick={() => adjust(variant.id, -1, available)}
                              disabled={qty <= 0}
                              className="shop-btn-ghost !px-2.5 disabled:opacity-40"
                            >
                              <Minus className="h-4 w-4" />
                            </button>
                            <span className="font-mono-num w-14 text-center text-lg font-extrabold text-[var(--shop-ink)]">
                              {qty}
                            </span>
                            <button
                              type="button"
                              aria-label="Ajouter un carton"
                              onClick={() => adjust(variant.id, 1, available)}
                              disabled={qty >= available}
                              className="shop-btn-primary !px-2.5 disabled:opacity-40"
                            >
                              <Plus className="h-4 w-4" />
                            </button>
                          </div>
                          <span className="font-mono-num text-sm font-bold text-[var(--shop-ink)]">
                            {qty > 0 ? formatFcfa(qty * finalUnitPrice) : ''}
                          </span>
                        </div>
                      )}
                    </div>
                  )
                )}
              </div>
            )}
          </div>

          <aside className="space-y-4 rounded-3xl border border-[var(--shop-line)] bg-[var(--shop-surface-2)] p-4 xl:col-span-4">
            <p className="font-display text-base font-bold text-[var(--shop-ink)]">Ticket</p>
            {totalCartons === 0 ? (
              <p className="text-sm text-[var(--shop-muted)]">Aucun carton sélectionné.</p>
            ) : (
              <div className="space-y-2 text-sm">
                {selectedKgItems.map((group) => (
                  <div key={group.productId} className="space-y-1">
                    <p className="font-semibold text-[var(--shop-ink)]">
                      {group.productName} · {group.selected.length} carton(s) · {kgLabel(group.weightGrams)}
                    </p>
                    {group.selected.map((carton) => (
                      <div key={carton.id} className="flex justify-between gap-2 text-xs">
                        <span className="font-mono-num">
                          {carton.cartonReference} — {kgLabel(carton.netWeightGrams)}
                        </span>
                        <span className="font-mono-num font-bold">
                          {formatFcfa(priceOfCarton(carton.netWeightGrams, group.pricePerKg))}
                        </span>
                      </div>
                    ))}
                  </div>
                ))}
                {legacyLines
                  .filter((l) => l.qty > 0)
                  .map((l) => (
                    <div key={l.variant.id} className="flex justify-between gap-2">
                      <span>
                        {l.productName} — {l.variant.label} × {l.qty}
                      </span>
                      <span className="text-right shrink-0">
                        <span className="font-mono-num font-bold">{formatFcfa(l.qty * l.finalUnitPrice)}</span>
                        {l.finalUnitPrice < l.price && (
                          <span className="block text-[11px] font-semibold text-teal-700 dark:text-teal-300">
                            −{formatFcfa(l.qty * (l.price - l.finalUnitPrice))} ({l.promoName})
                          </span>
                        )}
                      </span>
                    </div>
                  ))}
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPaymentMethod('CASH')}
                className={paymentMethod === 'CASH' ? 'shop-btn-primary' : 'shop-btn-ghost'}
              >
                <Banknote className="h-4 w-4" /> Espèces
              </button>
              <button
                type="button"
                onClick={() => setPaymentMethod('MOBILE_MONEY')}
                className={paymentMethod === 'MOBILE_MONEY' ? 'shop-btn-primary' : 'shop-btn-ghost'}
              >
                <Smartphone className="h-4 w-4" /> Mobile Money
              </button>
            </div>
            {totalWeightGrams > 0 && (
              <div className="flex items-center justify-between text-sm">
                <span className="font-semibold text-[var(--shop-muted)]">Poids réel vendu</span>
                <span className="font-mono-num font-bold text-[var(--shop-ink)]">{kgLabel(totalWeightGrams)}</span>
              </div>
            )}
            {totalDiscount > 0 && (
              <div className="flex items-center justify-between text-sm">
                <span className="font-semibold text-teal-700 dark:text-teal-300">Remise promotionnelle</span>
                <span className="font-mono-num font-bold text-teal-700 dark:text-teal-300">−{formatFcfa(totalDiscount)}</span>
              </div>
            )}
            <div className="flex items-center justify-between border-t border-[var(--shop-line)] pt-3">
              <span className="font-bold text-[var(--shop-ink)]">Total net</span>
              <span className="font-mono-num text-xl font-extrabold text-[var(--shop-ink)]">{formatFcfa(totalFcfa)}</span>
            </div>
            <button
              type="button"
              onClick={submit}
              disabled={totalCartons === 0 || submitting || !openSession}
              className="shop-btn-primary w-full disabled:opacity-40"
            >
              <ShoppingCart className="h-4 w-4" /> Encaisser {totalCartons} carton(s)
            </button>
          </aside>
        </div>
      )}

      <ReceiptDialog sale={receiptSale} siteName={getSiteName(siteId)} onClose={() => setReceiptSale(null)} />
    </ShopScope>
  );
}

export function SellerPosView() {
  const { state, currentUser, getSiteName, getActivePrices, createSale, notifyToast } = useErp();
  const siteId = currentUser?.assignedSiteId ?? '';
  const cartRef = useRef<HTMLDivElement>(null);

  const [cart, setCart] = useState<CartItem[]>([]);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH');
  const [weightInputs, setWeightInputs] = useState<Record<string, string>>({});
  const [saleModes, setSaleModes] = useState<Record<string, 'PIECE' | 'KG'>>({});
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);
  const [query, setQuery] = useState('');
  const [categoryId, setCategoryId] = useState<string>('ALL');
  const [promoOnly, setPromoOnly] = useState(false);

  const openSession = state.cashSessions.find((cs) => cs.siteId === siteId && cs.status === 'OPEN');
  const mySales = useMemo(
    () => state.sales.filter((s) => s.siteId === siteId).slice(0, 12),
    [state.sales, siteId]
  );
  const todaySales = useMemo(
    () => mySales.filter((s) => s.status === 'COMPLETED' && isSameDay(s.createdAt, new Date().toISOString())),
    [mySales]
  );
  const todayTotal = todaySales.reduce((sum, s) => sum + s.netTotalFcfa, 0);

  const availableFor = (productId: string) =>
    state.balances.find((b) => b.siteId === siteId && b.productId === productId)?.availableQty ?? 0;

  const productById = (productId: string) => state.products.find((p) => p.id === productId);

  /** Quantité déjà au ticket selon l'unité de ligne demandée. */
  const cartQtyFor = (productId: string, unit: StockUnit) =>
    cart
      .filter((c) => c.productId === productId && (c.unit ?? 'PIECE') === unit)
      .reduce((s, c) => s + c.qty, 0);

  /** Stock physique converti dans l'unité de ligne demandée. */
  const maxForUnit = (prod: Product, unit: StockUnit) =>
    maxSaleQtyFromStock({
      availableStockQty: availableFor(prod.id),
      stockUnit: prod.stockUnit,
      saleUnit: unit,
      referenceWeightGramsPerPiece: prod.referenceWeightGramsPerPiece,
    });

  const addPiece = (productId: string) => {
    const prod = productById(productId);
    if (!prod) return;
    if (prod.stockUnit === 'KG' && prod.referenceWeightGramsPerPiece <= 0) {
      notifyToast('error', 'Poids de référence non configuré : vente à la pièce impossible sur un stock pesé.');
      return;
    }
    if (cartQtyFor(productId, 'PIECE') + 1 > maxForUnit(prod, 'PIECE')) {
      notifyToast('error', 'Stock boutique insuffisant pour ajouter une pièce.');
      return;
    }
    setCart((prev) => {
      const exists = prev.find((i) => i.productId === productId && (i.unit ?? 'PIECE') === 'PIECE');
      if (exists) return prev.map((i) => (i.productId === productId && (i.unit ?? 'PIECE') === 'PIECE' ? { ...i, qty: i.qty + 1 } : i));
      return [...prev, { productId, qty: 1, unit: 'PIECE' as StockUnit }];
    });
  };

  const decrementPiece = (productId: string) => {
    setCart((prev) =>
      prev.flatMap((i) => {
        if (!(i.productId === productId && (i.unit ?? 'PIECE') === 'PIECE')) return [i];
        return i.qty <= 1 ? [] : [{ ...i, qty: i.qty - 1 }];
      })
    );
  };

  const addKg = (productId: string) => {
    const raw = (weightInputs[productId] || '1').replace(',', '.');
    const kg = Number(raw);
    if (!Number.isFinite(kg) || kg <= 0) {
      notifyToast('error', 'Saisissez un poids valide en kilogrammes.');
      return;
    }
    const grams = Math.round(kg * 1000);
    const prod = productById(productId);
    if (!prod) return;
    if (prod.stockUnit === 'PIECE' && prod.referenceWeightGramsPerPiece <= 0) {
      notifyToast('error', 'Poids de référence non configuré : vente au kilo impossible sur un stock compté en pièces.');
      return;
    }
    if (cartQtyFor(productId, 'KG') + grams > maxForUnit(prod, 'KG')) {
      notifyToast('error', 'Stock boutique insuffisant pour ce poids.');
      return;
    }
    setCart((prev) => {
      const exists = prev.find((i) => i.productId === productId && (i.unit ?? 'PIECE') === 'KG');
      if (exists) return prev.map((i) => (i.productId === productId && (i.unit ?? 'PIECE') === 'KG' ? { ...i, qty: i.qty + grams } : i));
      return [...prev, { productId, qty: grams, unit: 'KG' as StockUnit }];
    });
  };

  const cartPreview: CartPreviewRow[] = useMemo(
    () =>
      cart.flatMap((item) => {
        const prod = state.products.find((p) => p.id === item.productId);
        if (!prod) return [];
        // Produits historiques PIECE/KG (le POS carton arrive en Phase 3).
        const saleUnit = (item.unit ?? prod.stockUnit) as 'PIECE' | 'KG';
        const normalPrice = getActivePrices(prod.id)[saleUnit];
        const promo = findApplicablePromotion(state, siteId, prod.id, normalPrice, saleUnit);
        const unitMult = saleUnit === 'KG' ? item.qty / 1000 : item.qty;
        const normalTotal = Math.round(unitMult * normalPrice);
        let discountTotal = 0;
        if (promo) {
          const eligible = Math.min(item.qty, promo.remainingQuota);
          const promoMult = saleUnit === 'KG' ? eligible / 1000 : eligible;
          discountTotal = Math.round(promoMult * promo.discountPerUnitFcfa);
        }
        return [{ item, prod, normalPrice, promo, normalTotal, discountTotal, netTotal: normalTotal - discountTotal }];
      }),
    [cart, state, siteId, getActivePrices]
  );

  const totals = useMemo(
    () => ({
      normal: cartPreview.reduce((s, r) => s + r.normalTotal, 0),
      discount: cartPreview.reduce((s, r) => s + r.discountTotal, 0),
      net: cartPreview.reduce((s, r) => s + r.netTotal, 0),
    }),
    [cartPreview]
  );

  const handleCheckout = async () => {
    if (!cart.length) return;
    const sale = await createSale({ siteId, paymentMethod, idempotencyKey: uid('pos_key'), items: cart });
    if (sale) {
      setCart([]);
      setReceiptSale(sale);
    }
  };

  const visibleCategories = useMemo(() => {
    const used = new Set(state.products.filter((p) => p.isActive).map((p) => p.categoryId));
    return state.categories.filter((c) => c.isActive && used.has(c.id));
  }, [state.categories, state.products]);

  const visibleProducts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.products.filter((p) => {
      if (!p.isActive) return false;
      if (categoryId !== 'ALL' && p.categoryId !== categoryId) return false;
      const prices = getActivePrices(p.id);
      if (!prices.PIECE && !prices.KG) return false;
      if (promoOnly && !findApplicablePromotion(state, siteId, p.id, prices.PIECE, 'PIECE') && !findApplicablePromotion(state, siteId, p.id, prices.KG, 'KG')) return false;
      if (q && !`${p.name} ${p.sku} ${p.description}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [state.products, state, siteId, categoryId, promoOnly, query, getActivePrices]);

  const categoryName = (id: string) => state.categories.find((c) => c.id === id)?.name;

  // Bascule Phase 8 (boutique par boutique) : dès que le propriétaire active
  // les ventes cartons pour CETTE boutique, seul le POS carton est présenté.
  // Le panneau de pesée et les ventes PIECE/KG ci-dessous ne servent plus
  // qu'avant la bascule de la boutique (historique de transition).
  const mySite = state.sites.find((s) => s.id === siteId);
  if (mySite?.cartonSalesActivatedAt) {
    return <CartonPosView />;
  }

  return (
    <ShopScope>
      <ShopHeader
        eyebrow="Boutique · Point de vente"
        title={`Point de vente — ${getSiteName(siteId)}`}
        description="Les prix et promotions actives proviennent automatiquement du système central. Aucune remise manuelle n’est possible."
        icon={<ShoppingCart className="h-5 w-5" />}
      />

      {/* Bandeau de journée : boutique + état de caisse */}
      <motion.section
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={SPRING_SNAPPY}
        className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-teal-800 via-teal-700 to-emerald-600 p-4 text-white shadow-xl shadow-teal-900/25 sm:p-5"
      >
        <div className="pointer-events-none absolute -top-10 -right-6 h-36 w-36 rounded-full bg-white/10 blur-2xl" />
        <div className="relative flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[11px] font-bold tracking-[0.14em] text-teal-100 uppercase">Aujourd’hui · {getSiteName(siteId)}</p>
            <p className="font-mono-num mt-1 text-2xl font-extrabold sm:text-3xl">{formatFcfa(todayTotal)}</p>
            <p className="mt-0.5 text-xs text-teal-100">
              {todaySales.length} vente{todaySales.length > 1 ? 's' : ''} encaissée{todaySales.length > 1 ? 's' : ''} ·{' '}
              {cart.length} article{cart.length > 1 ? 's' : ''} au ticket
            </p>
          </div>
          <div className="flex flex-col items-start gap-2 sm:items-end">
            {openSession ? (
              <>
                <ShopPill tone="lagoon" icon={<span className="h-1.5 w-1.5 rounded-full bg-teal-600" />}>
                  Caisse ouverte
                </ShopPill>
                <p className="font-mono-num text-xs font-bold text-teal-50">
                  Espèces attendues : {formatFcfa(openSession.expectedCashFcfa)}
                </p>
              </>
            ) : (
              <>
                <ShopPill tone="gold">Caisse fermée</ShopPill>
                <Link
                  href="/boutique/caisse"
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-white px-3.5 text-xs font-extrabold text-teal-800 shadow-lg transition-transform hover:-translate-y-0.5"
                >
                  <Wallet className="h-4 w-4" />
                  Ouvrir ma caisse
                </Link>
              </>
            )}
          </div>
        </div>
      </motion.section>

      {!openSession && (
        <ShopNotice tone="gold" icon={<Wallet className="mt-0.5 h-4 w-4 shrink-0" />}>
          Votre session de caisse est fermée. Ouvrez « Caisse » pour démarrer votre fond de caisse avant de valider
          une vente.
        </ShopNotice>
      )}

      {/* Recherche + filtres catalogue */}
      <div className="space-y-3">
        <ShopSearch value={query} onChange={setQuery} placeholder="Rechercher un poisson (nom, référence…)…" className="max-w-md" />
        <div className="shop-no-scrollbar flex gap-2 overflow-x-auto pb-1">
          <ShopFilterChip active={categoryId === 'ALL'} onClick={() => setCategoryId('ALL')}>
            Toutes les catégories
          </ShopFilterChip>
          {visibleCategories.map((c) => (
            <ShopFilterChip key={c.id} active={categoryId === c.id} onClick={() => setCategoryId(c.id)}>
              {c.name}
            </ShopFilterChip>
          ))}
          <ShopFilterChip active={promoOnly} onClick={() => setPromoOnly((v) => !v)}>
            <Tag className="h-3.5 w-3.5" />
            Promos uniquement
          </ShopFilterChip>
        </div>
      </div>

      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-12">
        <div className="xl:col-span-8">
          {visibleProducts.length === 0 ? (
            <ShopEmpty
              title="Aucun produit trouvé"
              description="Essayez un autre mot-clé ou retirez le filtre « Promos uniquement »."
              action={
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setCategoryId('ALL');
                    setPromoOnly(false);
                  }}
                  className="shop-btn-ghost"
                >
                  Réinitialiser les filtres
                </button>
              }
            />
          ) : (
            <motion.div layout className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <AnimatePresence mode="popLayout">
                {visibleProducts.map((prod) => {
                  const prices = getActivePrices(prod.id);
                  const modeUnit = saleModes[prod.id] ?? prod.stockUnit;
                  const normalPrice = prices[modeUnit];
                  return (
                    <PosProductTile
                      key={prod.id}
                      prod={prod}
                      available={availableFor(prod.id)}
                      threshold={state.thresholds.find((t) => t.siteId === siteId && t.productId === prod.id)?.minQty ?? 0}
                      prices={prices}
                      modeUnit={modeUnit}
                      onModeUnitChange={(u) => setSaleModes((prev) => ({ ...prev, [prod.id]: u }))}
                      normalPrice={normalPrice}
                      promo={normalPrice > 0 ? findApplicablePromotion(state, siteId, prod.id, normalPrice, modeUnit) : null}
                      inCartQty={cartQtyFor(prod.id, modeUnit)}
                      inCartQtyOtherUnit={cartQtyFor(prod.id, modeUnit === 'KG' ? 'PIECE' : 'KG')}
                      categoryName={categoryName(prod.categoryId)}
                      weightInput={weightInputs[prod.id] ?? '1'}
                      onWeightChange={(value) => setWeightInputs((prev) => ({ ...prev, [prod.id]: value }))}
                      onAddPiece={() => addPiece(prod.id)}
                      onDecrementPiece={() => decrementPiece(prod.id)}
                      onAddKg={() => addKg(prod.id)}
                      onRemoveLine={() =>
                        setCart((prev) => prev.filter((x) => x.productId !== prod.id))
                      }
                    />
                  );
                })}
              </AnimatePresence>
            </motion.div>
          )}
        </div>

        <div className="xl:col-span-4">
          <CartPanel
            cartRef={cartRef}
            rows={cartPreview}
            totals={totals}
            paymentMethod={paymentMethod}
            onPaymentChange={setPaymentMethod}
            onClear={() => setCart([])}
            onRemove={(productId, unit) =>
              setCart((prev) => prev.filter((x) => !(x.productId === productId && (x.unit ?? 'PIECE') === unit)))
            }
            onDecrementPiece={(productId) => decrementPiece(productId)}
            onCheckout={() => void handleCheckout()}
            canCheckout={Boolean(openSession)}
            cashClosed={!openSession}
          />
        </div>
      </div>

      <AnimatePresence>
        {cart.length > 0 && (
          <motion.button
            initial={{ y: 90, opacity: 0, scale: 0.92 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 90, opacity: 0, scale: 0.92 }}
            transition={SPRING_SNAPPY}
            whileTap={{ scale: 0.96 }}
            type="button"
            onClick={() => cartRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            className="fixed right-3.5 bottom-[calc(4.35rem+env(safe-area-inset-bottom))] left-3.5 z-30 flex min-h-[54px] items-center justify-between gap-3 rounded-2xl border border-white/25 bg-gradient-to-r from-teal-700 to-emerald-600 px-4 text-white shadow-2xl shadow-teal-900/40 xl:hidden"
          >
            <span className="flex items-center gap-2 text-xs font-extrabold">
              <ShoppingCart className="h-4 w-4" />
              Voir le ticket ({cart.length})
            </span>
            <span className="font-mono-num flex items-center gap-1.5 text-sm font-extrabold">
              {formatFcfa(totals.net)}
              <ArrowDown className="h-4 w-4" />
            </span>
          </motion.button>
        )}
      </AnimatePresence>

      <ReceiptDialog sale={receiptSale} siteName={getSiteName(siteId)} onClose={() => setReceiptSale(null)} />

      <RecentSalesList sales={mySales} onViewReceipt={setReceiptSale} />
    </ShopScope>
  );
}
