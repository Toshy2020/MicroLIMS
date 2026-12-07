import { apiClient, ifMatch } from "./apiClient";
import { downloadServerCsv } from "./csvDownload";

export type EmMarkerState =
  | "NoData"
  | "Within"
  | "Overdue"
  | "Alert"
  | "Action"
  | "AdverseTrend"
  | "NeedsReview";

export type EmTrendGroup = "Room" | "Grade" | "TestType";
export type EmTrendPeriod = "Month" | "Quarter" | "Season";
export type EmTrendRuleType =
  | "ConsecutiveAlert"
  | "CountInWindow"
  | "RecoveryRate"
  | "RepeatOrganism"
  | "ControlChart";
export type EmIdentityLevel = "Species" | "Genus";
export type LimitMethod = "MovingRange" | "StandardDeviation" | "Percentile";
export type LimitRounding = "None" | "OneDecimal" | "TwoDecimals" | "UpToWholeNumber";

export interface EmGradeDto {
  id: number;
  name: string;
  order: number;
  isActive: boolean;
  version: number;
}

export interface EmGradeInput {
  name: string;
  order: number;
  isActive: boolean;
}

export interface EmGradeMappingInput {
  text: string;
  gradeId: number;
}

export interface EmGradeMappingStatus {
  isComplete: boolean;
  unmappedTexts: string[];
  mappings: EmGradeMappingInput[];
}

export interface EmAreaDto {
  id: number;
  name: string;
  sectionId: number | null;
  confirmMarkers: boolean;
  version: number;
}

export interface EmAreaInput {
  name: string;
  sectionId: number | null;
}

export interface EmDrawingDto {
  versionNo: number;
  contentType: string;
  width: number;
  height: number;
  sha256: string;
  uploadedByUserId: number;
  uploadedAtUtc: string;
}

export interface EmMarkerDto {
  id: number;
  roomId: number | null;
  waterSamplingPointId: number | null;
  x: number;
  y: number;
  version: number;
}

export interface EmMarkerInput {
  roomId: number | null;
  waterSamplingPointId: number | null;
  x: number;
  y: number;
  version: number | null;
}

export interface EmTargetRoomDto {
  id: number;
  name: string;
  gradeId: number | null;
  gradeName: string | null;
  sectionIds: number[];
}

export interface EmTargetWaterPointDto {
  id: number;
  name: string;
  sectionIds: number[];
}

export interface EmTargetSectionDto {
  id: number;
  name: string;
  code: string;
}

export interface EmTargetsDto {
  rooms: EmTargetRoomDto[];
  waterPoints: EmTargetWaterPointDto[];
  sections: EmTargetSectionDto[];
}

export interface EmStatusCount {
  status: string;
  count: number;
}

export interface EmMarkerReadingState {
  marker: EmMarkerDto;
  state: EmMarkerState;
  counts: EmStatusCount[];
  lastSampledAt: string | null;
}

export interface EmAreaState {
  area: EmAreaDto;
  markers: EmMarkerReadingState[];
}

export interface EmRoomReading {
  id: number;
  testCode: string;
  sampledAt: string;
  status: string | null;
  reportedResult: string | null;
  state: EmMarkerState;
}

export interface EmRoomExcursion {
  id: number;
  number: string;
}

export interface EmRoomPanel {
  roomId: number;
  name: string;
  gradeId: number | null;
  latestResults: EmRoomReading[];
  openExcursions: EmRoomExcursion[];
  deviations: number[];
}

export interface EmTrendQuery {
  groupBy: EmTrendGroup;
  period: EmTrendPeriod;
  from: string;
  to: string;
  testType?: string | null;
}

export interface EmTrendBucket {
  groupKey: string;
  group: string;
  periodStart: string;
  seasonId: number | null;
  season: string | null;
  sampleCount: number;
  alertCount: number;
  actionCount: number;
  growthCount: number;
  recoveryRatePercent: number | null;
}

export interface EmFloraLink {
  isolateId: number;
  sampleId: number;
}

export interface EmFloraGroup {
  level: string;
  name: string;
  count: number;
  links: EmFloraLink[];
}

export interface EmFloraReport {
  note: string;
  groups: EmFloraGroup[];
}

export interface EmSeasonInput {
  name: string;
  startMonth: number;
  endMonth: number;
  sectionId: number;
}

export interface EmSeasonDto {
  id: number;
  name: string;
  startMonth: number;
  endMonth: number;
  version: number;
  sectionId: number;
}

