import type { ReactNode } from "react";
import { MapPin } from "lucide-react";
import type { DayPointSummary, DayWithPoints } from "@/types";

interface Props<P extends DayPointSummary> {
  /** Days in display order; points in each day are rendered in the given order. */
  days: DayWithPoints<P>[];
  /** Heading level for the "Day N" label, so it nests under the surrounding heading. */
  headingLevel: "h3" | "h4";
  /** Extra classes for each day item (the plan review renders each day as a bordered card). */
  dayClassName?: string;
  /** Controls rendered at the end of a point's row (a saved trip's delete button). */
  renderPointActions?: (point: P) => ReactNode;
  /** Replaces a point's whole row when it returns a node (a saved trip's inline edit form). */
  renderPointEditor?: (point: P) => ReactNode;
  /** Content rendered under a day's points (a saved trip's "add a place" control). */
  renderDayFooter?: (day: DayWithPoints<P>) => ReactNode;
  /** Ref callback for each day heading (made focusable), so a flow can move focus there after a change. */
  registerDayHeading?: (dayNumber: number, element: HTMLHeadingElement | null) => void;
}

/** Saved points have a stable id; a generated plan's points have none, so their position is the key. */
function pointKey(point: DayPointSummary, dayNumber: number, index: number): string {
  const id = (point as { id?: unknown }).id;
  return typeof id === "string" ? id : `${dayNumber}-${index}`;
}

/** "Day N" plus its points — shared by the plan review and a saved trip. */
export default function DayPointsList<P extends DayPointSummary = DayPointSummary>({
  days,
  headingLevel: Heading,
  dayClassName,
  renderPointActions,
  renderPointEditor,
  renderDayFooter,
  registerDayHeading,
}: Props<P>) {
  return (
    <ol className="space-y-4">
      {days.map((day) => (
        <li key={day.day_number} className={dayClassName}>
          <Heading
            ref={
              registerDayHeading
                ? (element: HTMLHeadingElement | null) => {
                    registerDayHeading(day.day_number, element);
                  }
                : undefined
            }
            tabIndex={registerDayHeading ? -1 : undefined}
            className="text-primary mb-3 text-sm font-semibold tracking-wide uppercase outline-none"
          >
            Day {day.day_number}
          </Heading>
          {day.points.length === 0 ? (
            <p className="text-muted-foreground text-sm">No places yet</p>
          ) : (
            <ul className="space-y-3">
              {day.points.map((point, index) => {
                const editor = renderPointEditor?.(point);
                return (
                  <li key={pointKey(point, day.day_number, index)} className="flex flex-wrap items-start gap-3">
                    {editor ?? (
                      <>
                        <MapPin aria-hidden="true" className="text-muted-foreground mt-0.5 size-4 shrink-0" />
                        <div className="min-w-0 flex-1">
                          <p className="text-foreground font-medium">{point.name}</p>
                          {point.description && <p className="text-muted-foreground text-sm">{point.description}</p>}
                        </div>
                        {renderPointActions?.(point)}
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {renderDayFooter?.(day)}
        </li>
      ))}
    </ol>
  );
}
