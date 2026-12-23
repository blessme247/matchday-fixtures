"use client";

import { type SyntheticEvent, useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import {
  MAX_TURN_CHARS,
  MAX_TURNS,
  type ChatTurn,
  type MessagePart,
  type StreamEvent,
  type UiMessage,
} from "@/lib/assistant/protocol";
import { AssistantCardView } from "./cards";

function applyEvent(parts: MessagePart[], event: StreamEvent): MessagePart[] {
  switch (event.type) {
    case "text": {
      const last = parts.at(-1);
      if (last?.type === "text") return [...parts.slice(0, -1), { type: "text", text: last.text + event.delta }];
      return [...parts, { type: "text", text: event.delta }];
    }
    case "status": {
      const { type, id, label, state, retryable } = event;
      const i = parts.findIndex((p) => p.type === "status" && p.id === id);
      const part: MessagePart = { type, id, label, state, retryable };
      return i === -1 ? [...parts, part] : parts.with(i, part);
    }
    case "card":
      return [...parts, { type: "card", card: event.card }];
    case "error":
      return [...parts, { type: "error", message: event.message, retryable: event.retryable }];
    case "done":
    case "eval":
      return parts;
  }
}

/**
 * Cards and finished tool calls go back as text so later turns can refer to what the user saw, and
 * know which tools already ran.
 */
function toTurns(messages: UiMessage[]): ChatTurn[] {
  const turns: ChatTurn[] = [];
  for (const m of messages) {
    const content = m.parts
      .map((p) =>
        p.type === "text"
          ? p.text
          : p.type === "card"
            ? `[Shown as a ${p.card.kind} card: ${JSON.stringify(p.card.data)}]`
            : p.type === "status" && p.state !== "running"
              ? `[${p.label}: ${p.state === "error" ? "failed" : "done"}]`
              : "",
      )
      .filter(Boolean)
      .join("\n")
      .slice(0, MAX_TURN_CHARS);
    if (content.trim()) turns.push({ role: m.role, content });
  }
  const recent = turns.slice(-MAX_TURNS);
  return recent[0]?.role === "assistant" ? recent.slice(1) : recent;
}

function plainText(message: UiMessage | undefined) {
  return message?.parts
    .map((p) => (p.type === "text" ? p.text : p.type === "error" ? p.message : ""))
    .join(" ")
    .trim();
}

const CODE_URL = "https://github.com/blessme247/matchday-fixtures/tree/master/src/lib/assistant";

/** `demo`: the server answers with scripted replies (ASSISTANT_MOCK=1), not Claude. */
export function Assistant({ demo = false }: { demo?: boolean }) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  const panelId = useId();
  const abortRef = useRef<AbortController | null>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  const close = useCallback(() => {
    setOpen(false);
    requestAnimationFrame(() => launcherRef.current?.focus());
  }, []);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    const list = listRef.current;
    if (list && stickToBottom.current) list.scrollTop = list.scrollHeight;
  }, [messages]);

  const send = useCallback(
    async (text: string, base: UiMessage[] = messages) => {
      const content = text.trim();
      if (!content || streaming) return;

      const user: UiMessage = { id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text: content }] };
      const assistantId = crypto.randomUUID();
      const history = [...base, user];
      const update = (fn: (parts: MessagePart[]) => MessagePart[]) =>
        setMessages((all) => all.map((m) => (m.id === assistantId ? { ...m, parts: fn(m.parts) } : m)));

      setMessages([...history, { id: assistantId, role: "assistant", parts: [] }]);
      setInput("");
      setStreaming(true);
      setAnnouncement("");
      stickToBottom.current = true;

      const controller = new AbortController();
      abortRef.current = controller;
      let finalParts: MessagePart[] = [];
      const record = (fn: (parts: MessagePart[]) => MessagePart[]) => {
        finalParts = fn(finalParts);
        update(fn);
      };

      try {
        const res = await fetch("/api/assistant", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messages: toTurns(history) }),
          signal: controller.signal,
        });
        if (res.status === 429 || res.status === 503) {
          const { error } = (await res.json().catch(() => ({}))) as { error?: string };
          // Our own limiter (429) won't clear for an hour; 503 is a brief outage.
          const retryable = res.status === 503;
          record((parts) => [...parts, { type: "error", message: error ?? "The assistant is unavailable right now.", retryable }]);
          return;
        }
        if (!res.ok || !res.body) throw new Error(`Request failed (${res.status})`);

        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += value;
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            if (!line) continue;
            const event = JSON.parse(line) as StreamEvent;
            record((parts) => applyEvent(parts, event));
          }
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          console.error(err);
          record((parts) => [...parts, { type: "error", message: "Couldn't reach the assistant. Try again.", retryable: true }]);
        }
      } finally {
        abortRef.current = null;
        setStreaming(false);
        setAnnouncement(plainText({ id: assistantId, role: "assistant", parts: finalParts }) || "Response ended.");
      }
    },
    [messages, streaming],
  );

  const last = messages.at(-1);
  const lastFailed =
    !streaming &&
    last?.role === "assistant" &&
    last.parts.some((p) => (p.type === "error" || (p.type === "status" && p.state === "error")) && p.retryable);

  /** Sends the last user message again, replacing the failed reply. */
  const retry = () => {
    const prompt = messages.at(-2);
    if (prompt?.role === "user") send(plainText(prompt) ?? "", messages.slice(0, -2));
  };

  const onSubmit = (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    send(input);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send(input);
    }
  };

  return (
    <>
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>

      {!open && (
        <button
          ref={launcherRef}
          type="button"
          aria-expanded={false}
          aria-controls={panelId}
          onClick={() => setOpen(true)}
          className="assistant-launcher fixed right-4 bottom-4 z-50 md:right-6 md:bottom-6"
        >
          <span aria-hidden="true" className="size-2 rounded-full bg-gold" />
          Ask Matchday
        </button>
      )}

      {open && (
        <section
          id={panelId}
          aria-label="Matchday assistant"
          onKeyDown={(e) => e.key === "Escape" && close()}
          className="assistant-panel fixed inset-0 z-50 flex flex-col bg-background md:inset-y-0 md:left-auto md:w-[min(440px,100vw)] md:border-l md:border-rule md:shadow-[-12px_0_40px_-20px_rgb(23_20_14/0.3)]"
        >
          <header className="flex items-center justify-between gap-3 border-b border-rule px-5 py-4">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-display text-xl font-semibold leading-none">Assistant</h2>
                {demo && <span className="pill pill--static text-xs">Demo mode</span>}
              </div>
              {demo ? (
                <p className="mt-1 text-xs text-ink-3">
                  Replies are scripted, not from Claude, to keep this public demo free. Venue search is real.{" "}
                  <a href={CODE_URL} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                    See the Claude version&apos;s code
                  </a>
                  .
                </p>
              ) : (
                <p className="mt-1 text-xs text-ink-3">Answers can be wrong. Nothing is booked without your approval.</p>
              )}
            </div>
            <button
              type="button"
              onClick={close}
              aria-label="Minimise assistant"
              className="pill size-11 justify-center p-0"
            >
              <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6">
                <path d="M4 8h8" strokeLinecap="round" />
              </svg>
            </button>
          </header>

          <div
            ref={listRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
            }}
            className="flex-1 overflow-y-auto overscroll-contain px-5 py-5"
          >
            {messages.length === 0 ? (
              <p className="text-sm text-ink-3">Ask about fixtures and results, or describe an event you want to plan.</p>
            ) : (
              <ol className="flex flex-col gap-5">
                {messages.map((m) => (
                  <li key={m.id} className={m.role === "user" ? "flex justify-end" : "flex flex-col gap-3"}>
                    {m.role === "user" ? (
                      <p className="max-w-[85%] rounded-2xl rounded-br-md bg-pill px-4 py-2.5 text-sm whitespace-pre-wrap">
                        {plainText(m)}
                      </p>
                    ) : m.parts.length === 0 ? (
                      <p className="text-sm text-ink-3">
                        <span className="live-dot mr-2 inline-block align-middle" aria-hidden="true" />
                        Thinking
                      </p>
                    ) : (
                      m.parts.map((part, i) => {
                        switch (part.type) {
                          case "text":
                            return (
                              <p key={i} className="text-sm leading-relaxed whitespace-pre-wrap">
                                {part.text}
                              </p>
                            );
                          case "status":
                            return (
                              <p key={part.id} className="label flex items-center gap-2">
                                {part.state === "running" && <span className="live-dot" aria-hidden="true" />}
                                {part.label}
                                {part.state === "error" && " failed"}
                              </p>
                            );
                          case "card":
                            return <AssistantCardView key={part.card.id} card={part.card} send={send} busy={streaming} />;
                          case "error":
                            return (
                              <p key={i} role="alert" className="rounded-lg border border-gold px-3 py-2 text-sm">
                                {part.message}
                              </p>
                            );
                        }
                      })
                    )}
                    {lastFailed && m.id === last.id && (
                      <button type="button" onClick={retry} className="pill self-start">
                        Try again
                      </button>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </div>

          <form onSubmit={onSubmit} className="border-t border-rule p-4">
            <label htmlFor={`${panelId}-input`} className="sr-only">
              Message
            </label>
            <textarea
              ref={inputRef}
              id={`${panelId}-input`}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKeyDown}
              rows={4}
              maxLength={MAX_TURN_CHARS}
              placeholder="e.g. A two-day offsite for 40 people near Brisbane in March"
              className="block min-h-28 max-h-56 w-full resize-none rounded-xl border border-rule bg-background px-4 py-3 text-base field-sizing-content focus:border-ink-3 focus:outline-none md:text-sm"
            />
            <div className="mt-3 flex items-center justify-between gap-3">
              <p className="text-xs text-ink-3">Enter to send, Shift+Enter for a new line</p>
              {streaming ? (
                <button type="button" onClick={() => abortRef.current?.abort()} className="pill">
                  Stop
                </button>
              ) : (
                <button type="submit" disabled={!input.trim()} className="pill pill--selected disabled:opacity-50">
                  Send
                </button>
              )}
            </div>
          </form>
        </section>
      )}
    </>
  );
}
