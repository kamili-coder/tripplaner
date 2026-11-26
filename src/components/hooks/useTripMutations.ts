import { useCallback, useMemo } from "react";

export type MutationResult =
  /** `notice` is set when the target was already gone (404): refresh the list, but say so. */
  { ok: true; notice?: string } | { ok: false; error: string; sessionExpired: boolean };

export interface UseTripMutationsResult {
  deleteTrip: (tripId: string) => Promise<MutationResult>;
  deletePoint: (tripId: string, pointId: string) => Promise<MutationResult>;
}

const ALREADY_REMOVED = "That item was already removed.";

function failure(error: string, sessionExpired = false): MutationResult {
  return { ok: false, error, sessionExpired };
}

function failureMessage(status: number, what: string): MutationResult {
  if (status === 401) return failure("Your session has expired. Please sign in again.", true);
  return failure(`We couldn't ${what}. Please try again.`);
}

/** Sends a DELETE and maps the outcome; 204 is success, 404 means someone already removed it. */
async function sendDelete(url: string, what: string): Promise<MutationResult> {
  try {
    const response = await fetch(url, { method: "DELETE" });
    // Middleware answers /api/* without a session with JSON 401; a redirect is treated the same, defensively.
    if (response.redirected) return failureMessage(401, what);
    if (response.status === 204) return { ok: true };
    if (response.status === 404) return { ok: true, notice: ALREADY_REMOVED };
    return failureMessage(response.status, what);
  } catch {
    return failure("Network error. Check your connection and try again.");
  }
}

/** The fetch calls behind the trip edit controls, so components stay presentational. */
export function useTripMutations(): UseTripMutationsResult {
  const deleteTrip = useCallback((tripId: string) => {
    return sendDelete(`/api/trips/${encodeURIComponent(tripId)}`, "delete the trip");
  }, []);

  const deletePoint = useCallback((tripId: string, pointId: string) => {
    return sendDelete(
      `/api/trips/${encodeURIComponent(tripId)}/points/${encodeURIComponent(pointId)}`,
      "delete the place",
    );
  }, []);

  return useMemo(() => ({ deleteTrip, deletePoint }), [deleteTrip, deletePoint]);
}
