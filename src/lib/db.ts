import { MongoClient, type Collection, type Db } from "mongodb";
import type { FixtureDoc } from "./types";

declare global {
  var _mongoClient: Promise<MongoClient> | undefined;
}

// One client per server instance. In dev, hot reloads would otherwise open a
// new pool on every edit, so the promise is parked on globalThis.
function getClient(): Promise<MongoClient> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is not set (see .env.example)");

  // A failed connect is cleared so the next request retries instead of
  // reusing the rejected promise until the server restarts.
  globalThis._mongoClient ??= new MongoClient(uri, {
    maxPoolSize: 10,
    // Atlas's first connection (SRV lookup + TLS) can take 4-5 seconds.
    serverSelectionTimeoutMS: 10_000,
  })
    .connect()
    .then((client) => {
      console.log("mongodb client connected!! 🎉");
      return client;
    })
    .catch((e) => {
      globalThis._mongoClient = undefined;
      throw e;
    });
  return globalThis._mongoClient;
}

export async function getDb(): Promise<Db> {
  try {
    const client = await getClient();
    return client.db(process.env.MONGODB_DB ?? "matchday");
  } catch (error) {
    console.error("Error connecting to MongoDB:", error);
    throw error;
  }
}

export async function fixturesCollection(): Promise<Collection<FixtureDoc>> {
  return (await getDb()).collection<FixtureDoc>("fixtures");
}
