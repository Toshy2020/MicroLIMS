import { useEffect, useRef, type RefObject } from "react";

const NO_LOADER_WAIT_MS = 300;
const MAX_WAIT_MS = 3000;
const DIALOG_SELECTOR = '[role="dialog"], [role="alertdialog"], dialog[open]';
const HEADING_SELECTOR = 'h1:not([aria-hidden="true"])';
const LOADER_SELECTOR = '[role="progressbar"]';

function isDialogExiting(el: Element): boolean {
  const container = el.closest(".MuiDialog-container");
  if (container instanceof HTMLElement && container.style.opacity === "0") {
    return true;
  }
  if (el instanceof HTMLElement) {
    if (el.style.visibility === "hidden") return true;
    if (
      el.classList.contains("MuiDrawer-paper") &&
      el.style.transform !== "" &&
      el.style.transform !== "none"
    ) {
      return true;
    }
  }
  return false;
}

function isDialogOpen(): boolean {
  const dialogs = document.querySelectorAll(DIALOG_SELECTOR);
  const active = document.activeElement;
  for (const el of dialogs) {
    if (el.hasAttribute("data-nav-drawer")) continue;
    if (el.closest('[aria-hidden="true"], .MuiModal-hidden')) continue;
    const containsActive = active !== null && el.contains(active);
    if (containsActive || !isDialogExiting(el)) {
      return true;
    }
  }
  return false;
}

function hasAriaHiddenAncestor(el: HTMLElement): boolean {
  return el.closest('[aria-hidden="true"]') !== null;
}

function findValidHeading(mainEl: HTMLElement, staleHeading: HTMLElement | null): HTMLElement | null {
  const headings = mainEl.querySelectorAll<HTMLElement>(HEADING_SELECTOR);
  for (const heading of headings) {
    if (heading !== staleHeading) {
      return heading;
    }
  }
  return null;
}

function focusHeadingOrMain(mainEl: HTMLElement, heading: HTMLElement | null): void {
  if (heading) {
    if (!heading.hasAttribute("tabindex")) {
      heading.tabIndex = -1;
      heading.addEventListener(
        "blur",
        () => {
          heading.removeAttribute("tabindex");
        },
        { once: true }
      );
    }
    heading.focus();
    return;
  }

  mainEl.focus();
}

/**
 * Moves focus to the new page's <h1> (or <main> fallback) after a client-side pathname change.
 * Skips first load, search/hash-only updates, open dialogs/drawers (excluding the mobile nav drawer),
 * aria-hidden ancestors, stale headings from the previous route, and pages where the user moved focus.
 */
