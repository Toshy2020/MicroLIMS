import { apiClient } from "../../../services/apiClient";
import type {
  ErrorSeverity,
  IncidentDetail,
  IncidentFilterState,
  IncidentListResult
} from "../types/errorMonitoringTypes";

function localDayBoundIso(value: string, endOfDay: boolean): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);
  // Next local midnight minus 1 ms covers 23-hour and 25-hour DST days accurately.
  const date = endOfDay
    ? new Date(new Date(year, monthIndex, day + 1).getTime() - 1)
    : new Date(year, monthIndex, day);
  return date.toISOString();
}

// Shared by the list, the export and every refresh, so a filtered CSV is
// guaranteed to contain exactly what the screen is showing.
function toQueryParams(filters: IncidentFilterState): Record<string, string> {
  const params: Record<string, string> = {};

  if (filters.severity) params.severity = filters.severity;
  if (filters.source) params.source = filters.source;
  if (filters.status) params.status = filters.status;
  if (filters.search.trim()) params.search = filters.search.trim();
  // Both bounds use the user's local day so "from 5 Jan to 9 Jan" spans both full local days.
  if (filters.fromDate) {
    const fromUtc = localDayBoundIso(filters.fromDate, false);
    if (fromUtc) params.fromUtc = fromUtc;
  }
  if (filters.toDate) {
    const toUtc = localDayBoundIso(filters.toDate, true);
    if (toUtc) params.toUtc = toUtc;
  }

  return params;
}

export const ErrorMonitoringService = {
  async search(
    filters: IncidentFilterState,
    page: number,
    pageSize: number,
    signal?: AbortSignal
  ): Promise<IncidentListResult> {
    const res = await apiClient.get("/error-monitoring/incidents", {
      // Backend pages from 1; the table is zero-based.
      params: { ...toQueryParams(filters), page: page + 1, pageSize },
      signal
    });
    return res.data.data as IncidentListResult;
  },

  async get(incidentId: string, signal?: AbortSignal): Promise<IncidentDetail> {
    const res = await apiClient.get(`/error-monitoring/incidents/${incidentId}`, { signal });
    return res.data.data as IncidentDetail;
  },

  async resolve(incidentId: string, resolutionNotes: string | null): Promise<void> {
    await apiClient.post(`/error-monitoring/incidents/${incidentId}/resolve`, { resolutionNotes });
  },

  async reopen(incidentId: string): Promise<void> {
    await apiClient.post(`/error-monitoring/incidents/${incidentId}/reopen`);
  },

  async overrideSeverity(errorLogId: string, severity: ErrorSeverity | null): Promise<void> {
    await apiClient.post(`/error-monitoring/error-logs/${errorLogId}/severity-override`, { severity });
  },

  async exportCsv(filters: IncidentFilterState): Promise<void> {
    const res = await apiClient.get("/error-monitoring/incidents/export", {
      params: toQueryParams(filters),
      responseType: "blob"
    });

    const url = window.URL.createObjectURL(new Blob([res.data], { type: "text/csv" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `microlims-incidents-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  }
};
