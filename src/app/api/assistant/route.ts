import Anthropic from "@anthropic-ai/sdk";
import { assistantTools } from "@/lib/assistant/tools";
import { MAX_TURN_CHARS, MAX_TURNS, type ChatTurn, type StreamEvent } from "@/lib/assistant/protocol";

const MODEL = "claude-opus-5-5";
// Each tool round trip is one iteration; this stops a loop that never settles.
const MAX_ITERATIONS = 8;

const SYSTEM = `You are the assistant inside Matchday, a rugby fixtures and results site.
Be brief and concrete. When a tool returns results, the user already sees them as cards, so summarise in a sentence or two rather than repeating every field.
You cannot book, pay or contact anyone yourself. When the user wants to act on a result, tell them to use the button on its card.`;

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

function errorMessage(err: unknown): string {
  if (err instanceof Anthropic.CredentialsError || err instanceof Anthropic.AuthenticationError) return "The assistant isn't configured on this server.";
  if (err instanceof Anthropic.RateLimitError) return "The assistant is busy. Try again in a moment.";
  if (err instanceof Anthropic.APIError) return "The assistant hit an error. Try again.";
  return "Something went wrong. Try again.";
}

export async function POST(request: Request) {
  const turns = parseTurns(await request.json().catch(() => null));
  if (!turns) return Response.json({ error: "Invalid conversation" }, { status: 400 });

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: StreamEvent) => {
        if (request.signal.aborted) return;
        controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      };

      try {
        const client = new Anthropic();
        const tools = assistantTools.map((t) => ({ ...t.definition, eager_input_streaming: true }));
        const messages: Anthropic.Beta.BetaMessageParam[] = turns;

        for (let i = 0; i < MAX_ITERATIONS; i++) {
          const response = client.beta.messages.stream(
            {
              model: MODEL,
              max_tokens: 64_000,
              output_config: { effort: "medium" },
              betas: ["server-side-fallback-2026-07-01"],
              fallbacks: "default",
              cache_control: { type: "ephemeral" },
              system: SYSTEM,
              ...(tools.length > 0 && { tools }),
              messages,
            },
            { signal: request.signal },
          );
          response.on("text", (delta) => send({ type: "text", delta }));

          const message = await response.finalMessage();

          if (message.stop_reason === "refusal") {
            send({ type: "error", message: "I can't help with that request." });
            break;
          }
          if (message.stop_reason === "pause_turn") {
            messages.push({ role: "assistant", content: message.content });
            continue;
          }

          const toolUses = message.content.filter((b) => b.type === "tool_use");
          if (toolUses.length === 0) break;
          if (message.stop_reason === "max_tokens") {
            send({ type: "error", message: "The response was cut off. Try a narrower request." });
            break;
          }

          messages.push({ role: "assistant", content: message.content });

          const results = await Promise.all(
            toolUses.map(async (use): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
              const tool = assistantTools.find((t) => t.definition.name === use.name);
              if (!tool) {
                return { type: "tool_result", tool_use_id: use.id, is_error: true, content: "Unknown tool" };
              }
              send({ type: "status", id: use.id, label: tool.label, state: "running" });
              try {
                const output = await tool.run(use.input);
                send({ type: "status", id: use.id, label: tool.label, state: "done" });
                for (const card of output.cards ?? []) send({ type: "card", card });
                return { type: "tool_result", tool_use_id: use.id, content: output.result };
              } catch (err) {
                send({ type: "status", id: use.id, label: tool.label, state: "error" });
                const content = err instanceof Error ? err.message : "Tool failed";
                return { type: "tool_result", tool_use_id: use.id, is_error: true, content };
              }
            }),
          );
          messages.push({ role: "user", content: results });
        }

        send({ type: "done" });
      } catch (err) {
        if (!request.signal.aborted) {
          console.error("assistant request failed", err);
          send({ type: "error", message: errorMessage(err) });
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
