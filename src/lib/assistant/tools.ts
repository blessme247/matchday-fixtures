import type Anthropic from "@anthropic-ai/sdk";
import { fixturesCollection } from "@/lib/db";
import type { FixtureDoc } from "@/lib/types";
import { ToolError } from "./errors";
import { searchPlaces } from "./places";
import type { AssistantCard, VenueCardData } from "./protocol";

/** Where the tools get their data. Swapped for saved data in eval mode (see eval/deps.ts). */
export type ToolDeps = {
  searchPlaces: typeof searchPlaces;
  /** The next five scheduled matches where `pattern` matches a team's name or short name on one of `sides`. */
  upcomingFixtures(pattern: RegExp, sides: ("home" | "away")[]): Promise<Pick<FixtureDoc, "home" | "away" | "venue" | "kickoff">[]>;
};

const liveDeps: ToolDeps = {
  searchPlaces,
  async upcomingFixtures(pattern, sides) {
    const fixtures = await fixturesCollection();
    return fixtures
      .find({
        status: "scheduled",
        kickoff: { $gte: new Date() },
        $or: sides.flatMap((side) => [{ [`${side}.name`]: pattern }, { [`${side}.short`]: pattern }]),
      })
      .sort({ kickoff: 1 })
      .limit(5)
      .toArray();
  },
};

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

function field(input: unknown, name: string): unknown {
  return typeof input === "object" && input !== null ? (input as Record<string, unknown>)[name] : undefined;
}

function text(input: unknown, name: string, max: number): string {
  const value = field(input, name);
  if (typeof value !== "string" || !value.trim()) throw new ToolError({ code: "invalid_parameter", message: `${name} is required`, retryable: false });
  return value.trim().slice(0, max);
}

function optionalInt(input: unknown, name: string, min: number, max: number): number | null {
  const value = field(input, name);
  if (value === undefined || value === null) return null;
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) {
    throw new ToolError({ code: "invalid_parameter", message: `${name} must be a whole number from ${min} to ${max}`, retryable: false });
  }
  return value as number;
}

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  // Round-trips only for real calendar days, so 2027-02-31 fails.
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function optionalDate(input: unknown, name: string): string | null {
  const value = field(input, name);
  if (value === undefined || value === null) return null;
  if (!isIsoDate(value)) throw new ToolError({ code: "invalid_parameter", message: `${name} must be a date as YYYY-MM-DD`, retryable: false });
  return value;
}

const searchVenues = (deps: ToolDeps): AssistantTool => ({
  label: "Searching venues",
  definition: {
    name: "search_venues",
    description:
      "Search real places near a location (Foursquare data). Returns up to 5, shown to the user as cards with a Request a quote button. " +
      "Results include name, category, address, distance and contact details only. Capacity, prices, availability and accessibility are not known.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: 'What to look for in a few words, e.g. "conference venue", "function room", "hotel", "private dining".',
        },
        near: {
          type: "string",
          description: 'A suburb, city or landmark with its city, e.g. "Fortitude Valley, Brisbane" or "Suncorp Stadium, Brisbane".',
        },
        headcount: { type: "integer", description: "Number of people, if the user said." },
        date_from: { type: "string", description: "First day of the event as YYYY-MM-DD, if known." },
        date_to: { type: "string", description: "Last day of the event as YYYY-MM-DD, if known." },
      },
      required: ["query", "near"],
      additionalProperties: false,
    },
  },
  async run(input) {
    const query = text(input, "query", 80);
    const near = text(input, "near", 120);
    const headcount = optionalInt(input, "headcount", 1, 5000);
    const dateFrom = optionalDate(input, "date_from");
    const dateTo = optionalDate(input, "date_to") ?? dateFrom;

    const places = await deps.searchPlaces({ query, near, limit: 5 });
    if (places.length === 0) return { result: `No places found for "${query}" near ${near}.` };

    const cards = places.map((p): AssistantCard => {
      const data: VenueCardData = {
        place: {
          id: p.id,
          name: p.name,
          category: p.category,
          address: p.address,
          distanceM: p.distanceM,
          tel: p.tel,
          website: p.website,
          mapUrl:
            p.lat !== null && p.lng !== null
              ? `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`
              : null,
        },
        request: { headcount, dateFrom, dateTo },
      };
      return { id: `venue-${p.id}-${crypto.randomUUID()}`, kind: "venue", data };
    });

    const summary = places.map((p) => ({
      name: p.name,
      category: p.category,
      address: p.address,
      distance_m: p.distanceM,
    }));
    return { result: JSON.stringify(summary), cards };
  },
});

function escapeRegex(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// The feed names national sides by country.
const ALIASES: Record<string, string> = { wallabies: "Australia", "all blacks": "New Zealand", springboks: "South Africa" };

const findFixtures = (deps: ToolDeps): AssistantTool => ({
  label: "Checking fixtures",
  definition: {
    name: "find_fixtures",
    description:
      "Find upcoming matches for a team from Matchday's fixtures, with stadium, city and kick-off time. " +
      "Use it when the user mentions a team or wants to plan around a match.",
    input_schema: {
      type: "object",
      properties: {
        team: { type: "string", description: 'Team name or nickname, e.g. "Wallabies", "Reds", "Crusaders".' },
        home_only: { type: "boolean", description: "Only the team's home matches." },
      },
      required: ["team"],
      additionalProperties: false,
    },
  },
  async run(input) {
    const raw = text(input, "team", 60);
    const team = ALIASES[raw.toLowerCase()] ?? raw;
    const homeOnly = field(input, "home_only") === true;
    const pattern = new RegExp(escapeRegex(team), "i");
    const upcoming = await deps.upcomingFixtures(pattern, homeOnly ? ["home"] : ["home", "away"]);

    if (upcoming.length === 0) return { result: `No upcoming ${homeOnly ? "home " : ""}matches found for ${raw}.` };

    const lines = upcoming.map((f) => {
      const local = f.kickoff.toLocaleString("en-AU", {
        timeZone: f.venue.timeZone,
        dateStyle: "full",
        timeStyle: "short",
      });
      return `${f.home.name} v ${f.away.name}, ${f.venue.name}, ${f.venue.city || f.venue.country}. Kick-off ${local} local time (${f.kickoff.toISOString().slice(0, 10)}).`;
    });
    return { result: lines.join("\n") };
  },
});

/**
 * Tools the assistant may call. Keep them read-only (search, check
 * availability): anything that spends money or books goes through a card the
 * user approves, never a tool the model runs on its own.
 */
export function createAssistantTools(deps: ToolDeps): AssistantTool[] {
  return [searchVenues(deps), findFixtures(deps)];
}

export const assistantTools = createAssistantTools(liveDeps);
