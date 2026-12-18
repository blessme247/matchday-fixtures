import Anthropic from "@anthropic-ai/sdk";
import { runMock } from "@/lib/assistant/mock";
import { ToolError, type ToolErrorDetails } from "@/lib/assistant/errors";
import { allow, clientKey } from "@/lib/assistant/rate-limit";
import { assistantTools } from "@/lib/assistant/tools";
import { MAX_TURN_CHARS, MAX_TURNS, type ChatTurn, type StreamEvent } from "@/lib/assistant/protocol";

const MODEL = "claude-haiku-5-5";
// Each tool round trip is one iteration; this stops a loop that never settles.
const MAX_ITERATIONS = 8;
// Per visitor, and for the whole site, so a public demo can't drain the credit.
const PER_CLIENT_PER_HOUR = 20;
const SITE_PER_DAY = 300;

const SYSTEM = `You are the assistant inside Matchday, a rugby fixtures and results site. You help people plan team events: offsites, team dinners and outings to matches.

Tools:
- find_fixtures looks up upcoming matches in Matchday's own data. Use it when the user mentions a team or a match, then search near that stadium.
- search_venues finds real places near a location.

Rules:
- State only facts that came from tool results. Capacity, prices, availability and accessibility are unknown: say so, and suggest Request a quote on a card.
- If the location is missing, ask one short question. Otherwise search straight away instead of asking for every detail.
- Pass headcount and dates to search_venues when the user gave them, so quote requests are prefilled. Resolve dates like "in March" to the next such month, and don't explain how you worked a date out.
- The user sees results as cards. Summarise in a sentence or two; don't list the places or repeat their details.
- You cannot book, pay or contact venues. The user requests quotes with the card button, and in this demo requests are saved, not sent.
- Write plain text. The panel doesn't render Markdown, so don't use **, #, or - lists.
- Be brief and concrete.

Earlier turns:
- Your earlier replies are stored as text. A line like [Searching venues: failed] or [Searching venues: done] records a tool call you really made and how it ended, and a [Shown as a venue card: ...] line is a card the user saw.
- Treat earlier replies as accurate. Don't correct or apologise for them unless the user points out a mistake.`;

function parseTurns(body: unknown): ChatTurn[] | null {
  if (typeof body !== "object" || body === null || !("messages" in body)) return null;
  const { messages } = body;
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_TURNS) return null;

  const turns: ChatTurn[] = [];
  for (const m of messages) {
    if (
      typeof m !== "object" ||
      m === null ||
      (m.role !== "user" && m.role !== "assistant") ||
      typeof m.content !== "string" ||
      m.content.trim() === "" ||
      m.content.length > MAX_TURN_CHARS
    ) {
      return null;
    }
    turns.push({ role: m.role, content: m.content });
  }
  return turns.at(0)?.role === "user" && turns.at(-1)?.role === "user" ? turns : null;
}

/** Longest wait worth spending inside the request before retrying a tool. */
const MAX_INLINE_RETRY_MS = 2_000;

function inlineRetryDelay(err: unknown): number | null {
  if (!(err instanceof ToolError) || !err.details.retryable) return null;
  const wait = err.details.retryAfterMs;
  return wait !== undefined && wait <= MAX_INLINE_RETRY_MS ? wait : null;
}

/** The model can fix these by changing its input. Every other code is about the service, so a repeat call would fail too. */
function isInputError(details: ToolErrorDetails): boolean {
  return details.code === "invalid_parameter" || details.code === "invalid_request";
}

/** Tells the model whether calling the tool again could help, so it doesn't burn quota retrying. */
function noteForModel(details: ToolErrorDetails): string | null {
  if (isInputError(details)) return null;
  if (!details.retryable) {
    return "This tool is unavailable on this server, and retrying won't help. Tell the user briefly. Don't offer to use it later, and don't suggest alternatives that would need it.";
  }
  const minutes = Math.round((details.retryAfterMs ?? 0) / 60_000);
  const when = minutes > 0 ? `in about ${minutes} minute${minutes === 1 ? "" : "s"}` : "shortly";
  return `This is temporary. Don't call this tool again in this reply; tell the user to try again ${when}.`;
}

/** Rate limits, overload and dropped connections can clear; a missing key or a bad request can't. */
function isRetryable(err: unknown): boolean {
  if (err instanceof Anthropic.CredentialsError || err instanceof Anthropic.AuthenticationError) return false;
  if (err instanceof Anthropic.BadRequestError || err instanceof Anthropic.PermissionDeniedError) return false;
  return true;
}

function errorMessage(err: unknown): string {
  if (err instanceof Anthropic.CredentialsError || err instanceof Anthropic.AuthenticationError) return "The assistant isn't configured on this server.";
  if (err instanceof Anthropic.RateLimitError) return "The assistant is busy. Try again in a moment.";
  if (err instanceof Anthropic.APIError) return "The assistant hit an error. Try again.";
  return "Something went wrong. Try again.";
}

