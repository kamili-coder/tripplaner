import { z } from "zod";
import type { APIRoute } from "astro";
import { reportError } from "@/lib/logger";
import { json } from "@/lib/api-response";
import { createClient } from "@/lib/supabase";
import { addPointRequestSchema, emptyToNull, MAX_POINTS_PER_DAY } from "@/lib/services/itinerary-schema";

export const prerender = false;

const paramsSchema = z.object({ id: z.uuid() });

export const POST: APIRoute = async (context) => {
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

  const parsed = addPointRequestSchema.safeParse(body);
  if (!parsed.success) {
    return json({ error: "invalid_input" }, 400);
  }

  const supabase = createClient(context.request.headers, context.cookies);
  if (!supabase) {
    return json({ error: "supabase_not_configured" }, 500);
  }

  const userId = context.locals.user.id;
  const { id: tripId } = params.data;
  const { day_number: dayNumber, name, description } = parsed.data;

  try {
    // RLS hides foreign trips without an error, so "no row" is the "not yours or unknown" case.
    const { data: trip, error: tripError } = await supabase
      .from("trips")
      .select("day_count")
      .eq("id", tripId)
      .maybeSingle();

    if (tripError) {
      reportError("trips.points.add.failed", tripError, { user_id: userId, trip_id: tripId });
      return json({ error: "save_failed" }, 500);
    }

    if (!trip) {
      return json({ error: "not_found" }, 404);
    }

    if (dayNumber > trip.day_count) {
      return json({ error: "invalid_day" }, 400);
    }

    // A day holds at most 20 points, so reading them all to find the next position stays cheap.
    // Best-effort under concurrent adds: order_index (max + 1) and the 20-per-day cap are not enforced by the
    // database (no uniqueness constraint), so two simultaneous adds can share an index or exceed the cap.
    // Accepted for the MVP; the list breaks order_index ties by created_at so the display order stays stable.
    const { data: existing, error: existingError } = await supabase
      .from("trip_points")
      .select("order_index")
      .eq("trip_id", tripId)
      .eq("day_number", dayNumber);

    if (existingError) {
      reportError("trips.points.add.failed", existingError, {
        user_id: userId,
        trip_id: tripId,
        day_number: dayNumber,
      });
      return json({ error: "save_failed" }, 500);
    }

    if (existing.length >= MAX_POINTS_PER_DAY) {
      return json({ error: "day_full" }, 400);
    }

    const nextIndex = existing.reduce((max, point) => Math.max(max, point.order_index), -1) + 1;

    const { data: point, error: insertError } = await supabase
      .from("trip_points")
      .insert({
        trip_id: tripId,
        // Overwritten server-side by the set_trip_points_user_id trigger; passed
        // only because the generated Insert type requires it non-optionally.
        user_id: userId,
        day_number: dayNumber,
        order_index: nextIndex,
        name,
        description: emptyToNull(description ?? ""),
      })
      .select()
      .single();

    if (insertError) {
      reportError("trips.points.add.failed", insertError, { user_id: userId, trip_id: tripId, day_number: dayNumber });
      return json({ error: "save_failed" }, 500);
    }

    return json(point, 201);
  } catch (error) {
    reportError("trips.points.add.failed", error, { user_id: userId, trip_id: tripId, day_number: dayNumber });
    return json({ error: "save_failed" }, 500);
  }
};
