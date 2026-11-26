import { useEffect, useRef, useState } from "react";
import { CalendarDays, ChevronDown, CircleAlert, Pencil, Plus, RotateCcw, Sparkles } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import ConfirmDelete from "@/components/trips/ConfirmDelete";
import DayPointsList from "@/components/trips/DayPointsList";
import PointForm from "@/components/trips/PointForm";
import { MAX_POINTS_PER_DAY } from "@/lib/services/itinerary-schema";
import { useTripMutations, type MutationResult } from "@/components/hooks/useTripMutations";
import type { UseTripsResult } from "@/components/hooks/useTrips";
import { cn } from "@/lib/utils";
import type { DayWithPoints, TripPoint, TripWithPoints } from "@/types";

type Props = Pick<UseTripsResult, "trips" | "isLoading" | "error"> & {
  /** The error comes from an expired session: offer a sign-in link instead of "Try again". */
  sessionExpired?: boolean;
  /** Id of the trip saved in this visit; it starts expanded, is scrolled into view and briefly highlighted. */
  newTripId?: string | null;
  /** Re-fetches the list after a failed load. */
  onRetry: () => void;
  /** A trip or point was changed on the server: re-fetch the list. */
  onChanged: () => void;
  /** A trip was deleted (called before `onChanged`): the panel moves focus to its heading. */
  onTripDeleted?: () => void;
  /** Writes a message into the panel's always-mounted status region. */
  announce: (message: string) => void;
};

const dateFormatter = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const HIGHLIGHT_MS = 2500;
const TRIP_TARGET = "trip";

type OpenForm = { kind: "add"; dayNumber: number } | { kind: "edit"; pointId: string };

const addKey = (dayNumber: number) => `add-${dayNumber}`;
const editKey = (pointId: string) => `edit-${pointId}`;

/**
 * Every day 1..day_count, so a day emptied by deleting its last point stays visible.
 * The API returns points unordered; they are ordered within each day here.
 */
