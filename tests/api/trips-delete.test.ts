import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { APIRoute } from "astro";

type RouteContext = Parameters<APIRoute>[0];

interface DeleteResult {
  data: { id: string }[] | null;
  error: { message: string; code?: string } | null;
}

interface FakeSupabase {
  client: { from: ReturnType<typeof vi.fn> };
  /** Every call made on the delete chain, in order: ["from", table], ["delete"], ["eq", column, value], ["select", columns]. */
  calls: unknown[][];
}

/** A Supabase stand-in whose `.from(...).delete().eq(...).select(...)` chain resolves to `result`. */
function fakeSupabase(result: DeleteResult): FakeSupabase {
  const calls: unknown[][] = [];
  const chain = {
    delete: () => {
      calls.push(["delete"]);
      return chain;
    },
    eq: (column: string, value: string) => {
      calls.push(["eq", column, value]);
      return chain;
    },
    select: (columns: string) => {
      calls.push(["select", columns]);
      return Promise.resolve(result);
    },
  };
  const from = vi.fn((table: string) => {
    calls.push(["from", table]);
    return chain;
  });
  return { client: { from }, calls };
}

interface LoadedRoutes {
  deleteTrip: APIRoute;
  deletePoint: APIRoute;
  createClient: ReturnType<typeof vi.fn>;
}

async function loadRoutes(clientFactory: () => unknown): Promise<LoadedRoutes> {
  vi.resetModules();
  const createClient = vi.fn(clientFactory);
  vi.doMock("@/lib/supabase", () => ({ createClient }));
  const trip = await import("@/pages/api/trips/[id]");
  const point = await import("@/pages/api/trips/[id]/points/[pointId]");
  return { deleteTrip: trip.DELETE, deletePoint: point.DELETE, createClient };
}

function makeContext(options: { user?: boolean; params: Record<string, string> }): RouteContext {
  return {
    locals: { user: options.user === false ? null : { id: "user-1" } },
    params: options.params,
    request: new Request("http://localhost/api/trips", { method: "DELETE" }),
    cookies: {},
  } as unknown as RouteContext;
}

const tripId = randomUUID();
const pointId = randomUUID();

const routeCases: {
  name: string;
  pick: (routes: LoadedRoutes) => APIRoute;
  params: Record<string, string>;
  badParams: { name: string; params: Record<string, string> }[];
  event: string;
}[] = [
  {
    name: "DELETE /api/trips/:id",
    pick: (routes: LoadedRoutes) => routes.deleteTrip,
    params: { id: tripId },
    badParams: [
      { name: "a non-UUID trip id", params: { id: "not-a-uuid" } },
      { name: "an empty trip id", params: { id: "" } },
    ],
    event: "trips.delete.failed",
  },
  {
    name: "DELETE /api/trips/:id/points/:pointId",
    pick: (routes: LoadedRoutes) => routes.deletePoint,
    params: { id: tripId, pointId },
    badParams: [
      { name: "a non-UUID trip id", params: { id: "not-a-uuid", pointId } },
      { name: "a non-UUID point id", params: { id: tripId, pointId: "42" } },
      { name: "a missing point id", params: { id: tripId } },
    ],
    event: "trips.points.delete.failed",
  },
];

describe.each(routeCases)("$name", ({ pick, params, badParams, event }) => {
  afterEach(() => {
    vi.doUnmock("@/lib/supabase");
    vi.restoreAllMocks();
  });

  it("returns 401 without a signed-in user and never opens a Supabase client", async () => {
    const routes = await loadRoutes(() => fakeSupabase({ data: [{ id: pointId }], error: null }).client);

    const response = await pick(routes)(makeContext({ user: false, params }));

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
    expect(routes.createClient).not.toHaveBeenCalled();
  });

  it.each(badParams)("returns 400 invalid_input for $name", async ({ params: bad }) => {
    const routes = await loadRoutes(() => fakeSupabase({ data: [{ id: pointId }], error: null }).client);

    const response = await pick(routes)(makeContext({ params: bad }));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_input" });
    expect(routes.createClient).not.toHaveBeenCalled();
  });

  it("returns 500 supabase_not_configured when no client can be created", async () => {
    const routes = await loadRoutes(() => null);

    const response = await pick(routes)(makeContext({ params }));

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "supabase_not_configured" });
  });

  it("returns 404 not_found when the delete matched zero rows (unknown or foreign id)", async () => {
    const routes = await loadRoutes(() => fakeSupabase({ data: [], error: null }).client);

    const response = await pick(routes)(makeContext({ params }));

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });

  it("returns 204 with an empty body when a row was deleted", async () => {
    const routes = await loadRoutes(() => fakeSupabase({ data: [{ id: pointId }], error: null }).client);

    const response = await pick(routes)(makeContext({ params }));

    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
  });

  it("returns 500 delete_failed with a body free of upstream text, and logs the failure", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const marker = "UPSTREAM-ERROR-MARKER-5c1e";
    const fake = fakeSupabase({ data: null, error: { message: `${marker} permission denied`, code: "XX000" } });
    const routes = await loadRoutes(() => fake.client);

    const response = await pick(routes)(makeContext({ params }));

    expect(response.status).toBe(500);
    const text = await response.text();
    expect(text).toBe('{"error":"delete_failed"}');
    expect(text).not.toContain(marker);
    const [[line]] = spy.mock.calls;
    expect(JSON.parse(String(line))).toMatchObject({ event });
  });
});

describe("what the delete routes ask Supabase for", () => {
  afterEach(() => {
    vi.doUnmock("@/lib/supabase");
  });

  it("deletes a trip by id and asks for the deleted rows back", async () => {
    const fake = fakeSupabase({ data: [{ id: tripId }], error: null });
    const routes = await loadRoutes(() => fake.client);

    await routes.deleteTrip(makeContext({ params: { id: tripId } }));

    expect(fake.calls).toEqual([["from", "trips"], ["delete"], ["eq", "id", tripId], ["select", "id"]]);
  });

  it("deletes a point matching BOTH its id and its trip id, so the wrong trip deletes nothing", async () => {
    const fake = fakeSupabase({ data: [{ id: pointId }], error: null });
    const routes = await loadRoutes(() => fake.client);

    await routes.deletePoint(makeContext({ params: { id: tripId, pointId } }));

    expect(fake.calls).toEqual([
      ["from", "trip_points"],
      ["delete"],
      ["eq", "id", pointId],
      ["eq", "trip_id", tripId],
      ["select", "id"],
    ]);
  });
});
