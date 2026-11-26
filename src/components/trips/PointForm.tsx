import React, { useEffect, useId, useRef, useState } from "react";
import { CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { MAX_POINT_DESCRIPTION_LENGTH, MAX_POINT_NAME_LENGTH } from "@/lib/services/itinerary-schema";

export interface PointFormValues {
  name: string;
  description: string;
}

interface Props {
  /** Prefill for editing; absent when adding a new place. */
  initial?: { name: string; description: string | null };
  /** Text of the submit button, e.g. "Add place" or "Save". */
  submitLabel: string;
  /** The request is in flight: the fields are read-only (so focus stays), the buttons disabled, a spinner shows. */
  pending: boolean;
  /** Failure message from the last attempt; the form stays open so the user can retry or cancel. */
  error?: string | null;
  onSubmit: (values: PointFormValues) => void;
  onCancel: () => void;
}

/**
 * One inline form for adding and editing a place. Escape cancels (unless a request is in flight) and the
 * name field takes focus on open. The client check mirrors the server limits; the server stays the authority.
 */
export default function PointForm({ initial, submitLabel, pending, error = null, onSubmit, onCancel }: Props) {
  // Unique per instance, so several forms can render on one page.
  const id = useId();
  const nameId = `${id}-name`;
  const nameErrorId = `${nameId}-error`;
  const descriptionId = `${id}-description`;
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [nameError, setNameError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  function handleSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (name.trim() === "") {
      setNameError("Enter a name for the place.");
      nameRef.current?.focus();
      return;
    }
    setNameError(null);
    onSubmit({ name: name.trim(), description: description.trim() });
  }

  return (
    <form
      noValidate
      aria-busy={pending}
      className="border-border bg-background w-full space-y-3 rounded-lg border p-3"
      onSubmit={handleSubmit}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !pending) {
          event.stopPropagation();
          onCancel();
        }
      }}
    >
      <div className="space-y-1">
        <Label htmlFor={nameId}>Name</Label>
        <Input
          ref={nameRef}
          id={nameId}
          name="name"
          value={name}
          maxLength={MAX_POINT_NAME_LENGTH}
          readOnly={pending}
          autoComplete="off"
          aria-invalid={nameError ? true : undefined}
          aria-describedby={nameError ? nameErrorId : undefined}
          onChange={(event) => {
            setName(event.target.value);
            if (nameError) setNameError(null);
          }}
        />
        {nameError && (
          <p id={nameErrorId} className="text-destructive flex items-center gap-1 text-xs">
            <CircleAlert aria-hidden="true" className="size-3" />
            {nameError}
          </p>
        )}
      </div>
      <div className="space-y-1">
        <Label htmlFor={descriptionId}>Description (optional)</Label>
        <Textarea
          id={descriptionId}
          name="description"
          value={description}
          maxLength={MAX_POINT_DESCRIPTION_LENGTH}
          readOnly={pending}
          onChange={(event) => {
            setDescription(event.target.value);
          }}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {pending && <Spinner />}
          {submitLabel}
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={pending} onClick={onCancel}>
          Cancel
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </form>
  );
}
