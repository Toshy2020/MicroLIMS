import type { ServerErrorDetail } from "../../../i18n/serverMessages";
export interface TestOrderSummary {
  testOrderId: number;
  sectionId: number;
  testCode: string;
  status: string;
  workflowState?: string | null;
  workflowStatus?:
    | "Pending"
    | "InProgress"
    | "ReadyToRead"
    | "EnterResult"
    | "PendingReview"
    | "Completed"
    | string
    | null;
  locationCount: number;
  assignedAnalystId: number | null;
  assignedAnalystName: string | null;
  skipsPreparation?: boolean;
}

// Mirrors backend SampleAssignmentOptionsDto: each test on the sample, who
// is on it, and who the signed-in user may put on it. The backend applies
// every assignment rule (section membership, Section Heads assign only
// themselves); the dialog only offers what it returned.
export interface AssignableUser {
  id: number;
  fullName: string;
  username: string;
  roleName: string;
  roleType: string;
}

export interface AssignableTest {
  testOrderId: number;
  testCode: string;
  sectionId: number;
  sectionName: string;
  status: string;
  assignedAnalystId: number | null;
  assignedAnalystName: string | null;
  canAssign: boolean;
  eligibleUserIds: number[];
  competencyRefusals?: {
    userId: number;
    code: string;
    params: Record<string, string>;
    reason: string;
  }[];
}

export interface SampleAssignmentOptions {
  sampleId: number;
  tests: AssignableTest[];
  users: AssignableUser[];
}

export interface TestAnalystAssignment {
  testOrderId: number;
  analystUserId: number | null;
}

export interface BulkAssignRequest {
  sampleIds: number[];
  analystUserId: number;
  reason?: string | null;
}

export interface BulkAssignRowResult {
  sampleId: number;
  referenceNumber: string;
  assigned: boolean;
  refusedReason: string | null;
  refusedCode?: string;
  errorDetails?: { code: string; params?: Record<string, string>; message: string }[];
}

export interface BulkAssignResult {
  assignedCount: number;
  refusedCount: number;
  rows: BulkAssignRowResult[];
}

// Returned by receipt dialogs to their parent so post-receipt actions know
// every created sample without re-querying.
export interface CreatedSampleRef {
  id: number;
  referenceNumber: string;
}

// Mirrors backend SampleDto exactly.
export interface SampleRecord {
  stability?: import("../../../services/stabilityService").SampleStability | null;
  waitingRequests?: import("../../../services/signatureRequestService").PendingSignatureRequest[];
  customerId?: number | null;
  customerCode?: string | null;
  customerName?: string | null;
  id?: number;
  sampleId: number;
  // Row version, sent back as If-Match when this record is edited.
  version?: number;
  itemId?: number | null;
  referenceNumber: string;
  category: string;
  displayName: string;
  departmentId: number | null;
  machineId: number | null;
  waterDepartmentId: number | null;
  labSectionId?: number | null;
  productionStage: string | null;
  causeOfTesting: string;
  causeOfTestingId?: number;
  batchNumber: string | null;
  grade?: string | null;
  // Periodic retest still waiting for a Section Head / Supervisor to choose its tests.
  awaitingTestSelection?: boolean;
  controlNumber: string;
  status: string;
  preparationStatus: string;
  receivedAt: string;
  // From the server's overdue rule (same as the Overdue tile): when this open
  // sample becomes overdue (null once closed) and whether it already is.
  dueAt?: string | null;
  isOverdue?: boolean;
  sampleQuantity?: string | null;
  sampledBy: string;
  mfgDate?: string | null;
  expDate?: string | null;
  waterSamplingPointCode?: string | null;
  waterSamplingPointLocation?: string | null;
  storageCondition?: string | null;
  storageTimeHours?: number | null;
  incubationStarted?: boolean;
  // Display hints only - the backend re-checks both on every correction.
  canEditDetails?: boolean;
  canChangeItemOrLocation?: boolean;
  assignedAnalystId?: number | null;
  assignedAnalystName?: string | null;
  previousProductName?: string | null;
  previousProductBatchNumber?: string | null;
  previousProductItemId?: number | null;
  cleaningTechniques?: string[] | null;
  originSampleId?: number | null;
  originReferenceNumber?: string | null;
  oosGroupCode?: string | null;
  assignedTests: TestOrderSummary[];
  warnings?: string[];
}

