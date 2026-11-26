import { randomUUID } from "node:crypto";
import { createClient as createSupabaseClient, type SupabaseClient } from "@supabase/supabase-js";
import { vi } from "vitest";
import type { APIRoute } from "astro";
import type { Database } from "@/db/database.types";

type RouteContext = Parameters<APIRoute>[0];
type TestClient = SupabaseClient<Database>;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set. Run the DB tests through \`npm run test:db\` (needs \`npx supabase start\`).`);
  }
  return value;
}

const SUPABASE_URL = requireEnv("SUPABASE_URL");
const SUPABASE_KEY = requireEnv("SUPABASE_KEY");
const SUPABASE_SERVICE_ROLE_KEY = requireEnv("SUPABASE_SERVICE_ROLE_KEY");

// These tests create and delete users with a service-role key: refuse anything but a local stack.
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
if (!LOCAL_HOSTS.has(new URL(SUPABASE_URL).hostname)) {
  throw new Error(`Refusing to run DB tests against a non-local SUPABASE_URL (${new URL(SUPABASE_URL).hostname}).`);
}

const noSession = { auth: { persistSession: false, autoRefreshToken: false } };

/** Service-role client for independent reads and cleanup. Never used by the code under test. */
export function adminClient(): TestClient {
  return createSupabaseClient<Database>(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, noSession);
}

/** Client with no session at all (anon key only): what an unauthenticated caller can do straight against PostgREST. */
export function anonClient(): TestClient {
  return createSupabaseClient<Database>(SUPABASE_URL, SUPABASE_KEY, noSession);
}

export interface TestUser {
  id: string;
  client: TestClient;
  /** Deletes the auth user; FK cascade removes the user's trips and points. */
  cleanup: () => Promise<void>;
}

/** Fresh user per call, signed up (email confirmations are off locally) on an anon client. */
export async function createTestUser(options: { fetch?: typeof fetch } = {}): Promise<TestUser> {
  const email = `db-test-${randomUUID()}@example.com`;
  const password = `Pw-${randomUUID()}`;
  const client = createSupabaseClient<Database>(SUPABASE_URL, SUPABASE_KEY, {
    ...noSession,
    ...(options.fetch ? { global: { fetch: options.fetch } } : {}),
  });
  const { data, error } = await client.auth.signUp({ email, password });
  if (error || !data.user || !data.session) {
    // Half-succeeded sign-up (user created, no session): do not leave the user behind.
    if (data.user) await adminClient().auth.admin.deleteUser(data.user.id);
    throw new Error(`Test user sign-up failed: ${error?.message ?? "no session returned"}`);
  }
  const id = data.user.id;
  return {
    id,
    client,
    cleanup: async () => {
      const { error: deleteError } = await adminClient().auth.admin.deleteUser(id);
      if (deleteError) throw new Error(`Test user cleanup failed: ${deleteError.message}`);
    },
  };
}

/** Fresh import of the save route whose Supabase client is the one the factory returns. */
export async function loadSaveRoute(clientFactory: () => unknown): Promise<APIRoute> {
  vi.resetModules();
  vi.doMock("@/lib/supabase", () => ({ createClient: () => clientFactory() }));
  const { POST } = await import("@/pages/api/trips/index");
  return POST;
}

/** Fresh import of the trips route (GET and POST) whose Supabase client is the one the factory returns. */
export async function loadTripsRoutes(clientFactory: () => unknown): Promise<{ GET: APIRoute; POST: APIRoute }> {
  vi.resetModules();
  vi.doMock("@/lib/supabase", () => ({ createClient: () => clientFactory() }));
  const { GET, POST } = await import("@/pages/api/trips/index");
  return { GET, POST };
}

/** Fresh imports of the two DELETE routes whose Supabase client is the one the factory returns. */
export async function loadDeleteRoutes(
  clientFactory: () => unknown,
): Promise<{ deleteTrip: APIRoute; deletePoint: APIRoute }> {
  vi.resetModules();
  vi.doMock("@/lib/supabase", () => ({ createClient: () => clientFactory() }));
  const trip = await import("@/pages/api/trips/[id]");
  const point = await import("@/pages/api/trips/[id]/points/[pointId]");
  return { deleteTrip: trip.DELETE, deletePoint: point.DELETE };
}

/** Fresh imports of the add (POST) and edit (PATCH) point routes whose Supabase client is the one the factory returns. */
export async function loadPointWriteRoutes(
  clientFactory: () => unknown,
): Promise<{ addPoint: APIRoute; editPoint: APIRoute }> {
  vi.resetModules();
  vi.doMock("@/lib/supabase", () => ({ createClient: () => clientFactory() }));
  const add = await import("@/pages/api/trips/[id]/points/index");
  const edit = await import("@/pages/api/trips/[id]/points/[pointId]");
  return { addPoint: add.POST, editPoint: edit.PATCH };
}

/** Calls a route that takes a JSON body (add/edit point) with a minimal fake Astro context. */
export function callWithBody(
  route: APIRoute,
  options: { user: { id: string } | null; params: Record<string, string>; method: "POST" | "PATCH"; body: unknown },
): Promise<Response> {
  const context = {
    locals: { user: options.user },
    params: options.params,
    request: new Request("http://localhost/api/trips", {
      method: options.method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(options.body),
    }),
    cookies: {},
  } as unknown as RouteContext;
  return Promise.resolve(route(context));
}

/** Calls a DELETE route with a minimal fake Astro context. `user: null` simulates no session. */
export function callDelete(
  route: APIRoute,
  options: { user: { id: string } | null; params: Record<string, string> },
): Promise<Response> {
  const context = {
    locals: { user: options.user },
    params: options.params,
    request: new Request("http://localhost/api/trips", { method: "DELETE" }),
    cookies: {},
  } as unknown as RouteContext;
  return Promise.resolve(route(context));
}

/** Calls GET /api/trips with a minimal fake Astro context. `user: null` simulates no session. */
export function callList(route: APIRoute, options: { user: { id: string } | null }): Promise<Response> {
  const context = {
    locals: { user: options.user },
    request: new Request("http://localhost/api/trips", { method: "GET" }),
    cookies: {},
  } as unknown as RouteContext;
  return Promise.resolve(route(context));
}

/** Calls the route handler with a minimal fake Astro context. `user: null` simulates no session. */
export function callSave(
  route: APIRoute,
  options: { user: { id: string } | null; body?: unknown; rawBody?: string },
): Promise<Response> {
  const raw = options.rawBody ?? JSON.stringify(options.body);
  const context = {
    locals: { user: options.user },
    request: new Request("http://localhost/api/trips", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: raw,
    }),
    cookies: {},
  } as unknown as RouteContext;
  return Promise.resolve(route(context));
}

/** Removes every trip (and, by FK cascade, every point) of a user, so a user can be reused across tests. */
export async function deleteTripsOf(userId: string): Promise<void> {
  const { error } = await adminClient().from("trips").delete().eq("user_id", userId);
  if (error) throw new Error(`deleteTripsOf failed: ${error.message}`);
}

/** Independent admin read of the user's trips, oldest first. */
export async function readTrips(userId: string) {
  const { data, error } = await adminClient()
    .from("trips")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });
  if (error) throw new Error(`readTrips failed: ${error.message}`);
  return data;
}

/** Independent admin read of the user's points, ordered by day, then position. */
export async function readPoints(userId: string) {
  const { data, error } = await adminClient()
    .from("trip_points")
    .select("*")
    .eq("user_id", userId)
    .order("day_number", { ascending: true })
    .order("order_index", { ascending: true });
  if (error) throw new Error(`readPoints failed: ${error.message}`);
  return data;
}
