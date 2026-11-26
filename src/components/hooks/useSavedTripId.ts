import { useEffect, useState } from "react";
import { SAVED_PARAM, readSavedParam } from "@/lib/saved-trip";

/**
 * The id from `/trips?saved=<id>`, captured once and stripped from the address bar.
 * Read in the initializer (not an effect) so it is known before the first list render: the highlight applies at mount.
 * On the server it is `null`; the list renders its loading state then, so the markup does not depend on the param.
 */
export function useSavedTripId(): string | null {
  const [savedId] = useState<string | null>(() =>
    typeof window === "undefined" ? null : readSavedParam(window.location.search),
  );

  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(SAVED_PARAM)) return;
    url.searchParams.delete(SAVED_PARAM);
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }, []);

  return savedId;
}
