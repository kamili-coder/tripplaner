import React, { useEffect, useRef, useState } from "react";
import GeneratorForm from "@/components/trips/GeneratorForm";
import PlanReview from "@/components/trips/PlanReview";
import { useBeforeUnloadWarning } from "@/components/hooks/useBeforeUnloadWarning";
import { useTripGenerationForm } from "@/components/hooks/useTripGenerationForm";
import { savedTripUrl } from "@/lib/saved-trip";
import { MAX_TRIP_DAYS, MIN_TRIP_DAYS } from "@/lib/services/itinerary-schema";
import type { ApiErrorResponse, GeneratedTripPlan, GenerateTripRequest } from "@/types";

type Status = "idle" | "loading" | "review" | "error";

async function readErrorCode(response: Response): Promise<string | undefined> {
  try {
    const body = (await response.json()) as Partial<ApiErrorResponse> | null;
    return body?.error;
  } catch {
    return undefined;
  }
}

/** The 200 body of `POST /api/trips/generate`; `null` if it can't be read or lacks `days`. */
async function readGeneratedPlan(response: Response): Promise<GeneratedTripPlan | null> {
  try {
    const body = (await response.json()) as Partial<GeneratedTripPlan> | null;
    return body && Array.isArray(body.days) ? (body as GeneratedTripPlan) : null;
  } catch {
    return null;
  }
}

/** The id in the 201 body of `POST /api/trips`; `null` if the body can't be read (the trip is saved regardless). */
async function readSavedTripId(response: Response): Promise<string | null> {
  try {
    const body = (await response.json()) as { id?: unknown } | null;
    return typeof body?.id === "string" ? body.id : null;
  } catch {
    return null;
  }
}

function generationErrorMessage(status: number, code: string | undefined): string {
  if (status === 401) return "Your session has expired. Please sign in again.";
  if (code === "invalid_input") return `Enter a city and a day count from ${MIN_TRIP_DAYS} to ${MAX_TRIP_DAYS}.`;
  if (code === "generation_failed") {
    return "We couldn't generate a plan for that city. Check the city name or try again.";
  }
  return "Something went wrong while generating your plan. Please try again.";
}

function saveErrorMessage(status: number): string {
  if (status === 401) return "Your session has expired. Please sign in again.";
  return "We couldn't save your trip. Please try again.";
}

const NETWORK_ERROR = "Network error. Check your connection and try again.";

