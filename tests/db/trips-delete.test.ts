import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  adminClient,
  callDelete,
  createTestUser,
  deleteTripsOf,
  loadDeleteRoutes,
  readPoints,
  readTrips,
  type TestUser,
} from "../helpers/supabase-db";

// S-03: delete a point or a trip. Oracle is always an independent service-role read; the routes run
// with the user's OWN Supabase client, so RLS is what stops user B (it returns 0 rows, not an error).
// Expected values are literals written from the contract, never imported from route code.

describe("DELETE /api/trips/:id and /points/:pointId against local Supabase", () => {
  let a: TestUser;
  let b: TestUser;
  let tripId: string;
  let otherTripId: string;

  // One A and one B per file keeps sign-ups under the local auth rate limit; rows are reset per test.
  beforeAll(async () => {
    a = await createTestUser();
    b = await createTestUser();
  });

  beforeEach(async () => {
    const trips = await adminClient()
      .from("trips")
      .insert([
        { user_id: a.id, city: "Lisbon", day_count: 2 },
        { user_id: a.id, city: "Porto", day_count: 1 },
      ])
      .select();
    if (trips.error) throw new Error(`seed trips failed: ${trips.error.message}`);
    const lisbon = trips.data.find((trip) => trip.city === "Lisbon");
    const porto = trips.data.find((trip) => trip.city === "Porto");
    if (!lisbon || !porto) throw new Error("seed trips missing");
    tripId = lisbon.id;
    otherTripId = porto.id;
    const points = await adminClient()
      .from("trip_points")
      .insert([
        { trip_id: tripId, user_id: a.id, day_number: 1, order_index: 0, name: "Belem Tower" },
        { trip_id: tripId, user_id: a.id, day_number: 1, order_index: 1, name: "Alfama" },
        { trip_id: tripId, user_id: a.id, day_number: 2, order_index: 0, name: "Sintra" },
        { trip_id: otherTripId, user_id: a.id, day_number: 1, order_index: 0, name: "Ribeira" },
      ]);
    if (points.error) throw new Error(`seed points failed: ${points.error.message}`);
  });

  afterEach(async () => {
    await deleteTripsOf(a.id);
    await deleteTripsOf(b.id);
  });

  afterAll(async () => {
    await a.cleanup();
    await b.cleanup();
  });

  async function pointId(name: string): Promise<string> {
    const found = (await readPoints(a.id)).find((point) => point.name === name);
    if (!found) throw new Error(`seed point ${name} missing`);
    return found.id;
  }

  async function expectEverythingUntouched() {
    expect((await readTrips(a.id)).map((trip) => trip.city).sort()).toEqual(["Lisbon", "Porto"]);
    expect((await readPoints(a.id)).map((point) => point.name).sort()).toEqual([
      "Alfama",
      "Belem Tower",
      "Ribeira",
      "Sintra",
    ]);
  }

  it("positive control: A deletes own point; only that row goes", async () => {
    const routes = await loadDeleteRoutes(() => a.client);
    const target = await pointId("Alfama");

    const response = await callDelete(routes.deletePoint, {
      user: { id: a.id },
      params: { id: tripId, pointId: target },
    });

    expect(response.status).toBe(204);
    expect((await readPoints(a.id)).map((point) => point.name).sort()).toEqual(["Belem Tower", "Ribeira", "Sintra"]);
    expect(await readTrips(a.id)).toHaveLength(2);
  });

  it("deleting a trip removes its points and leaves the other trip untouched", async () => {
    const routes = await loadDeleteRoutes(() => a.client);

    const response = await callDelete(routes.deleteTrip, { user: { id: a.id }, params: { id: tripId } });

    expect(response.status).toBe(204);
    expect((await readTrips(a.id)).map((trip) => trip.city)).toEqual(["Porto"]);
    expect((await readPoints(a.id)).map((point) => point.name)).toEqual(["Ribeira"]);
  });

  it("deleting a point through a different trip id deletes nothing and answers 404", async () => {
    const routes = await loadDeleteRoutes(() => a.client);
    const target = await pointId("Alfama");

    const response = await callDelete(routes.deletePoint, {
      user: { id: a.id },
      params: { id: otherTripId, pointId: target },
    });

    expect(response.status).toBe(404);
    await expectEverythingUntouched();
  });

  it("B cannot delete A's point: 404, and the row survives", async () => {
    const routes = await loadDeleteRoutes(() => b.client);
    const target = await pointId("Alfama");

    const response = await callDelete(routes.deletePoint, {
      user: { id: b.id },
      params: { id: tripId, pointId: target },
    });

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
    await expectEverythingUntouched();
  });

  it("B cannot delete A's trip: 404, and the trip and its points survive", async () => {
    const routes = await loadDeleteRoutes(() => b.client);

    const response = await callDelete(routes.deleteTrip, { user: { id: b.id }, params: { id: tripId } });

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
    await expectEverythingUntouched();
  });

  it("an unknown trip or point id answers 404 and deletes nothing", async () => {
    const routes = await loadDeleteRoutes(() => a.client);

    const trip = await callDelete(routes.deleteTrip, { user: { id: a.id }, params: { id: randomUUID() } });
    const point = await callDelete(routes.deletePoint, {
      user: { id: a.id },
      params: { id: tripId, pointId: randomUUID() },
    });

    expect(trip.status).toBe(404);
    expect(point.status).toBe(404);
    await expectEverythingUntouched();
  });
});