// Mirrors backend CorrectSampleRequest: the sample's full corrected details
// (a null optional field clears it) plus the reason and the signer's password.
export interface SampleCorrectionPayload {
  reason: string;
  password: string;
  controlNumber: string;
  sampledBy: string;
  causeOfTestingId: number;
  batchNumber: string | null;
  mfgDate: string | null;
  expDate: string | null;
  sampleQuantity: string | null;
  productionStage: string | null;
  previousProductName: string | null;
  previousProductBatchNumber: string | null;
  storageCondition: string | null;
  storageTimeHours: number | null;
  itemId: number | null;
  waterDepartmentId: number | null;
  departmentId: number | null;
  machineId: number | null;
  // Omitted = unchanged. Only editable while every test is still pending.
  grade?: string | null;
}

// Mirrors backend ItemBasedReceiveRequest (Product/RM/PM).
export interface ItemBasedReceiveRequest {
  customerId?: number | null;
  itemId: number;
  causeOfTestingId: number;
  sampleQuantity: string;
  sampledBy: string;
  batchNumber: string;
  controlNumber: string;
  mfgDate: string | null;
  expDate: string | null;
  productionStage?: string | null;
  // Which laboratories to receive the sample for - required, at least one.
  targetSectionIds: number[];
  // Grade stated on the supplier's CoA - required when the item has graded specifications.
  grade?: string | null;
  retentionQuantity?: number | null;
  retentionQuantityUnit?: string | null;
  retentionSectionId?: number;
}

// Mirrors backend ReceiptLabOptionDto (GET /samples/receipt-labs?itemId=).
export interface ReceiptLabOption {
  canWrite?: boolean;
  sectionId: number;
  sectionCode: string;
  sectionName: string;
  testCount: number;
}

// Mirrors backend AddLaboratoryRequest (POST /samples/{id}/laboratories).
export interface AddLaboratoryPayload {
  sectionId: number;
  password: string;
  reason: string;
}

export interface WaterReceiveRequest {
  // Omitted: the sample is prepared later with "Prepare".
  preparation?: WaterPreparationRequest;
  waterDepartmentId: number;
  causeOfTestingId: number;
  sampleQuantity: string;
  sampledBy: string;
  controlNumber: string;
  sampledAt?: string | null;
  labSectionId?: number;
}

export interface EMReceiveRequest {
  // Omitted: the sample is prepared later with "Prepare".
  preparation?: EMPreparationRequest;
  departmentId: number;
  causeOfTestingId: number;
  sampledBy: string;
  controlNumber: string;
  sampledAt?: string | null;
}

export interface AfterCleaningReceiveRequest {
  // Omitted: the sample is prepared later with "Prepare".
  preparation?: AfterCleaningPreparationRequest;
  machineId: number;
  causeOfTestingId: number;
  sampledBy: string;
  controlNumber: string;
  previousProductName?: string | null;
  previousProductBatchNumber?: string | null;
  sampledAt?: string | null;
  labSectionId?: number;
  previousProductItemId?: number | null;
  techniques?: string[] | null;
}

// Mirrors backend ReceiveWaterPreparation / ReceiveEMPreparation / ReceiveAfterCleaningPreparation.
export interface WaterPreparationRequest {
  waterSamplingPointIds: number[];
  storageCondition: string | null;
  storageTimeHours: number | null;
  monitoringOccurrenceIds: number[];
}

export interface EMPreparationRequest {
  roomTestConfigurationIds: number[];
  monitoringOccurrenceIds: number[];
}

export interface AfterCleaningPreparationRequest {
  machinePartConfigurationIds: number[];
  monitoringOccurrenceIds: number[];
}

// Mirrors backend PreparationChoice (GET /samples/preparation-choices): one water point, room or machine part.
export interface PreparationChoice {
  id: number;
  title: string;
  subtitle: string | null;
  // What receipt sends when it is chosen; empty when it cannot be chosen.
  choiceIds: number[];
  tests: { testCode: string; technique: string | null; blocked: ServerErrorDetail | null }[];
  blocked: ServerErrorDetail | null;
}

