import { apiClient, ifMatch } from "./apiClient";

export type ValueSource = "Manual" | "Instrument" | "InstrumentOcr";
export type InstrumentRoute = "Browser" | "Agent";
export type InstrumentReadingKind = "Weight" | "Ph" | "Other";
export type InstrumentFormatKind = "Frame" | "ExportCsv" | "ExportXml";
export type InstrumentParseStatus =
  | "Ok"
  | "Unstable"
  | "Unreadable"
  | "Overload"
  | "Underload"
  | "DeviceError";
export type BalanceCheckLimitType = "Absolute" | "Percent";

export interface CapturedValueInput {
  value?: number | null;
  unit?: string | null;
  readingId?: number | null;
  equipmentId?: number | null;
  manualReason?: string | null;
}

export interface ValueProvenanceDto {
  source: ValueSource;
  readingId?: number | null;
  equipmentId?: number | null;
  route?: InstrumentRoute | null;
  manualReason?: string | null;
}

export interface ProvenanceFieldEntryDto {
  fieldKey: string;
  source: ValueSource;
  readingId?: number | null;
  equipmentId?: number | null;
  route?: InstrumentRoute | null;
  manualReason?: string | null;
}

export interface ProvenanceSummaryDto {
  totalCount: number;
  instrumentCount: number;
  manualCount: number;
  instrumentOcrCount: number;
  entries: ProvenanceFieldEntryDto[];
}

export interface InstrumentReadingDto {
  id: number;
  equipmentId: number;
  equipmentCode: string;
  equipmentName: string;
  kind: InstrumentReadingKind;
  route: InstrumentRoute;
  agentId?: number | null;
  submittedByUserId?: number | null;
  rawSha256: string;
  formatVersionId: number;
  parseStatus: InstrumentParseStatus;
  valueText?: string | null;
  value?: number | null;
  unit?: string | null;
  instrumentTimeText?: string | null;
  receivedAtUtc: string;
  isUsed: boolean;
  errorDetail?: string | null;
}

export interface SubmitInstrumentFrameRequest {
  frameText?: string | null;
  frameBase64?: string | null;
}

export interface BalanceCheckWeightDto {
  id: number;
  nominal: number;
  unit: string;
  limitType: BalanceCheckLimitType;
  limit: number;
  displayOrder: number;
}

export interface BalanceCheckConfigDto {
  id: number;
  version: number;
  equipmentId: number;
  equipmentCode: string;
  equipmentName: string;
  dailyCheckEnabled: boolean;
  minimumWeight?: number | null;
  minimumWeightUnit?: string | null;
  updatedByUserId: number;
  updatedAtUtc?: string | null;
  weights: BalanceCheckWeightDto[];
}

export interface BalanceCheckWeightInput {
  nominal: number;
  unit: string;
  limitType: BalanceCheckLimitType;
  limit: number;
  displayOrder: number;
}

export interface SaveBalanceCheckConfigRequest {
  dailyCheckEnabled: boolean;
  minimumWeight?: number | null;
  minimumWeightUnit?: string | null;
  weights: BalanceCheckWeightInput[];
}

export interface RecordBalanceCheckWeightInput {
  weightId: number;
  input: CapturedValueInput;
}

export interface RecordBalanceCheckRequest {
  weights: RecordBalanceCheckWeightInput[];
  password: string;
}

export interface BalanceCheckResultDto {
  id: number;
  weightId: number;
  nominal: number;
  nominalUnit: string;
  limitType: BalanceCheckLimitType;
  limit: number;
  value: number;
  unit: string;
  provenance: ValueProvenanceDto;
  passed: boolean;
}

export interface BalanceCheckRecordDto {
  id: number;
  equipmentId: number;
  equipmentCode: string;
  equipmentName: string;
  labDate: string;
  performedByUserId: number;
  performedByName: string;
  signatureId: number;
  passed: boolean;
  recordedAtUtc: string;
  results: BalanceCheckResultDto[];
}

