import { apiClient, ifMatch } from "../../../services/apiClient";
import type { ApiResponse } from "../../../services/apiTypes";
import { postReportDownload } from "../services/serverDownload";

export type FieldType = "Text" | "Number" | "Date" | "DateTime" | "Enum" | "Bool";
export type Operator = "Eq" | "Neq" | "In" | "Contains" | "Gt" | "Gte" | "Lt" | "Lte" | "Between" | "IsEmpty" | "RelativeDays";
export type AggregateFunction = "Count" | "Sum" | "Avg" | "Min" | "Max";
export type ChartType = "Bar" | "Line" | "Pie";
export type ExportFormat = "csv" | "xlsx" | "pdf";

export interface ReportField {
  key: string;
  label: string;
  type: FieldType;
  summable: boolean;
  unitKey: string | null;
}

export interface ReportDataset {
  key: string;
  fields: ReportField[];
}

export interface ReportFilter {
  field: string;
  op: Operator;
  values: string[];
}

export interface ReportAggregate {
  field: string;
  fn: AggregateFunction;
}

export interface ReportSort {
  field: string;
  descending: boolean;
}

export interface ReportChart {
  type: ChartType;
  x: string;
  y: string;
}

export interface ReportSpec {
  dataset: string;
  columns: string[];
  filters: ReportFilter[];
  groupBy: string[];
  aggregates: ReportAggregate[];
  sort: ReportSort[];
  includeHistory: boolean;
  chart: ReportChart | null;
}

export type ReportCell = string | number | boolean | null;

export interface ReportRun {
  spec: ReportSpec;
  columns: ReportField[];
  rows: ReportCell[][];
  timeZoneId: string;
}

export interface SavedReport {
  id: number;
  version: number;
  ownerUserId: number;
  ownerName: string;
  name: string;
  dataset: string;
  spec: ReportSpec;
  removedFields: string[];
  shares: { id: number; sectionId: number | null; sectionName: string | null }[];
  isMine: boolean;
  canEdit: boolean;
  canShare: boolean;
  createdAtUtc: string;
  updatedAtUtc: string;
  specUnreadable: boolean;
}

export interface ReportSnapshot extends ReportRun {
  id: number;
  reportId: number | null;
  scheduleId: number | null;
  reportName: string;
  dataset: string;
  ownerUserId: number;
  ownerName: string;
  runAtUtc: string;
  removedFields: string[];
  rowCount: number;
  specUnreadable: boolean;
}

export interface SavedReportList {
  mine: SavedReport[];
  sharedWithMe: SavedReport[];
  mineTruncated: boolean;
  sharedTruncated: boolean;
}

interface SaveReportRequest {
  name: string;
  spec: ReportSpec;
}

type ReportResponse<T> = ApiResponse<T> & { data: T };

const root = "/reports";
const saved = `${root}/saved`;

export const reportBuilderService = {
  async snapshot(id: string, signal: AbortSignal) {
    return (await apiClient.get<ReportResponse<ReportSnapshot>>(`${root}/snapshots/${id}`, { signal })).data.data;
  },
  async share(report: SavedReport, request: { everyone: boolean; sectionIds: number[] }) {
    return (await apiClient.post<ReportResponse<SavedReport>>(`${saved}/${report.id}/share`, request, ifMatch(report.version))).data.data;
  },
  async unshare(report: SavedReport, request: { everyone?: boolean; sectionIds?: number[] }) {
    return (await apiClient.post<ReportResponse<SavedReport>>(`${saved}/${report.id}/unshare`, request, ifMatch(report.version))).data.data;
  },
  async delete(report: SavedReport) {
    await apiClient.delete(`${saved}/${report.id}`, ifMatch(report.version));
  },
  async datasets(signal: AbortSignal) {
    return (await apiClient.get<ReportResponse<ReportDataset[]>>(`${root}/datasets`, { signal })).data.data;
  },
  async get(id: number, signal: AbortSignal) {
    return (await apiClient.get<ReportResponse<SavedReport>>(`${saved}/${id}`, { signal })).data.data;
  },
  async preview(spec: ReportSpec, signal: AbortSignal, savedId?: number) {
    const path = savedId === undefined ? root : `${saved}/${savedId}`;
    return (await apiClient.post<ReportResponse<ReportRun>>(`${path}/preview`, savedId === undefined ? spec : undefined, { signal })).data.data;
  },
  export(spec: ReportSpec, format: ExportFormat, signal: AbortSignal, savedId?: number) {
    const path = savedId === undefined ? root : `${saved}/${savedId}`;
    return postReportDownload(`${path}/export?format=${format}`, savedId === undefined ? spec : undefined, `report.${format}`, signal);
  },
  async create(request: SaveReportRequest, signal: AbortSignal) {
    return (await apiClient.post<ReportResponse<SavedReport>>(saved, request, { signal })).data.data;
  },
  async update(id: number, version: number, request: SaveReportRequest, signal: AbortSignal) {
    return (await apiClient.put<ReportResponse<SavedReport>>(`${saved}/${id}`, request, { ...ifMatch(version), signal })).data.data;
  },
  async copy(id: number, signal: AbortSignal) {
    return (await apiClient.post<ReportResponse<SavedReport>>(`${saved}/${id}/copy`, undefined, { signal })).data.data;
  }
};
