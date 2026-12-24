import { useCallback, useEffect, useRef } from "react";

/**
 * Moves focus to the page's h1 heading (or <main> fallback) after the user
 * triggers Retry or selects a laboratory from a scope notice.
 * Handles both synchronous renders and lazy-loaded routes inside Suspense.
 */
export function useFocusPageHeading(readyKey: string) {
  const pendingRef = useRef(false);

  const requestFocus = useCallback(() => {
    pendingRef.current = true;
  }, []);

  useEffect(() => {
    if (!pendingRef.current || readyKey === "loading") return;

    const focusTarget = (): boolean => {
      const target =
        document.querySelector<HTMLElement>("h1") ??
        document.querySelector<HTMLElement>("main");
      if (!target) return false;
      pendingRef.current = false;
      if (!target.hasAttribute("tabindex")) {
        target.setAttribute("tabindex", "-1");
      }
      target.focus();
      return true;
    };

    if (focusTarget()) return;

    const observer = new MutationObserver(() => {
      if (focusTarget()) observer.disconnect();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [readyKey]);

  return requestFocus;
}
