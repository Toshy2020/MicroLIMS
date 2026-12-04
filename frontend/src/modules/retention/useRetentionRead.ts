import { useCallback, useEffect, useState } from "react";

export function useRetentionRead<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [revision, setRevision] = useState(0);
  const retry = useCallback(() => setRevision((n) => n + 1), []);
  const [result, setResult] = useState<{ load: typeof load; revision: number; data?: T; error?: unknown }>();
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setResult({ load, revision, data });
      },
      (error) => {
        if (!controller.signal.aborted) setResult({ load, revision, error });
      }
    );
    return () => controller.abort();
  }, [load, revision]);
  return { result: result?.load === load && result.revision === revision ? result : undefined, retry };
}