function daysForTrip(trip: TripWithPoints): DayWithPoints<TripPoint>[] {
  // Ties on order_index (possible after concurrent adds) fall back to creation time, so the order is stable.
  const sorted = [...trip.trip_points].sort(
    (a, b) => a.day_number - b.day_number || a.order_index - b.order_index || a.created_at.localeCompare(b.created_at),
  );
  return Array.from({ length: trip.day_count }, (_, index) => ({
    day_number: index + 1,
    points: sorted.filter((point) => point.day_number === index + 1),
  }));
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

export default function TripList({
  trips,
  isLoading,
  error,
  sessionExpired = false,
  newTripId = null,
  onRetry,
  onChanged,
  onTripDeleted,
  announce,
}: Props) {
  // First load: nothing to show yet.
  if (trips === null) {
    if (error && !isLoading) {
      return <ListError message={error} sessionExpired={sessionExpired} isLoading={isLoading} onRetry={onRetry} />;
    }
    return (
      <div role="status" className="space-y-4">
        <span className="sr-only">Loading your trips...</span>
        {/* Same box as a collapsed trip item, so the list does not jump when it arrives. */}
        {[0, 1, 2].map((row) => (
          <div key={row} aria-hidden="true" className="border-border bg-card rounded-xl border p-4">
            <Skeleton className="h-7 w-1/3" />
            <Skeleton className="mt-1 h-5 w-2/3" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4" aria-busy={isLoading}>
      {/* A failed refresh keeps the last list visible and reports the error above it. */}
      {error && <ListError message={error} sessionExpired={sessionExpired} isLoading={isLoading} onRetry={onRetry} />}

      {trips.length === 0 ? (
        <Card className="items-center gap-4 px-6 text-center shadow-none">
          <div className="space-y-1">
            <p className="text-foreground font-medium">No trips yet</p>
            <p className="text-muted-foreground text-sm">
              Generate a plan and accept it — your saved trips will show up here.
            </p>
          </div>
          <Button asChild>
            <a href="/trips/new">
              <Sparkles className="size-4" />
              Plan your first trip
            </a>
          </Button>
        </Card>
      ) : (
        <ul className={cn("space-y-4", isLoading && "opacity-50")}>
          {trips.map((trip) => (
            <TripItem
              key={trip.id}
              trip={trip}
              isNew={trip.id === newTripId}
              onChanged={onChanged}
              onTripDeleted={onTripDeleted}
              announce={announce}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function ListError({
  message,
  sessionExpired,
  isLoading,
  onRetry,
}: {
  message: string;
  sessionExpired: boolean;
  isLoading: boolean;
  onRetry: () => void;
}) {
  return (
    <div className="space-y-3">
      <Alert variant="destructive">
        <CircleAlert aria-hidden="true" />
        <AlertDescription>{message}</AlertDescription>
      </Alert>
      {/* Retrying cannot help without a session; the way forward is signing in again. */}
      {sessionExpired ? (
        <a href="/auth/signin" className={buttonVariants({ variant: "link" })}>
          Sign in
        </a>
      ) : (
        <Button type="button" variant="outline" onClick={onRetry} disabled={isLoading}>
          {isLoading ? <Spinner /> : <RotateCcw className="size-4" />}
          {isLoading ? "Retrying..." : "Try again"}
        </Button>
      )}
    </div>
  );
}

function TripItem({
  trip,
  isNew,
  onChanged,
  onTripDeleted,
  announce,
}: {
  trip: TripWithPoints;
  isNew: boolean;
  onChanged: () => void;
  onTripDeleted?: () => void;
  announce: (message: string) => void;
}) {
  // A just-saved trip mounts fresh (new key), so these initial values only apply to it.
  const [expanded, setExpanded] = useState(isNew);
  const [highlighted, setHighlighted] = useState(isNew);
  // Id of the point being deleted, or TRIP_TARGET for the whole trip; one request at a time.
  const [pendingTarget, setPendingTarget] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  // The one inline point form open in this trip (adding to a day, or editing a point), if any.
  const [form, setForm] = useState<OpenForm | null>(null);
  const [formPending, setFormPending] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const articleRef = useRef<HTMLElement>(null);
  const dayHeadings = useRef(new Map<number, HTMLHeadingElement>());
  // Add/Edit buttons by key, so closing the form can hand focus back to the button that opened it.
  const triggers = useRef(new Map<string, HTMLButtonElement>());
  const focusAfterClose = useRef<string | null>(null);
  const { deleteTrip, deletePoint, addPoint, editPoint } = useTripMutations();
  const days = daysForTrip(trip);
  const panelId = `trip-${trip.id}-points`;
  // One request at a time per trip: while a form is being sent or a delete is in flight, nothing else can start.
  const busy = formPending || pendingTarget !== null;

  useEffect(() => {
    if (form !== null || focusAfterClose.current === null) return;
    triggers.current.get(focusAfterClose.current)?.focus();
    focusAfterClose.current = null;
  }, [form]);

  function openForm(next: OpenForm) {
    if (busy) return;
    setFormError(null);
    setForm(next);
  }

  function closeForm(focusKey: string) {
    focusAfterClose.current = focusKey;
    setFormError(null);
    setForm(null);
  }

  async function submitForm(open: OpenForm, request: Promise<MutationResult>, message: string, focusKey: string) {
    setFormPending(true);
    setFormError(null);
    const result = await request;
    setFormPending(false);
    if (!result.ok) {
      setFormError(result.error);
      return;
    }
    // Only close the form this request was sent from; the user cannot open another while it is pending.
    setForm((current) => (current === open ? null : current));
    focusAfterClose.current = focusKey;
    announce(result.notice ?? message);
    onChanged();
  }

  function registerTrigger(key: string) {
    return (element: HTMLButtonElement | null) => {
      if (element) triggers.current.set(key, element);
      else triggers.current.delete(key);
    };
  }

  async function runDelete(
    target: string,
    request: Promise<MutationResult>,
    deletedMessage: string,
    dayNumber?: number,
  ) {
    if (busy) return;
    setPendingTarget(target);
    setErrors(({ [target]: _cleared, ...rest }) => rest);
    const result = await request;
    setPendingTarget(null);
    if (!result.ok) {
      setErrors((current) => ({ ...current, [target]: result.error }));
      return;
    }
    // A 404 means it was already gone: refresh the same way, but say so instead of "deleted".
    announce(result.notice ?? deletedMessage);
    if (dayNumber === undefined) onTripDeleted?.();
    else dayHeadings.current.get(dayNumber)?.focus();
    onChanged();
  }
  useEffect(() => {
    if (!isNew) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    articleRef.current?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "nearest" });
    const timer = window.setTimeout(() => {
      setHighlighted(false);
    }, HIGHLIGHT_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [isNew]);

  return (
    <li>
      <article
        ref={articleRef}
        aria-label={trip.city}
        className={cn(
          "border-border bg-card scroll-mt-20 rounded-xl border motion-safe:transition-[border-color,box-shadow] motion-safe:duration-700",
          // `isNew` too: if another trip becomes new, this one's timer is cleared before it ends.
          highlighted && isNew && "ring-primary ring-2",
        )}
      >
        <h3>
          <Button
            type="button"
            variant="ghost"
            aria-expanded={expanded}
            aria-controls={panelId}
            onClick={() => {
              setExpanded((value) => !value);
            }}
            className="h-auto w-full items-start justify-between gap-4 rounded-xl p-4 text-left whitespace-normal has-[>svg]:px-4"
          >
            <span>
              <span className="text-foreground block text-lg font-semibold">{trip.city}</span>
              <span className="text-muted-foreground mt-1 flex items-center gap-2 text-sm font-normal">
                <CalendarDays className="size-4 shrink-0" />
                <span>
                  {plural(trip.day_count, "day", "days")} · {plural(trip.trip_points.length, "place", "places")} · saved{" "}
                  <time dateTime={trip.created_at}>{dateFormatter.format(new Date(trip.created_at))}</time>
                </span>
              </span>
            </span>
            <ChevronDown
              aria-hidden="true"
              className={cn(
                "text-muted-foreground mt-1 size-5 shrink-0 motion-safe:transition-transform",
                expanded && "rotate-180",
              )}
            />
          </Button>
        </h3>

        <div id={panelId} hidden={!expanded} className="px-4 pb-4">
          <DayPointsList
            days={days}
            headingLevel="h4"
            registerDayHeading={(dayNumber, element) => {
              if (element) dayHeadings.current.set(dayNumber, element);
              else dayHeadings.current.delete(dayNumber);
            }}
            renderPointEditor={(point) => {
              if (form?.kind !== "edit" || form.pointId !== point.id) return null;
              const key = editKey(point.id);
              return (
                <PointForm
                  initial={{ name: point.name, description: point.description }}
                  submitLabel="Save"
                  pending={formPending}
                  error={formError}
                  onSubmit={(values) => {
                    void submitForm(
                      form,
                      editPoint(trip.id, point.id, { name: values.name, description: values.description }),
                      "Place updated",
                      key,
                    );
                  }}
                  onCancel={() => {
                    closeForm(key);
                  }}
                />
              );
            }}
            renderPointActions={(point) => (
              <>
                <Button
                  ref={registerTrigger(editKey(point.id))}
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Edit ${point.name}`}
                  disabled={busy}
                  onClick={() => {
                    openForm({ kind: "edit", pointId: point.id });
                  }}
                >
                  <Pencil aria-hidden="true" className="size-4" />
                  Edit
                </Button>
                <ConfirmDelete
                  label="Delete"
                  confirmLabel={`Delete ${point.name}`}
                  pending={pendingTarget === point.id}
                  disabled={busy}
                  error={errors[point.id]}
                  onConfirm={() => {
                    void runDelete(point.id, deletePoint(trip.id, point.id), "Place deleted", point.day_number);
                  }}
                />
              </>
            )}
            renderDayFooter={(day) => {
              const key = addKey(day.day_number);
              if (form?.kind === "add" && form.dayNumber === day.day_number) {
                return (
                  <div className="mt-3">
                    <PointForm
                      submitLabel="Add place"
                      pending={formPending}
                      error={formError}
                      onSubmit={(values) => {
                        void submitForm(
                          form,
                          addPoint(trip.id, {
                            day_number: day.day_number,
                            name: values.name,
                            ...(values.description ? { description: values.description } : {}),
                          }),
                          "Place added",
                          key,
                        );
                      }}
                      onCancel={() => {
                        closeForm(key);
                      }}
                    />
                  </div>
                );
              }
              const dayFull = day.points.length >= MAX_POINTS_PER_DAY;
              return (
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <Button
                    ref={registerTrigger(key)}
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={`Add place to day ${day.day_number}`}
                    disabled={dayFull || busy}
                    onClick={() => {
                      openForm({ kind: "add", dayNumber: day.day_number });
                    }}
                  >
                    <Plus aria-hidden="true" className="size-4" />
                    Add place
                  </Button>
                  {dayFull && (
                    <span className="text-muted-foreground text-sm">Day is full ({MAX_POINTS_PER_DAY} places)</span>
                  )}
                </div>
              );
            }}
          />
          <div className="border-border mt-4 flex justify-end border-t pt-4">
            <ConfirmDelete
              label="Delete trip"
              confirmLabel={`Delete trip ${trip.city}`}
              pending={pendingTarget === TRIP_TARGET}
              disabled={busy}
              error={errors[TRIP_TARGET]}
              onConfirm={() => {
                void runDelete(TRIP_TARGET, deleteTrip(trip.id), "Trip deleted");
              }}
            />
          </div>
        </div>
      </article>
    </li>
  );
}