export async function POST(request: Request) {
  const turns = parseTurns(await request.json().catch(() => null));
  if (!turns) return Response.json({ error: "Invalid conversation" }, { status: 400 });

  try {
    if (!(await allow("assistant", clientKey(request), PER_CLIENT_PER_HOUR, 3600))) {
      return Response.json({ error: "You've sent a lot of messages. Try again in an hour." }, { status: 429 });
    }
    if (!(await allow("assistant", "site", SITE_PER_DAY, 86_400))) {
      return Response.json({ error: "The assistant has reached today's limit. Try again tomorrow." }, { status: 429 });
    }
  } catch (err) {
    // Without the counter there's no limit, so don't spend credit.
    console.error("assistant rate limit unavailable", err);
    return Response.json({ error: "The assistant is unavailable right now." }, { status: 503 });
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: StreamEvent) => {
        if (request.signal.aborted) return;
        controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      };

      // Tools whose service failed during this request. The model is told not to call them again; this makes sure.
      const failedTools = new Map<string, ToolError>();

      /** Runs a tool, streaming its status and cards to the panel. Retries once after a short wait. */
      const callTool = async (id: string, name: string, input: unknown) => {
        const tool = assistantTools.find((t) => t.definition.name === name);
        if (!tool) return { ok: false, result: "Unknown tool", note: null, cards: 0 };
        const failed = failedTools.get(name);
        if (failed) {
          const note = "This tool already failed in this reply, so it wasn't called again. Tell the user instead.";
          return { ok: false, result: failed.message, note, cards: 0 };
        }
        send({ type: "status", id, label: tool.label, state: "running" });
        for (let attempt = 1; ; attempt++) {
          try {
            const output = await tool.run(input);
            send({ type: "status", id, label: tool.label, state: "done" });
            for (const card of output.cards ?? []) send({ type: "card", card });
            return { ok: true, result: output.result, note: null, cards: output.cards?.length ?? 0 };
          } catch (err) {
            const delay = attempt === 1 ? inlineRetryDelay(err) : null;
            if (delay !== null && !request.signal.aborted) {
              await new Promise((resolve) => setTimeout(resolve, delay));
              if (!request.signal.aborted) continue;
            }
            if (!(err instanceof ToolError)) console.error(`assistant tool ${name} failed`, err);
            const retryable = err instanceof ToolError ? err.details.retryable : true;
            send({ type: "status", id, label: tool.label, state: "error", retryable });
            if (!(err instanceof ToolError)) {
              return { ok: false, result: "The tool failed. Try again later.", note: null, cards: 0 };
            }
            if (!isInputError(err.details)) failedTools.set(name, err);
            return { ok: false, result: err.message, note: noteForModel(err.details), cards: 0 };
          }
        }
      };

      try {
        if (process.env.ASSISTANT_MOCK === "1") {
          await runMock(turns, {
            say: (delta) => send({ type: "text", delta }),
            callTool: (name, input) => callTool(crypto.randomUUID(), name, input),
          });
          send({ type: "done" });
          return;
        }

        const client = new Anthropic();
        const tools = assistantTools.map((t) => ({ ...t.definition, eager_input_streaming: true }));
        const messages: Anthropic.Beta.BetaMessageParam[] = turns;
        const today = new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Brisbane" });

        for (let i = 0; i < MAX_ITERATIONS; i++) {
          const response = client.beta.messages.stream(
            {
              model: MODEL,
              max_tokens: 64_000,
              output_config: { effort: "medium" },
              cache_control: { type: "ephemeral" },
              system: [
                { type: "text", text: SYSTEM },
                { type: "text", text: `Today is ${today}.` },
              ],
              tools,
              messages,
            },
            { signal: request.signal },
          );
          response.on("text", (delta) => send({ type: "text", delta }));

          const message = await response.finalMessage();

          if (message.stop_reason === "refusal") {
            send({ type: "error", message: "I can't help with that request.", retryable: false });
            break;
          }
          if (message.stop_reason === "pause_turn") {
            messages.push({ role: "assistant", content: message.content });
            continue;
          }

          const toolUses = message.content.filter((b) => b.type === "tool_use");
          if (toolUses.length === 0) break;
          if (message.stop_reason === "max_tokens") {
            send({ type: "error", message: "The response was cut off. Try a narrower request.", retryable: false });
            break;
          }

          messages.push({ role: "assistant", content: message.content });

          const results = await Promise.all(
            toolUses.map(async (use): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
              const { ok, result, note } = await callTool(use.id, use.name, use.input);
              const content = note ? `${result}\n${note}` : result;
              return { type: "tool_result", tool_use_id: use.id, content, ...(!ok && { is_error: true }) };
            }),
          );
          messages.push({ role: "user", content: results });
        }

        send({ type: "done" });
      } catch (err) {
        if (!request.signal.aborted) {
          console.error("assistant request failed", err);
          send({ type: "error", message: errorMessage(err), retryable: isRetryable(err) });
        }
      } finally {
        if (!request.signal.aborted) controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
