import type Anthropic from "@anthropic-ai/sdk";
import type { AssistantCard } from "./protocol";

export type ToolOutput = {
  /** Sent back to the model as the tool_result. */
  result: string;
  /** Rendered in the panel as structured results. */
  cards?: AssistantCard[];
};

export type AssistantTool = {
  definition: Anthropic.Beta.BetaTool;
  /** Shown while the tool runs, e.g. "Searching venues". */
  label: string;
  /**
   * Receives model output, which is untrusted: validate `input` against the
   * schema before acting on it, and throw to report an error to the model.
   */
  run(input: unknown): Promise<ToolOutput>;
};

/**
 * Tools the assistant may call. Keep them read-only (search, check
 * availability): anything that spends money or books goes through a card the
 * user approves, never a tool the model runs on its own.
 */
export const assistantTools: AssistantTool[] = [];
