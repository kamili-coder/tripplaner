import { z } from "zod";
import type { APIRoute } from "astro";
import { createClient } from "@/lib/supabase";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth";
import { authErrorCodeFromSupabase } from "@/lib/auth-errors";

export const prerender = false;

const signUpSchema = z.object({
  email: z.string({ error: "Email is required" }).trim().pipe(z.email("Enter a valid email address")),
  password: z
    .string({ error: "Password is required" })
    .min(MIN_PASSWORD_LENGTH, `Password must be at least ${MIN_PASSWORD_LENGTH} characters`),
});

export const POST: APIRoute = async (context) => {
  const form = await context.request.formData();
  const parsed = signUpSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) {
    return context.redirect("/auth/signup?error=invalid_input");
  }
  const { email, password } = parsed.data;

  const supabase = createClient(context.request.headers, context.cookies);
  if (!supabase) {
    return context.redirect("/auth/signup?error=not_configured");
  }
  const { data, error } = await supabase.auth.signUp({ email, password });

  if (error) {
    return context.redirect(`/auth/signup?error=${authErrorCodeFromSupabase(error, "signup")}`);
  }

  // No session means the project requires email confirmation before the first sign-in.
  return context.redirect(data.session ? "/trips/new" : "/auth/confirm-email");
};
