import React from 'react';
import { motion } from 'motion/react';
import { Fish, Search } from 'lucide-react';
import { EASE_PREMIUM } from '../../lib/erp/format';
import { cn } from '../../lib/cn';

/**
 * Primitives de l'espace boutique (refonte « lagune & sable »).
 * Ces composants sont propres au vendeur : ils n'impactent ni l'espace
 * propriétaire ni l'entrepôt, qui conservent le design system `erp-*`.
 */

export function ShopScope({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('shop-scope space-y-5 sm:space-y-6', className)}>{children}</div>;
}

export function ShopHeader({
  eyebrow,
  title,
  description,
  actions,
  icon,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
  icon?: React.ReactNode;
}) {
  return (
    <motion.header
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: EASE_PREMIUM }}
      className="flex flex-col gap-3.5 sm:flex-row sm:items-end sm:justify-between"
    >
      <div className="flex min-w-0 items-start gap-3">
        {icon && (
          <div className="mt-0.5 hidden h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-teal-500 to-teal-700 text-white shadow-lg shadow-teal-700/30 sm:flex">
            {icon}
          </div>
        )}
        <div className="min-w-0">
          {eyebrow && (
            <p className="text-[11px] font-bold tracking-[0.14em] text-teal-700 uppercase dark:text-teal-300">
              {eyebrow}
            </p>
          )}
          <h1 className="font-display text-[22px] leading-tight font-extrabold tracking-tight text-[var(--shop-ink)] sm:text-[26px]">
            {title}
          </h1>
          {description && (
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[var(--shop-muted)] sm:text-sm">
              {description}
            </p>
          )}
        </div>
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2.5">{actions}</div>}
    </motion.header>
  );
}

export function ShopCard({
  children,
  className,
  lift = false,
}: {
  children: React.ReactNode;
  className?: string;
  lift?: boolean;
}) {
  return <section className={cn('shop-card', lift && 'shop-card-lift', className)}>{children}</section>;
}

export function ShopCardHeader({
  title,
  subtitle,
  icon,
  action,
}: {
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-[var(--shop-line)] px-4 py-3.5 sm:px-5">
      <div className="flex min-w-0 items-center gap-2.5">
        {icon && (
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-teal-700/10 text-teal-700 dark:text-teal-300">
            {icon}
          </span>
        )}
        <div className="min-w-0">
          <h2 className="truncate text-sm font-bold text-[var(--shop-ink)]">{title}</h2>
          {subtitle && <p className="truncate text-[11px] text-[var(--shop-muted)]">{subtitle}</p>}
        </div>
      </div>
      {action}
    </div>
  );
}

export type ShopPillTone = 'lagoon' | 'gold' | 'coral' | 'neutral' | 'violet';

const pillTones: Record<ShopPillTone, string> = {
  lagoon:
    'bg-teal-100 text-teal-800 border-teal-600/25 dark:bg-teal-950/70 dark:text-teal-200 dark:border-teal-400/25',
  gold:
    'bg-amber-100 text-amber-800 border-amber-600/25 dark:bg-amber-950/70 dark:text-amber-200 dark:border-amber-400/25',
  coral:
    'bg-rose-100 text-rose-800 border-rose-600/25 dark:bg-rose-950/70 dark:text-rose-200 dark:border-rose-400/25',
  neutral:
    'bg-stone-100 text-stone-600 border-stone-500/20 dark:bg-stone-800/80 dark:text-stone-300 dark:border-stone-400/20',
  violet:
    'bg-orange-100 text-orange-800 border-orange-600/25 dark:bg-orange-950/70 dark:text-orange-200 dark:border-orange-400/25',
};

export function ShopPill({
  tone = 'neutral',
  icon,
  children,
  className,
}: {
  tone?: ShopPillTone;
  icon?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] leading-none font-bold whitespace-nowrap',
        pillTones[tone],
        className
      )}
    >
      {icon}
      {children}
    </span>
  );
}

export function ShopStat({
  label,
  value,
  hint,
  icon,
  accent = 'lagoon',
}: {
  label: string;
  value: string;
  hint?: string;
  icon?: React.ReactNode;
  accent?: ShopPillTone;
}) {
  const iconCls: Record<ShopPillTone, string> = {
    lagoon: 'bg-teal-600 text-white shadow-teal-600/30',
    gold: 'bg-amber-500 text-white shadow-amber-500/30',
    coral: 'bg-rose-500 text-white shadow-rose-500/30',
    neutral: 'bg-stone-500 text-white shadow-stone-500/30',
    violet: 'bg-orange-500 text-white shadow-orange-500/30',
  };
  return (
    <ShopCard lift className="flex flex-col gap-2 p-4 sm:p-5">
      <div className="flex items-start justify-between gap-2">
        <span className="text-[11px] leading-snug font-bold tracking-wide text-[var(--shop-muted)] uppercase">
          {label}
        </span>
        {icon && (
          <span
            className={cn(
              'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl shadow-md',
              iconCls[accent]
            )}
          >
            {icon}
          </span>
        )}
      </div>
      <div className="font-mono-num text-xl font-extrabold tracking-tight text-[var(--shop-ink)] sm:text-2xl">
        {value}
      </div>
      {hint && <p className="text-[11px] leading-snug text-[var(--shop-muted)]">{hint}</p>}
    </ShopCard>
  );
}

export function ShopField({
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
      <span className="text-xs font-bold text-[var(--shop-ink)]">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-[var(--shop-muted)]">{hint}</span>}
    </label>
  );
}

export function ShopSearch({
  value,
  onChange,
  placeholder,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  className?: string;
}) {
  return (
    <div className={cn('relative', className)}>
      <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--shop-muted)]" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="shop-input pr-3.5 pl-10"
      />
    </div>
  );
}

export function ShopEmpty({
  title,
  description,
  icon,
  action,
}: {
  title: string;
  description: string;
  icon?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <ShopCard className="flex flex-col items-center justify-center gap-3 px-6 py-10 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-3xl bg-gradient-to-br from-teal-500/15 to-amber-500/20 text-teal-700 dark:text-teal-300">
        {icon ?? <Fish className="h-6 w-6" />}
      </div>
      <div className="space-y-1">
        <h3 className="text-sm font-bold text-[var(--shop-ink)]">{title}</h3>
        <p className="mx-auto max-w-sm text-xs leading-relaxed text-[var(--shop-muted)]">{description}</p>
      </div>
      {action}
    </ShopCard>
  );
}

/** Pastille de filtre (catégorie, statut, unité…) réutilisée dans toute la boutique. */
export function ShopFilterChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button type="button" data-active={active} onClick={onClick} className="shop-chip shrink-0" aria-pressed={active}>
      {children}
    </button>
  );
}

export function ShopNotice({
  tone = 'gold',
  icon,
  children,
}: {
  tone?: 'gold' | 'lagoon' | 'coral';
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  const cls = {
    gold: 'border-amber-500/40 bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200',
    lagoon: 'border-teal-600/30 bg-teal-50 text-teal-900 dark:bg-teal-950/40 dark:text-teal-200',
    coral: 'border-rose-500/35 bg-rose-50 text-rose-900 dark:bg-rose-950/40 dark:text-rose-200',
  }[tone];
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: EASE_PREMIUM }}
      className={cn('flex items-start gap-2.5 rounded-2xl border p-3.5 text-xs leading-relaxed font-semibold', cls)}
    >
      {icon}
      <span>{children}</span>
    </motion.div>
  );
}
