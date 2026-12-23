/**
 * Foursquare's `near` only understands localities, so "Optus Stadium, Perth"
 * searches central Perth, 2.6 km from the stadium. Stadiums that host upcoming
 * fixtures are pinned here, so searches near them centre on the ground itself.
 * Coordinates are Foursquare's own for each stadium. Add a stadium when the
 * fixtures gain a new ground.
 */
type Stadium = { names: string[]; lat: number; lng: number };

const STADIUMS: Stadium[] = [
  { names: ["optus stadium", "perth stadium"], lat: -31.951147, lng: 115.889023 },
  { names: ["suncorp stadium", "lang park"], lat: -27.464822, lng: 153.009674 },
  { names: ["adelaide oval"], lat: -34.91606, lng: 138.596566 },
  { names: ["marvel stadium", "docklands stadium"], lat: -37.814598, lng: 144.946818 },
  { names: ["queensland country bank stadium", "north queensland stadium"], lat: -19.266072, lng: 146.816404 },
  { names: ["mcdonald jones stadium", "newcastle international sports centre"], lat: -32.918752, lng: 151.725656 },
  { names: ["allianz stadium", "sydney football stadium"], lat: -33.889089, lng: 151.224824 },
  { names: ["accor stadium", "stadium australia"], lat: -33.847109, lng: 151.063406 },
];

/** Close enough to walk to before or after a match. */
const RADIUS_M = 2_000;

function normalise(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** Foursquare location parameters for `near`: a stadium's coordinates when it names one, otherwise the text. */
export function locationParams(near: string): { ll: string; radius: number } | { near: string } {
  const text = ` ${normalise(near)} `;
  const stadium = STADIUMS.find((s) => s.names.some((name) => text.includes(` ${name} `)));
  return stadium ? { ll: `${stadium.lat},${stadium.lng}`, radius: RADIUS_M } : { near };
}
