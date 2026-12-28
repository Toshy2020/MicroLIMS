import { useEffect, useState } from "react";

// The server's answer to one query. It is only ever returned for the query it was asked with: while a newer
// query runs, or after it failed, there is no data, so old rows never pass for the answer. A superseded
// request is aborted and its late answer or error is ignored.
// `params` must be stable between renders; `load` must be declared outside the component.
export function useSearchAnswer<P, T>(params: P | null, load: (params: P, signal: AbortSignal) => Promise<T>) {
  const [answer, setAnswer] = useState<{ params: P; data: T | null; failed: boolean } | null>(null);

  useEffect(() => {
    if (params === null) return;
    const controller = new AbortController();
    load(params, controller.signal).then(
      (data) => { if (!controller.signal.aborted) setAnswer({ params, data, failed: false }); },
      () => { if (!controller.signal.aborted) setAnswer({ params, data: null, failed: true }); });
    return () => controller.abort();
  }, [params, load]);

  const current = params !== null && answer?.params === params ? answer : null;
  return { data: current?.data ?? null, failed: current?.failed ?? false, loading: params !== null && !current };
}
