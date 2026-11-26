import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { APIRoute } from "astro";

type RouteContext = Parameters<APIRoute>[0];

interface Result {
  data: unknown;
  error: { message: string; code?: string } | null;
}

interface FakeSupabase {
  client: { from: ReturnType<typeof vi.fn> };
  /** Every builder call in order, e.g. ["from", "trips"], ["select", "day_count"], ["eq", "id", value]. */
  calls: unknown[][];
}

/**
 * A Supabase stand-in. Every awaited chain (or `.single()` / `.maybeSingle()`) resolves to the next scripted
 * result, in order, whatever the chain looked like; `calls` records the chain so tests can assert on it.
 */
function fakeSupabase(script: Result[]): FakeSupabase {
  const calls: unknown[][] = [];
  const queue = [...script];
  const next = (): Result => {
    const result = queue.shift();
    if (!result) throw new Error("fake Supabase: more queries than scripted results");
    return result;
  };
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "insert", "update", "eq"]) {
    chain[method] = (...args: unknown[]) => {
      calls.push([method, ...args]);
      return chain;
    };
  }
  chain.single = () => Promise.resolve(next());
  chain.maybeSingle = () => Promise.resolve(next());
  chain.then = (resolve: (value: Result) => unknown, reject: (reason: unknown) => unknown) =>
    Promise.resolve(next()).then(resolve, reject);
  const from = vi.fn((table: string) => {
    calls.push(["from", table]);
    return chain;
  });
  return { client: { from }, calls };
}

interface LoadedRoutes {
  add: APIRoute;
  edit: APIRoute;
  createClient: ReturnType<typeof vi.fn>;
}

async function loadRoutes(clientFactory: () => unknown): Promise<LoadedRoutes> {
  vi.resetModules();
  const createClient = vi.fn(clientFactory);
  vi.doMock("@/lib/supabase", () => ({ createClient }));
  const add = await import("@/pages/api/trips/[id]/points/index");
  const edit = await import("@/pages/api/trips/[id]/points/[pointId]");
  return { add: add.POST, edit: edit.PATCH, createClient };
}

function makeContext(options: {
  user?: boolean;
  params: Record<string, string>;
  body?: unknown;
  rawBody?: string;
  method: string;
}): RouteContext {
  return {
    locals: { user: options.user === false ? null : { id: "user-1" } },
    params: options.params,
    request: new Request("http://localhost/api/trips", {
      method: options.method,
      headers: { "Content-Type": "application/json" },
      body: options.rawBody ?? JSON.stringify(options.body),
    }),
    cookies: {},
  } as unknown as RouteContext;
}

const tripId = randomUUID();
const pointId = randomUUID();
const tripRow: Result = { data: { day_count: 3 }, error: null };
const noPoints: Result = { data: [], error: null };

interface RouteCase {
  name: string;
  method: "POST" | "PATCH";
  pick: (routes: LoadedRoutes) => APIRoute;
  params: Record<string, string>;
  body: unknown;
  badParams: { name: string; params: Record<string, string> }[];
  badBodies: { name: string; body: unknown }[];
  event: string;
  successScript: Result[];
  failingScript: (error: Result["error"]) => Result[];
  notFoundScript: Result[];
}