export interface InstrumentFormatSummaryDto {
  id: number;
  version: number;
  name: string;
  kind: InstrumentFormatKind;
  isActive: boolean;
  latestVersionNo: number;
  latestParserKey: string;
  createdAtUtc: string;
}

export interface InstrumentFormatVersionDto {
  id: number;
  versionNo: number;
  parserKey: string;
  configJson: string;
  createdByUserId: number;
  createdAtUtc: string;
}

export interface InstrumentFormatDetailDto {
  id: number;
  version: number;
  name: string;
  kind: InstrumentFormatKind;
  isActive: boolean;
  createdAtUtc: string;
  createdByUserId: number;
  latestVersion: InstrumentFormatVersionDto;
  versions: InstrumentFormatVersionDto[];
}

export interface SaveInstrumentFormatRequest {
  id?: number | null;
  name: string;
  kind: InstrumentFormatKind;
  parserKey: string;
  configJson: string;
  isActive?: boolean;
}

export interface FormatSampleTestResult {
  index: number;
  succeeded: boolean;
  status: string;
  valueText?: string | null;
  value?: number | null;
  unit?: string | null;
  stable?: boolean | null;
  error?: string | null;
}

export interface TestInstrumentFormatRequest {
  kind: InstrumentFormatKind;
  parserKey: string;
  configJson: string;
  samples?: string[] | null;
  base64Samples?: string[] | null;
}

export interface InstrumentEquipmentOption {
  id: number;
  code: string;
  name: string;
  type: string | number;
  sectionId?: number | null;
  instrumentFormatId?: number | null;
  hasActiveFormat?: boolean;
  minimumWeight?: number | null;
  minimumWeightUnit?: string | null;
  calibrationDueDate?: string | null;
}

export const instrumentService = {
  listFormats: (): Promise<InstrumentFormatSummaryDto[]> =>
    apiClient.get("/instrument-formats").then((r) => r.data.data ?? []),

  getFormat: (id: number): Promise<InstrumentFormatDetailDto> =>
    apiClient.get(`/instrument-formats/${id}`).then((r) => r.data.data),

  saveFormat: (req: SaveInstrumentFormatRequest): Promise<InstrumentFormatDetailDto> =>
    apiClient.post("/instrument-formats", req).then((r) => r.data.data),

  testFormat: (req: TestInstrumentFormatRequest): Promise<FormatSampleTestResult[]> =>
    apiClient.post("/instrument-formats/test", req).then((r) => r.data.data ?? []),

  submitFrame: (equipmentId: number, payload: SubmitInstrumentFrameRequest): Promise<InstrumentReadingDto> =>
    apiClient.post("/instrument-readings/frame", { equipmentId, ...payload }).then((r) => r.data.data),

  listRecentReadings: (equipmentId: number, take = 20): Promise<InstrumentReadingDto[]> =>
    apiClient.get("/instrument-readings", { params: { equipmentId, take } }).then((r) => r.data.data ?? []),

  getBalanceCheckConfig: (equipmentId: number): Promise<BalanceCheckConfigDto> =>
    apiClient.get(`/balance-checks/${equipmentId}/config`).then((r) => r.data.data),

  saveBalanceCheckConfig: (
    equipmentId: number,
    req: SaveBalanceCheckConfigRequest,
    version?: number
  ): Promise<BalanceCheckConfigDto> =>
    apiClient
      .put(`/balance-checks/${equipmentId}/config`, req, version !== undefined ? ifMatch(version) : undefined)
      .then((r) => r.data.data),

  listBalanceCheckRecords: (equipmentId: number, take = 20): Promise<BalanceCheckRecordDto[]> =>
    apiClient.get(`/balance-checks/${equipmentId}/records`, { params: { take } }).then((r) => r.data.data ?? []),

  recordBalanceCheck: (equipmentId: number, req: RecordBalanceCheckRequest): Promise<BalanceCheckRecordDto> =>
    apiClient.post(`/balance-checks/${equipmentId}/records`, req).then((r) => r.data.data)
};
