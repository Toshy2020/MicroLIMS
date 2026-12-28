import { useCallback, useEffect, useRef, useState } from "react";
import type { FocusEvent } from "react";

/**
 * After a save the page reloads while its actions are disabled, so the dialog cannot hand focus back. This remembers
 * the last control focused on the page (not inside a dialog or menu) and returns to it once the data is fresh, or to
 * the fallback when that control is gone.
 */
export function useReturnFocus(blocked: boolean, fallback: () => HTMLElement | null) {
  const last = useRef<HTMLElement | null>(null);
  const [wanted, setWanted] = useState(false);
  const onFocusCapture = useCallback((event: FocusEvent<HTMLElement>) => {
    // Portals (dialogs, menus) bubble through React but are not inside this element.
    if (event.currentTarget.contains(event.target)) last.current = event.target;
  }, []);
  const restore = useCallback(() => setWanted(true), []);
  useEffect(() => {
    if (!wanted || blocked) return;
    setWanted(false);
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const opener = last.current;
    const usable = opener?.isConnected && !opener.hasAttribute("disabled");
    (usable ? opener : fallback())?.focus();
  }, [wanted, blocked, fallback]);
  return { onFocusCapture, restore };
}