export interface EmControlChartOverrides {
  method?: LimitMethod | null;
  alertK?: number | null;
  actionK?: number | null;
  alertPercentile?: number | null;
  actionPercentile?: number | null;
  movingRangeLength?: number | null;
  rounding?: LimitRounding | null;
  minimumPoints?: number | null;
  excludeOutOfSpec?: boolean | null;
}

export interface EmTrendRuleParameters {
  n?: number | null;
  x?: number | null;
  windowSamples?: number | null;
  windowDays?: number | null;
  maxPercent?: number | null;
  period?: EmTrendPeriod | null;
  k?: number | null;
  days?: number | null;
  level?: EmIdentityLevel | null;
  rules?: number[] | null;
  settings?: EmControlChartOverrides | null;
}

export interface EmRuleVersionInput {
  effectiveFrom: string;
  parameters: EmTrendRuleParameters;
}

export interface EmRuleCreate {
  type: EmTrendRuleType;
  gradeId: number;
  roomId: number | null;
  testType: string | null;
  sectionId: number;
  isActive: boolean;
  initialVersion: EmRuleVersionInput;
}

export interface EmRuleEdit {
  isActive?: boolean | null;
  newVersion?: EmRuleVersionInput | null;
}

export interface EmRuleDto {
  id: number;
  type: EmTrendRuleType;
  gradeId: number;
  roomId: number | null;
  testType: string | null;
  sectionId: number;
  isActive: boolean;
  latestVersionNo: number;
  version: number;
}

export interface EmRuleVersionDto {
  id: number;
  versionNo: number;
  effectiveFrom: string;
  parametersJson: string;
  createdByUserId: number;
  createdAtUtc: string;
}

