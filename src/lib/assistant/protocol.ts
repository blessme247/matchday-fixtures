/**
 * The wire format between POST /api/assistant and the chat panel. Shared by
 * server and client, so it must not import anything server-only.
 *
 * The response body is NDJSON: one StreamEvent per line.
 */

/**
 * Structured output rendered as a card, not prose. `kind` picks the renderer
 * in components/assistant/cards.tsx; `data` is that renderer's props.
 */
export type AssistantCard = {
  id: string;
  kind: string;
  data: unknown;
};

/** On a failed tool or an error: whether sending the same message again could succeed. */
type Retryable = { retryable?: boolean };

export type StreamEvent =
  | { type: "text"; delta: string }
  | ({ type: "status"; id: string; label: string; state: "running" | "done" | "error" } & Retryable)
  | { type: "card"; card: AssistantCard }
  | ({ type: "error"; message: string } & Retryable)
  | { type: "done" }
  | { type: "eval"; report: EvalReport };

/** Sent last, only in eval mode (ASSISTANT_EVAL=1): what the model did, for the eval runner to grade. */
export type EvalReport = {
  model: string | null;
  iterations: number;
  stopReason: string | null;
  usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens: number; cache_creation_input_tokens: number };
  toolCalls: { name: string; input: unknown; ok: boolean; code: string | null }[];
};

/** What the client sends: the conversation so far, as plain text turns. */
export type ChatTurn = { role: "user" | "assistant"; content: string };

export type MessagePart =
  | { type: "text"; text: string }
  | ({ type: "status"; id: string; label: string; state: "running" | "done" | "error" } & Retryable)
  | { type: "card"; card: AssistantCard }
  | ({ type: "error"; message: string } & Retryable);

export type UiMessage = {
  id: string;
  role: "user" | "assistant";
  parts: MessagePart[];
};

export const MAX_TURNS = 40;
export const MAX_TURN_CHARS = 8_000;

/** `data` of a card with kind "venue". */
export type VenueCardData = {
  place: {
    id: string;
    name: string;
    category: string | null;
    address: string | null;
    distanceM: number | null;
    tel: string | null;
    website: string | null;
    mapUrl: string | null;
  };
  /** What the user asked for, to prefill a quote request. */
  request: {
    headcount: number | null;
    dateFrom: string | null;
    dateTo: string | null;
  };
};

/** Body of POST /api/enquiries. */
export type EnquiryRequest = {
  idempotencyKey: string;
  venue: { id: string; name: string };
  headcount: number;
  dateFrom: string;
  dateTo: string;
  notes: string;
};

export type EnquiryResponse = { id: string; duplicate: boolean } | { error: string };
