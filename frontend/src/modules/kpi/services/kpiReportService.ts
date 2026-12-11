import { postReportDownload } from "../../reports/services/serverDownload";
import { toQueryParams } from "../utils/kpiFilters";

export function exportKpiPdf(filters: ReturnType<typeof toQueryParams>, includeWorkload: boolean,
  workloadError: string | null, signal: AbortSignal) {
  return postReportDownload("/kpi/export/pdf", { ...filters, includeWorkload, workloadError }, "kpi-performance.pdf", signal);
}
