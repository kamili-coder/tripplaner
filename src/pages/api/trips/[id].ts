import { z } from "zod";
import type { APIRoute } from "astro";
import { reportError } from "@/lib/logger";
import { createClient } from "@/lib/supabase";

export const prerender = false;

const paramsSchema = z.object({ id: z.uuid() });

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
  const { id } = params.data;

  try {
    // RLS hides foreign rows without an error, so a zero-row delete is the "not yours or unknown" case.
    // The points go with the trip through the ON DELETE CASCADE foreign key.
    const { data, error } = await supabase.from("trips").delete().eq("id", id).select("id");

    if (error) {
      reportError("trips.delete.failed", error, { user_id: userId, trip_id: id });
      return json({ error: "delete_failed" }, 500);
    }

    if (data.length === 0) {
      return json({ error: "not_found" }, 404);
    }

    return new Response(null, { status: 204 });
  } catch (error) {
    reportError("trips.delete.failed", error, { user_id: userId, trip_id: id });
    return json({ error: "delete_failed" }, 500);
  }
};
