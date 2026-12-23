import type { Place } from "../places";
import type { ToolDeps } from "../tools";
import fixtures from "./fixtures.json";

/**
 * Saved data for eval mode (ASSISTANT_EVAL=1), so eval runs are repeatable and never call Foursquare or MongoDB.
 * fixtures.json is the Rugby World Cup 2027 pool stage as synced on 22 Dec 2026.
 */

const PLACES: Omit<Place, "address">[] = [
  { id: "eval-1", name: "Harbour Room", category: "Event Space", distanceM: 350, tel: null, website: null, lat: null, lng: null },
  { id: "eval-2", name: "The Long Table", category: "Restaurant", distanceM: 600, tel: null, website: null, lat: null, lng: null },
  { id: "eval-3", name: "Corner Tap", category: "Bar", distanceM: 900, tel: null, website: null, lat: null, lng: null },
];

export const evalDeps: ToolDeps = {
  async searchPlaces({ near }) {
    return PLACES.map((p, i) => ({ ...p, address: `${i + 1} Example St, ${near}` }));
  },
  async upcomingFixtures(pattern, sides) {
    const now = Date.now();
    return fixtures
      .map((f) => ({ ...f, kickoff: new Date(f.kickoff) }))
      .filter((f) => f.kickoff.getTime() >= now)
      .filter((f) => sides.some((side) => pattern.test(f[side].name) || pattern.test(f[side].short)))
      .sort((a, b) => a.kickoff.getTime() - b.kickoff.getTime())
      .slice(0, 5)
      .map((f) => ({
        ...f,
        home: { id: f.home.short, ...f.home },
        away: { id: f.away.short, ...f.away },
      }));
  },
};