const cases: RouteCase[] = [
  {
    name: "POST /api/trips/:id/points",
    method: "POST",
    pick: (routes: LoadedRoutes) => routes.add,
    params: { id: tripId },
    body: { day_number: 1, name: "Castle" },
    badParams: [
      { name: "a non-UUID trip id", params: { id: "not-a-uuid" } },
      { name: "an empty trip id", params: { id: "" } },
    ],
    badBodies: [
      { name: "an empty name", body: { day_number: 1, name: "" } },
      { name: "a whitespace-only name", body: { day_number: 1, name: "   " } },
      { name: "a name over 200 characters", body: { day_number: 1, name: "x".repeat(201) } },
      { name: "a description over 2000 characters", body: { day_number: 1, name: "A", description: "x".repeat(2001) } },
      { name: "a missing name", body: { day_number: 1 } },
      { name: "a missing day", body: { name: "A" } },
      { name: "a fractional day", body: { day_number: 1.5, name: "A" } },
      { name: "day 0", body: { day_number: 0, name: "A" } },
      { name: "coordinates (not writable)", body: { day_number: 1, name: "A", latitude: 1 } },
      { name: "a non-object body", body: [] },
    ],
    // A well-formed request that reaches Supabase, and what a failure there is logged as.
    event: "trips.points.add.failed",
    successScript: [tripRow, noPoints, { data: { id: pointId }, error: null }] as Result[],
    failingScript: (error: Result["error"]): Result[] => [tripRow, noPoints, { data: null, error }],
    notFoundScript: [{ data: null, error: null }] as Result[],
  },
  {
    name: "PATCH /api/trips/:id/points/:pointId",
    method: "PATCH",
    pick: (routes: LoadedRoutes) => routes.edit,
    params: { id: tripId, pointId },
    body: { name: "Castle", description: "Old town" },
    badParams: [
      { name: "a non-UUID trip id", params: { id: "not-a-uuid", pointId } },
      { name: "a non-UUID point id", params: { id: tripId, pointId: "42" } },
      { name: "a missing point id", params: { id: tripId } },
    ],
    badBodies: [
      { name: "an empty name", body: { name: "" } },
      { name: "a whitespace-only name", body: { name: "  " } },
      { name: "a name over 200 characters", body: { name: "x".repeat(201) } },
      { name: "a description over 2000 characters", body: { name: "A", description: "x".repeat(2001) } },
      { name: "a missing name", body: { description: "only" } },
      { name: "day_number (not writable)", body: { name: "A", day_number: 2 } },
      { name: "order_index (not writable)", body: { name: "A", order_index: 5 } },
      { name: "coordinates (not writable)", body: { name: "A", latitude: 1, longitude: 2 } },
      { name: "a non-object body", body: "text" },
    ],
    event: "trips.points.edit.failed",
    successScript: [{ data: [{ id: pointId }], error: null }] as Result[],
    failingScript: (error: Result["error"]): Result[] => [{ data: null, error }],
    notFoundScript: [{ data: [], error: null }] as Result[],
  },
];

describe.each(cases)(
  "$name",
  ({ method, pick, params, body, badParams, badBodies, event, successScript, failingScript, notFoundScript }) => {
    afterEach(() => {
      vi.doUnmock("@/lib/supabase");
      vi.restoreAllMocks();
    });

    it("returns 401 without a signed-in user and never opens a Supabase client", async () => {
      const routes = await loadRoutes(() => fakeSupabase([]).client);

      const response = await pick(routes)(makeContext({ method, user: false, params, body }));

      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "unauthorized" });
      expect(routes.createClient).not.toHaveBeenCalled();
    });

    it.each(badParams)("returns 400 invalid_input for $name", async ({ params: bad }) => {
      const routes = await loadRoutes(() => fakeSupabase([]).client);

      const response = await pick(routes)(makeContext({ method, params: bad, body }));

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid_input" });
      expect(routes.createClient).not.toHaveBeenCalled();
    });

    it("returns 400 invalid_json for a body that is not JSON", async () => {
      const routes = await loadRoutes(() => fakeSupabase([]).client);

      const response = await pick(routes)(makeContext({ method, params, rawBody: "{not json" }));

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid_json" });
      expect(routes.createClient).not.toHaveBeenCalled();
    });

    it.each(badBodies)("returns 400 invalid_input for $name", async ({ body: bad }) => {
      const routes = await loadRoutes(() => fakeSupabase([]).client);

      const response = await pick(routes)(makeContext({ method, params, body: bad }));

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid_input" });
      expect(routes.createClient).not.toHaveBeenCalled();
    });

    it("returns 500 supabase_not_configured when no client can be created", async () => {
      const routes = await loadRoutes(() => null);

      const response = await pick(routes)(makeContext({ method, params, body }));

      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: "supabase_not_configured" });
    });

    it("returns 404 not_found when nothing matched (unknown or foreign id)", async () => {
      const routes = await loadRoutes(() => fakeSupabase(notFoundScript).client);

      const response = await pick(routes)(makeContext({ method, params, body }));

      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "not_found" });
    });

    it("returns 500 save_failed with a body free of upstream text, and logs the failure", async () => {
      const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const marker = "UPSTREAM-ERROR-MARKER-77ab";
      const fake = fakeSupabase(failingScript({ message: `${marker} permission denied`, code: "XX000" }));
      const routes = await loadRoutes(() => fake.client);

      const response = await pick(routes)(makeContext({ method, params, body }));

      expect(response.status).toBe(500);
      const text = await response.text();
      expect(text).toBe('{"error":"save_failed"}');
      expect(text).not.toContain(marker);
      const [[line]] = spy.mock.calls;
      expect(JSON.parse(String(line))).toMatchObject({ event });
    });

    it("answers with the stored row on success", async () => {
      const routes = await loadRoutes(() => fakeSupabase(successScript).client);

      const response = await pick(routes)(makeContext({ method, params, body }));

      expect(response.status).toBe(method === "POST" ? 201 : 200);
      expect(await response.json()).toEqual({ id: pointId });
    });
  },
);

