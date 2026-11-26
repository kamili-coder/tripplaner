import { useEffect, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

interface Props {
  /** Visible text of the first button, e.g. "Delete" or "Delete trip". */
  label: string;
  /** Accessible name of both Delete buttons; it names the target, e.g. "Delete Wawel Castle". */
  confirmLabel: string;
  /** The delete request is in flight: both buttons are disabled and a spinner shows. */
  pending: boolean;
  /** Another request is in flight nearby: the trigger and the confirm button are disabled (Cancel stays usable). */
  disabled?: boolean;
  /** Failure message from the last attempt; the control stays open so the user can retry or cancel. */
  error?: string | null;
  onConfirm: () => void;
}

/**
 * Inline two-step delete: a "Delete" button that is replaced in place by "Are you sure? Delete / Cancel".
 * Escape cancels, and focus stays inside the control (Cancel on open, the first button again on cancel).
 */
export default function ConfirmDelete({
  label,
  confirmLabel,
  pending,
  disabled = false,
  error = null,
  onConfirm,
}: Props) {
  const [confirming, setConfirming] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  // Focus only moves after a user-driven toggle, never on the first render.
  const shouldMoveFocus = useRef(false);

  useEffect(() => {
    if (!shouldMoveFocus.current) return;
    shouldMoveFocus.current = false;
    (confirming ? cancelRef : triggerRef).current?.focus();
  }, [confirming]);

  function setOpen(open: boolean) {
    shouldMoveFocus.current = true;
    setConfirming(open);
  }

  if (!confirming) {
    return (
      <Button
        ref={triggerRef}
        type="button"
        variant="ghost"
        size="sm"
        aria-label={confirmLabel}
        disabled={disabled}
        onClick={() => {
          setOpen(true);
        }}
      >
        <Trash2 aria-hidden="true" className="size-4" />
        {label}
      </Button>
    );
  }

  return (
    <div
      role="group"
      aria-label={`Confirm: ${confirmLabel}`}
      className="flex flex-wrap items-center gap-2"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !pending) {
          event.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <span className="text-foreground text-sm font-medium">Are you sure?</span>
      <Button
        type="button"
        variant="destructive"
        size="sm"
        aria-label={confirmLabel}
        disabled={pending || disabled}
        onClick={onConfirm}
      >
        {pending ? <Spinner /> : <Trash2 aria-hidden="true" className="size-4" />}
        Delete
      </Button>
      <Button
        ref={cancelRef}
        type="button"
        variant="outline"
        size="sm"
        disabled={pending}
        onClick={() => {
          setOpen(false);
        }}
      >
        Cancel
      </Button>
      {error && (
        <p role="alert" className="text-destructive w-full text-sm">
          {error}
        </p>
      )}
    </div>
  );
}
