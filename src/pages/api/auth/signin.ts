import { z } from "zod";
import type { APIRoute } from "astro";
import { createClient } from "@/lib/supabase";
import { authErrorCodeFromSupabase } from "@/lib/auth-errors";

export const prerender = false;

const signInSchema = z.object({
  email: z.string({ error: "Email is required" }).trim().pipe(z.email("Enter a valid email address")),
  password: z.string({ error: "Password is required" }).min(1, "Password is required"),
});

export const POST: APIRoute = async (context) => {
  const form = await context.request.formData();
  const parsed = signInSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) {
    return context.redirect("/auth/signin?error=invalid_input");
  }
  const { email, password } = parsed.data;

  const supabase = createClient(context.request.headers, context.cookies);
  if (!supabase) {
    return context.redirect("/auth/signin?error=not_configured");
  }
  const { error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    return context.redirect(`/auth/signin?error=${authErrorCodeFromSupabase(error, "signin")}`);
  }

  return context.redirect("/trips/new");
};
