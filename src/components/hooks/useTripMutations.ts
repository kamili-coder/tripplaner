import { useCallback, useMemo } from "react";
import type { AddPointRequest, UpdatePointRequest } from "@/types";

export type MutationResult =
  /** `notice` is set when the target was already gone (404): refresh the list, but say so. */
  { ok: true; notice?: string } | { ok: false; error: string; sessionExpired: boolean };

export interface UseTripMutationsResult {
  deleteTrip: (tripId: string) => Promise<MutationResult>;
  deletePoint: (tripId: string, pointId: string) => Promise<MutationResult>;
  addPoint: (tripId: string, body: AddPointRequest) => Promise<MutationResult>;
  editPoint: (tripId: string, pointId: string, body: UpdatePointRequest) => Promise<MutationResult>;
}

const ALREADY_REMOVED = "That item was already removed.";
const INVALID_POINT = "Check the name and description.";
const POINT_GONE = "This place or trip no longer exists. Refresh the page.";
const DAY_FULL = "This day already has 20 places.";
const INVALID_DAY = "That day does not exist in this trip.";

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

/** Reads the generic `error` code of a failure body; anything unreadable is `invalid_input`. */
async function errorCode(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown };
    return typeof body.error === "string" ? body.error : "invalid_input";
  } catch {
    return "invalid_input";
  }
}

/**
 * Sends a JSON body and maps the outcome. 400 means the server rejected the request (it is the authority on
 * the limits): `day_full` / `invalid_day` get their own message, anything else reads as a field-level message.
 * 404 means the trip or place is already gone: unlike a delete that is an error, so the form stays open
 * and the user's text is kept.
 */
export async function sendPointBody(
  method: "POST" | "PATCH",
  url: string,
  body: unknown,
  what: string,
): Promise<MutationResult> {
  try {
    const response = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (response.redirected) return failureMessage(401, what);
    if (response.ok) return { ok: true };
    if (response.status === 400) {
      const code = await errorCode(response);
      if (code === "day_full") return failure(DAY_FULL);
      if (code === "invalid_day") return failure(INVALID_DAY);
      return failure(INVALID_POINT);
    }
    if (response.status === 404) return failure(POINT_GONE);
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

  const addPoint = useCallback((tripId: string, body: AddPointRequest) => {
    return sendPointBody("POST", `/api/trips/${encodeURIComponent(tripId)}/points`, body, "add the place");
  }, []);

  const editPoint = useCallback((tripId: string, pointId: string, body: UpdatePointRequest) => {
    return sendPointBody(
      "PATCH",
      `/api/trips/${encodeURIComponent(tripId)}/points/${encodeURIComponent(pointId)}`,
      body,
      "update the place",
    );
  }, []);

  return useMemo(
    () => ({ deleteTrip, deletePoint, addPoint, editPoint }),
    [deleteTrip, deletePoint, addPoint, editPoint],
  );
}
