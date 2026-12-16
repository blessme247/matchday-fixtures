"use client";

import { useState, type FormEvent } from "react";
import type { EnquiryRequest, EnquiryResponse, VenueCardData } from "@/lib/assistant/protocol";
import { CardFrame } from "./card-frame";
import type { CardProps } from "./cards";

function isVenueData(data: unknown): data is VenueCardData {
  const d = data as VenueCardData | null;
  return typeof d?.place?.id === "string" && typeof d.place.name === "string" && typeof d.request === "object";
}

/** Place data comes from a third party: only link to http(s). */
function safeUrl(url: string | null) {
  return url && /^https?:\/\//i.test(url) ? url : null;
}

function distance(m: number | null) {
  if (m === null) return null;
  return m < 1000 ? `${Math.round(m)} m away` : `${(m / 1000).toFixed(1)} km away`;
}

const field = "block w-full rounded-lg border border-rule bg-background px-3 py-2 text-base focus:border-ink-3 focus:outline-none md:text-sm";

type State =
  | { step: "idle" }
  | { step: "form"; error?: string }
  | { step: "saving" }
  | { step: "saved"; id: string };

export function VenueCard({ data, busy }: CardProps) {
  const [state, setState] = useState<State>({ step: "idle" });
  // One key per card, so a double click or a retry saves one request.
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  if (!isVenueData(data)) return null;
  const { place, request } = data;
  const website = safeUrl(place.website);
  const mapUrl = safeUrl(place.mapUrl);
  const tel = place.tel?.replace(/[^\d+]/g, "");
  const today = new Date().toLocaleDateString("en-CA");

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const dateFrom = String(form.get("dateFrom"));
    const body: EnquiryRequest = {
      idempotencyKey,
      venue: { id: place.id, name: place.name },
      headcount: Number(form.get("headcount")),
      dateFrom,
      dateTo: String(form.get("dateTo") || dateFrom),
      notes: String(form.get("notes") ?? ""),
    };
    if (body.dateTo < body.dateFrom) {
      setState({ step: "form", error: "The end date is before the start date." });
      return;
    }

    setState({ step: "saving" });
    try {
      const res = await fetch("/api/enquiries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const result = (await res.json()) as EnquiryResponse;
      if ("error" in result) setState({ step: "form", error: result.error });
      else setState({ step: "saved", id: result.id });
    } catch {
      setState({ step: "form", error: "Couldn't save the request. Try again." });
    }
  }

  const links = [
    website && (
      <a key="web" href={website} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
        Website
      </a>
    ),
    tel && (
      <a key="tel" href={`tel:${tel}`} className="underline underline-offset-2">
        {place.tel}
      </a>
    ),
    mapUrl && (
      <a key="map" href={mapUrl} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
        Map
      </a>
    ),
  ].filter(Boolean);

  return (
    <CardFrame
      title={place.name}
      meta={[place.category, distance(place.distanceM)].filter(Boolean).join(" · ")}
      footer="Place data from Foursquare. Capacity and prices on request."
      actions={
        state.step === "idle" ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => setState({ step: "form" })}
            className="pill pill--selected disabled:opacity-50"
          >
            Request a quote
          </button>
        ) : state.step === "saved" ? (
          <p role="status" className="text-sm">
            Saved as a demo request (ref {state.id.slice(0, 8)}). Nothing was sent to the venue.
          </p>
        ) : (
          <form onSubmit={submit} className="grid w-full grid-cols-2 gap-3">
            <label className="col-span-2 text-xs text-ink-3">
              People
              <input
                name="headcount"
                type="number"
                required
                min={1}
                max={5000}
                defaultValue={request.headcount ?? undefined}
                className={`${field} mt-1`}
              />
            </label>
            <label className="text-xs text-ink-3">
              From
              <input name="dateFrom" type="date" required min={today} defaultValue={request.dateFrom ?? undefined} className={`${field} mt-1`} />
            </label>
            <label className="text-xs text-ink-3">
              To
              <input name="dateTo" type="date" min={today} defaultValue={request.dateTo ?? undefined} className={`${field} mt-1`} />
            </label>
            <label className="col-span-2 text-xs text-ink-3">
              Notes for the venue
              <textarea name="notes" rows={2} maxLength={1000} className={`${field} mt-1 resize-none`} />
            </label>
            {state.step === "form" && state.error && (
              <p role="alert" className="col-span-2 text-sm">
                {state.error}
              </p>
            )}
            <div className="col-span-2 flex flex-wrap gap-2">
              <button type="submit" disabled={state.step === "saving"} className="pill pill--selected disabled:opacity-50">
                {state.step === "saving" ? "Saving…" : "Approve request"}
              </button>
              <button type="button" onClick={() => setState({ step: "idle" })} disabled={state.step === "saving"} className="pill">
                Cancel
              </button>
            </div>
          </form>
        )
      }
    >
      {place.address && <p>{place.address}</p>}
      {links.length > 0 && <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1">{links}</p>}
    </CardFrame>
  );
}
