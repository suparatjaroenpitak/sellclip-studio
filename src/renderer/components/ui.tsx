import React from 'react';
import { clsx } from 'clsx';

export const Card: React.FC<{
  children: React.ReactNode;
  className?: string;
}> = ({ children, className }) => (
  <div
    className={clsx(
      'rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface)] shadow-xs',
      className,
    )}
  >
    {children}
  </div>
);

export const Button: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'amber';
    size?: 'sm' | 'md';
  }
> = ({ variant = 'secondary', size = 'md', className, children, ...rest }) => {
  const base =
    'inline-flex items-center justify-center gap-2 rounded-xl font-medium transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
  const sizes = {
    sm: 'px-3 py-1.5 text-xs',
    md: 'px-4 py-2 text-sm',
  };
  const variants = {
    primary: 'bg-teal-600 text-white hover:bg-teal-700 shadow-xs shadow-teal-600/20',
    amber: 'bg-amber-500 text-slate-950 hover:bg-amber-400 font-semibold shadow-xs',
    secondary:
      'border border-[var(--studio-border)] bg-[var(--studio-surface)] text-[var(--studio-ink)] hover:bg-[var(--studio-surface-2)]',
    ghost: 'text-[var(--studio-muted)] hover:text-[var(--studio-ink)] hover:bg-[var(--studio-surface-2)]',
    danger: 'bg-rose-600 text-white hover:bg-rose-700',
  };
  return (
    <button className={clsx(base, sizes[size], variants[variant], className)} {...rest}>
      {children}
    </button>
  );
};

export const Badge: React.FC<{
  children: React.ReactNode;
  tone?: 'teal' | 'slate' | 'amber' | 'rose' | 'sky' | 'emerald';
  className?: string;
}> = ({ children, tone = 'slate', className }) => {
  const tones = {
    teal: 'bg-teal-500/12 text-teal-700 dark:text-teal-300 border-teal-500/25',
    emerald: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
    amber: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30',
    rose: 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/25',
    sky: 'bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/25',
    slate: 'bg-slate-500/10 text-[var(--studio-muted)] border-[var(--studio-border)]',
  };
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium',
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
};

export const PageHeader: React.FC<{
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}> = ({ title, subtitle, actions }) => (
  <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
    <div>
      <h1 className="text-2xl font-bold tracking-tight text-[var(--studio-ink)]">{title}</h1>
      {subtitle && <p className="mt-1 text-sm text-[var(--studio-muted)]">{subtitle}</p>}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </div>
);

export const FieldLabel: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[var(--studio-muted)]">
    {children}
  </label>
);

export const Input: React.FC<React.InputHTMLAttributes<HTMLInputElement>> = ({
  className,
  ...rest
}) => (
  <input
    className={clsx(
      'w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface)] px-3.5 py-2 text-sm text-[var(--studio-ink)] outline-none transition focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20',
      className,
    )}
    {...rest}
  />
);

export const Select: React.FC<React.SelectHTMLAttributes<HTMLSelectElement>> = ({
  className,
  children,
  ...rest
}) => (
  <select
    className={clsx(
      'w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface)] px-3.5 py-2 text-sm text-[var(--studio-ink)] outline-none transition focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20',
      className,
    )}
    {...rest}
  >
    {children}
  </select>
);

export const Textarea: React.FC<React.TextareaHTMLAttributes<HTMLTextAreaElement>> = ({
  className,
  ...rest
}) => (
  <textarea
    className={clsx(
      'w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface)] px-3.5 py-2 text-sm text-[var(--studio-ink)] outline-none transition focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20',
      className,
    )}
    {...rest}
  />
);

export const EmptyState: React.FC<{
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ icon, title, description, action }) => (
  <Card className="flex flex-col items-center justify-center px-6 py-14 text-center">
    <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-500/10 text-teal-600 dark:text-teal-400">
      {icon}
    </div>
    <h3 className="text-base font-semibold text-[var(--studio-ink)]">{title}</h3>
    <p className="mt-1 max-w-md text-sm text-[var(--studio-muted)]">{description}</p>
    {action && <div className="mt-5">{action}</div>}
  </Card>
);
