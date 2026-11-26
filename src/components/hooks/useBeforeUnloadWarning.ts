import { useCallback, useEffect, useRef } from "react";

function warnBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
}

/**
 * Asks the browser to confirm leaving the page while `active` is true (native dialog, no custom text).
 * `disarm()` removes the listener synchronously: use it right before an intentional navigation, because
 * React state updates are async and the dialog would otherwise still fire.
 */
export function useBeforeUnloadWarning(active: boolean): { disarm: () => void } {
  const armed = useRef(false);

  const disarm = useCallback(() => {
    if (!armed.current) return;
    armed.current = false;
    window.removeEventListener("beforeunload", warnBeforeUnload);
  }, []);

  useEffect(() => {
    if (!active) return;
    armed.current = true;
    window.addEventListener("beforeunload", warnBeforeUnload);
    return disarm;
  }, [active, disarm]);

  return { disarm };
}