export default function TripGeneratorFlow() {
  const form = useTripGenerationForm();
  const [status, setStatus] = useState<Status>("idle");
  const [submitted, setSubmitted] = useState<GenerateTripRequest | null>(null);
  // The generated plan lives only here until accepted — never persisted as a draft.
  const [plan, setPlan] = useState<GeneratedTripPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Set alongside an error that came from an expired session (401 or a redirect to sign-in).
  const [sessionExpired, setSessionExpired] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSessionExpired, setSaveSessionExpired] = useState(false);
  // An in-progress or unaccepted plan is lost on leaving the page, so ask the browser to confirm.
  const { disarm: disarmUnloadWarning } = useBeforeUnloadWarning(status === "loading" || status === "review");
  const reviewHeadingRef = useRef<HTMLHeadingElement>(null);
  const cityInputRef = useRef<HTMLInputElement>(null);
  // Set by Discard: the review unmounts, so focus goes back to the form instead of <body>.
  const returnFocusToForm = useRef(false);

  // The form unmounts when the review appears; move focus so keyboard users are not dropped at <body>.
  useEffect(() => {
    if (status === "review") reviewHeadingRef.current?.focus();
    // The disabled fieldset dropped focus from the submit button while loading.
    if (status === "error") cityInputRef.current?.focus({ preventScroll: true });
    if (status === "idle" && returnFocusToForm.current) {
      returnFocusToForm.current = false;
      cityInputRef.current?.focus({ preventScroll: true });
    }
  }, [status]);

  async function generate(request: GenerateTripRequest) {
    setSubmitted(request);
    setStatus("loading");
    setError(null);
    setSessionExpired(false);

    try {
      const response = await fetch("/api/trips/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
      });

      // A redirect means the session expired and we landed on the sign-in page.
      if (response.redirected || !response.ok) {
        const status = response.redirected ? 401 : response.status;
        setError(generationErrorMessage(status, await readErrorCode(response)));
        setSessionExpired(status === 401);
        setStatus("error");
        return;
      }

      // The server validates with zod; this only keeps a malformed or non-JSON body from crashing the review render.
      const generated = await readGeneratedPlan(response);
      if (!generated) {
        setError(generationErrorMessage(response.status, undefined));
        setStatus("error");
        return;
      }

      setPlan(generated);
      setSaveError(null);
      setSaveSessionExpired(false);
      setStatus("review");
    } catch {
      setError(NETWORK_ERROR);
      setStatus("error");
    }
  }

  function handleSubmit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!form.request || status === "loading") return;
    void generate(form.request);
  }

  function handleTryAgain() {
    if (!submitted) return;
    form.fill(submitted);
    void generate(submitted);
  }

  async function handleAccept() {
    if (!plan) return;
    setIsSaving(true);
    setSaveError(null);
    setSaveSessionExpired(false);

    try {
      const response = await fetch("/api/trips", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ city: plan.city, day_count: plan.day_count, days: plan.days }),
      });

      if (response.redirected || !response.ok) {
        const status = response.redirected ? 401 : response.status;
        setSaveError(saveErrorMessage(status));
        setSaveSessionExpired(status === 401);
        setIsSaving(false);
        return;
      }

      // The trip is saved: continue on the list page (a full document load, so no state to reset here).
      // Disarm synchronously first: the plan is saved, so leaving must not prompt.
      const savedId = await readSavedTripId(response);
      disarmUnloadWarning();
      // isSaving stays true on success: Accept must not be clickable again while the page is unloading.
      window.location.assign(savedTripUrl(savedId));
    } catch {
      setSaveError(NETWORK_ERROR);
      setIsSaving(false);
    }
  }

  function handleDiscard() {
    setPlan(null);
    setSaveError(null);
    setSaveSessionExpired(false);
    if (submitted) form.fill(submitted);
    returnFocusToForm.current = true;
    setStatus("idle");
  }

  const isLoading = status === "loading";

  let announcement = "";
  if (isLoading && submitted) announcement = `Generating a ${submitted.day_count}-day plan for ${submitted.city}.`;
  else if (status === "review" && plan)
    announcement = `Your ${plan.day_count}-day plan for ${plan.city} is ready to review.`;

  // Rendered first by both views so it stays mounted across view switches and announcements are not missed.
  const liveRegion = (
    <p role="status" aria-live="polite" className="sr-only">
      {announcement}
    </p>
  );

  if (status === "review" && plan) {
    return (
      <>
        {liveRegion}
        <PlanReview
          plan={plan}
          isSaving={isSaving}
          saveError={saveError}
          sessionExpired={saveSessionExpired}
          headingRef={reviewHeadingRef}
          onAccept={() => void handleAccept()}
          onDiscard={handleDiscard}
        />
      </>
    );
  }

  return (
    <>
      {liveRegion}
      <GeneratorForm
        city={form.city}
        dayCount={form.dayCount}
        cityError={form.cityError}
        dayCountError={form.dayCountError}
        canSubmit={form.canSubmit}
        isLoading={isLoading}
        submitted={submitted}
        error={status === "error" ? error : null}
        sessionExpired={status === "error" && sessionExpired}
        onCityChange={form.setCity}
        onDayCountChange={form.setDayCount}
        onSubmit={handleSubmit}
        onTryAgain={handleTryAgain}
        cityInputRef={cityInputRef}
      />
    </>
  );
}
