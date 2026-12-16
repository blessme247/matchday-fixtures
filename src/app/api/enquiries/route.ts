import { getDb } from "@/lib/db";
import { allow, clientKey } from "@/lib/assistant/rate-limit";
import { isIsoDate } from "@/lib/assistant/tools";
import type { EnquiryRequest, EnquiryResponse } from "@/lib/assistant/protocol";

/**
 * Saves a quote request the user approved on a venue card. Demo only: the
 * request is stored, never sent to the venue. The model can't call this.
 */
type EnquiryDoc = Omit<EnquiryRequest, "idempotencyKey"> & {
  _id: string;
  status: "demo";
  createdAt: Date;
};

const PER_CLIENT_PER_HOUR = 10;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parse(body: unknown): EnquiryRequest | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;
  const venue = b.venue as Record<string, unknown> | undefined;
  if (
    typeof b.idempotencyKey !== "string" ||
    !UUID.test(b.idempotencyKey) ||
    typeof venue?.id !== "string" ||
    !/^[\w-]{1,64}$/.test(venue.id) ||
    typeof venue.name !== "string" ||
    !venue.name.trim() ||
    venue.name.length > 200 ||
    !Number.isInteger(b.headcount) ||
    (b.headcount as number) < 1 ||
    (b.headcount as number) > 5000 ||
    !isIsoDate(b.dateFrom) ||
    !isIsoDate(b.dateTo) ||
    b.dateTo < b.dateFrom ||
    typeof b.notes !== "string" ||
    b.notes.length > 1000
  ) {
    return null;
  }
  return {
    idempotencyKey: b.idempotencyKey,
    venue: { id: venue.id, name: venue.name.trim() },
    headcount: b.headcount as number,
    dateFrom: b.dateFrom,
    dateTo: b.dateTo,
    notes: b.notes.trim(),
  };
}

export async function POST(request: Request): Promise<Response> {
  const input = parse(await request.json().catch(() => null));
  if (!input) return Response.json({ error: "Check the details and try again." } satisfies EnquiryResponse, { status: 400 });

  try {
    if (!(await allow("enquiry", clientKey(request), PER_CLIENT_PER_HOUR, 3600))) {
      return Response.json({ error: "Too many requests. Try again in an hour." } satisfies EnquiryResponse, { status: 429 });
    }

    const { idempotencyKey, ...rest } = input;
    const enquiries = (await getDb()).collection<EnquiryDoc>("enquiries");
    // Keyed by the card's idempotency key, so a double click or a retry saves once.
    const { upsertedCount } = await enquiries.updateOne(
      { _id: idempotencyKey },
      { $setOnInsert: { ...rest, status: "demo", createdAt: new Date() } },
      { upsert: true },
    );
    const duplicate = upsertedCount === 0;
    return Response.json({ id: idempotencyKey, duplicate } satisfies EnquiryResponse, { status: duplicate ? 200 : 201 });
  } catch (err) {
    console.error("enquiry failed", err);
    return Response.json({ error: "Couldn't save the request. Try again." } satisfies EnquiryResponse, { status: 503 });
  }
}
