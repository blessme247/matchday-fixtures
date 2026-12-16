import { createHash } from "node:crypto";
import type { Collection } from "mongodb";
import { getDb } from "@/lib/db";

/**
 * Fixed-window counters in MongoDB, so the limit holds across serverless
 * instances. Protects the Claude and Foursquare credit on a public demo.
 */
type Counter = { _id: string; count: number; expiresAt: Date };

let ready: Promise<Collection<Counter>> | undefined;

function counters() {
  ready ??= getDb()
    .then(async (db) => {
      const col = db.collection<Counter>("rate_limits");
      await col.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
      return col;
    })
    .catch((e) => {
      ready = undefined;
      throw e;
    });
  return ready;
}

/** A hashed client address: enough to count requests without storing IPs. */
export function clientKey(request: Request): string {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "local";
  return createHash("sha256").update(ip).digest("hex").slice(0, 32);
}

/** Counts one request; false once `limit` is passed within the window. */
export async function allow(bucket: string, key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const windowMs = windowSeconds * 1000;
  const window = Math.floor(Date.now() / windowMs);
  const col = await counters();
  const doc = await col.findOneAndUpdate(
    { _id: `${bucket}:${key}:${window}` },
    { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((window + 1) * windowMs) } },
    { upsert: true, returnDocument: "after" },
  );
  return (doc?.count ?? 1) <= limit;
}
