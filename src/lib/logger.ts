/**
 * Minimal structured error reporter. Cloudflare Workers Logs (`observability`
 * in wrangler.jsonc) indexes `console.error` output, so a single JSON line with
 * the event name, the error's name/message/stack and non-PII context is what an
 * on-call engineer searches for. Swap the sink here if a tracker (Sentry, …)
 * is added; every call site already goes through this function.
 */
export type ErrorContext = Record<string, string | number | boolean | null | undefined>;

function serializeError(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    const serialized: Record<string, unknown> = { name: error.name, message: error.message, stack: error.stack };
    if (error.cause !== undefined) {
      serialized.cause = serializeError(error.cause);
    }
    return serialized;
  }
  // PostgREST / Supabase errors are plain objects ({ message, code, details, hint }).
  if (typeof error === "object" && error !== null) {
    const { message, code, details, hint } = error as Record<string, unknown>;
    return { message, code, details, hint };
  }
  return { message: String(error) };
}

export function reportError(event: string, error: unknown, context: ErrorContext = {}): void {
  // eslint-disable-next-line no-console -- this is the single sanctioned log sink
  console.error(JSON.stringify({ level: "error", event, error: serializeError(error), ...context }));
}
