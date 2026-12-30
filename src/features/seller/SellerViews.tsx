import React, { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowDown,
  Banknote,
  CheckCircle2,
  Minus,
  Plus,
  Printer,
  Receipt,
  ShoppingCart,
  Smartphone,
  Trash2,
  Wallet,
} from 'lucide-react';
import { useErp } from '../../lib/erp/store';
import {
  CARD_HOVER_PROPS,
  EASE_PREMIUM,
  formatDateTime,
  formatFcfa,
  formatPricePerUnit,
  formatQty,
  formatTransferStatus,
  SPRING_SNAPPY,
  STAGGER_CONTAINER,
  STAGGER_ITEM,
  uid,
} from '../../lib/erp/format';
import { findApplicablePromotion } from '../../lib/erp/promotions';
import {
  EmptyState,
  Field,
  KpiCard,
  Modal,
  MotionCard,
  MotionGrid,
  PageHeader,
  ProductThumb,
  StatusText,
} from '../../components/ui/Primitives';
import type { PaymentMethod, Sale, StockTransfer } from '../../lib/erp/types';

type CartItem = {
  productId: string;
  qty: number; // pieces or integer grams
};

export function SellerPosView() {
  const { state, currentUser, getSiteName, getActivePrice, createSale, notifyToast } = useErp();
  const siteId = currentUser?.assignedSiteId ?? '';
  const cartRef = useRef<HTMLDivElement>(null);

  const [cart, setCart] = useState<CartItem[]>([]);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH');
  const [weightInputs, setWeightInputs] = useState<Record<string, string>>({});
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);

  const openSession = state.cashSessions.find(
    (cs) => cs.siteId === siteId && cs.status === 'OPEN'
  );
  const mySales = useMemo(
    () => state.sales.filter((s) => s.siteId === siteId).slice(0, 12),
    [state.sales, siteId]
  );

  const addPiece = (productId: string) => {
    const bal = state.balances.find((b) => b.siteId === siteId && b.productId === productId)?.availableQty ?? 0;
    const current = cart.find((c) => c.productId === productId)?.qty ?? 0;
    if (current + 1 > bal) {
      notifyToast('error', 'Stock boutique insuffisant pour ajouter une pièce.');
      return;
    }
    setCart((prev) => {
      const exists = prev.find((i) => i.productId === productId);
      if (exists) {
        return prev.map((i) => (i.productId === productId ? { ...i, qty: i.qty + 1 } : i));
      }
      return [...prev, { productId, qty: 1 }];
    });
  };

  const addKg = (productId: string) => {
    const raw = (weightInputs[productId] || '1').replace(',', '.');
    const kg = Number(raw);
    if (!Number.isFinite(kg) || kg <= 0) {
      notifyToast('error', 'Saisissez un poids valide en kilogrammes.');
      return;
    }
    const grams = Math.round(kg * 1000);
    const bal = state.balances.find((b) => b.siteId === siteId && b.productId === productId)?.availableQty ?? 0;
    const current = cart.find((c) => c.productId === productId)?.qty ?? 0;
    if (current + grams > bal) {
      notifyToast('error', 'Stock boutique insuffisant pour ce poids.');
      return;
    }
    setCart((prev) => {
      const exists = prev.find((i) => i.productId === productId);
      if (exists) {
        return prev.map((i) => (i.productId === productId ? { ...i, qty: i.qty + grams } : i));
      }
      return [...prev, { productId, qty: grams }];
    });
  };

  const cartPreview = useMemo(() => {
    return cart.map((item) => {
      const prod = state.products.find((p) => p.id === item.productId)!;
      const normalPrice = getActivePrice(prod.id);
      const promo = findApplicablePromotion(state, siteId, prod.id, normalPrice);
      const unitMult = prod.stockUnit === 'KG' ? item.qty / 1000 : item.qty;
      const normalTotal = Math.round(unitMult * normalPrice);
      let discountTotal = 0;
      if (promo) {
        const eligible = Math.min(item.qty, promo.remainingQuota);
        const promoMult = prod.stockUnit === 'KG' ? eligible / 1000 : eligible;
        discountTotal = Math.round(promoMult * promo.discountPerUnitFcfa);
      }
      return {
        item,
        prod,
        normalPrice,
        promo,
        normalTotal,
        discountTotal,
        netTotal: normalTotal - discountTotal,
      };
    });
  }, [cart, state, siteId, getActivePrice]);

  const totals = useMemo(() => {
    const normal = cartPreview.reduce((s, r) => s + r.normalTotal, 0);
    const discount = cartPreview.reduce((s, r) => s + r.discountTotal, 0);
    return { normal, discount, net: normal - discount };
  }, [cartPreview]);

  const handleCheckout = async () => {
    if (!cart.length) return;
    const sale = await createSale({
      siteId,
      paymentMethod,
      idempotencyKey: uid('pos_key'),
      items: cart,
    });
    if (sale) {
      setCart([]);
      setReceiptSale(sale);
    }
  };

  const scrollToCart = () => {
    cartRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader
        title={`Point de vente — ${getSiteName(siteId)}`}
        description="Les prix et promotions actives proviennent automatiquement du système central. Aucune remise manuelle n’est possible."
      />

      {!openSession && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="p-4 rounded-2xl border-[1.5px] border-amber-400/60 dark:border-amber-600/50 bg-amber-50 dark:bg-amber-950/35 text-xs text-amber-900 dark:text-amber-200 font-semibold shadow-md"
        >
          Votre session de caisse est fermée. Ouvrez « Caisse » pour démarrer votre fond de caisse avant de valider une vente.
        </motion.div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Product Grid */}
        <MotionGrid className="xl:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-4">
          {state.products
            .filter((p) => p.isActive)
            .map((prod) => {
              const available =
                state.balances.find((b) => b.siteId === siteId && b.productId === prod.id)?.availableQty ?? 0;
              const normalPrice = getActivePrice(prod.id);
              const promo = findApplicablePromotion(state, siteId, prod.id, normalPrice);
              const inCart = cart.find((c) => c.productId === prod.id)?.qty ?? 0;

              return (
                <motion.div
                  key={prod.id}
                  {...STAGGER_ITEM}
                  {...CARD_HOVER_PROPS}
                  className="erp-card overflow-hidden flex flex-col group"
                >
                  <div className="relative aspect-[16/9] sm:aspect-[16/10] bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <ProductThumb
                      src={prod.imageUrl}
                      alt={prod.name}
                      className="w-full h-full rounded-none transition-transform duration-300 ease-out group-hover:scale-105"
                    />
                    {inCart > 0 && (
                      <motion.div
                        initial={{ scale: 0 }}
                        animate={{ scale: 1 }}
                        transition={SPRING_SNAPPY}
                        className="absolute top-3 right-3 px-2.5 py-1 rounded-xl bg-sky-700/95 text-white text-xs font-bold font-mono-num shadow-lg border border-white/25 backdrop-blur-sm"
                      >
                        {formatQty(inCart, prod.stockUnit)} au ticket
                      </motion.div>
                    )}
                  </div>
                  <div className="p-4 flex-1 flex flex-col gap-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-base font-bold text-slate-900 dark:text-slate-50">
                          {prod.name}
                        </h3>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          Stock :{' '}
                          <span className="font-mono-num font-bold text-slate-800 dark:text-slate-200">
                            {formatQty(available, prod.stockUnit)}
                          </span>
                        </div>
                      </div>
                      <div className="text-right font-mono-num shrink-0">
                        {promo ? (
                          <>
                            <div className="text-[11px] line-through text-slate-400">
                              {formatFcfa(normalPrice)}
                            </div>
                            <div className="text-sm font-bold text-teal-700 dark:text-teal-300">
                              {formatPricePerUnit(promo.finalUnitPriceFcfa, prod.stockUnit)}
                            </div>
                          </>
                        ) : (
                          <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                            {formatPricePerUnit(normalPrice, prod.stockUnit)}
                          </div>
                        )}
                      </div>
                    </div>

                    {promo && (
                      <div className="p-2.5 rounded-xl bg-teal-50 dark:bg-teal-950/40 border border-teal-300/70 dark:border-teal-700/50 text-[11px] text-teal-900 dark:text-teal-200 flex justify-between gap-2">
                        <span className="font-semibold truncate">{promo.promotion.name}</span>
                        <span className="font-mono-num shrink-0 font-bold">
                          Reste {formatQty(promo.remainingQuota, prod.stockUnit)}
                        </span>
                      </div>
                    )}

                    <div className="mt-auto pt-1">
                      {prod.stockUnit === 'PIECE' ? (
                        <button
                          disabled={available <= 0}
                          onClick={() => addPiece(prod.id)}
                          className="erp-btn-primary w-full"
                        >
                          <Plus className="w-4 h-4" />
                          Ajouter 1 pièce
                        </button>
                      ) : (
                        <div className="flex gap-2">
                          <input
                            type="number"
                            step="0.1"
                            min="0.1"
                            placeholder="kg"
                            value={weightInputs[prod.id] ?? '1'}
                            onChange={(e) =>
                              setWeightInputs((prev) => ({ ...prev, [prod.id]: e.target.value }))
                            }
                            className="erp-input font-mono-num w-24 shrink-0 text-center font-bold"
                          />
                          <button
                            disabled={available <= 0}
                            onClick={() => addKg(prod.id)}
                            className="erp-btn-primary flex-1"
                          >
                            <Plus className="w-4 h-4" />
                            Ajouter kg
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </motion.div>
              );
            })}
        </MotionGrid>

        {/* Cart Summary */}
        <motion.div
          ref={cartRef}
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: EASE_PREMIUM }}
          className="erp-card p-5 xl:col-span-4 xl:sticky xl:top-20 space-y-4 scroll-mt-16"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-50 flex items-center gap-2">
              <ShoppingCart className="w-4 h-4 text-sky-700 dark:text-sky-400" />
              Ticket en cours ({cart.length})
            </h2>
            {cart.length > 0 && (
              <button
                onClick={() => setCart([])}
                className="text-xs text-rose-600 dark:text-rose-400 font-semibold hover:underline cursor-pointer min-h-[36px] px-2"
              >
                Vider
              </button>
            )}
          </div>

          {cartPreview.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">
              Touchez un produit pour l’ajouter au ticket.
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)] max-h-[320px] overflow-y-auto">
              <AnimatePresence initial={false}>
                {cartPreview.map(({ item, prod, netTotal, discountTotal }) => (
                  <motion.div
                    key={item.productId}
                    layout
                    initial={{ opacity: 0, x: -12 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 16, height: 0 }}
                    transition={SPRING_SNAPPY}
                    className="py-3 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 dark:text-slate-100">{prod.name}</div>
                      <div className="text-slate-500 mt-0.5 font-mono-num">
                        {formatQty(item.qty, prod.stockUnit)}
                      </div>
                      {discountTotal > 0 && (
                        <div className="text-teal-700 dark:text-teal-300 font-mono-num font-semibold">
                          Promo : -{formatFcfa(discountTotal)}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="font-mono-num font-bold text-slate-900 dark:text-slate-100 mr-1">
                        {formatFcfa(netTotal)}
                      </span>
                      {prod.stockUnit === 'PIECE' && (
                        <motion.button
                          whileTap={{ scale: 0.85 }}
                          onClick={() =>
                            setCart((prev) =>
                              item.qty <= 1
                                ? prev.filter((x) => x.productId !== item.productId)
                                : prev.map((x) =>
                                    x.productId === item.productId ? { ...x, qty: x.qty - 1 } : x
                                  )
                            )
                          }
                          className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800 border border-[var(--border-card)] text-slate-700 dark:text-slate-200 cursor-pointer"
                          aria-label="Retirer 1"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </motion.button>
                      )}
                      <motion.button
                        whileTap={{ scale: 0.85 }}
                        onClick={() => setCart((prev) => prev.filter((x) => x.productId !== item.productId))}
                        className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                        aria-label="Supprimer ligne"
                      >
                        <Trash2 className="w-4 h-4" />
                      </motion.button>
                    </div>
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          )}

          {/* Totals */}
          <div className="pt-3 border-t border-[var(--border-subtle)] space-y-1.5 text-xs">
            <div className="flex justify-between text-slate-500">
              <span>Sous-total tarif normal</span>
              <span className="font-mono-num">{formatFcfa(totals.normal)}</span>
            </div>
            {totals.discount > 0 && (
              <div className="flex justify-between text-teal-700 dark:text-teal-300 font-semibold">
                <span>Remise promotionnelle</span>
                <span className="font-mono-num">-{formatFcfa(totals.discount)}</span>
              </div>
            )}
            <div className="flex justify-between text-base font-bold text-slate-900 dark:text-slate-50 pt-1">
              <span>Total à payer</span>
              <span className="font-mono-num">{formatFcfa(totals.net)}</span>
            </div>
          </div>

          {/* Payment method */}
          <div className="grid grid-cols-2 gap-2.5">
            <motion.button
              whileTap={{ scale: 0.96 }}
              onClick={() => setPaymentMethod('CASH')}
              className={`min-h-[46px] px-3 rounded-xl border-[1.5px] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                paymentMethod === 'CASH'
                  ? 'bg-sky-700 text-white border-sky-700 shadow-lg shadow-sky-700/30'
                  : 'border-[var(--border-card)] bg-[var(--bg-surface-muted)] text-slate-700 dark:text-slate-200'
              }`}
            >
              <Banknote className="w-4 h-4" />
              Espèces
            </motion.button>
            <motion.button
              whileTap={{ scale: 0.96 }}
              onClick={() => setPaymentMethod('MOBILE_MONEY')}
              className={`min-h-[46px] px-3 rounded-xl border-[1.5px] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                paymentMethod === 'MOBILE_MONEY'
                  ? 'bg-sky-700 text-white border-sky-700 shadow-lg shadow-sky-700/30'
                  : 'border-[var(--border-card)] bg-[var(--bg-surface-muted)] text-slate-700 dark:text-slate-200'
              }`}
            >
              <Smartphone className="w-4 h-4" />
              Mobile Money
            </motion.button>
          </div>

          <button
            disabled={cart.length === 0 || !openSession}
            onClick={handleCheckout}
            className="erp-btn-success w-full !min-h-[48px] text-sm"
          >
            <CheckCircle2 className="w-4 h-4" />
            Valider ({formatFcfa(totals.net)})
          </button>
        </motion.div>
      </div>

      {/* Floating Mobile Cart Pill (shown only below xl when cart has items) */}
      <AnimatePresence>
        {cart.length > 0 && (
          <motion.button
            initial={{ y: 90, opacity: 0, scale: 0.92 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 90, opacity: 0, scale: 0.92 }}
            transition={SPRING_SNAPPY}
            whileTap={{ scale: 0.96 }}
            onClick={scrollToCart}
            className="xl:hidden fixed bottom-[calc(4.35rem+env(safe-area-inset-bottom))] left-3.5 right-3.5 z-30 min-h-[52px] px-4 rounded-2xl bg-gradient-to-r from-[#0369a1] to-[#0d9488] text-white border border-white/25 flex items-center justify-between gap-3 cursor-pointer"
            style={{ boxShadow: '0 16px 36px -6px rgba(3, 105, 161, 0.55)' }}
          >
            <span className="flex items-center gap-2 text-xs font-bold">
              <ShoppingCart className="w-4 h-4" />
              Voir le ticket ({cart.length})
            </span>
            <span className="flex items-center gap-1.5 font-mono-num text-sm font-bold">
              {formatFcfa(totals.net)}
              <ArrowDown className="w-4 h-4" />
            </span>
          </motion.button>
        )}
      </AnimatePresence>

      {/* Receipt Modal / Mobile Bottom Sheet */}
      <Modal
        open={Boolean(receiptSale)}
        onClose={() => setReceiptSale(null)}
        title="Reçu de vente validé"
        description={
          receiptSale ? `${receiptSale.reference} · ${formatDateTime(receiptSale.createdAt)}` : ''
        }
      >
        {receiptSale && (
          <div className="space-y-4 text-xs">
            <div className="p-4 rounded-2xl border-[1.5px] border-dashed border-slate-300 dark:border-slate-600 space-y-2.5 bg-slate-50/80 dark:bg-slate-900/50">
              <div className="text-center pb-2 border-b border-dashed border-slate-300 dark:border-slate-700">
                <div className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
                  PoissonneriePro CI
                </div>
                <div className="text-slate-500">{getSiteName(receiptSale.siteId)}</div>
              </div>
              {receiptSale.lines.map((l) => (
                <div key={l.id} className="flex justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      {l.productNameSnapshot}
                    </div>
                    <div className="text-slate-500 font-mono-num">
                      {formatQty(l.qty, l.unit)} × {formatFcfa(l.finalUnitPriceFcfa)}
                      {l.lineDiscountTotalFcfa > 0
                        ? ` (promo -${formatFcfa(l.lineDiscountTotalFcfa)})`
                        : ''}
                    </div>
                  </div>
                  <div className="font-mono-num font-bold">{formatFcfa(l.lineTotalFcfa)}</div>
                </div>
              ))}
              <div className="pt-2 border-t border-dashed border-slate-300 dark:border-slate-700 flex justify-between font-bold text-sm">
                <span>
                  Total net ({receiptSale.paymentMethod === 'CASH' ? 'Espèces' : 'Mobile Money'})
                </span>
                <span className="font-mono-num">{formatFcfa(receiptSale.netTotalFcfa)}</span>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <Link
                href={`/tickets/${receiptSale.id}`}
                target="_blank"
                rel="noopener noreferrer"
                className="erp-btn-secondary w-full"
              >
                <Printer className="w-4 h-4" />
                Imprimer le ticket
              </Link>
              <button onClick={() => setReceiptSale(null)} className="erp-btn-primary w-full">
                Nouvelle vente
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Shop-scoped recent sales history */}
      <div className="erp-card overflow-hidden">
        <div className="px-4 sm:px-5 py-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-50">
            Mes ventes récentes
          </h2>
          <span className="text-xs text-slate-500 font-mono-num">{mySales.length} op.</span>
        </div>
        {mySales.length === 0 ? (
          <div className="p-6 text-xs text-slate-500">
            Aucune vente enregistrée sur votre boutique pour le moment.
          </div>
        ) : (
          <>
            {/* Mobile card rows */}
            <div className="md:hidden divide-y divide-[var(--border-subtle)]">
              {mySales.map((s) => (
                <motion.button
                  key={s.id}
                  whileTap={{ scale: 0.985 }}
                  onClick={() => setReceiptSale(s)}
                  className="w-full p-4 flex items-center justify-between gap-3 text-left cursor-pointer active:bg-slate-50 dark:active:bg-slate-800/40"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono-num text-xs font-bold text-slate-900 dark:text-slate-100">
                        {s.reference}
                      </span>
                      <StatusText tone={s.status === 'COMPLETED' ? 'success' : 'danger'}>
                        {s.status === 'COMPLETED' ? 'Validée' : 'Remboursée'}
                      </StatusText>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {formatDateTime(s.createdAt)} ·{' '}
                      {s.paymentMethod === 'CASH' ? 'Espèces' : 'Mobile Money'}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono-num text-sm font-bold text-slate-900 dark:text-slate-50">
                      {formatFcfa(s.netTotalFcfa)}
                    </div>
                    <div className="text-[11px] font-semibold text-sky-700 dark:text-sky-400">
                      Voir reçu · Ticket
                    </div>
                  </div>
                </motion.button>
              ))}
            </div>

            {/* Desktop table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-muted)] text-slate-500">
                    <th className="py-3 px-4 font-semibold">Réf.</th>
                    <th className="py-3 px-4 font-semibold">Date</th>
                    <th className="py-3 px-4 font-semibold">Paiement</th>
                    <th className="py-3 px-4 font-semibold text-right">Total net</th>
                    <th className="py-3 px-4 font-semibold">Statut</th>
                    <th className="py-3 px-4 font-semibold text-right">Reçu</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {mySales.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/35 transition-colors">
                      <td className="py-3 px-4 font-mono-num font-bold text-slate-900 dark:text-slate-100">
                        {s.reference}
                      </td>
                      <td className="py-3 px-4 text-slate-500 whitespace-nowrap">
                        {formatDateTime(s.createdAt)}
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-400">
                        {s.paymentMethod === 'CASH' ? 'Espèces' : 'Mobile Money'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-num font-bold">
                        {formatFcfa(s.netTotalFcfa)}
                      </td>
                      <td className="py-3 px-4">
                        <StatusText tone={s.status === 'COMPLETED' ? 'success' : 'danger'}>
                          {s.status === 'COMPLETED' ? 'Validée' : 'Remboursée'}
                        </StatusText>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          onClick={() => setReceiptSale(s)}
                          className="text-sky-700 dark:text-sky-400 font-semibold hover:underline cursor-pointer"
                        >
                          Voir reçu
                        </button>
                        <span className="text-slate-300 dark:text-slate-600 px-1.5">·</span>
                        <Link
                          href={`/tickets/${s.id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-slate-600 dark:text-slate-300 font-semibold hover:underline"
                        >
                          Ticket
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function SellerCashView() {
  const { state, currentUser, getSiteName, openCashSession, recordCashOut, closeCashSession } = useErp();
  const siteId = currentUser?.assignedSiteId ?? '';
  const openSession = state.cashSessions.find((cs) => cs.siteId === siteId && cs.status === 'OPEN');
  const myHistory = state.cashSessions.filter((cs) => cs.siteId === siteId);

  const [openingFloat, setOpeningFloat] = useState('50000');
  const [openingNote, setOpeningNote] = useState('');
  const [countedCash, setCountedCash] = useState('');
  const [closingNote, setClosingNote] = useState('');
  const [closeModalOpen, setCloseModalOpen] = useState(false);
  const [cashOutOpen, setCashOutOpen] = useState(false);
  const [cashOutAmount, setCashOutAmount] = useState('');
  const [cashOutReason, setCashOutReason] = useState('');

  const handleOpen = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await openCashSession({ siteId, openingFloatFcfa: Number(openingFloat), note: openingNote })) {
      setOpeningNote('');
    }
  };

  const handleCashOut = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!openSession) return;
    if (
      await recordCashOut({
        sessionId: openSession.id,
        amountFcfa: Number(cashOutAmount),
        reason: cashOutReason,
      })
    ) {
      setCashOutOpen(false);
      setCashOutAmount('');
      setCashOutReason('');
    }
  };

  const handleClose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!openSession) return;
    if (await closeCashSession({ sessionId: openSession.id, countedCashFcfa: Number(countedCash), closingNote })) {
      setCloseModalOpen(false);
      setCountedCash('');
      setClosingNote('');
    }
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader
        title={`Ma caisse — ${getSiteName(siteId)}`}
        description="Ouvrez votre fond de caisse, suivez les encaissements et soumettez votre clôture. Une caisse clôturée est verrouillée."
      />

      {openSession ? (
        <div className="space-y-5">
          <MotionGrid className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 sm:gap-4">
            <KpiCard
              label="Fond initial d’ouverture"
              value={formatFcfa(openSession.openingFloatFcfa)}
              icon={<Wallet className="w-4 h-4" />}
            />
            <KpiCard
              label="Espèces théoriques attendues"
              value={formatFcfa(openSession.expectedCashFcfa)}
              tone="ocean"
              icon={<Banknote className="w-4 h-4" />}
            />
            <KpiCard
              label="Total Mobile Money"
              value={formatFcfa(openSession.mobileMoneyTotalFcfa)}
              tone="teal"
              icon={<Smartphone className="w-4 h-4" />}
            />
          </MotionGrid>

          <div className="grid grid-cols-1 sm:flex sm:justify-end gap-2.5">
            <button
              onClick={() => {
                setCashOutAmount('');
                setCashOutReason('');
                setCashOutOpen(true);
              }}
              className="erp-btn-secondary w-full sm:w-auto"
            >
              <Banknote className="w-4 h-4" />
              Sortie de caisse
            </button>
            <button
              onClick={() => {
                setCountedCash(String(openSession.expectedCashFcfa));
                setCloseModalOpen(true);
              }}
              className="erp-btn-danger w-full sm:w-auto"
            >
              <Receipt className="w-4 h-4" />
              Clôturer ma caisse
            </button>
          </div>

          <div className="erp-card overflow-hidden">
            <div className="px-4 sm:px-5 py-4 border-b border-[var(--border-subtle)]">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-50">
                Mouvements de la session en cours
              </h2>
            </div>
            <div className="divide-y divide-[var(--border-subtle)]">
              {openSession.movements.map((m) => (
                <div key={m.id} className="px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {m.note}
                    </div>
                    <div className="text-slate-500 font-mono-num mt-0.5">
                      {m.reference} · {formatDateTime(m.createdAt)}
                    </div>
                  </div>
                  <span
                    className={`font-mono-num font-bold shrink-0 ${
                      m.amountFcfa < 0
                        ? 'text-rose-700 dark:text-rose-400'
                        : 'text-slate-900 dark:text-slate-50'
                    }`}
                  >
                    {m.amountFcfa < 0 ? `-${formatFcfa(Math.abs(m.amountFcfa))}` : formatFcfa(m.amountFcfa)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <MotionCard className="p-5 sm:p-6 max-w-md space-y-4">
          <form onSubmit={handleOpen} className="space-y-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-50">
              Ouvrir une nouvelle session de caisse
            </h2>
            <Field label="Fond de caisse initial (FCFA)">
              <input
                type="number"
                min="0"
                step="500"
                required
                value={openingFloat}
                onChange={(e) => setOpeningFloat(e.target.value)}
                className="erp-input font-mono-num"
              />
            </Field>
            <Field label="Observation">
              <input
                value={openingNote}
                onChange={(e) => setOpeningNote(e.target.value)}
                className="erp-input"
                placeholder="Ex : Ouverture matin"
              />
            </Field>
            <button type="submit" className="erp-btn-primary w-full">
              Ouvrir la caisse
            </button>
          </form>
        </MotionCard>
      )}

      {/* History */}
      <div className="erp-card overflow-hidden">
        <div className="px-4 sm:px-5 py-4 border-b border-[var(--border-subtle)]">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-50">
            Historique de mes sessions
          </h2>
        </div>

        {/* Mobile cards */}
        <div className="md:hidden divide-y divide-[var(--border-subtle)]">
          {myHistory.map((cs) => (
            <div key={cs.id} className="p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  {formatDateTime(cs.openedAt)}
                </span>
                <StatusText tone={cs.status === 'OPEN' ? 'success' : 'neutral'}>
                  {cs.status === 'OPEN' ? 'Ouverte' : 'Clôturée'}
                </StatusText>
              </div>
              <div className="grid grid-cols-3 gap-2 font-mono-num">
                <div>
                  <div className="text-[10px] text-slate-500 font-sans">Théorique</div>
                  <div className="font-bold">{formatFcfa(cs.expectedCashFcfa)}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500 font-sans">Compté</div>
                  <div className="font-semibold">
                    {cs.countedCashFcfa !== null ? formatFcfa(cs.countedCashFcfa) : '—'}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] text-slate-500 font-sans">Écart</div>
                  <div className="font-bold">
                    {cs.discrepancyFcfa !== null ? formatFcfa(cs.discrepancyFcfa) : '—'}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Desktop table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-muted)] text-slate-500">
                <th className="py-3 px-4 font-semibold">Ouverture</th>
                <th className="py-3 px-4 font-semibold text-right">Théorique espèces</th>
                <th className="py-3 px-4 font-semibold text-right">Compté</th>
                <th className="py-3 px-4 font-semibold text-right">Écart</th>
                <th className="py-3 px-4 font-semibold">Statut</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {myHistory.map((cs) => (
                <tr key={cs.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/35 transition-colors">
                  <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                    {formatDateTime(cs.openedAt)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono-num">
                    {formatFcfa(cs.expectedCashFcfa)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono-num">
                    {cs.countedCashFcfa !== null ? formatFcfa(cs.countedCashFcfa) : '—'}
                  </td>
                  <td className="py-3 px-4 text-right font-mono-num">
                    {cs.discrepancyFcfa !== null ? formatFcfa(cs.discrepancyFcfa) : '—'}
                  </td>
                  <td className="py-3 px-4">
                    <StatusText tone={cs.status === 'OPEN' ? 'success' : 'neutral'}>
                      {cs.status === 'OPEN' ? 'Ouverte' : 'Clôturée'}
                    </StatusText>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        open={closeModalOpen}
        onClose={() => setCloseModalOpen(false)}
        title="Clôturer la session de caisse"
        description={
          openSession ? `Espèces théoriques : ${formatFcfa(openSession.expectedCashFcfa)}` : ''
        }
      >
        <form onSubmit={handleClose} className="space-y-4">
          <Field label="Montant espèces réellement compté (FCFA)">
            <input
              type="number"
              min="0"
              required
              value={countedCash}
              onChange={(e) => setCountedCash(e.target.value)}
              className="erp-input font-mono-num"
            />
          </Field>
          <Field label="Commentaire / explication d’écart">
            <textarea
              rows={2}
              value={closingNote}
              onChange={(e) => setClosingNote(e.target.value)}
              className="erp-input"
            />
          </Field>
          <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2">
            <button type="button" onClick={() => setCloseModalOpen(false)} className="erp-btn-secondary">
              Annuler
            </button>
            <button type="submit" className="erp-btn-danger">
              Confirmer
            </button>
          </div>
        </form>
      </Modal>
      <Modal
        open={cashOutOpen}
        onClose={() => setCashOutOpen(false)}
        title="Enregistrer un décaissement"
        description={
          openSession
            ? `Sortie espèces documentée (disponible : ${formatFcfa(openSession.expectedCashFcfa)}). Notifie automatiquement le propriétaire.`
            : ''
        }
      >
        <form onSubmit={handleCashOut} className="space-y-4">
          <Field label="Montant sorti (FCFA)">
            <input
              type="number"
              min="100"
              max={openSession?.expectedCashFcfa ?? undefined}
              required
              value={cashOutAmount}
              onChange={(e) => setCashOutAmount(e.target.value)}
              className="erp-input font-mono-num"
              placeholder="Ex : 5000"
            />
          </Field>
          <Field label="Motif obligatoire">
            <textarea
              rows={2}
              required
              minLength={3}
              value={cashOutReason}
              onChange={(e) => setCashOutReason(e.target.value)}
              className="erp-input"
              placeholder="Ex : Achat de glace urgente ou remise espèces"
            />
          </Field>
          <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2">
            <button type="button" onClick={() => setCashOutOpen(false)} className="erp-btn-secondary">
              Annuler
            </button>
            <button type="submit" className="erp-btn-primary">
              Valider la sortie
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function SellerStockView() {
  const { state, currentUser, getSiteName, getActivePrice } = useErp();
  const siteId = currentUser?.assignedSiteId ?? '';

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader
        title={`Stock boutique — ${getSiteName(siteId)}`}
        description="Lecture seule. Le stock ne peut jamais être modifié manuellement par un vendeur."
      />

      {/* Mobile Elevated Product Stock Cards */}
      <MotionGrid className="md:hidden grid grid-cols-1 gap-3.5">
        {state.products.map((p) => {
          const bal = state.balances.find((b) => b.siteId === siteId && b.productId === p.id);
          const thr = state.thresholds.find((t) => t.siteId === siteId && t.productId === p.id)?.minQty ?? 0;
          const avail = bal?.availableQty ?? 0;
          return (
            <MotionCard key={p.id} className="p-4 flex items-center gap-3.5">
              <ProductThumb
                src={p.imageUrl}
                alt={p.name}
                className="w-14 h-14 rounded-2xl shadow-sm"
              />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-start justify-between gap-2">
                  <span className="font-bold text-sm text-slate-900 dark:text-slate-50 truncate">
                    {p.name}
                  </span>
                  {avail === 0 ? (
                    <StatusText tone="danger">Rupture</StatusText>
                  ) : avail <= thr ? (
                    <StatusText tone="warning">Stock bas</StatusText>
                  ) : (
                    <StatusText tone="success">OK</StatusText>
                  )}
                </div>
                <div className="flex items-center justify-between text-xs font-mono-num">
                  <span className="font-bold text-sky-700 dark:text-sky-300">
                    {formatQty(avail, p.stockUnit)}
                  </span>
                  <span className="text-slate-500">
                    {formatPricePerUnit(getActivePrice(p.id), p.stockUnit)}
                  </span>
                </div>
                {(bal?.inTransitQty ?? 0) > 0 && (
                  <div className="text-[11px] text-amber-700 dark:text-amber-300 font-mono-num">
                    En transit : {formatQty(bal?.inTransitQty ?? 0, p.stockUnit)}
                  </div>
                )}
              </div>
            </MotionCard>
          );
        })}
      </MotionGrid>

      {/* Desktop Table */}
      <div className="hidden md:block erp-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-muted)] text-slate-500">
                <th className="py-3 px-4 font-semibold">Produit</th>
                <th className="py-3 px-4 font-semibold text-right">Tarif applicable</th>
                <th className="py-3 px-4 font-semibold text-right">Disponible</th>
                <th className="py-3 px-4 font-semibold text-right">En transit</th>
                <th className="py-3 px-4 font-semibold">État</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {state.products.map((p) => {
                const bal = state.balances.find((b) => b.siteId === siteId && b.productId === p.id);
                const thr = state.thresholds.find((t) => t.siteId === siteId && t.productId === p.id)?.minQty ?? 0;
                const avail = bal?.availableQty ?? 0;
                return (
                  <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/35 transition-colors">
                    <td className="py-3 px-4 font-semibold text-slate-900 dark:text-slate-100">
                      <div className="flex items-center gap-2.5">
                        <ProductThumb src={p.imageUrl} alt={p.name} className="w-9 h-9 rounded-xl shadow-xs" />
                        <span>{p.name}</span>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num">
                      {formatPricePerUnit(getActivePrice(p.id), p.stockUnit)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num font-bold">
                      {formatQty(avail, p.stockUnit)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num text-slate-500">
                      {formatQty(bal?.inTransitQty ?? 0, p.stockUnit)}
                    </td>
                    <td className="py-3 px-4">
                      {avail === 0 ? (
                        <StatusText tone="danger">Rupture</StatusText>
                      ) : avail <= thr ? (
                        <StatusText tone="warning">Stock bas</StatusText>
                      ) : (
                        <StatusText tone="success">Disponible</StatusText>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function SellerTransfersView() {
  const { state, currentUser, getProductName, receiveTransfer } = useErp();
  const siteId = currentUser?.assignedSiteId ?? '';
  const transfers = state.transfers.filter((t) => t.destinationSiteId === siteId);

  const [selected, setSelected] = useState<StockTransfer | null>(null);
  const [receivedDisplay, setReceivedDisplay] = useState('');
  const [note, setNote] = useState('');

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    const raw = Number(receivedDisplay.replace(',', '.'));
    const stored = selected.unit === 'KG' ? Math.round(raw * 1000) : Math.round(raw);
    if (await receiveTransfer({ transferId: selected.id, receivedQty: stored, note })) {
      setSelected(null);
      setNote('');
    }
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader
        title="Réceptions de livraisons"
        description="Confirmez uniquement la quantité réellement reçue physiquement. Toute quantité supérieure à celle approuvée est bloquée."
      />

      {transfers.length === 0 ? (
        <EmptyState
          title="Aucune livraison enregistrée"
          description="Les expéditions de l’entrepôt central destinées à votre boutique apparaîtront ici."
        />
      ) : (
        <>
          {/* Mobile Elevated Cards */}
          <MotionGrid className="md:hidden space-y-3.5">
            {transfers.map((tr) => (
              <MotionCard key={tr.id} className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-mono-num text-[11px] font-semibold text-slate-500">
                      {tr.reference}
                    </div>
                    <div className="text-sm font-bold text-slate-900 dark:text-slate-50">
                      {getProductName(tr.productId)}
                    </div>
                  </div>
                  <StatusText
                    tone={
                      tr.status === 'DISPATCHED'
                        ? 'warning'
                        : tr.status === 'DISCREPANCY'
                          ? 'danger'
                          : 'success'
                    }
                  >
                    {formatTransferStatus(tr.status)}
                  </StatusText>
                </div>
                <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[var(--border-subtle)] text-xs font-mono-num">
                  <div>
                    <div className="font-sans text-[11px] text-slate-500">Expédié</div>
                    <div className="font-bold">{formatQty(tr.dispatchedQty, tr.unit)}</div>
                  </div>
                  <div className="text-right">
                    <div className="font-sans text-[11px] text-slate-500">Reçu</div>
                    <div className="font-bold">{formatQty(tr.receivedQty, tr.unit)}</div>
                  </div>
                </div>
                {tr.status === 'DISPATCHED' && (
                  <button
                    onClick={() => {
                      setSelected(tr);
                      setReceivedDisplay(
                        tr.unit === 'KG' ? String(tr.dispatchedQty / 1000) : String(tr.dispatchedQty)
                      );
                    }}
                    className="erp-btn-success w-full"
                  >
                    Confirmer réception
                  </button>
                )}
              </MotionCard>
            ))}
          </MotionGrid>

          {/* Desktop Table */}
          <div className="hidden md:block erp-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-muted)] text-slate-500">
                    <th className="py-3 px-4 font-semibold">Réf.</th>
                    <th className="py-3 px-4 font-semibold">Produit</th>
                    <th className="py-3 px-4 font-semibold text-right">Expédié</th>
                    <th className="py-3 px-4 font-semibold text-right">Reçu</th>
                    <th className="py-3 px-4 font-semibold">Statut</th>
                    <th className="py-3 px-4 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {transfers.map((tr) => (
                    <tr key={tr.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/35 transition-colors">
                      <td className="py-3 px-4 font-mono-num font-bold">{tr.reference}</td>
                      <td className="py-3 px-4 font-semibold text-slate-900 dark:text-slate-100">
                        {getProductName(tr.productId)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-num">
                        {formatQty(tr.dispatchedQty, tr.unit)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-num">
                        {formatQty(tr.receivedQty, tr.unit)}
                      </td>
                      <td className="py-3 px-4">
                        <StatusText
                          tone={
                            tr.status === 'DISPATCHED'
                              ? 'warning'
                              : tr.status === 'DISCREPANCY'
                                ? 'danger'
                                : 'success'
                          }
                        >
                          {formatTransferStatus(tr.status)}
                        </StatusText>
                      </td>
                      <td className="py-3 px-4 text-right">
                        {tr.status === 'DISPATCHED' ? (
                          <button
                            onClick={() => {
                              setSelected(tr);
                              setReceivedDisplay(
                                tr.unit === 'KG'
                                  ? String(tr.dispatchedQty / 1000)
                                  : String(tr.dispatchedQty)
                              );
                            }}
                            className="erp-btn-success !py-1.5 !px-3 !min-h-[36px] !text-xs"
                          >
                            Confirmer réception
                          </button>
                        ) : (
                          <span className="text-slate-400">Traitée</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      <Modal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title="Confirmer la réception physique"
        description={
          selected
            ? `${selected.reference} · Expédié : ${formatQty(selected.dispatchedQty, selected.unit)}`
            : ''
        }
      >
        {selected && (
          <form onSubmit={handleConfirm} className="space-y-4">
            <Field
              label={`Quantité physiquement reçue (${selected.unit === 'KG' ? 'kg' : 'pièces'})`}
              hint="Ne dépassez jamais la quantité approuvée."
            >
              <input
                type="number"
                step={selected.unit === 'KG' ? '0.1' : '1'}
                min="0"
                required
                value={receivedDisplay}
                onChange={(e) => setReceivedDisplay(e.target.value)}
                className="erp-input font-mono-num"
              />
            </Field>
            <Field label="Observations (obligatoire en cas de manquant)">
              <textarea
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className="erp-input"
              />
            </Field>
            <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2">
              <button type="button" onClick={() => setSelected(null)} className="erp-btn-secondary">
                Annuler
              </button>
              <button type="submit" className="erp-btn-success">
                Valider
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}

export function SellerSignalsView() {
  const { state, currentUser, getProductName, createSellerSignal } = useErp();
  const siteId = currentUser?.assignedSiteId ?? '';
  const [productId, setProductId] = useState(state.products[0]?.id ?? '');
  const [urgency, setUrgency] = useState<'NORMAL' | 'URGENT'>('URGENT');
  const [indicatedDisplay, setIndicatedDisplay] = useState('');
  const [note, setNote] = useState('');

  const prod = state.products.find((p) => p.id === productId);
  const mySignals = state.alerts.filter((a) => a.siteId === siteId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prod) return;
    const raw = indicatedDisplay ? Number(indicatedDisplay.replace(',', '.')) : null;
    const stored =
      raw !== null && Number.isFinite(raw)
        ? prod.stockUnit === 'KG'
          ? Math.round(raw * 1000)
          : Math.round(raw)
        : null;
    if (await createSellerSignal({ productId: prod.id, siteId, urgency, indicatedQty: stored, note })) {
      setNote('');
      setIndicatedDisplay('');
    }
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader
        title="Signaler un manque ou une rupture"
        description="Ce signalement alerte le responsable central et le propriétaire. Il ne déclenche jamais un transfert automatique."
      />

      <motion.div {...STAGGER_CONTAINER} className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <MotionCard className="p-5 lg:col-span-5">
          <form onSubmit={handleSubmit} className="space-y-4">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-50 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              Envoyer un signalement
            </h2>
            <Field label="Produit concerné">
              <select
                value={productId}
                onChange={(e) => setProductId(e.target.value)}
                className="erp-input"
              >
                {state.products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Urgence">
                <select
                  value={urgency}
                  onChange={(e) => setUrgency(e.target.value as 'NORMAL' | 'URGENT')}
                  className="erp-input"
                >
                  <option value="NORMAL">Normale</option>
                  <option value="URGENT">Urgente</option>
                </select>
              </Field>
              <Field label={`Quantité (${prod?.stockUnit === 'KG' ? 'kg' : 'pcs'})`}>
                <input
                  type="number"
                  min="1"
                  value={indicatedDisplay}
                  onChange={(e) => setIndicatedDisplay(e.target.value)}
                  className="erp-input font-mono-num"
                  placeholder="Indicatif"
                />
              </Field>
            </div>
            <Field label="Message">
              <textarea
                required
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className="erp-input"
                placeholder="Ex : Plus que 2 cartons de maquereau..."
              />
            </Field>
            <button type="submit" className="erp-btn-primary w-full">
              Transmettre le signalement
            </button>
          </form>
        </MotionCard>

        <MotionCard className="p-5 lg:col-span-7 space-y-3">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-50">
            Historique des signalements boutique
          </h2>
          <div className="divide-y divide-[var(--border-subtle)]">
            {mySignals.map((a) => (
              <div key={a.id} className="py-3 flex items-start justify-between gap-3 text-xs">
                <div>
                  <div className="font-bold text-slate-900 dark:text-slate-100">
                    {getProductName(a.productId)}
                  </div>
                  <div className="text-slate-500 mt-0.5">{a.note}</div>
                </div>
                <StatusText tone={a.status === 'ACTIVE' ? 'warning' : 'success'}>
                  {a.status === 'ACTIVE'
                    ? 'En cours'
                    : a.status === 'CONVERTED'
                      ? 'Proposition créée'
                      : 'Résolu'}
                </StatusText>
              </div>
            ))}
          </div>
        </MotionCard>
      </motion.div>
    </div>
  );
}