export interface PreparationChoiceQuery {
  category: "Water" | "EnvironmentalMonitoring" | "AfterCleaning";
  groupId: number;
  labSectionId?: number;
  previousProductItemId?: number;
  // Comma separated.
  techniques?: string;
}

export type BatchReceiveCategory = "Product" | "Water" | "EM" | "AfterCleaning";

export interface BatchReceiveRequest {
  category: BatchReceiveCategory;
  items?: ItemBasedReceiveRequest[];
  water?: WaterReceiveRequest[];
  em?: EMReceiveRequest[];
  afterCleaning?: AfterCleaningReceiveRequest[];
}

export interface BatchReceivedSample {
  // Quantity below the method minimum and the like; the sample was still received.
  warnings?: string[];
  row: number;
  sampleId: number;
  referenceNumber: string;
  // "Ready": locations chosen; "NeedsPreparation": "Prepare" is still to do.
  preparationStatus: string;
}

export interface BatchReceiveResult {
  samples: BatchReceivedSample[];
}

export interface NamedOption {
  id: number;
  name: string;
}

export interface ItemOption extends NamedOption {
  category?: string;
}

export interface ReceivingMasterData {
  items: ItemOption[];
  waterPoints: NamedOption[];
  waterDepartments: NamedOption[];
  departments: NamedOption[];
  machines: NamedOption[];
  causes: NamedOption[];
  samplers: NamedOption[];
  productionStages: NamedOption[];
}

export type SampleCategoryKey = "product" | "rm" | "pm" | "water" | "em" | "ac";

export interface CategoryDefinition {
  key: SampleCategoryKey;
  label: string;
  apiCategory: string | null;
  backendCategoryName: string;
  description: string;
}

export interface SampleKpiCounts {
  total: number;
  underTesting: number;
  pendingReview: number;
  approved: number;
  rejected: number;
  cancelledVoided: number;
}

export interface ReceiveRowItem {
  customerId?: number | null;
  id: string; // unique client-side key for row rendering
  itemId?: number | "";
  previousProductItemId?: number | null;
  previousProductName?: string;
  previousProductBatchNumber?: string;
  techniques?: string[];
  productionStage?: string;
  waterSamplingPointId?: number | "";
  departmentId?: number | "";
  machineId?: number | "";
  causeOfTestingId?: number | "";
  sampleQuantity?: string;
  sampledBy?: string;
  // Water / EM / After Cleaning: when the sample was taken (datetime-local value).
  sampledAt?: string;
  batchNumber?: string;
  controlNumber?: string;
  mfgDate?: string;
  expDate?: string;
  // UI-only: the date field holds a half-typed date. Blocks save; never sent.
  mfgDateIncomplete?: boolean;
  expDateIncomplete?: boolean;
  // Choose-mode only: labs picked for this row (Laboratories column).
  // undefined until the item's receipt-labs have loaded and defaulted.
  targetSectionIds?: number[];
  // Raw materials: the item's grades (loaded when the item is picked) and the
  // one stated on the supplier's CoA. Empty gradeOptions = ungraded item.
  gradeOptions?: string[];
  grade?: string;
  // Raw materials: optional supplier CoA, uploaded once the sample is created.
  coaFile?: File | null;
  retentionQuantity?: string;
  retentionQuantityUnit?: string;
  retentionSectionId?: number;
  errors?: Record<string, string>;
}

// A document attached to a sample (the supplier's CoA).
export interface SampleDocument {
  id: number;
  sampleId: number;
  documentType: "SupplierCoa" | "Other";
  originalFileName: string;
  fileSizeBytes: number;
  uploadedByName: string;
  uploadedAt: string;
  status: "Current" | "Voided";
  voidReason?: string | null;
}

// A test a Section Head / Supervisor may choose for a periodic retest.
export interface RetestEligibleTest {
  testCode: string;
  displayName: string;
  sectionId: number;
  sectionName: string;
  // The current user may choose this test; the rest are shown read-only.
  canSelect: boolean;
}
