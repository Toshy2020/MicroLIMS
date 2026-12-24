import { useCallback, useEffect, useMemo, useState } from "react";
import { i18n } from "../../i18n";
import { serverMessage } from "../../utils/errorMessage";
import { ErrorMonitoringService } from "./services/ErrorMonitoringService";
import type { IncidentFilterState, IncidentListResult } from "./types/errorMonitoringTypes";

// One page of incidents. A superseded answer is dropped. The rows already shown stay while the next
// ones load, but never under a failure of a different query: they would not match its filters.
export function useIncidentList(filters: IncidentFilterState, page: number, rowsPerPage: number) {
  const query = useMemo(() => ({ filters, page, rowsPerPage }), [filters, page, rowsPerPage]);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ query: typeof query; revision: number; data?: IncidentListResult; error?: string }>();

  useEffect(() => {
    const controller = new AbortController();
    ErrorMonitoringService.search(query.filters, query.page, query.rowsPerPage, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setResult({ query, revision, data });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        const error = serverMessage(err) ?? i18n.t("errors.load", { ns: "errorMonitoring" });
        setResult((previous) => ({ query, revision, error, data: previous?.query === query ? previous.data : undefined }));
      });
    return () => controller.abort();
  }, [query, revision]);

  const reload = useCallback(() => setRevision((value) => value + 1), []);
  const current = result?.query === query && result.revision === revision;
  return { data: result?.data, error: current ? result.error : undefined, loading: !current, reload };
}
