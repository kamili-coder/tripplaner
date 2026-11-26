import { z } from "zod";
import type { APIRoute } from "astro";
import { reportError } from "@/lib/logger";
import { createClient } from "@/lib/supabase";
import { emptyToNull, updatePointRequestSchema } from "@/lib/services/itinerary-schema";

export const prerender = false;

const paramsSchema = z.object({ id: z.uuid(), pointId: z.uuid() });

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

export const DELETE: APIRoute = async (context) => {
  if (!context.locals.user) {
    return json({ error: "unauthorized" }, 401);
  }

  const params = paramsSchema.safeParse(context.params);
  if (!params.success) {
    return json({ error: "invalid_input" }, 400);
  }

  const supabase = createClient(context.request.headers, context.cookies);
  if (!supabase) {
    return json({ error: "supabase_not_configured" }, 500);
  }

  const userId = context.locals.user.id;
  const { id: tripId, pointId } = params.data;

  try {
    // Matching on both ids means a point is never deleted through the wrong trip.
    // RLS hides foreign rows without an error, so zero rows deleted is "not found".
    const { data, error } = await supabase
      .from("trip_points")
      .delete()
      .eq("id", pointId)
      .eq("trip_id", tripId)
      .select("id");

    if (error) {
      reportError("trips.points.delete.failed", error, { user_id: userId, trip_id: tripId, point_id: pointId });
      return json({ error: "delete_failed" }, 500);
    }

    if (data.length === 0) {
      return json({ error: "not_found" }, 404);
    }

    return new Response(null, { status: 204 });
  } catch (error) {
    reportError("trips.points.delete.failed", error, { user_id: userId, trip_id: tripId, point_id: pointId });
    return json({ error: "delete_failed" }, 500);
  }
};

export const PATCH: APIRoute = async (context) => {
  if (!context.locals.user) {
    return json({ error: "unauthorized" }, 401);
  }

  const params = paramsSchema.safeParse(context.params);
  if (!params.success) {
    return json({ error: "invalid_input" }, 400);
  }

  let body: unknown;
  try {
    body = await context.request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  const parsed = updatePointRequestSchema.safeParse(body);
  if (!parsed.success) {
    return json({ error: "invalid_input" }, 400);
  }

  const supabase = createClient(context.request.headers, context.cookies);
  if (!supabase) {
    return json({ error: "supabase_not_configured" }, 500);
  }

  const userId = context.locals.user.id;
  const { id: tripId, pointId } = params.data;
  const { name, description } = parsed.data;

  try {
    // Only the keys sent are written: an omitted description stays as it is, null or "" clears it.
    // Matching on both ids means a point is never edited through the wrong trip; RLS hides
    // foreign rows without an error, so zero rows updated is "not found".
    const { data, error } = await supabase
      .from("trip_points")
      .update(description === undefined ? { name } : { name, description: emptyToNull(description ?? "") })
      .eq("id", pointId)
      .eq("trip_id", tripId)
      .select();

    if (error) {
      reportError("trips.points.edit.failed", error, { user_id: userId, trip_id: tripId, point_id: pointId });
      return json({ error: "save_failed" }, 500);
    }

    if (data.length === 0) {
      return json({ error: "not_found" }, 404);
    }

    return json(data[0], 200);
  } catch (error) {
    reportError("trips.points.edit.failed", error, { user_id: userId, trip_id: tripId, point_id: pointId });
    return json({ error: "save_failed" }, 500);
  }
};
