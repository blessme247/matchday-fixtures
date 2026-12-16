import type { ChatTurn } from "./protocol";

/**
 * ASSISTANT_MOCK=1: answers without calling Claude, so the panel, the real
 * venue search and the quote flow can be tested for free. A few rules pull
 * the place, headcount and kind of venue out of the latest message.
 */
const MONTHS = /^(january|february|march|april|may|june|july|august|september|october|november|december)$/i;
const PLACE = /\b(?:near|in|around|at)\s+([A-Z][\w'-]*(?:\s+[A-Z][\w'-]*)*(?:,\s*[A-Z][\w'-]*(?:\s+[A-Z][\w'-]*)*)?)/g;

function findPlace(text: string): string | null {
  for (const match of text.matchAll(PLACE)) {
    const words = match[1].split(/\s+/);
    // "in March" is a date, and "near Brisbane in March" shouldn't keep "March".
    const month = words.findIndex((w) => MONTHS.test(w));
    const kept = month === -1 ? words : words.slice(0, month);
    if (kept.length > 0) return kept.join(" ");
  }
  return null;
}

function findQuery(text: string): string {
  if (/\b(hotel|accommodation|stay|overnight|rooms)\b/i.test(text)) return "hotel";
  if (/\b(dinner|lunch|restaurant|meal)\b/i.test(text)) return "restaurant";
  if (/\b(bar|pub|drinks)\b/i.test(text)) return "bar";
  return "conference venue";
}

export type MockContext = {
  say(text: string): void;
  callTool(name: string, input: Record<string, unknown>): Promise<{ ok: boolean; result: string; cards: number }>;
};

export async function runMock(turns: ChatTurn[], { say, callTool }: MockContext) {
  const text = turns.at(-1)?.content ?? "";
  const near = findPlace(text);
  if (!near) {
    say('Mock mode (no model call): say where, for example "a team dinner for 20 near Fortitude Valley, Brisbane".');
    return;
  }

  const query = findQuery(text);
  const count =
    text.match(/(\d{1,4})\s*(?:people|persons?|guests|pax|attendees|staff)\b/i) ?? text.match(/\bfor\s+(\d{1,4})\b/i);
  const headcount = Number(count?.[1]) || undefined;
  say(`Mock mode (no model call). Searching for "${query}" near ${near}${headcount ? ` for ${headcount} people` : ""}.\n`);

  const { ok, result, cards } = await callTool("search_venues", { query, near, ...(headcount && { headcount }) });
  if (!ok) say(result);
  else if (cards === 0) say(result);
  else say(`${cards} places found. Capacity and prices aren't listed, so use Request a quote on a card.`);
}