export const emAnalyticsService = {
  // Grades & mapping
  listGrades: (page = 1, pageSize = 50, signal?: AbortSignal): Promise<EmGradeDto[]> =>
    apiClient.get<EmGradeDto[]>("/em-analytics/grades", { params: { page, pageSize }, signal }).then((r) => r.data),
  createGrade: (input: EmGradeInput): Promise<EmGradeDto> =>
    apiClient.post<EmGradeDto>("/em-analytics/grades", input).then((r) => r.data),
  updateGrade: (id: number, input: EmGradeInput, version: number): Promise<EmGradeDto> =>
    apiClient.put<EmGradeDto>(`/em-analytics/grades/${id}`, input, ifMatch(version)).then((r) => r.data),
  deleteGrade: (id: number, version: number): Promise<void> =>
    apiClient.delete(`/em-analytics/grades/${id}`, ifMatch(version)).then(() => undefined),
  getGradeMapping: (signal?: AbortSignal): Promise<EmGradeMappingStatus> =>
    apiClient.get<EmGradeMappingStatus>("/em-analytics/grades/mapping", { signal }).then((r) => r.data),
  mapGrades: (mappings: EmGradeMappingInput[]): Promise<void> =>
    apiClient.post("/em-analytics/grades/mapping", mappings).then(() => undefined),

  // Areas, drawings, markers, states, targets
  getTargets: (signal?: AbortSignal): Promise<EmTargetsDto> =>
    apiClient.get<EmTargetsDto>("/em-analytics/targets", { signal }).then((r) => r.data),
  listAreas: (page = 1, pageSize = 50, signal?: AbortSignal): Promise<EmAreaDto[]> =>
    apiClient.get<EmAreaDto[]>("/em-analytics/areas", { params: { page, pageSize }, signal }).then((r) => r.data),
  createArea: (input: EmAreaInput): Promise<EmAreaDto> =>
    apiClient.post<EmAreaDto>("/em-analytics/areas", input).then((r) => r.data),
  listDrawings: (areaId: number, page = 1, pageSize = 50, signal?: AbortSignal): Promise<EmDrawingDto[]> =>
    apiClient.get<EmDrawingDto[]>(`/em-analytics/areas/${areaId}/drawings`, { params: { page, pageSize }, signal }).then((r) => r.data),
  readDrawing: (areaId: number, version: number, signal?: AbortSignal): Promise<Blob> =>
    apiClient.get<Blob>(`/em-analytics/areas/${areaId}/drawings/${version}`, { responseType: "blob", signal }).then((r) => r.data),
  uploadDrawing: (areaId: number, file: File): Promise<EmDrawingDto> => {
    const form = new FormData();
    form.append("file", file);
    return apiClient.post<EmDrawingDto>(`/em-analytics/areas/${areaId}/drawings`, form, {
      headers: { "Content-Type": "multipart/form-data" }
    }).then((r) => r.data);
  },
  createMarker: (areaId: number, input: EmMarkerInput): Promise<EmMarkerDto> =>
    apiClient.post<EmMarkerDto>(`/em-analytics/areas/${areaId}/markers`, input).then((r) => r.data),
  updateMarker: (areaId: number, markerId: number, input: EmMarkerInput): Promise<EmMarkerDto> =>
    apiClient.put<EmMarkerDto>(`/em-analytics/areas/${areaId}/markers/${markerId}`, input).then((r) => r.data),
  confirmMarkers: (areaId: number, version: number): Promise<void> =>
    apiClient.post(`/em-analytics/areas/${areaId}/drawings/${version}/confirm-markers`).then(() => undefined),
  getAreaState: (areaId: number, from: string, to: string, signal?: AbortSignal): Promise<EmAreaState> =>
    apiClient.get<EmAreaState>(`/em-analytics/areas/${areaId}/state`, { params: { from, to }, signal }).then((r) => r.data),
  getRoomPanel: (roomId: number, from: string, to: string, signal?: AbortSignal): Promise<EmRoomPanel> =>
    apiClient.get<EmRoomPanel>(`/em-analytics/rooms/${roomId}/panel`, { params: { from, to }, signal }).then((r) => r.data),

  // Trends & flora
  getTrends: (query: EmTrendQuery, signal?: AbortSignal): Promise<EmTrendBucket[]> =>
    apiClient.get<EmTrendBucket[]>("/em-analytics/trends", { params: query, signal }).then((r) => r.data),
  exportTrends: (query: EmTrendQuery): Promise<void> =>
    downloadServerCsv("/em-analytics/trends/export", query, "microlims-em-trends.csv"),
  getFlora: (params: { roomId?: number | null; gradeId?: number | null; from: string; to: string }, signal?: AbortSignal): Promise<EmFloraReport> =>
    apiClient.get<EmFloraReport>("/em-analytics/flora", { params, signal }).then((r) => r.data),
  exportFlora: (params: { roomId?: number | null; gradeId?: number | null; from: string; to: string }): Promise<void> =>
    downloadServerCsv("/em-analytics/flora/export", params, "microlims-em-flora.csv"),

  // Seasons
  listSeasons: (page = 1, pageSize = 50, signal?: AbortSignal): Promise<EmSeasonDto[]> =>
    apiClient.get<EmSeasonDto[]>("/em-analytics/seasons", { params: { page, pageSize }, signal }).then((r) => r.data),
  createSeason: (input: EmSeasonInput): Promise<EmSeasonDto> =>
    apiClient.post<EmSeasonDto>("/em-analytics/seasons", input).then((r) => r.data),
  updateSeason: (id: number, input: EmSeasonInput, version: number): Promise<EmSeasonDto> =>
    apiClient.put<EmSeasonDto>(`/em-analytics/seasons/${id}`, input, ifMatch(version)).then((r) => r.data),
  deleteSeason: (id: number, version: number): Promise<void> =>
    apiClient.delete(`/em-analytics/seasons/${id}`, ifMatch(version)).then(() => undefined),

  // Trend rules
  listRules: (page = 1, pageSize = 50, signal?: AbortSignal): Promise<EmRuleDto[]> =>
    apiClient.get<EmRuleDto[]>("/em-analytics/rules", { params: { page, pageSize }, signal }).then((r) => r.data),
  listRuleVersions: (id: number, page = 1, pageSize = 50, signal?: AbortSignal): Promise<EmRuleVersionDto[]> =>
    apiClient.get<EmRuleVersionDto[]>(`/em-analytics/rules/${id}/versions`, { params: { page, pageSize }, signal }).then((r) => r.data),
  createRule: (input: EmRuleCreate): Promise<EmRuleDto> =>
    apiClient.post<EmRuleDto>("/em-analytics/rules", input).then((r) => r.data),
  editRule: (id: number, input: EmRuleEdit, version: number): Promise<EmRuleDto> =>
    apiClient.put<EmRuleDto>(`/em-analytics/rules/${id}`, input, ifMatch(version)).then((r) => r.data),
  retireRule: (id: number, version: number): Promise<void> =>
    apiClient.delete(`/em-analytics/rules/${id}`, ifMatch(version)).then(() => undefined)
};