export function useRouteFocus(mainRef: RefObject<HTMLElement | null>, pathname: string): void {
  const prevPathnameRef = useRef(pathname);
  const latestPathnameRef = useRef(pathname);
  const lastHeadingRef = useRef<HTMLElement | null>(null);
  latestPathnameRef.current = pathname;

  useEffect(() => {
    const mainEl = mainRef.current;

    if (prevPathnameRef.current === pathname) {
      if (!mainEl) return;
      const initialHeading = mainEl.querySelector<HTMLElement>(HEADING_SELECTOR);
      if (initialHeading) {
        lastHeadingRef.current = initialHeading;
        return;
      }
      if (typeof MutationObserver === "undefined") return;
      const initialObserver = new MutationObserver(() => {
        const heading = mainEl.querySelector<HTMLElement>(HEADING_SELECTOR);
        if (heading) {
          lastHeadingRef.current = heading;
          initialObserver.disconnect();
        }
      });
      initialObserver.observe(mainEl, { childList: true, subtree: true });
      return () => {
        initialObserver.disconnect();
      };
    }

    if (!mainEl) {
      prevPathnameRef.current = pathname;
      lastHeadingRef.current = null;
      return;
    }

    if (isDialogOpen()) {
      prevPathnameRef.current = pathname;
      lastHeadingRef.current = findValidHeading(mainEl, lastHeadingRef.current);
      return;
    }

    const staleHeading = lastHeadingRef.current;
    const immediateHeading = findValidHeading(mainEl, staleHeading);
    if (immediateHeading && !hasAriaHiddenAncestor(mainEl)) {
      prevPathnameRef.current = pathname;
      lastHeadingRef.current = immediateHeading;
      focusHeadingOrMain(mainEl, immediateHeading);
      return;
    }

    let settled = false;
    let promptTimeoutId: number | null = null;
    const startTime = Date.now();

    function clearPromptTimeout() {
      if (promptTimeoutId !== null) {
        window.clearTimeout(promptTimeoutId);
        promptTimeoutId = null;
      }
    }

    function cleanup() {
      if (settled) return;
      settled = true;
      mainObserver?.disconnect();
      ariaObserver?.disconnect();
      clearPromptTimeout();
      window.clearTimeout(maxTimeoutId);
      document.removeEventListener("focusin", onFocusIn, true);
    }

    function finish(targetHeading: HTMLElement | null, shouldFocus: boolean) {
      cleanup();
      prevPathnameRef.current = pathname;
      lastHeadingRef.current = targetHeading;
      if (shouldFocus && !isDialogOpen() && !hasAriaHiddenAncestor(mainEl!)) {
        focusHeadingOrMain(mainEl!, targetHeading);
      }
    }

    const onFocusIn = (event: FocusEvent) => {
      if (event.target instanceof Node && event.target !== document && event.target !== document.body) {
        // Abort at once if the user focused another control while waiting.
        finish(findValidHeading(mainEl, staleHeading), false);
      }
    };
    document.addEventListener("focusin", onFocusIn, true);

    const maxTimeoutId = window.setTimeout(() => {
      if (settled) return;
      const heading = findValidHeading(mainEl, staleHeading);
      finish(heading, true);
    }, MAX_WAIT_MS);

    function tryResolve() {
      if (settled) return;
      if (isDialogOpen()) {
        finish(findValidHeading(mainEl!, staleHeading), false);
        return;
      }
      if (hasAriaHiddenAncestor(mainEl!)) {
        clearPromptTimeout();
        return;
      }
      const heading = findValidHeading(mainEl!, staleHeading);
      if (heading) {
        finish(heading, true);
        return;
      }
      const hasLoader = mainEl!.querySelector(LOADER_SELECTOR) !== null;
      if (hasLoader) {
        clearPromptTimeout();
        return;
      }
      if (promptTimeoutId === null) {
        const remaining = Math.max(0, NO_LOADER_WAIT_MS - (Date.now() - startTime));
        promptTimeoutId = window.setTimeout(() => {
          promptTimeoutId = null;
          if (settled) return;
          if (isDialogOpen()) {
            finish(findValidHeading(mainEl!, staleHeading), false);
            return;
          }
          if (hasAriaHiddenAncestor(mainEl!)) {
            return;
          }
          if (mainEl!.querySelector(LOADER_SELECTOR) !== null) {
            return;
          }
          finish(findValidHeading(mainEl!, staleHeading), true);
        }, remaining);
      }
    }

    const mainObserver =
      typeof MutationObserver !== "undefined" ? new MutationObserver(tryResolve) : null;
    const ariaObserver =
      typeof MutationObserver !== "undefined" ? new MutationObserver(tryResolve) : null;

    mainObserver?.observe(mainEl, { childList: true, subtree: true });
    ariaObserver?.observe(document.body, {
      attributes: true,
      attributeFilter: ["aria-hidden"],
      subtree: true
    });

    // Schedule prompt fallback (or keep waiting if loader / aria-hidden is active).
    tryResolve();

    return () => {
      cleanup();
      if (latestPathnameRef.current !== pathname) {
        prevPathnameRef.current = pathname;
      }
    };
  }, [mainRef, pathname]);
}
