import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  adminClient,
  callWithBody,
  createTestUser,
  deleteTripsOf,
  loadPointWriteRoutes,
  readPoints,
  type TestUser,
} from "../helpers/supabase-db";

// S-02: add and edit a point. Oracle is always an independent service-role read; the routes run with the
// user's OWN Supabase client, so RLS is what stops user B. Expected values are literals written from the
// contract, never imported from route code.
//
// Observed (see trips-isolation.test.ts): a foreign INSERT is rejected by RLS WITH CHECK with 42501;
// a foreign UPDATE matches 0 rows, and the route answers 404.

describe("POST /api/trips/:id/points and PATCH /points/:pointId against local Supabase", () => {
  let a: TestUser;
  let b: TestUser;
  let tripId: string;

  // One A and one B per file keeps sign-ups under the local auth rate limit; rows are reset per test.
  beforeAll(async () => {
    a = await createTestUser();
    b = await createTestUser();
  });

  beforeEach(async () => {
    const trip = await adminClient()
      .from("trips")
      .insert({ user_id: a.id, city: "Lisbon", day_count: 2 })
      .select()
      .single();
    if (trip.error) throw new Error(`seed trip failed: ${trip.error.message}`);
    tripId = trip.data.id;
    const points = await adminClient()
      .from("trip_points")
      .insert([
        { trip_id: tripId, user_id: a.id, day_number: 1, order_index: 0, name: "Belem Tower", description: "Tower" },
        { trip_id: tripId, user_id: a.id, day_number: 1, order_index: 3, name: "Alfama" },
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

  async function expectSeedUntouched() {
    const points = await readPoints(a.id);
    expect(points.map((point) => [point.day_number, point.order_index, point.name, point.description])).toEqual([
      [1, 0, "Belem Tower", "Tower"],
      [1, 3, "Alfama", null],
    ]);
  }

  it("positive control: A adds a point; it lands after the day's highest order_index, owned by A", async () => {
    const routes = await loadPointWriteRoutes(() => a.client);

    const response = await callWithBody(routes.addPoint, {
      user: { id: a.id },
      params: { id: tripId },
      method: "POST",
      body: { day_number: 1, name: "  Sintra  ", description: "Day trip" },
    });

    expect(response.status).toBe(201);
    const body = (await response.json()) as { name: string; order_index: number };
    expect(body.name).toBe("Sintra");
    expect(body.order_index).toBe(4);
    const points = await readPoints(a.id);
    expect(points.map((point) => [point.day_number, point.order_index, point.name])).toEqual([
      [1, 0, "Belem Tower"],
      [1, 3, "Alfama"],
      [1, 4, "Sintra"],
    ]);
    const added = points[2];
    expect(added.user_id).toBe(a.id);
    expect(added.trip_id).toBe(tripId);
    expect(added.description).toBe("Day trip");
    expect(added.latitude).toBeNull();
    expect(added.longitude).toBeNull();
  });

  it("adding to an empty day starts at order_index 0 and an empty description is stored as null", async () => {
    const routes = await loadPointWriteRoutes(() => a.client);

    const response = await callWithBody(routes.addPoint, {
      user: { id: a.id },
      params: { id: tripId },
      method: "POST",
      body: { day_number: 2, name: "Sintra", description: "" },
    });

    expect(response.status).toBe(201);
    const added = (await readPoints(a.id)).find((point) => point.name === "Sintra");
    expect(added?.day_number).toBe(2);
    expect(added?.order_index).toBe(0);
    expect(added?.description).toBeNull();
  });

  it("a day beyond the trip's day_count is rejected with 400 and nothing is inserted", async () => {
    const routes = await loadPointWriteRoutes(() => a.client);

    const response = await callWithBody(routes.addPoint, {
      user: { id: a.id },
      params: { id: tripId },
      method: "POST",
      body: { day_number: 3, name: "Nowhere" },
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_day" });
    await expectSeedUntouched();
  });

  it("the 21st point on a day is rejected with 400, the 20th is accepted", async () => {
    const routes = await loadPointWriteRoutes(() => a.client);
    const filler = Array.from({ length: 17 }, (_, index) => ({
      trip_id: tripId,
      user_id: a.id,
      day_number: 1,
      order_index: 10 + index,
      name: `Filler ${index}`,
    }));
    const seeded = await adminClient().from("trip_points").insert(filler);
    if (seeded.error) throw new Error(`seed filler failed: ${seeded.error.message}`);

    const twentieth = await callWithBody(routes.addPoint, {
      user: { id: a.id },
      params: { id: tripId },
      method: "POST",
      body: { day_number: 1, name: "Twentieth" },
    });
    expect(twentieth.status).toBe(201);
    const twentyFirst = await callWithBody(routes.addPoint, {
      user: { id: a.id },
      params: { id: tripId },
      method: "POST",
      body: { day_number: 1, name: "Twenty first" },
    });

    expect(twentyFirst.status).toBe(400);
    expect(await twentyFirst.json()).toEqual({ error: "day_full" });
    const day1 = (await readPoints(a.id)).filter((point) => point.day_number === 1);
    expect(day1).toHaveLength(20);
    expect(day1.some((point) => point.name === "Twenty first")).toBe(false);
  });

  it("B cannot add a point to A's trip: 404, and nothing changes", async () => {
    const routes = await loadPointWriteRoutes(() => b.client);

    const response = await callWithBody(routes.addPoint, {
      user: { id: b.id },
      params: { id: tripId },
      method: "POST",
      body: { day_number: 1, name: "Planted" },
    });

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
    await expectSeedUntouched();
  });

  it("B cannot insert a point into A's trip even straight through the database client (42501)", async () => {
    // The trigger rewrites user_id to A (the trip's owner), so B's WITH CHECK (auth.uid() = user_id) fails.
    const result = await b.client
      .from("trip_points")
      .insert({ trip_id: tripId, user_id: b.id, day_number: 1, order_index: 9, name: "Planted" });

    expect(result.error?.code).toBe("42501");
    await expectSeedUntouched();
  });

  it("the user_id trigger keeps A as the owner of an added point whatever the caller passes", async () => {
    // A inserts with someone else's id as user_id; the trigger replaces it with the trip owner (A).
    const result = await a.client
      .from("trip_points")
      .insert({ trip_id: tripId, user_id: b.id, day_number: 2, order_index: 0, name: "Mine" })
      .select()
      .single();

    expect(result.error).toBeNull();
    expect(result.data?.user_id).toBe(a.id);
    expect((await readPoints(b.id)).length).toBe(0);
  });

  it("positive control: A edits a point's name and description; order and day stay", async () => {
    const routes = await loadPointWriteRoutes(() => a.client);
    const target = await pointId("Alfama");

    const response = await callWithBody(routes.editPoint, {
      user: { id: a.id },
      params: { id: tripId, pointId: target },
      method: "PATCH",
      body: { name: "Alfama district", description: "Old quarter" },
    });

    expect(response.status).toBe(200);
    const body = (await response.json()) as { id: string; name: string };
    expect(body.id).toBe(target);
    expect(body.name).toBe("Alfama district");
    const points = await readPoints(a.id);
    expect(points.map((point) => [point.day_number, point.order_index, point.name, point.description])).toEqual([
      [1, 0, "Belem Tower", "Tower"],
      [1, 3, "Alfama district", "Old quarter"],
    ]);
  });

  it("editing with an empty description clears it to null", async () => {
    const routes = await loadPointWriteRoutes(() => a.client);
    const target = await pointId("Belem Tower");

    const response = await callWithBody(routes.editPoint, {
      user: { id: a.id },
      params: { id: tripId, pointId: target },
      method: "PATCH",
      body: { name: "Belem Tower", description: "" },
    });

    expect(response.status).toBe(200);
    expect((await readPoints(a.id))[0].description).toBeNull();
  });

  it("B cannot edit A's point: 404, and the row is unchanged", async () => {
    const routes = await loadPointWriteRoutes(() => b.client);
    const target = await pointId("Alfama");

    const response = await callWithBody(routes.editPoint, {
      user: { id: b.id },
      params: { id: tripId, pointId: target },
      method: "PATCH",
      body: { name: "Hacked", description: "Hacked" },
    });

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
    await expectSeedUntouched();
  });

  it("editing a point through a different trip id, or an unknown point id, answers 404 and changes nothing", async () => {
    const routes = await loadPointWriteRoutes(() => a.client);
    const otherTrip = await adminClient()
      .from("trips")
      .insert({ user_id: a.id, city: "Porto", day_count: 1 })
      .select()
      .single();
    if (otherTrip.error) throw new Error(`seed trip failed: ${otherTrip.error.message}`);
    const target = await pointId("Alfama");

    const wrongTrip = await callWithBody(routes.editPoint, {
      user: { id: a.id },
      params: { id: otherTrip.data.id, pointId: target },
      method: "PATCH",
      body: { name: "Moved" },
    });
    const unknown = await callWithBody(routes.editPoint, {
      user: { id: a.id },
      params: { id: tripId, pointId: randomUUID() },
      method: "PATCH",
      body: { name: "Ghost" },
    });

    expect(wrongTrip.status).toBe(404);
    expect(unknown.status).toBe(404);
    await expectSeedUntouched();
  });

  it("an edit that tries to move a point (day_number, order_index) is rejected and nothing changes", async () => {
    const routes = await loadPointWriteRoutes(() => a.client);
    const target = await pointId("Alfama");

    const response = await callWithBody(routes.editPoint, {
      user: { id: a.id },
      params: { id: tripId, pointId: target },
      method: "PATCH",
      body: { name: "Alfama", day_number: 2, order_index: 0 },
    });

    expect(response.status).toBe(400);
    await expectSeedUntouched();
  });
});
