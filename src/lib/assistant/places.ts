import { cacheLife } from "next/cache";
import { ToolError } from "./errors";
import { HttpRequestError, HttpRequestHelper, readHttpError } from "../http-request-helper";
import { locationParams } from "./stadiums";

/**
 * Foursquare Places API (https://docs.foursquare.com/fsq-developers-places).
 * The free monthly credit stops calls when it runs out unless a card is on
 * file, so keep the account card-free. Results are cached so repeated
 * searches don't spend credit.
 */
const BASE = "https://places-api.foursquare.com";
const VERSION = "2025-06-17";
// Pro fields only; photos, ratings and hours are Premium and cost more.
const FIELDS = "fsq_place_id,name,categories,location,latitude,longitude,distance,tel,website";

export type Place = {
  id: string;
  name: string;
  category: string | null;
  address: string | null;
  distanceM: number | null;
  tel: string | null;
  website: string | null;
  lat: number | null;
  lng: number | null;
};

type RawPlace = {
  fsq_place_id?: string;
  name?: string;
  categories?: { name?: string }[];
  location?: { formatted_address?: string; address?: string; locality?: string };
  latitude?: number;
  longitude?: number;
  distance?: number;
  tel?: string;
  website?: string;
};

function toPlace(raw: RawPlace): Place | null {
  if (!raw.fsq_place_id || !raw.name) return null;
  const loc = raw.location;
  return {
    id: raw.fsq_place_id,
    name: raw.name,
    category: raw.categories?.[0]?.name ?? null,
    address: loc?.formatted_address ?? ([loc?.address, loc?.locality].filter(Boolean).join(", ") || null),
    distanceM: typeof raw.distance === "number" ? raw.distance : null,
    tel: raw.tel ?? null,
    website: raw.website ?? null,
    lat: raw.latitude ?? null,
    lng: raw.longitude ?? null,
  };
}

type SearchArgs = { query: string; near: string; limit: number };

type Location = ReturnType<typeof locationParams>;

// Only successful responses are cached, so failures are thrown, not returned.
// The location is part of the cache key, so pinning a stadium replaces its old results.
async function cachedSearch(query: string, location: Location, limit: number): Promise<Place[]> {
  "use cache";
  cacheLife("days");

  // Built here, not passed in, so the key never becomes part of a cache key.
  const foursquare = new HttpRequestHelper({
    service: "foursquare",
    baseUrl: BASE,
    apiKey: process.env.FOURSQUARE_API_KEY,
    headers: { "x-places-api-version": VERSION },
  });
  const { data, error } = await foursquare.fetchRequest<{ results?: RawPlace[] }>("/places/search", {
    query: { query, ...location, limit, sort: "RELEVANCE", fields: FIELDS },
  });
  if (error) throw new HttpRequestError(error);

  return (data?.results ?? []).map(toPlace).filter((p) => p !== null);
}

/** Throws ToolError with a message for the model and the user. */
export async function searchPlaces(args: SearchArgs): Promise<Place[]> {
  if (!process.env.FOURSQUARE_API_KEY) throw new ToolError({ code: "missing_config", message: "Venue search isn't available right now", retryable: false });

  try {
    return await cachedSearch(args.query, locationParams(args.near), args.limit);
  } catch (err) {
    // The helper has already logged HTTP failures with their response body.
    const http = readHttpError(err);
    if (!http) console.error("foursquare search failed", err);
    const status = http?.statusCode;
    if (status === 401 || status === 403) {
      throw new ToolError({ code: "missing_config", message: "Venue search isn't available right now", retryable: false });
    }
    if (status === 402) {
      throw new ToolError({ code: "payment_required", message: "Venue search is out of free credit for this month.", retryable: false });
    }
    if (status === 429) {
      throw new ToolError({ code: "rate_limited", message: "Venue search is busy right now.", retryable: true, retryAfterMs: http?.retryAfterMs ?? 60_000 });
    }
    if (status === 400) {
      throw new ToolError({ code: "invalid_request", message: `Couldn't search near "${args.near}". Try a suburb or city name.`, retryable: false });
    }
    if (http?.name === "timeout") {
      throw new ToolError({ code: "timeout", message: "Venue search is taking too long to respond.", retryable: true });
    }
    if ((status && status >= 500) || http?.name === "network_error") {
      throw new ToolError({ code: "unavailable", message: "Venue search is unavailable right now.", retryable: true, retryAfterMs: http?.retryAfterMs ?? 1_000 });
    }
    throw new ToolError({ code: "unavailable", message: "Venue search is unavailable right now.", retryable: false });
  }
}
