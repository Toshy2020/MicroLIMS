import { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import { useLiveRefresh } from "../../../hooks/useLiveRefresh";
import { myWorkService } from "../services/myWorkService";
import type { MyWorkResponse } from "../myWorkTypes";

const POLL_INTERVAL_MS = 60_000;

function isAbortError(err: unknown): boolean {
  return axios.isCancel(err) || (err instanceof DOMException && err.name === "AbortError");
}

export interface UseMyWorkResult {
  data: MyWorkResponse | null;
  loading: boolean;
  refreshing: boolean;
  error: unknown;
  // Resolves to true when this read brought a new answer.
  reload: () => Promise<boolean>;
}

// enabled=false waits (for example until it is known which laboratory to ask for).
export function useMyWork(lab?: string, enabled = true): UseMyWorkResult {
  // The answer and the laboratory it belongs to: another laboratory's rows are never returned.
  const [state, setState] = useState<{ lab?: string; data: MyWorkResponse | null; error: unknown } | null>(null);
  const [fetching, setFetching] = useState(false);

  const controllerRef = useRef<AbortController | null>(null);

  const fetchWork = useCallback(async () => {
    controllerRef.current?.abort();
    if (!enabled) return false;
    const controller = new AbortController();
    controllerRef.current = controller;
    setFetching(true);

    try {
      const response = await myWorkService.get(lab, controller.signal);
      if (controller.signal.aborted) return false;
      setState({ lab, data: response, error: null });
      return true;
    } catch (err: unknown) {
      if (controller.signal.aborted || isAbortError(err)) return false;
      setState((previous) => ({ lab, data: previous && previous.lab === lab ? previous.data : null, error: err }));
      return false;
    } finally {
      if (!controller.signal.aborted) setFetching(false);
    }
  }, [lab, enabled]);

  useEffect(() => {
    void fetchWork();
    return () => {
      controllerRef.current?.abort();
    };
  }, [fetchWork]);

  useEffect(() => {
    const handleFocus = () => {
      void fetchWork();
    };
    window.addEventListener("focus", handleFocus);

    return () => {
      window.removeEventListener("focus", handleFocus);
    };
  }, [fetchWork]);

  useLiveRefresh({
    kind: "mywork",
    refetch: fetchWork,
    fallbackMs: POLL_INTERVAL_MS
  });

  const current = enabled && state !== null && state.lab === lab ? state : null;
  const data = current?.data ?? null;
  const error = current?.error ?? null;
  const loading = current === null;
  const refreshing = fetching && !loading;

  return { data, loading, refreshing, error, reload: fetchWork };
}
