import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useDebouncedUiState } from "./useDebouncedUiState";
import { useUiState } from "./useUiState";

export interface ResolvedLabScope {
  /** Effective lab code, or "" when loading, failed, empty, or explicit ?lab= is unavailable. */
  lab: string;
  /** Raw trimmed ?lab= value from the address (uppercased) when explicitly present. */
  requestedLab: string | null;
  /** Whether the resolved scope came from the URL, stored preference, first available, or none. */
  source: "url" | "stored" | "first" | "none";
  /** Explicit state so screens never conflate loading, failed lookup, empty assignment, and unavailable scope. */
  status: "loading" | "error" | "none" | "unavailable" | "ready";
  /** Switches this tab's scope in the URL and records the preference to seed future visits. */
  select: (next: string) => void;
}

export interface ResolvedLabScopeOptions {
  loading?: boolean;
  error?: boolean;
}

/**
 * Resolves the laboratory a page or tab is for.
 * - An explicit ?lab= wins when available. When unavailable, NEVER falls back silently
 *   to the remembered or first laboratory; reports status "unavailable" and lab "".
 * - Empty ?lab= is treated as absent.
 * - When ?lab= is absent, seeds this tab ONCE from the stored preference (nav.lastLab)
 *   when it finishes loading, or the first available laboratory. Subsequent writes from
 *   another tab never retarget this open tab. The address always decides after selection.
 */
export function useResolvedLabScope(
  available: string[],
  options: ResolvedLabScopeOptions = {}
): ResolvedLabScope {
  const [params, setParams] = useSearchParams();
  const { value: stored, loaded } = useUiState("nav.lastLab");
  const { save } = useDebouncedUiState("nav.lastLab");

  // Seed this tab's remembered lab preference once when the store settles so a change
  // made in another tab sharing the same module-level snapshot never switches this tab.
  const seededRef = useRef(false);
  const [seededLab, setSeededLab] = useState<string | null>(null);

  useEffect(() => {
    if (!seededRef.current && loaded) {
      seededRef.current = true;
      setSeededLab(stored);
    }
  }, [loaded, stored]);

  const rawRequested = params.get("lab");
  const trimmedRequested = rawRequested?.trim() ?? "";
  const requestedLab = trimmedRequested.length > 0 ? trimmedRequested.toUpperCase() : null;

  const select = useCallback((next: string) => {
    seededRef.current = true;
    setSeededLab(next);
    setParams((p) => {
      const copy = new URLSearchParams(p);
      copy.set("lab", next);
      return copy;
    }, { replace: true });
    save(next);
  }, [setParams, save]);

  if (options.loading) {
    return { lab: "", requestedLab, source: "none", status: "loading", select };
  }
  if (options.error) {
    return { lab: "", requestedLab, source: "none", status: "error", select };
  }
  if (available.length === 0) {
    return { lab: "", requestedLab, source: "none", status: "none", select };
  }

  if (requestedLab !== null) {
    const fromUrl = available.find((l) => l.toUpperCase() === requestedLab);
    if (fromUrl) {
      return { lab: fromUrl, requestedLab, source: "url", status: "ready", select };
    }
    return { lab: "", requestedLab, source: "url", status: "unavailable", select };
  }

  const effectiveStored = seededRef.current ? seededLab : stored;
  const fromStore = effectiveStored ? available.find((l) => l === effectiveStored) : undefined;
  if (fromStore) {
    return { lab: fromStore, requestedLab: null, source: "stored", status: "ready", select };
  }

  return { lab: available[0], requestedLab: null, source: "first", status: "ready", select };
}

// The laboratory a page is for. ?lab= in the address wins when valid; an explicit
// unknown/unauthorised ?lab= returns "" instead of falling back silently. Without
// ?lab=, seeds once from nav.lastLab when the user still has it, then the first
// available. Returns "" when the user has no laboratory.
export function usePersistedLab(available: string[]): [string, (lab: string) => void] {
  const { lab, select } = useResolvedLabScope(available);
  return [lab, select];
}
