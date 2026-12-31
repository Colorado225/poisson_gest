import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Banknote,
  History,
  Lock,
  Receipt,
  RotateCcw,
  Smartphone,
  Wallet,
} from 'lucide-react';
import { useErp } from '../../lib/erp/store';
import { formatDateTime, formatFcfa } from '../../lib/erp/format';
import { Modal } from '../../components/ui/Primitives';
import type { CashMovement, CashSession } from '../../lib/erp/types';
import {
  ShopCard,
  ShopCardHeader,
  ShopField,
  ShopHeader,
  ShopNotice,
  ShopPill,
  ShopScope,
  ShopStat,
} from './boutique-ui';

const FLOAT_PRESETS = [10_000, 25_000, 50_000, 100_000];

function movementIcon(movement: CashMovement) {
  switch (movement.type) {
    case 'OPENING_FLOAT':
      return <Wallet className="h-4 w-4" />;
    case 'MOBILE_MONEY_SALE':
      return <Smartphone className="h-4 w-4" />;
    case 'CASH_SALE':
      return <Banknote className="h-4 w-4" />;
    case 'CASH_OUT':
      return <ArrowUpRight className="h-4 w-4" />;
    case 'REFUND_OUT':
      return <RotateCcw className="h-4 w-4" />;
    default:
      return <Receipt className="h-4 w-4" />;
  }
}

function discrepancyLabel(value: number | null): string {
  if (value === null) return '—';
  if (value === 0) return formatFcfa(0);
  return `${value > 0 ? '+' : '−'}${formatFcfa(Math.abs(value))}`;
}

function SessionAmounts({ session }: { session: CashSession }) {
  const items = [
    { label: 'Théorique', value: formatFcfa(session.expectedCashFcfa) },
    {
      label: 'Compté',
      value: session.countedCashFcfa !== null ? formatFcfa(session.countedCashFcfa) : '—',
    },
    {
      label: 'Écart',
      value: discrepancyLabel(session.discrepancyFcfa),
      tone:
        session.discrepancyFcfa === null || session.discrepancyFcfa === 0
          ? 'text-[var(--shop-ink)]'
          : session.discrepancyFcfa > 0
            ? 'text-teal-700 dark:text-teal-300'
            : 'text-rose-600 dark:text-rose-400',
    },
  ];
  return (
    <div className="grid grid-cols-3 gap-2">
      {items.map((item) => (
        <div key={item.label} className="rounded-xl bg-[var(--shop-surface-2)] px-2.5 py-2">
          <div className="text-[10px] font-bold tracking-wide text-[var(--shop-muted)] uppercase">{item.label}</div>
          <div className={`font-mono-num mt-0.5 truncate text-[13px] font-extrabold ${item.tone ?? 'text-[var(--shop-ink)]'}`}>
            {item.value}
          </div>
        </div>
      ))}
    </div>
  );
}

