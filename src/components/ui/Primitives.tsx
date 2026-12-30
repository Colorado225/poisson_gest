import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { X, AlertCircle, CheckCircle2, Info, Fish } from 'lucide-react';
import {
  BOTTOM_SHEET_PANEL,
  CARD_HOVER_PROPS,
  EASE_PREMIUM,
  LIST_CARD_MOTION,
  MODAL_OVERLAY,
  MODAL_PANEL,
  SPRING_SNAPPY,
  STAGGER_CONTAINER,
  STAGGER_ITEM,
} from '../../lib/erp/format';
import type { ToastMessage } from '../../lib/erp/store';

function useIsMobileViewport(): boolean {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)');
    const onChange = () => setIsMobile(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return isMobile;
}

export function MotionGrid({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <motion.div {...STAGGER_CONTAINER} className={className}>
      {children}
    </motion.div>
  );
}

export function MotionCard({
  children,
  className = '',
  interactive = false,
  onClick,
}: {
  children: React.ReactNode;
  className?: string;
  interactive?: boolean;
  onClick?: () => void;
}) {
  return (
    <motion.div
      {...STAGGER_ITEM}
      {...(interactive ? LIST_CARD_MOTION : undefined)}
      onClick={onClick}
      className={`${interactive ? 'erp-card-interactive' : 'erp-card'} ${className}`}
    >
      {children}
    </motion.div>
  );
}

export function KpiCard({
  label,
  value,
  sublabel,
  icon,
  tone = 'default',
  onClick,
}: {
  label: string;
  value: string;
  sublabel?: string;
  icon?: React.ReactNode;
  tone?: 'default' | 'ocean' | 'teal' | 'amber' | 'red';
  onClick?: () => void;
}) {
  const toneClasses = {
    default: 'text-slate-900 dark:text-slate-50',
    ocean: 'text-sky-700 dark:text-sky-300',
    teal: 'text-teal-700 dark:text-teal-300',
    amber: 'text-amber-700 dark:text-amber-300',
    red: 'text-rose-700 dark:text-rose-400',
  }[tone];

  const iconBg = {
    default:
      'bg-slate-100 text-slate-700 border-slate-300/60 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-600/50',
    ocean:
      'bg-sky-100/90 text-sky-700 border-sky-300/70 dark:bg-sky-950/80 dark:text-sky-300 dark:border-sky-600/40',
    teal:
      'bg-teal-100/90 text-teal-700 border-teal-300/70 dark:bg-teal-950/80 dark:text-teal-300 dark:border-teal-600/40',
    amber:
      'bg-amber-100/90 text-amber-700 border-amber-300/70 dark:bg-amber-950/80 dark:text-amber-300 dark:border-amber-600/40',
    red:
      'bg-rose-100/90 text-rose-700 border-rose-300/70 dark:bg-rose-950/80 dark:text-rose-300 dark:border-rose-600/40',
  }[tone];

  return (
    <motion.div
      {...STAGGER_ITEM}
      {...CARD_HOVER_PROPS}
      onClick={onClick}
      className={`erp-card p-4 sm:p-5 flex flex-col justify-between gap-2.5 sm:gap-3 ${
        onClick ? 'cursor-pointer' : ''
      }`}
    >
      <div className="flex items-start justify-between gap-2.5">
        <span className="text-[11px] sm:text-xs font-semibold text-slate-600 dark:text-slate-300 leading-snug">
          {label}
        </span>
        {icon && (
          <div
            className={`w-9 h-9 sm:w-10 sm:h-10 rounded-xl border shadow-sm flex items-center justify-center shrink-0 ${iconBg}`}
          >
            {icon}
          </div>
        )}
      </div>
      <div>
        <div
          className={`font-mono-num text-xl sm:text-2xl font-bold tracking-tight ${toneClasses}`}
        >
          {value}
        </div>
        {sublabel && (
          <p className="mt-1 text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 leading-snug">
            {sublabel}
          </p>
        )}
      </div>
    </motion.div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, ease: EASE_PREMIUM }}
      className="flex flex-col sm:flex-row sm:items-end justify-between gap-3.5 sm:gap-4 mb-5 sm:mb-6"
    >
      <div className="min-w-0">
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
          {title}
        </h1>
        {description && (
          <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-2xl leading-relaxed">
            {description}
          </p>
        )}
      </div>
      {actions && (
        <div className="flex items-center gap-2 sm:gap-2.5 flex-wrap shrink-0">
          {actions}
        </div>
      )}
    </motion.div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  description,
  maxWidth = 'max-w-lg',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  maxWidth?: string;
  children: React.ReactNode;
}) {
  const isMobile = useIsMobileViewport();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4">
          <motion.div
            {...MODAL_OVERLAY}
            onClick={onClose}
            className="fixed inset-0 bg-slate-950/65 backdrop-blur-sm"
          />
          <motion.div
            {...(isMobile ? BOTTOM_SHEET_PANEL : MODAL_PANEL)}
            role="dialog"
            aria-modal="true"
            className={`relative z-10 w-full ${maxWidth} max-h-[90dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl border-t-2 sm:border-[1.5px] border-slate-300/70 dark:border-sky-400/25 bg-[var(--bg-surface)] px-5 pt-3 pb-6 sm:p-6 pb-safe`}
            style={{ boxShadow: 'var(--shadow-modal)' }}
          >
            {/* Mobile bottom-sheet grab handle */}
            <div className="sm:hidden flex justify-center mb-3">
              <span className="w-11 h-1.5 rounded-full bg-slate-300 dark:bg-slate-600" />
            </div>

            <div className="flex items-start justify-between gap-3 mb-4 sm:mb-5">
              <div className="min-w-0">
                <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-50">
                  {title}
                </h2>
                {description && (
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {description}
                  </p>
                )}
              </div>
              <motion.button
                whileHover={{ scale: 1.08 }}
                whileTap={{ scale: 0.92 }}
                onClick={onClose}
                aria-label="Fermer"
                className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center border border-[var(--border-card)] bg-[var(--bg-surface-muted)] text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </motion.button>
            </div>
            {children}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
        {label}
      </span>
      {children}
      {hint && (
        <span className="block text-[11px] text-slate-500 dark:text-slate-400">
          {hint}
        </span>
      )}
    </label>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.25, ease: EASE_PREMIUM }}
      className="erp-card-flat p-8 sm:p-10 text-center flex flex-col items-center justify-center gap-3"
    >
      <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-[var(--border-card)] shadow-sm flex items-center justify-center text-slate-400">
        <Fish className="w-5 h-5" />
      </div>
      <div className="space-y-1">
        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">{title}</h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm">{description}</p>
      </div>
      {action && <div className="mt-2">{action}</div>}
    </motion.div>
  );
}

