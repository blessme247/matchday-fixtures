"use client";

import type { ComponentType, ReactNode } from "react";
import type { AssistantCard } from "@/lib/assistant/protocol";

export type CardProps = {
  data: unknown;
  /** Sends a message on the user's behalf, e.g. approving a card. */
  send: (text: string) => void;
  /** True while a response is streaming; disable actions then. */
  busy: boolean;
};

/** Card renderers by AssistantCard.kind. Validate `data` inside each one. */
export const cardRenderers: Record<string, ComponentType<CardProps>> = {};

export function AssistantCardView({ card, send, busy }: { card: AssistantCard } & Omit<CardProps, "data">) {
  const Renderer = cardRenderers[card.kind];
  if (!Renderer) return null;
  return <Renderer data={card.data} send={send} busy={busy} />;
}

/** Shared frame so every card kind reads as one family. */
export function CardFrame({
  title,
  meta,
  children,
  actions,
}: {
  title: ReactNode;
  meta?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <article className="rounded-xl border border-rule bg-background p-4">
      <h3 className="font-display text-lg font-semibold leading-tight">{title}</h3>
      {meta && <p className="mt-1 text-xs text-ink-3">{meta}</p>}
      {children && <div className="mt-3 text-sm text-ink-2">{children}</div>}
      {actions && <div className="mt-4 flex flex-wrap gap-2">{actions}</div>}
    </article>
  );
}