export function SellerCashView() {
  const { state, currentUser, getSiteName, openCashSession, recordCashOut, closeCashSession } = useErp();
  const siteId = currentUser?.assignedSiteId ?? '';
  const openSession = state.cashSessions.find((cs) => cs.siteId === siteId && cs.status === 'OPEN');
  const myHistory = useMemo(
    () => state.cashSessions.filter((cs) => cs.siteId === siteId),
    [state.cashSessions, siteId]
  );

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

  const countedValue = Number(countedCash);
  const liveDiscrepancy =
    openSession && Number.isFinite(countedValue) && countedCash !== ''
      ? countedValue - openSession.expectedCashFcfa
      : null;

  const cashOutValue = Number(cashOutAmount);
  const cashOutValid =
    Number.isFinite(cashOutValue) &&
    cashOutValue >= 100 &&
    (!openSession || cashOutValue <= openSession.expectedCashFcfa);

  return (
    <ShopScope>
      <ShopHeader
        eyebrow="Boutique · Caisse"
        title={`Ma caisse — ${getSiteName(siteId)}`}
        description="Ouvrez votre fond de caisse, suivez les encaissements et soumettez votre clôture. Une caisse clôturée est verrouillée."
        icon={<Wallet className="h-5 w-5" />}
      />

      {openSession ? (
        <>
          {/* Héros de session */}
          <motion.section
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-teal-800 via-teal-700 to-emerald-600 p-4 text-white shadow-xl shadow-teal-900/25 sm:p-5"
          >
            <div className="pointer-events-none absolute -top-10 -right-6 h-36 w-36 rounded-full bg-white/10 blur-2xl" />
            <div className="relative flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="flex items-center gap-2 text-[11px] font-bold tracking-[0.14em] text-teal-100 uppercase">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-300" />
                  Session en cours
                </p>
                <p className="mt-1 font-display text-lg font-extrabold">
                  Ouverte le {formatDateTime(openSession.openedAt)}
                </p>
                <p className="text-xs text-teal-100">
                  {getSiteName(siteId)}
                  {openSession.openingNote ? ` · ${openSession.openingNote}` : ''}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCashOutAmount('');
                    setCashOutReason('');
                    setCashOutOpen(true);
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-white/15 px-3.5 text-xs font-extrabold text-white ring-1 ring-white/35 backdrop-blur transition-transform hover:-translate-y-0.5"
                >
                  <ArrowUpRight className="h-4 w-4" />
                  Sortie de caisse
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCountedCash(String(openSession.expectedCashFcfa));
                    setCloseModalOpen(true);
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 text-xs font-extrabold text-white shadow-lg shadow-rose-950/30 transition-transform hover:-translate-y-0.5"
                >
                  <Lock className="h-4 w-4" />
                  Clôturer ma caisse
                </button>
              </div>
            </div>
          </motion.section>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3 sm:gap-4">
            <ShopStat
              label="Fond initial d’ouverture"
              value={formatFcfa(openSession.openingFloatFcfa)}
              icon={<Wallet className="h-4 w-4" />}
            />
            <ShopStat
              label="Espèces théoriques attendues"
              value={formatFcfa(openSession.expectedCashFcfa)}
              hint="Fond initial + ventes espèces − sorties"
              icon={<Banknote className="h-4 w-4" />}
            />
            <ShopStat
              label="Total Mobile Money"
              value={formatFcfa(openSession.mobileMoneyTotalFcfa)}
              hint="Encaissements mobiles de la session"
              icon={<Smartphone className="h-4 w-4" />}
              accent="gold"
            />
          </div>

          <ShopCard className="overflow-hidden">
            <ShopCardHeader
              title="Mouvements de la session en cours"
              subtitle={`${openSession.movements.length} mouvement${openSession.movements.length > 1 ? 's' : ''}`}
              icon={<History className="h-4 w-4" />}
            />
            {openSession.movements.length === 0 ? (
              <p className="p-6 text-xs text-[var(--shop-muted)]">Aucun mouvement pour le moment.</p>
            ) : (
              <ol className="relative space-y-0 px-4 py-2 sm:px-5">
                <span className="absolute top-3 bottom-3 left-[27px] w-px bg-[var(--shop-line)] sm:left-[31px]" aria-hidden />
                {openSession.movements.map((m) => (
                  <li key={m.id} className="relative flex items-center gap-3 py-3 text-xs">
                    <span
                      className={`z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border shadow-sm ${
                        m.amountFcfa < 0
                          ? 'border-rose-500/30 bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-300'
                          : 'border-teal-600/25 bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300'
                      }`}
                    >
                      {m.amountFcfa < 0 ? <ArrowDownRight className="h-3.5 w-3.5" /> : movementIcon(m)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-bold text-[var(--shop-ink)]">{m.note}</div>
                      <div className="font-mono-num mt-0.5 text-[11px] text-[var(--shop-muted)]">
                        {m.reference} · {formatDateTime(m.createdAt)}
                      </div>
                    </div>
                    <span
                      className={`font-mono-num shrink-0 font-extrabold ${
                        m.amountFcfa < 0
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-teal-700 dark:text-teal-300'
                      }`}
                    >
                      {m.amountFcfa < 0 ? `-${formatFcfa(Math.abs(m.amountFcfa))}` : `+${formatFcfa(m.amountFcfa)}`}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </ShopCard>
        </>
      ) : (
        <div className="mx-auto w-full max-w-md">
          <ShopCard className="overflow-hidden">
            <div className="bg-gradient-to-br from-teal-800 to-emerald-600 px-5 py-4 text-white">
              <h2 className="flex items-center gap-2 font-display text-base font-extrabold">
                <Wallet className="h-5 w-5" />
                Ouvrir une nouvelle session
              </h2>
              <p className="mt-0.5 text-xs text-teal-100">Aucune caisse ouverte pour {getSiteName(siteId)}.</p>
            </div>
            <form onSubmit={handleOpen} className="space-y-4 p-5">
              <ShopField label="Fond de caisse initial (FCFA)">
                <input
                  type="number"
                  min="0"
                  step="500"
                  required
                  value={openingFloat}
                  onChange={(e) => setOpeningFloat(e.target.value)}
                  className="shop-input font-mono-num text-center text-lg font-extrabold"
                />
              </ShopField>
              <div className="flex flex-wrap gap-2">
                {FLOAT_PRESETS.map((amount) => (
                  <button
                    key={amount}
                    type="button"
                    data-active={Number(openingFloat) === amount}
                    onClick={() => setOpeningFloat(String(amount))}
                    className="shop-chip font-mono-num"
                    aria-pressed={Number(openingFloat) === amount}
                  >
                    {formatFcfa(amount)}
                  </button>
                ))}
              </div>
              <ShopField label="Observation">
                <input
                  value={openingNote}
                  onChange={(e) => setOpeningNote(e.target.value)}
                  className="shop-input"
                  placeholder="Ex : Ouverture matin"
                />
              </ShopField>
              <button type="submit" className="shop-btn-primary w-full !min-h-[50px]">
                <Wallet className="h-4 w-4" />
                Ouvrir la caisse
              </button>
            </form>
          </ShopCard>
          <div className="mt-3">
            <ShopNotice tone="lagoon" icon={<Lock className="mt-0.5 h-4 w-4 shrink-0" />}>
              Vous pourrez encaisser des ventes dès l’ouverture de la session.
            </ShopNotice>
          </div>
        </div>
      )}

      {/* Historique */}
      <ShopCard className="overflow-hidden">
        <ShopCardHeader
          title="Historique de mes sessions"
          subtitle={myHistory.length ? `${myHistory.length} session${myHistory.length > 1 ? 's' : ''}` : undefined}
          icon={<History className="h-4 w-4" />}
        />
        {myHistory.length === 0 ? (
          <p className="p-6 text-xs text-[var(--shop-muted)]">Aucune session enregistrée pour le moment.</p>
        ) : (
          <ul className="divide-y divide-[var(--shop-line)]">
            {myHistory.map((cs) => (
              <li key={cs.id} className="space-y-2.5 px-4 py-4 sm:px-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono-num text-xs font-bold text-[var(--shop-ink)]">
                    {formatDateTime(cs.openedAt)}
                  </span>
                  <ShopPill tone={cs.status === 'OPEN' ? 'lagoon' : 'neutral'}>
                    {cs.status === 'OPEN' ? 'Ouverte' : 'Clôturée'}
                  </ShopPill>
                </div>
                <SessionAmounts session={cs} />
                {cs.closingNote && <p className="text-[11px] text-[var(--shop-muted)] italic">« {cs.closingNote} »</p>}
              </li>
            ))}
          </ul>
        )}
      </ShopCard>

      <Modal
        open={closeModalOpen}
        onClose={() => setCloseModalOpen(false)}
        title="Clôturer la session de caisse"
        description={
          openSession ? `Espèces théoriques : ${formatFcfa(openSession.expectedCashFcfa)}` : ''
        }
      >
        <form onSubmit={handleClose} className="space-y-4">
          {openSession && liveDiscrepancy !== null && (
            <div
              className={`rounded-2xl border px-3.5 py-3 text-xs font-bold ${
                liveDiscrepancy === 0
                  ? 'border-teal-600/30 bg-teal-50 text-teal-900 dark:bg-teal-950/40 dark:text-teal-200'
                  : 'border-rose-500/35 bg-rose-50 text-rose-900 dark:bg-rose-950/40 dark:text-rose-200'
              }`}
              aria-live="polite"
            >
              Écart provisoire : {discrepancyLabel(liveDiscrepancy)}
              {liveDiscrepancy !== 0 && ' — expliquez-le dans le commentaire ci-dessous.'}
            </div>
          )}
          <ShopField label="Montant espèces réellement compté (FCFA)">
            <input
              type="number"
              min="0"
              required
              value={countedCash}
              onChange={(e) => setCountedCash(e.target.value)}
              className="shop-input font-mono-num text-center text-lg font-extrabold"
            />
          </ShopField>
          <ShopField label="Commentaire / explication d’écart">
            <textarea
              rows={2}
              value={closingNote}
              onChange={(e) => setClosingNote(e.target.value)}
              className="shop-input"
              placeholder="Ex : Comptage effectué à deux, aucun écart."
            />
          </ShopField>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:justify-end">
            <button type="button" onClick={() => setCloseModalOpen(false)} className="shop-btn-ghost">
              Annuler
            </button>
            <button type="submit" className="shop-btn-gold">
              <Lock className="h-4 w-4" />
              Confirmer la clôture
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
          <ShopField label="Montant sorti (FCFA)">
            <input
              type="number"
              min="100"
              max={openSession?.expectedCashFcfa ?? undefined}
              required
              value={cashOutAmount}
              onChange={(e) => setCashOutAmount(e.target.value)}
              className="shop-input font-mono-num text-center text-lg font-extrabold"
              placeholder="Ex : 5000"
            />
          </ShopField>
          {cashOutAmount && !cashOutValid && openSession && (
            <p className="text-[11px] font-bold text-rose-600 dark:text-rose-400" role="alert">
              Le montant doit être compris entre 100 FCFA et {formatFcfa(openSession.expectedCashFcfa)}.
            </p>
          )}
          <ShopField label="Motif obligatoire">
            <textarea
              rows={2}
              required
              minLength={3}
              value={cashOutReason}
              onChange={(e) => setCashOutReason(e.target.value)}
              className="shop-input"
              placeholder="Ex : Achat de glace urgente ou remise espèces"
            />
          </ShopField>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:justify-end">
            <button type="button" onClick={() => setCashOutOpen(false)} className="shop-btn-ghost">
              Annuler
            </button>
            <button type="submit" disabled={!cashOutValid} className="shop-btn-primary">
              Valider la sortie
            </button>
          </div>
        </form>
      </Modal>
    </ShopScope>
  );
}