export function StatusText({
  tone,
  children,
}: {
  tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral';
  children: React.ReactNode;
}) {
  const cls = {
    success: 'text-teal-700 dark:text-teal-300',
    warning: 'text-amber-700 dark:text-amber-300',
    danger: 'text-rose-700 dark:text-rose-400',
    info: 'text-sky-700 dark:text-sky-300',
    neutral: 'text-slate-600 dark:text-slate-400',
  }[tone];
  return <span className={`font-semibold text-xs whitespace-nowrap ${cls}`}>{children}</span>;
}

export function ProductThumb({
  src,
  alt,
  className = 'w-12 h-12 rounded-xl',
}: {
  src?: string;
  alt: string;
  className?: string;
}) {
  if (!src) {
    return (
      <div
        className={`${className} bg-gradient-to-br from-sky-900/15 to-teal-700/20 dark:from-sky-900/40 dark:to-teal-900/40 flex items-center justify-center text-sky-700 dark:text-sky-300 shrink-0`}
      >
        <Fish className="w-5 h-5" />
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      className={`${className} object-cover shrink-0 bg-slate-100 dark:bg-slate-800`}
    />
  );
}

export function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}) {
  return (
    <div className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] lg:bottom-5 left-4 right-4 sm:left-auto sm:right-5 z-[70] flex flex-col gap-2.5 sm:w-full sm:max-w-sm pointer-events-none">
      <AnimatePresence>
        {toasts.map((t) => {
          const Icon = t.type === 'success' ? CheckCircle2 : t.type === 'error' ? AlertCircle : Info;
          const colors =
            t.type === 'success'
              ? 'border-teal-500/45 bg-[var(--bg-surface)] text-teal-700 dark:text-teal-300'
              : t.type === 'error'
                ? 'border-rose-500/45 bg-[var(--bg-surface)] text-rose-700 dark:text-rose-300'
                : 'border-sky-500/45 bg-[var(--bg-surface)] text-sky-700 dark:text-sky-300';
          return (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: 24, scale: 0.92 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.92 }}
              transition={SPRING_SNAPPY}
              style={{ boxShadow: 'var(--shadow-modal)' }}
              className={`pointer-events-auto flex items-start gap-3 p-3.5 rounded-2xl border-[1.5px] text-sm ${colors}`}
            >
              <Icon className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="flex-1 text-slate-900 dark:text-slate-100 text-xs font-semibold leading-relaxed">
                {t.message}
              </span>
              <button
                onClick={() => onDismiss(t.id)}
                className="min-w-[28px] min-h-[28px] -mr-1 -mt-1 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                aria-label="Fermer la notification"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
