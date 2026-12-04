import type { TestOrderSop } from "./sopCaptureTypes";

export interface TestOrderSummary extends TestOrderSop {
  testOrderId: number;
  testCode: string;
  status: string;
  currentStep?: string;
  workflowState?: string;
  workflowStateDisplay?: string;
  workflowStatus?:
    | "Pending"
    | "InProgress"
    | "ReadyToRead"
    | "EnterResult"
    | "PendingReview"
    | "Completed"
    | string
    | null;
  usesSharedTsb?: boolean;
  isWorkflowLocked?: boolean;
  isResultEntryAllowed?: boolean;
  resultLockReason?: string | null;
  locationCount: number;
  assignedAnalystId: number | null;
  assignedAnalystName: string | null;
  // Set when the test was sent to an outside laboratory; its result is entered from that lab's report.
  outsourcedToLab?: string | null;
  // FP tests skip the sample preparation gate (backend PreparationRules).
  skipsPreparation?: boolean;
}

// Mirrors backend SampleDto (backend/MicroLIMS.Application/DTOs/SampleDto.cs)
export interface SampleCard {
  stability?: import("../../../services/stabilityService").SampleStability | null;
  labTimeZoneId?: string;
  sopCaptureStartDateUtc?: string | null;
  sampleId: number;
  itemId?: number | null;
  referenceNumber: string;
  displayName: string; // Item name, or Sampling Point/Department/Machine name
  category: string;
  departmentId: number | null;
  machineId: number | null;
  waterDepartmentId: number | null;
  labSectionId?: number | null;
  productionStage: string | null;
  causeOfTesting: string;
  causeOfTestingId?: number;
  batchNumber: string | null;
  controlNumber: string;
  status: string;
  preparationStatus: string;
  receivedAt: string;
  // From the server's overdue rule (same as the Overdue tab).
  dueAt?: string | null;
  isOverdue?: boolean;
  sampleQuantity: string | null;
  sampledBy: string;
  mfgDate: string | null;
  expDate: string | null;
  waterSamplingPointCode: string | null;
  waterSamplingPointLocation: string | null;
  storageCondition: string | null;
  storageTimeHours: number | null;
  incubationStarted: boolean;
  // Display hints only - the backend re-checks both on every correction.
  canEditDetails?: boolean;
  canChangeItemOrLocation?: boolean;
  assignedAnalystId?: number | null;
  assignedAnalystName?: string | null;
  previousProductName?: string | null;
  previousProductBatchNumber?: string | null;
  previousProductItemId?: number | null;
  cleaningTechniques?: string[] | null;
  assignedTests: TestOrderSummary[];
}
