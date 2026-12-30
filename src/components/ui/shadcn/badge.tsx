import * as React from 'react';
import { cn } from '@/lib/cn';

type Tone = 'neutral' | 'ocean' | 'success' | 'warning' | 'danger';

const tones: Record<Tone, string> = {
  neutral: 'bg-slate-100 text-slate-700 border-slate-300/60 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-600/50',
  ocean: 'bg-sky-100/90 text-sky-700 border-sky-300/70 dark:bg-sky-950/80 dark:text-sky-300 dark:border-sky-600/40',
  success: 'bg-teal-100/90 text-teal-700 border-teal-300/70 dark:bg-teal-950/80 dark:text-teal-300 dark:border-teal-600/40',
  warning: 'bg-amber-100/90 text-amber-700 border-amber-300/70 dark:bg-amber-950/80 dark:text-amber-300 dark:border-amber-600/40',
  danger: 'bg-rose-100/90 text-rose-700 border-rose-300/70 dark:bg-rose-950/80 dark:text-rose-300 dark:border-rose-600/40',
};

export function Badge({
  className,
  tone = 'neutral',
  ...props
}: React.ComponentProps<'span'> & { tone?: Tone }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide',
        tones[tone],
        className
      )}
      {...props}
    />
  );
}