describe("what POST /api/trips/:id/points asks Supabase for", () => {
  afterEach(() => {
    vi.doUnmock("@/lib/supabase");
  });

  it("appends after the highest order_index of that day, with null coordinates and a trimmed name", async () => {
    const fake = fakeSupabase([
      tripRow,
      { data: [{ order_index: 0 }, { order_index: 4 }, { order_index: 2 }], error: null },
      { data: { id: pointId }, error: null },
    ]);
    const routes = await loadRoutes(() => fake.client);

    await routes.add(
      makeContext({
        method: "POST",
        params: { id: tripId },
        body: { day_number: 2, name: "  Castle  ", description: " Old " },
      }),
    );

    expect(fake.calls).toEqual([
      ["from", "trips"],
      ["select", "day_count"],
      ["eq", "id", tripId],
      ["from", "trip_points"],
      ["select", "order_index"],
      ["eq", "trip_id", tripId],
      ["eq", "day_number", 2],
      ["from", "trip_points"],
      [
        "insert",
        {
          trip_id: tripId,
          user_id: "user-1",
          day_number: 2,
          order_index: 5,
          name: "Castle",
          description: "Old",
        },
      ],
      ["select"],
    ]);
  });

  it("starts an empty day at order_index 0 and stores an empty description as null", async () => {
    const fake = fakeSupabase([tripRow, noPoints, { data: { id: pointId }, error: null }]);
    const routes = await loadRoutes(() => fake.client);

    await routes.add(
      makeContext({
        method: "POST",
        params: { id: tripId },
        body: { day_number: 3, name: "Castle", description: "  " },
      }),
    );

    expect(fake.calls).toContainEqual([
      "insert",
      { trip_id: tripId, user_id: "user-1", day_number: 3, order_index: 0, name: "Castle", description: null },
    ]);
  });

  it("returns 400 invalid_input for a day beyond the trip's day_count, without inserting", async () => {
    const fake = fakeSupabase([tripRow]);
    const routes = await loadRoutes(() => fake.client);

    const response = await routes.add(
      makeContext({ method: "POST", params: { id: tripId }, body: { day_number: 4, name: "A" } }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_input" });
    expect(fake.calls.some(([method]) => method === "insert")).toBe(false);
  });

  it("accepts the 20th point on a day and rejects the 21st with 400 invalid_input", async () => {
    const full = Array.from({ length: 20 }, (_, index) => ({ order_index: index }));
    const nineteen = full.slice(0, 19);

    const okFake = fakeSupabase([tripRow, { data: nineteen, error: null }, { data: { id: pointId }, error: null }]);
    const okRoutes = await loadRoutes(() => okFake.client);
    const ok = await okRoutes.add(
      makeContext({ method: "POST", params: { id: tripId }, body: { day_number: 1, name: "A" } }),
    );
    expect(ok.status).toBe(201);

    const fullFake = fakeSupabase([tripRow, { data: full, error: null }]);
    const fullRoutes = await loadRoutes(() => fullFake.client);
    const rejected = await fullRoutes.add(
      makeContext({ method: "POST", params: { id: tripId }, body: { day_number: 1, name: "A" } }),
    );
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toEqual({ error: "invalid_input" });
    expect(fullFake.calls.some(([method]) => method === "insert")).toBe(false);
  });
});

describe("what PATCH /api/trips/:id/points/:pointId asks Supabase for", () => {
  afterEach(() => {
    vi.doUnmock("@/lib/supabase");
  });

  it("updates only name and description, matching BOTH ids, and asks for the row back", async () => {
    const fake = fakeSupabase([{ data: [{ id: pointId }], error: null }]);
    const routes = await loadRoutes(() => fake.client);

    await routes.edit(
      makeContext({
        method: "PATCH",
        params: { id: tripId, pointId },
        body: { name: " Castle ", description: " Old town " },
      }),
    );

    expect(fake.calls).toEqual([
      ["from", "trip_points"],
      ["update", { name: "Castle", description: "Old town" }],
      ["eq", "id", pointId],
      ["eq", "trip_id", tripId],
      ["select"],
    ]);
  });

  it("clears the description for an empty string or null, and leaves it alone when omitted", async () => {
    const updates: unknown[] = [];
    for (const body of [{ name: "A", description: "" }, { name: "A", description: null }, { name: "A" }]) {
      const fake = fakeSupabase([{ data: [{ id: pointId }], error: null }]);
      const routes = await loadRoutes(() => fake.client);
      await routes.edit(makeContext({ method: "PATCH", params: { id: tripId, pointId }, body }));
      updates.push(fake.calls.find(([method]) => method === "update")?.[1]);
    }

    expect(updates).toEqual([{ name: "A", description: null }, { name: "A", description: null }, { name: "A" }]);
  });
});
