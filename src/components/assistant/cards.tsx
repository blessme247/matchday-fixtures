"use client";

import type { ComponentType } from "react";
import type { AssistantCard } from "@/lib/assistant/protocol";
import { VenueCard } from "./venue-card";

export type CardProps = {
  data: unknown;
  /** Sends a message on the user's behalf, e.g. approving a card. */
  send: (text: string) => void;
  /** True while a response is streaming; disable actions then. */
  busy: boolean;
};

/** Card renderers by AssistantCard.kind. Validate `data` inside each one. */
export const cardRenderers: Record<string, ComponentType<CardProps>> = {
  venue: VenueCard,
};

export function AssistantCardView({ card, send, busy }: { card: AssistantCard } & Omit<CardProps, "data">) {
  const Renderer = cardRenderers[card.kind];
  if (!Renderer) return null;
  return <Renderer data={card.data} send={send} busy={busy} />;
}
