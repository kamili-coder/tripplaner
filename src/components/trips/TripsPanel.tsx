import React, { useCallback, useEffect, useRef, useState } from "react";
import { CircleCheck } from "lucide-react";
import TripList from "@/components/trips/TripList";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { useSavedTripId } from "@/components/hooks/useSavedTripId";
import { useTrips } from "@/components/hooks/useTrips";
import { findSavedTrip, savedTripMessage } from "@/lib/saved-trip";

const ANNOUNCE_DELAY_MS = 100;

export default function TripsPanel() {
  const { trips, isLoading, error, sessionExpired, refresh } = useTrips();
  const savedId = useSavedTripId();
  // Only a trip that is really in the user's list is highlighted and announced; any other id is ignored.
  const savedTrip = findSavedTrip(trips, savedId);
  // "Place deleted" / "Trip deleted": written into the always-mounted status region below.
  // `null` until the first announcement; "" is the brief cleared state between two announcements.
  const [announcement, setAnnouncement] = useState<string | null>(null);
  const announceTimer = useRef<number | undefined>(undefined);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    return () => {
      window.clearTimeout(announceTimer.current);
    };
  }, []);

  // Clears the region first, then sets the text a moment later: the same message twice in a row
  // (two deletes) is a content change both times, so screen readers announce it again.
  const announce = useCallback((message: string) => {
    window.clearTimeout(announceTimer.current);
    setAnnouncement("");
    announceTimer.current = window.setTimeout(() => {
      setAnnouncement(message);
    }, ANNOUNCE_DELAY_MS);
  }, []);

  return (
    <section aria-labelledby="saved-trips-heading">
      <Card>
        <CardHeader>
          <h2
            id="saved-trips-heading"
            ref={headingRef}
            tabIndex={-1}
            data-slot="card-title"
            className="text-foreground text-xl leading-none font-semibold outline-none"
          >
            Your trips
          </h2>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Always mounted, text filled in later: screen readers announce updates, not regions inserted with content. */}
          <div role="status" className="sr-only">
            {announcement ?? (savedTrip ? savedTripMessage(savedTrip) : "")}
          </div>
          {savedTrip && (
            <Alert variant="success" role="presentation" aria-hidden="true">
              <CircleCheck aria-hidden="true" />
              <AlertDescription>{savedTripMessage(savedTrip)}</AlertDescription>
            </Alert>
          )}
          <TripList
            trips={trips}
            isLoading={isLoading}
            error={error}
            sessionExpired={sessionExpired}
            newTripId={savedTrip?.id ?? null}
            onRetry={refresh}
            onChanged={refresh}
            onTripDeleted={() => {
              headingRef.current?.focus();
            }}
            announce={announce}
          />
        </CardContent>
      </Card>
    </section>
  );
}
