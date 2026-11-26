/** A JSON response with the given status; error bodies are generic codes only, never upstream text. */
export function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
