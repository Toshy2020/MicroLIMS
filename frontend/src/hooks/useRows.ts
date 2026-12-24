import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "../i18n";
import { getErrorMessage } from "../utils/errorMessage";

// Loads a list and reloads it when `load` or `revision` changes. A result for a superseded request
// is dropped. `announce` also raises a failure as a toast.
export function useRows<T>(load: (signal: AbortSignal) => Promise<T[]>, revision = 0, enabled = true, announce = true) {
  const { t } = useTranslation("publicApi");
  const [result, setResult] = useState<{ load: typeof load; revision: number; rows: T[]; error?: string }>();
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    load(controller.signal).then(rows => {
      if (!controller.signal.aborted) setResult({ load, revision, rows });
    }).catch(error => {
      if (controller.signal.aborted) return;
      const message = getErrorMessage(error, t("loadFailed"));
      setResult({ load, revision, rows: [], error: message });
      if (announce) toast.error(message);
    });
    return () => controller.abort();
  }, [load, revision, t, enabled, announce]);
  const current = result?.load === load && result.revision === revision ? result : undefined;
  return { rows: current?.rows ?? [], error: current?.error, loading: enabled && !current };
}
