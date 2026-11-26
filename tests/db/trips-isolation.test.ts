import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  adminClient,
  anonClient,
  callList,
  callSave,
  createTestUser,
  deleteTripsOf,
  loadTripsRoutes,
  readPoints,
  readTrips,
  type TestUser,
} from "../helpers/supabase-db";

// Risk #3: user B cannot read, change or delete user A's plan, even knowing its identifiers.
// Oracle is always an independent service-role read. RLS tests use the user's OWN Supabase client,
// never GET /api/trips, because that route also filters `.eq("user_id")` and would pass without RLS.
// Expected values are literals written from the contract, never imported from route code.
//
// Observed error shapes (local Supabase): a foreign INSERT is rejected by RLS WITH CHECK with
// Postgres code 42501; foreign SELECT/UPDATE/DELETE return an empty result, not an error.

const bPlan = {
  city: "Porto",
  day_count: 1,
  days: [{ day_number: 1, points: [{ name: "Ribeira" }] }],
};

describe("data isolation (RLS) against local Supabase", () => {
  let a: TestUser;
  let b: TestUser;
  let aTripId: string;
  let aPointId: string;

  // One A and one B per file keeps sign-ups under the local auth rate limit; rows are reset per test.
  beforeAll(async () => {
    a = await createTestUser();
    b = await createTestUser();
  });

  beforeEach(async () => {
    const { data: trip, error: tripError } = await adminClient()
      .from("trips")
      .insert({ user_id: a.id, city: "Lisbon", day_count: 1 })
      .select()
      .single();
    if (tripError) throw new Error(`seed trip failed: ${tripError.message}`);
    aTripId = trip.id;
    const { data: point, error: pointError } = await adminClient()
      .from("trip_points")
      .insert({ trip_id: aTripId, user_id: a.id, day_number: 1, order_index: 0, name: "Belem Tower" })
      .select()
      .single();
    if (pointError) throw new Error(`seed point failed: ${pointError.message}`);
    aPointId = point.id;
  });

  afterEach(async () => {
    await deleteTripsOf(a.id);
    await deleteTripsOf(b.id);
  });

  afterAll(async () => {
    await a.cleanup();
    await b.cleanup();
  });

  async function expectATripUntouched() {
    const trips = await readTrips(a.id);
    expect(trips).toHaveLength(1);
    expect(trips[0].id).toBe(aTripId);
    expect(trips[0].city).toBe("Lisbon");
    expect(trips[0].user_id).toBe(a.id);
    const points = await readPoints(a.id);
    expect(points).toHaveLength(1);
    expect(points[0].id).toBe(aPointId);
    expect(points[0].name).toBe("Belem Tower");
    expect(points[0].trip_id).toBe(aTripId);
  }

  async function createBTripWithPoint() {
    const trip = await b.client.from("trips").insert({ user_id: b.id, city: "Porto", day_count: 1 }).select().single();
    if (trip.error) throw new Error(`B trip insert failed: ${trip.error.message}`);
    const point = await b.client
      .from("trip_points")
      .insert({ trip_id: trip.data.id, user_id: b.id, day_number: 1, order_index: 0, name: "Ribeira" })
      .select()
      .single();
    if (point.error) throw new Error(`B point insert failed: ${point.error.message}`);
    return { tripId: trip.data.id, pointId: point.data.id };
  }

  it("positive control: A reads and updates own trip and point", async () => {
    const trips = await a.client.from("trips").select("*").eq("id", aTripId);
    expect(trips.error).toBeNull();
    expect(trips.data).toHaveLength(1);
    const points = await a.client.from("trip_points").select("*").eq("id", aPointId);
    expect(points.error).toBeNull();
    expect(points.data).toHaveLength(1);

    const updated = await a.client.from("trips").update({ city: "Lisbon2" }).eq("id", aTripId).select();
    expect(updated.error).toBeNull();
    expect(updated.data).toHaveLength(1);
    expect((await readTrips(a.id))[0].city).toBe("Lisbon2");
  });

  it("B cannot read A's trip or points by known id", async () => {
    const trips = await b.client.from("trips").select("*").eq("id", aTripId);
    expect(trips.error).toBeNull();
    expect(trips.data).toEqual([]);
    const points = await b.client.from("trip_points").select("*").eq("id", aPointId);
    expect(points.error).toBeNull();
    expect(points.data).toEqual([]);
    const all = await b.client.from("trips").select("*");
    expect(all.data).toEqual([]);
  });

  it("anon (no session) cannot read A's trip or points", async () => {
    // Observed (local Supabase): no policy grants the anon role, and PostgREST answers 200 with an empty set, not an error.
    const trips = await anonClient().from("trips").select("*").eq("id", aTripId);
    expect(trips.error).toBeNull();
    expect(trips.data).toEqual([]);
    const points = await anonClient().from("trip_points").select("*").eq("id", aPointId);
    expect(points.error).toBeNull();
    expect(points.data).toEqual([]);
  });

  it("B cannot change A's trip or point (update affects 0 rows)", async () => {
    const trip = await b.client.from("trips").update({ city: "Hacked" }).eq("id", aTripId).select();
    expect(trip.data ?? []).toEqual([]);
    const point = await b.client.from("trip_points").update({ name: "Hacked" }).eq("id", aPointId).select();
    expect(point.data ?? []).toEqual([]);
    await expectATripUntouched();
  });

  it("B cannot delete A's trip or point (delete affects 0 rows)", async () => {
    const point = await b.client.from("trip_points").delete().eq("id", aPointId).select();
    expect(point.data ?? []).toEqual([]);
    const trip = await b.client.from("trips").delete().eq("id", aTripId).select();
    expect(trip.data ?? []).toEqual([]);
    await expectATripUntouched();
  });

  it("B cannot attach a point to A's trip", async () => {
    // The trigger rewrites user_id to A (the trip's owner), so B's WITH CHECK (auth.uid() = user_id) must fail.
    // No .select(): RETURNING would also hit the select policy and mask a loosened insert/update policy.
    const result = await b.client
      .from("trip_points")
      .insert({ trip_id: aTripId, user_id: b.id, day_number: 1, order_index: 1, name: "Planted" });
    expect(result.error).not.toBeNull();
    expect(result.error?.code).toBe("42501");
    await expectATripUntouched();
  });

  it("B cannot create a trip owned by A", async () => {
    const result = await b.client.from("trips").insert({ user_id: a.id, city: "Planted", day_count: 1 });
    expect(result.error?.code).toBe("42501");
    await expectATripUntouched();
  });

  it("anon cannot create a trip", async () => {
    const result = await anonClient().from("trips").insert({ user_id: a.id, city: "Planted", day_count: 1 });
    expect(result.error).not.toBeNull();
    await expectATripUntouched();
  });

  it("B cannot hand its own trip to A (update user_id is rejected)", async () => {
    const own = await createBTripWithPoint();
    const result = await b.client.from("trips").update({ user_id: a.id }).eq("id", own.tripId);
    expect(result.error).not.toBeNull();
    const after = await readTrips(b.id);
    expect(after).toHaveLength(1);
    expect(after[0].user_id).toBe(b.id);
  });

  it("B cannot move its own point under A's trip (update trip_id is rejected)", async () => {
    const own = await createBTripWithPoint();
    const result = await b.client.from("trip_points").update({ trip_id: aTripId }).eq("id", own.pointId);
    expect(result.error).not.toBeNull();
    const points = await readPoints(b.id);
    expect(points).toHaveLength(1);
    expect(points[0].trip_id).toBe(own.tripId);
    expect(await readPoints(a.id)).toHaveLength(1);
  });

  it("GET /api/trips as B returns only B's trips, never A's", async () => {
    const routes = await loadTripsRoutes(() => b.client);
    const saved = await callSave(routes.POST, { user: { id: b.id }, body: bPlan });
    expect(saved.status).toBe(201);

    const response = await callList(routes.GET, { user: { id: b.id } });
    expect(response.status).toBe(200);
    const list = (await response.json()) as { city: string; user_id: string }[];
    expect(list).toHaveLength(1);
    expect(list[0].city).toBe("Porto");
    expect(list[0].user_id).toBe(b.id);
  });

  it("POST /api/trips as B never produces a row owned by A", async () => {
    const routes = await loadTripsRoutes(() => b.client);
    const saved = await callSave(routes.POST, { user: { id: b.id }, body: bPlan });
    expect(saved.status).toBe(201);
    expect(await readTrips(b.id)).toHaveLength(1);
    await expectATripUntouched();
  });
});
