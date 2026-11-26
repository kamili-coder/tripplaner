import { describe, expect, it } from "vitest";
import { adminClient, createTestUser, readPoints, readTrips } from "../helpers/supabase-db";

describe("DB test harness", () => {
  it("creates an isolated user, sees empty tables, and removes the user on cleanup", async () => {
    const user = await createTestUser();
    let cleaned = false;
    try {
      // Independent (service-role) read: a brand-new user owns nothing.
      expect(await readTrips(user.id)).toEqual([]);
      expect(await readPoints(user.id)).toEqual([]);

      // The signed-in client goes through RLS and can read its own (empty) trips.
      const own = await user.client.from("trips").select("*");
      expect(own.error).toBeNull();
      expect(own.data).toEqual([]);

      await user.cleanup();
      cleaned = true;

      const lookup = await adminClient().auth.admin.getUserById(user.id);
      expect(lookup.data.user).toBeNull();
    } finally {
      if (!cleaned) await user.cleanup();
    }
  });
});
