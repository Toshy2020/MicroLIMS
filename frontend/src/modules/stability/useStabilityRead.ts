import { useCallback, useEffect, useState } from "react";

/**
 * One server read. The last answer stays on screen while the same read is repeated (`stale`), so a save does not
 * blank the page; a different read (another id or filter) never shows the earlier record. Late or aborted answers
 * are ignored.
 */
export function useStabilityRead<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [revision, setRevision] = useState(0);
  const retry = useCallback(() => setRevision(n => n + 1), []);
  const [state, setState] = useState<{ load: typeof load; revision: number; data?: T; error?: unknown }>();
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).then(
      data => { if (!controller.signal.aborted) setState({ load, revision, data }); },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setState(previous => ({ load, revision, error, data: previous?.load === load ? previous.data : undefined }));
        }
      }
    );
    return () => controller.abort();
  }, [load, revision]);
  const same = state?.load === load ? state : undefined;
  const current = same?.revision === revision ? same : undefined;
  const data = same?.data;
  return {
    data,
    error: current?.error,
    loading: !current,
    // Data is on screen but is not the latest answer: its record versions must not be used for a write.
    stale: data !== undefined && (!current || current.error !== undefined),
    retry
  };
}
