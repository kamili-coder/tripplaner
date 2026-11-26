import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  callSave,
  createTestUser,
  deleteTripsOf,
  loadSaveRoute,
  readPoints,
  readTrips,
  type TestUser,
} from "../helpers/supabase-db";

// Expected values are literals from the contract (Risk #2): a failed save must not leave partial data.
const onePointPlan = (name: string) => ({
  city: "Porto",
  day_count: 1,
  days: [{ day_number: 1, points: [{ name }, { name: "Ribeira" }] }],
});

async function errorBody(response: Response) {
  return (await response.json()) as { error: string };
}

describe("POST /api/trips mid-write failures", () => {
  // One shared user (fewer sign-ups, see the local auth rate limit); the failing-fetch test needs its own client.
  let user: TestUser;

  beforeAll(async () => {
    user = await createTestUser();
  });

  afterEach(async () => {
    await deleteTripsOf(user.id);
  });

  afterAll(async () => {
    await user.cleanup();
  });

  it("a database rejection of the points insert leaves 0 trips and 0 points", async () => {
    const route = await loadSaveRoute(() => user.client);

    // zod accepts any non-empty string; Postgres `text` rejects the NUL character.
    const response = await callSave(route, { user: { id: user.id }, body: onePointPlan("Bad\u0000Name") });

    expect(response.status).toBe(500);
    expect((await errorBody(response)).error).toBe("save_failed");
    expect(await readTrips(user.id)).toHaveLength(0);
    expect(await readPoints(user.id)).toHaveLength(0);
  });

  // KNOWN GAP: the save is not transactional (trip insert, then points insert, then best-effort
  // cleanup). Once it becomes a single RPC/transaction, flip these two tests to expect 0 trips.
  // See research.md and the "Phase 2" notes in context/foundation/test-plan.md §6.6.
  it("KNOWN GAP: an exception after the trip insert leaves an orphan trip (1 trip, 0 points)", async () => {
    const real = user.client;
    // Client-level throw: from("trip_points") explodes, so the route reaches its catch block, which has no cleanup.
    const throwing = new Proxy(real, {
      get(target, prop, receiver) {
        if (prop === "from") {
          return (table: string) => {
            if (table === "trip_points") throw new Error("boom");
            return target.from(table as "trips");
          };
        }
        return Reflect.get(target, prop, receiver) as unknown;
      },
    });
    const route = await loadSaveRoute(() => throwing);

    const response = await callSave(route, { user: { id: user.id }, body: onePointPlan("Se Cathedral") });

    expect(response.status).toBe(500);
    expect((await errorBody(response)).error).toBe("unexpected_error");
    expect(await readTrips(user.id)).toHaveLength(1);
    expect(await readPoints(user.id)).toHaveLength(0);
  });

  it("KNOWN GAP: a failed cleanup after a failed points insert leaves an orphan trip (1 trip, 0 points)", async () => {
    // Fails the trip_points insert and the trips delete at the HTTP edge; everything else is real.
    const failing: typeof fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
      const breaksPoints = url.pathname.endsWith("/rest/v1/trip_points") && method === "POST";
      const breaksCleanup = url.pathname.endsWith("/rest/v1/trips") && method === "DELETE";
      if (breaksPoints || breaksCleanup) {
        return Promise.resolve(
          new Response(JSON.stringify({ message: "injected failure" }), {
            status: 500,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      return fetch(input, init);
    };
    const failingUser = await createTestUser({ fetch: failing });
    try {
      const route = await loadSaveRoute(() => failingUser.client);

      const response = await callSave(route, { user: { id: failingUser.id }, body: onePointPlan("Livraria Lello") });

      expect(response.status).toBe(500);
      expect((await errorBody(response)).error).toBe("save_failed");
      expect(await readTrips(failingUser.id)).toHaveLength(1);
      expect(await readPoints(failingUser.id)).toHaveLength(0);
    } finally {
      await failingUser.cleanup();
    }
  });
});
