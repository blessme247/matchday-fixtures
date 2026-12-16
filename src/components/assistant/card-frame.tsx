import type { ReactNode } from "react";

/** Shared frame so every card kind reads as one family. */
export function CardFrame({
  title,
  meta,
  children,
  actions,
  footer,
}: {
  title: ReactNode;
  meta?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <article className="rounded-xl border border-rule bg-background p-4">
      <h3 className="font-display text-lg font-semibold leading-tight">{title}</h3>
      {meta && <p className="mt-1 text-xs text-ink-3">{meta}</p>}
      {children && <div className="mt-3 text-sm text-ink-2">{children}</div>}
      {actions && <div className="mt-4 flex flex-wrap gap-2">{actions}</div>}
      {footer && <p className="mt-3 text-[0.6875rem] text-ink-3">{footer}</p>}
    </article>
  );
}
