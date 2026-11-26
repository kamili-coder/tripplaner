import { afterEach, describe, expect, it, vi } from "vitest";
import { sendPointBody } from "@/components/hooks/useTripMutations";

// The client side of add/edit: how a response from the points routes becomes the message the form shows.
// The global fetch is the only boundary stubbed.

function stubFetch(status: number, body?: unknown) {
  const response = new Response(body === undefined ? null : JSON.stringify(body), { status });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
}

const send = (method: "POST" | "PATCH" = "POST") => sendPointBody(method, "/api/trips/t/points", { name: "A" }, "add");

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("sendPointBody", () => {
  it("succeeds on a 2xx without a notice", async () => {
    stubFetch(201, { id: "p" });
    expect(await send()).toEqual({ ok: true });
  });

  it.each([
    ["day_full", "This day already has 20 places."],
    ["invalid_day", "That day does not exist in this trip."],
    ["invalid_input", "Check the name and description."],
  ])("maps a 400 %s to its own message", async (code, message) => {
    stubFetch(400, { error: code });
    expect(await send()).toEqual({ ok: false, error: message, sessionExpired: false });
  });

  it("reads a 400 without a readable body as a field error", async () => {
    stubFetch(400);
    expect(await send()).toMatchObject({ ok: false, error: "Check the name and description." });
  });

  it.each(["POST", "PATCH"] as const)(
    "keeps the form open with an error on a 404 (%s), never a silent success",
    async (method) => {
      stubFetch(404, { error: "not_found" });
      const result = await send(method);
      expect(result.ok).toBe(false);
      expect(result).toMatchObject({ error: "This place or trip no longer exists. Refresh the page." });
    },
  );

  it("flags an expired session on 401", async () => {
    stubFetch(401, { error: "unauthorized" });
    expect(await send()).toMatchObject({ ok: false, sessionExpired: true });
  });
});
