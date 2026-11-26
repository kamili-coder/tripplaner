import type { TripWithPoints } from "@/types";

export const SAVED_PARAM = "saved";

/** Where to go after a trip is saved: the list, flagged with the new trip's id (plain `/trips` without one). */
export function savedTripUrl(id: string | null | undefined): string {
  return id ? `/trips?${SAVED_PARAM}=${encodeURIComponent(id)}` : "/trips";
}

/** The `saved` value of a query string, or `null`. The value is only ever compared with fetched ids, never rendered. */
export function readSavedParam(search: string): string | null {
  // An empty value is kept as "": findSavedTrip treats it as no id.
  return new URLSearchParams(search).get(SAVED_PARAM) ?? null;
}

/** The fetched trip the `saved` id points at; an unknown or foreign id matches nothing. */
export function findSavedTrip(trips: TripWithPoints[] | null, savedId: string | null): TripWithPoints | null {
  if (!trips || !savedId) return null;
  return trips.find((trip) => trip.id === savedId) ?? null;
}

/** Built from the fetched trip, never from the URL. */
export function savedTripMessage(trip: Pick<TripWithPoints, "city" | "day_count">): string {
  return `Your ${trip.day_count}-day trip to ${trip.city} has been saved.`;
}
