import React from "react";
import TripList from "@/components/trips/TripList";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { useTrips } from "@/components/hooks/useTrips";

export default function TripsPanel() {
  const { trips, isLoading, error, sessionExpired, refresh } = useTrips();

  return (
    <section aria-labelledby="saved-trips-heading">
      <Card>
        <CardHeader>
          <h2
            id="saved-trips-heading"
            data-slot="card-title"
            className="text-foreground text-xl leading-none font-semibold"
          >
            Your trips
          </h2>
        </CardHeader>
        <CardContent>
          <TripList
            trips={trips}
            isLoading={isLoading}
            error={error}
            sessionExpired={sessionExpired}
            onRetry={refresh}
          />
        </CardContent>
      </Card>
    </section>
  );
}
