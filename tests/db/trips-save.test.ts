import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { APIRoute } from "astro";
import {
  callSave,
  createTestUser,
  deleteTripsOf,
  loadSaveRoute,
  readPoints,
  readTrips,
  type TestUser,
} from "../helpers/supabase-db";

// Expected values below are literals written from the contract (Risk #2), never imported from route code.
const lisbonPlan = {
  city: "Lisbon",
  day_count: 2,
  days: [
    {
      day_number: 1,
      points: [
        { name: "Belem Tower", description: "Riverside fortress", latitude: 38.6916, longitude: -9.216 },
        { name: "Jeronimos Monastery", description: "Manueline monastery", latitude: 38.6979, longitude: -9.2068 },
        { name: "Pasteis de Belem" },
      ],
    },
    {
      day_number: 2,
      points: [
        { name: "Alfama", description: "Old town", latitude: 38.711, longitude: -9.13 },
        { name: "Sao Jorge Castle", latitude: 38.7139, longitude: -9.1334 },
      ],
    },
  ],
};

describe("POST /api/trips against local Supabase", () => {
  let user: TestUser;
  let route: APIRoute;

  // One user per file keeps sign-ups well under the local auth rate limit; rows are cleared after each test.
  beforeAll(async () => {
    user = await createTestUser();
    route = await loadSaveRoute(() => user.client);
  });

  afterEach(async () => {
    await deleteTripsOf(user.id);
  });

  afterAll(async () => {
    await user.cleanup();
  });

  it("stores an accepted plan whole: 1 trip, 5 points, right days, order and coordinates", async () => {
    const response = await callSave(route, { user: { id: user.id }, body: lisbonPlan });
    expect(response.status).toBe(201);

    // Oracle is an independent service-role read, not the response body.
    const trips = await readTrips(user.id);
    expect(trips).toHaveLength(1);
    expect(trips[0].city).toBe("Lisbon");
    expect(trips[0].day_count).toBe(2);
    expect(trips[0].user_id).toBe(user.id);

    const points = await readPoints(user.id);
    expect(points).toHaveLength(5);
    expect(new Set(points.map((p) => p.day_number))).toEqual(new Set([1, 2]));
    for (const point of points) {
      expect(point.trip_id).toBe(trips[0].id);
      expect(point.user_id).toBe(user.id);
    }

    const day1 = points.filter((p) => p.day_number === 1);
    const day2 = points.filter((p) => p.day_number === 2);
    expect(day1.map((p) => p.order_index)).toEqual([0, 1, 2]);
    expect(day2.map((p) => p.order_index)).toEqual([0, 1]);
    expect(day1.map((p) => p.name)).toEqual(["Belem Tower", "Jeronimos Monastery", "Pasteis de Belem"]);
    expect(day2.map((p) => p.name)).toEqual(["Alfama", "Sao Jorge Castle"]);

    expect(day1[0].description).toBe("Riverside fortress");
    expect(day1[0].latitude).toBeCloseTo(38.6916, 4);
    expect(day1[0].longitude).toBeCloseTo(-9.216, 4);
    expect(day2[1].latitude).toBeCloseTo(38.7139, 4);
    expect(day2[1].longitude).toBeCloseTo(-9.1334, 4);

    // Omitted optional fields are stored as NULL.
    expect(day1[2].description).toBeNull();
    expect(day1[2].latitude).toBeNull();
    expect(day1[2].longitude).toBeNull();
    expect(day2[1].description).toBeNull();
  });

  it("accepting the same plan twice creates two trips and leaves the first unchanged", async () => {
    const first = await callSave(route, { user: { id: user.id }, body: lisbonPlan });
    expect(first.status).toBe(201);
    const [firstTrip] = await readTrips(user.id);
    const firstPointsBefore = (await readPoints(user.id)).filter((p) => p.trip_id === firstTrip.id);
    expect(firstPointsBefore).toHaveLength(5);

    const second = await callSave(route, { user: { id: user.id }, body: lisbonPlan });
    expect(second.status).toBe(201);

    const trips = await readTrips(user.id);
    expect(trips).toHaveLength(2);
    const secondTrip = trips.find((t) => t.id !== firstTrip.id);
    expect(secondTrip).toBeDefined();

    // The first trip is exactly as it was right after the first save.
    const firstAfter = trips.find((t) => t.id === firstTrip.id);
    expect(firstAfter).toEqual(firstTrip);
    expect(firstAfter?.city).toBe("Lisbon");
    expect(firstAfter?.day_count).toBe(2);

    const points = await readPoints(user.id);
    expect(points).toHaveLength(10);
    expect(points.filter((p) => p.trip_id === firstTrip.id)).toEqual(firstPointsBefore);
    expect(points.filter((p) => p.trip_id === secondTrip?.id)).toHaveLength(5);
  });

  describe("rejected input persists nothing", () => {
    const rejected: {
      name: string;
      status: number;
      error: string;
      body?: unknown;
      rawBody?: string;
      anonymous?: boolean;
    }[] = [
      { name: "invalid JSON", status: 400, error: "invalid_json", rawBody: "{not json" },
      {
        name: "day gap (days 1 and 3 for day_count 3)",
        status: 400,
        error: "invalid_input",
        body: {
          city: "Lisbon",
          day_count: 3,
          days: [
            { day_number: 1, points: [{ name: "A" }] },
            { day_number: 3, points: [{ name: "B" }] },
          ],
        },
      },
      {
        name: "day_count not matching the days",
        status: 400,
        error: "invalid_input",
        body: { city: "Lisbon", day_count: 2, days: [{ day_number: 1, points: [{ name: "A" }] }] },
      },
      {
        name: "21 points in one day",
        status: 400,
        error: "invalid_input",
        body: {
          city: "Lisbon",
          day_count: 1,
          days: [{ day_number: 1, points: Array.from({ length: 21 }, (_, i) => ({ name: `P${i}` })) }],
        },
      },
      {
        name: "empty city",
        status: 400,
        error: "invalid_input",
        body: { city: "", day_count: 1, days: [{ day_number: 1, points: [{ name: "A" }] }] },
      },
      { name: "no signed-in user", status: 401, error: "unauthorized", body: lisbonPlan, anonymous: true },
    ];

    it.each(rejected)("$name -> $status and 0 rows", async ({ status, error, body, rawBody, anonymous }) => {
      const response = await callSave(route, { user: anonymous ? null : { id: user.id }, body, rawBody });
      expect(response.status).toBe(status);
      expect(((await response.json()) as { error: string }).error).toBe(error);
      expect(await readTrips(user.id)).toHaveLength(0);
      expect(await readPoints(user.id)).toHaveLength(0);
    });
  });
});
