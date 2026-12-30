'use client';

import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/cn';

/** Composant shadcn/ui (Button) adossé aux tokens du design system. */
const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl text-sm font-semibold transition-[transform,box-shadow,background-color,border-color] duration-150 disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ocean-primary)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-canvas)] cursor-pointer',
  {
    variants: {
      variant: {
        default:
          'bg-[var(--ocean-primary)] text-white shadow-[var(--shadow-button-primary)] hover:brightness-105 hover:-translate-y-px active:translate-y-0 active:scale-[0.985]',
        secondary:
          'border-[1.5px] border-[var(--border-card)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-button)] hover:border-[var(--border-card-strong)]',
        outline:
          'border-[1.5px] border-[var(--border-card)] bg-transparent text-[var(--text-primary)] hover:bg-[var(--bg-surface-muted)]',
        ghost: 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-muted)]',
        destructive: 'bg-rose-600 text-white shadow-[var(--shadow-button-danger)] hover:brightness-105',
      },
      size: {
        default: 'h-10 px-4',
        sm: 'h-9 px-3 text-xs',
        lg: 'h-12 px-6 text-base',
        icon: 'h-10 w-10',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  }
);

export type ButtonProps = React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & { asChild?: boolean };

export function Button({ className, variant, size, asChild = false, ...props }: ButtonProps) {
  const Component = asChild ? Slot : 'button';
  return <Component className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}

export { buttonVariants };
