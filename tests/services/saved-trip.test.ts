import { describe, expect, it } from "vitest";
import { findSavedTrip, readSavedParam, savedTripMessage, savedTripUrl } from "@/lib/saved-trip";
import type { TripWithPoints } from "@/types";

function trip(id: string, city = "Lisbon", day_count = 3): TripWithPoints {
  return { id, user_id: "u", city, day_count, created_at: "2026-09-29T18:30:00.000Z", trip_points: [] };
}

describe("savedTripUrl", () => {
  it("puts the id in the saved parameter", () => {
    expect(savedTripUrl("0b1c2d3e-aaaa-4bbb-8ccc-123456789012")).toBe(
      "/trips?saved=0b1c2d3e-aaaa-4bbb-8ccc-123456789012",
    );
  });

  it("encodes characters that would break out of the parameter", () => {
    expect(savedTripUrl("a&b=c#d e")).toBe("/trips?saved=a%26b%3Dc%23d%20e");
  });

  it("falls back to the plain list without an id", () => {
    expect(savedTripUrl(null)).toBe("/trips");
    expect(savedTripUrl(undefined)).toBe("/trips");
    expect(savedTripUrl("")).toBe("/trips");
  });
});

describe("readSavedParam", () => {
  it("reads the saved value from a query string", () => {
    expect(readSavedParam("?saved=abc&x=1")).toBe("abc");
  });

  it("round-trips an encoded id", () => {
    expect(readSavedParam(savedTripUrl("a&b=c#d e").replace("/trips", ""))).toBe("a&b=c#d e");
  });

  it("returns null when the parameter is absent", () => {
    expect(readSavedParam("")).toBeNull();
    expect(readSavedParam("?other=1")).toBeNull();
  });
});

describe("findSavedTrip", () => {
  const trips = [trip("a", "Rome", 1), trip("b", "Lisbon", 3)];

  it("returns the fetched trip with the saved id", () => {
    expect(findSavedTrip(trips, "b")).toBe(trips[1]);
  });

  it("ignores an id that is not in the list", () => {
    expect(findSavedTrip(trips, "someone-elses-trip")).toBeNull();
  });

  it("matches nothing before the list loads or without an id", () => {
    expect(findSavedTrip(null, "a")).toBeNull();
    expect(findSavedTrip(trips, null)).toBeNull();
    expect(findSavedTrip(trips, "")).toBeNull();
  });
});

describe("savedTripMessage", () => {
  it("is built from the trip data", () => {
    expect(savedTripMessage(trip("b", "Lisbon", 3))).toBe("Your 3-day trip to Lisbon has been saved.");
  });
});
