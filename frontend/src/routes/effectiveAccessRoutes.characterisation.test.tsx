import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, configure, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { AppErrorBoundary } from "../components/AppErrorBoundary";
import { AuthProvider } from "../contexts/AuthContext";
import { LiveProvider } from "../contexts/LiveContext";
import { SystemStatusProvider } from "../contexts/SystemStatusContext";
import { resetSharedMyLabsRequests } from "../hooks/useMyLabs";
import { clearCachedLabs } from "../hooks/myLabsCache";
import { resetUiStateCache } from "../hooks/useUiState";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { TOUR_STEPS, tourStateKey, type RoleType } from "../modules/help/tour/tourSteps";
import { WHATS_NEW_STATE_KEY } from "../modules/help/whatsNew/releaseNotes";
import { authenticationService } from "../modules/authentication/services/authenticationService";
import { mfaService } from "../modules/authentication/services/mfaService";
import { ssoService } from "../modules/authentication/services/ssoService";
import type { Role } from "../modules/authentication/types/authTypes";
import { apiClient } from "../services/apiClient";
import { laboratorySectionService, type LaboratorySection } from "../services/laboratorySectionService";
import { SystemStatusService } from "../services/systemStatusService";
import { BenchModeProvider } from "../theme/BenchModeContext";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { ThemeModeProvider } from "../theme/ThemeModeContext";
import { AppRoutes } from "./AppRoutes";
import { EFFECTIVE_ACCESS_TABLE, type EffectiveAccessRow, type ExpectedOutcome } from "./effectiveAccessTable";
import { PERMISSIONS } from "./routes";

// Every row loads its real lazy page; on a busy machine the first import takes longer than the 1 s default.
configure({ asyncUtilTimeout: 10_000 });

// Prevent real SignalR / WebSocket network calls from LiveProvider.
vi.mock("@microsoft/signalr", () => {
  class FakeHubConnection {
    start = vi.fn().mockResolvedValue(undefined);
    stop = vi.fn().mockResolvedValue(undefined);
    on = vi.fn();
    off = vi.fn();
    invoke = vi.fn().mockResolvedValue(undefined);
    onreconnecting = vi.fn();
    onreconnected = vi.fn();
    onclose = vi.fn();
  }
  class FakeHubConnectionBuilder {
    withUrl() { return this; }
    withAutomaticReconnect() { return this; }
    configureLogging() { return this; }
    build() { return new FakeHubConnection(); }
  }
  return {
    HubConnectionBuilder: FakeHubConnectionBuilder,
    LogLevel: { Warning: 3 }
  };
});

vi.mock("../services/apiClient", () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn()
  },
  ifMatch: vi.fn((version: number) => ({ headers: { "If-Match": String(version) } }))
}));

vi.mock("../services/laboratorySectionService", () => {
  const getMySections = vi.fn();
  const getSections = vi.fn();
  const getUserMemberships = vi.fn().mockResolvedValue([]);
  const replaceUserMemberships = vi.fn().mockResolvedValue([]);
  return {
    getMySections,
    getSections,
    getUserMemberships,
    replaceUserMemberships,
    laboratorySectionService: {
      getMySections,
      getSections,
      getUserMemberships,
      replaceUserMemberships
    }
  };
});

vi.mock("../modules/authentication/services/authenticationService", () => ({
  authenticationService: {
    login: vi.fn(),
    me: vi.fn(),
    changePassword: vi.fn(),
    setSigningPassword: vi.fn(),
    requestPasswordReset: vi.fn()
  }
}));

vi.mock("../modules/authentication/services/mfaService", () => ({
  mfaService: {
    getStatus: vi.fn(),
    getOptions: vi.fn(),
    startEnrolmentWithToken: vi.fn(),
    confirmEnrolmentWithToken: vi.fn(),
    startEnrolment: vi.fn(),
    confirmEnrolment: vi.fn()
  }
}));

vi.mock("../modules/authentication/services/ssoService", () => ({
  ssoService: {
    getMode: vi.fn(),
    startUrl: vi.fn(() => "/api/auth/sso/start"),
    exchange: vi.fn()
  }
}));

vi.mock("../services/systemStatusService", () => ({
  NO_STATUS: { maintenance: false, message: "", banner: "", severity: "info" },
  SystemStatusService: {
    get: vi.fn()
  }
}));

const MICRO_SECTION: LaboratorySection = {
  sectionId: 1,
  sectionCode: "MICRO",
  sectionName: "Microbiology",
  departmentId: 1,
  departmentCode: "QC",
  departmentName: "Quality Control"
};
const fpSection = (physchemAreas: ("fp" | "rmpm")[]): LaboratorySection => ({
  sectionId: 2,
  sectionCode: "FP",
  sectionName: "Physicochemical",
  departmentId: 1,
  departmentCode: "QC",
  departmentName: "Quality Control",
  physchemAreas
});
const ALL_SECTIONS: LaboratorySection[] = [MICRO_SECTION, fpSection(["fp", "rmpm"])];

const MOCK_SAMPLE_SUMMARY = {
  sampleId: 1,
  referenceNumber: "SMP-TEST-001",
  category: "FinishedProduct",
  displayName: "Test Tablet 10mg",
  productionStage: null,
  causeOfTesting: "Routine",
  batchNumber: "BATCH-01",
  controlNumber: "CTRL-01",
  status: "Approved",
  statusDisplay: "Approved",
  overallStatus: "Approved",
  receivedByName: "Analyst One",
  receivedAt: "2026-12-01T10:00:00Z",
  sampledBy: "Sampler",
  sampleQuantity: "10 units",
  mfgDate: "2026-11-01",
  expDate: "2028-11-01",
  waterSamplingPointCode: null,
  waterSamplingPointLocation: null,
  storageCondition: null,
  storageTimeHours: null,
  reviewedByName: "Reviewer One",
  reviewedAt: "2026-12-02T10:00:00Z",
  approvedByName: "Section Head",
  approvedAt: "2026-12-03T10:00:00Z",
  approvalDecision: "Approve",
  certificateRemarks: null,
  preparation: null,
  testOrders: [],
  timeline: [],
  signatures: [],
  combinedCoaAvailable: true,
  certificate: {
    sample: {
      matrix: null,
      simple: { rows: [] },
      supportingRows: [],
      complies: true,
      conclusionText: "Complies",
      resultDate: "2026-12-02",
      methodDocuments: []
    },
    sections: []
  }
};

const MOCK_MEDIA_SUMMARY = {
  mediaId: 1,
  lotNumber: "MED-TEST-001",
  mediaClass: "Agar",
  materialName: "TSA",
  manufacturerName: "Oxoid",
  manufacturerLot: "OX-1",
  totalWeight: 40,
  totalVolume: "1000 mL",
  autoclaveName: "Auto-1",
  autoclaveProgram: "121C",
  loadType: "Liquid",
  temperature: 121,
  cycleTime: 15,
  cycleNumber: 1,
  ph: 7.3,
  expiryDate: "2027-01-01",
  preparedAt: "2026-12-01T10:00:00Z",
  preparedByName: "Analyst",
  status: "Available",
  approvalStatus: "Approved",
  isReleasedForUse: true,
  approvedByName: "Section Head",
  approvedAt: "2026-12-02T10:00:00Z",
  additives: [],
  evaluation: null,
  timeline: [],
  signatures: []
};

const MOCK_CRYOVIAL_SUMMARY = {
  cryovialId: 1,
  code: "CRYO-TEST-001",
  organismName: "E. coli",
  manufacturerName: "ATCC",
  materialName: "Freeze Medium",
  materialBatchNumber: "FM-1",
  expiryDate: "2027-12-01",
  numberOfVialsPrepared: 10,
  vialsRemaining: 8,
  storageCondition: "-80C",
  physicalCheckConfirmed: true,
  physicalCheckText: "Intact",
  preparedAt: "2026-12-01T10:00:00Z",
  preparedByName: "Analyst",
  approvalStatus: "Approved",
  approvedByName: "Section Head",
  approvedAt: "2026-12-02T10:00:00Z",
  isDestroyed: false,
  identityConfirmations: [],
  unthawedVialsDestruction: null,
  thawHistory: [],
  timeline: [],
  signatures: []
};

function seedSession(role: Role, permissions: readonly string[]) {
  const b64 = (obj: object) => btoa(JSON.stringify(obj)).replace(/=+$/, "");
  const token = `${b64({ alg: "none" })}.${b64({
    "http://schemas.microsoft.com/ws/2008/06/identity/claims/role": role,
    permission: permissions
  })}.sig`;
  localStorage.setItem("microlims_token", token);
  localStorage.setItem("microlims_username", "test.user");
  localStorage.setItem("microlims_full_name", "Test User");
  localStorage.setItem("microlims_user_id", "42");
  localStorage.setItem("microlims_role", role);
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
}

function resetTestState() {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  resetUiStateCache();
  resetSharedMyLabsRequests();
  clearCachedLabs();
}

const DISMISSED_PROMPTS_UI_STATE: Record<string, string> = {
  ...Object.fromEntries((Object.keys(TOUR_STEPS) as RoleType[]).map((r) => [tourStateKey(r), "completed"])),
  [WHATS_NEW_STATE_KEY]: __APP_VERSION__
};

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location-probe" aria-label="Location">{`${location.pathname}${location.search}`}</output>;
}

function currentLocation(): string {
  return screen.getByTestId("location-probe").textContent ?? "";
}

function renderApp(initialEntry: string | { pathname: string; state?: { mfaToken?: string } }) {
  return render(
    <AppErrorBoundary>
      <BenchModeProvider>
        <ThemeModeProvider>
          <PinnedLightTheme>
            <SystemStatusProvider>
              <AuthProvider>
                <LanguageProvider>
                  <LiveProvider>
                    <MemoryRouter initialEntries={[initialEntry]}>
                      <AppRoutes />
                      <LocationProbe />
                    </MemoryRouter>
                  </LiveProvider>
                </LanguageProvider>
              </AuthProvider>
            </SystemStatusProvider>
          </PinnedLightTheme>
        </ThemeModeProvider>
      </BenchModeProvider>
    </AppErrorBoundary>
  );
}

function configureDefaultMocks(mySections: LaboratorySection[] = ALL_SECTIONS) {
  vi.mocked(SystemStatusService.get).mockResolvedValue({ maintenance: false, message: "", banner: "", severity: "info" });
  vi.mocked(ssoService.getMode).mockResolvedValue("Off");
  vi.mocked(ssoService.exchange).mockReturnValue(new Promise(() => {}));
  vi.mocked(authenticationService.me).mockResolvedValue({
    userId: 42,
    username: "test.user",
    fullName: "Test User",
    role: "SectionHead",
    roleName: "Section Head",
    mustChangePassword: false,
    signingPasswordSet: true,
    lastLoginAt: null,
    passwordChangedAt: null
  });
  vi.mocked(mfaService.getStatus).mockResolvedValue({
    enrolled: true,
    type: "AuthenticatorApp",
    confirmedAt: "2026-11-10T10:00:00Z",
    recoveryCodesRemaining: 10,
    required: false,
    enrolmentDueAt: null,
    trustedDevices: []
  });
  vi.mocked(mfaService.startEnrolmentWithToken).mockResolvedValue({
    manualKey: "JBSWY3DPEHPK3PXP",
    otpAuthUri: "otpauth://totp/MicroLIMS:test?secret=JBSWY3DPEHPK3PXP",
    qrSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>'
  });
  vi.mocked(laboratorySectionService.getMySections).mockResolvedValue(mySections);
  vi.mocked(laboratorySectionService.getSections).mockResolvedValue(ALL_SECTIONS);

  vi.mocked(apiClient.get).mockImplementation((url: string) => {
    if (url.includes("/me/ui-state")) {
      return Promise.resolve({ data: { data: DISMISSED_PROMPTS_UI_STATE } });
    }
    if (url.includes("/notifications/unread-count")) {
      return Promise.resolve({ data: { data: { unreadCount: 0 } } });
    }
    if (url.includes("/notifications")) {
      return Promise.resolve({ data: { data: [] } });
    }
    if (url.includes("/my-work")) {
      // Keep pending so MyWorkPage renders its heading without triggering the empty-redirect effect.
      return new Promise(() => {});
    }
    if (/^\/samples\/\d+\/summary/.test(url)) {
      return Promise.resolve({ data: { data: MOCK_SAMPLE_SUMMARY } });
    }
    if (/^\/media\/\d+\/summary/.test(url)) {
      return Promise.resolve({ data: { data: MOCK_MEDIA_SUMMARY } });
    }
    if (/^\/cryovials\/\d+\/summary/.test(url)) {
      return Promise.resolve({ data: { data: MOCK_CRYOVIAL_SUMMARY } });
    }
    if (url === "/archived-records" || url.startsWith("/evidence-photos/sample/") || url === "/oos-investigations") {
      return Promise.resolve({ data: { data: [] } });
    }
    if (url.startsWith("/dashboard/section-head")) {
      return Promise.resolve({
        data: {
          data: {
            activeTests: 0,
            incubating: 0,
            readyToRead: 0,
            pendingReview: 0,
            pendingApproval: 0,
            overdue: 0,
            attentionCount: 0,
            testingBottleneck: 0,
            incubationBottleneck: 0,
            readyToReadBottleneck: 0,
            reviewBottleneck: 0,
            approvalBottleneck: 0,
            attentionItems: [],
            reviewQueueCount: 0,
            reviewQueueOverdueCount: 0,
            reviewQueueOldestHours: 0,
            reviewQueueItems: [],
            approvalQueueCount: 0,
            approvalQueueOverdueCount: 0,
            approvalQueueOldestHours: 0,
            approvalQueueItems: [],
            incubationSummary: [],
            analystWorkloads: []
          }
        }
      });
    }
    if (/^\/discussions\/\d+$/.test(url)) {
      return Promise.resolve({
        data: {
          data: {
            id: 1,
            title: "Test Discussion Title",
            content: "Body",
            category: 1,
            categoryName: "Water",
            authorUserId: 1,
            authorName: "Section Head",
            authorRole: "SectionHead",
            isImportant: false,
            currentVersion: 1,
            isEdited: false,
            createdAt: "2026-12-01T10:00:00Z",
            comments: [],
            attachments: []
          }
        }
      });
    }
    if (/^\/solution-preparations\/\d+$/.test(url)) {
      return Promise.resolve({
        data: {
          data: {
            id: 1,
            sectionId: 1,
            code: "SOL-TEST-001",
            solutionMasterId: 1,
            solutionMasterName: "Test Solution",
            type: "Reagent",
            hplcMethodId: null,
            hplcMethodAbbreviation: null,
            status: "InProgress",
            effectiveStatus: "InProgress",
            approvalStatus: null,
            recipeSnapshotJson: "{}",
            components: [],
            statusHistory: [],
            startedByUserId: 1,
            startedByUserName: "Analyst",
            startedAt: "2026-12-01T09:00:00Z",
            preparedByUserId: null,
            preparedByUserName: null,
            preparedAt: null,
            expiresAt: null,
            finalVolumeMl: null,
            measuredPh: null,
            version: 1
          }
        }
      });
    }
    if (/^\/document-control\/documents\/\d+\/audit/.test(url)) {
      return Promise.resolve({ data: { data: [] } });
    }
    if (/^\/document-control\/documents\/\d+$/.test(url)) {
      return Promise.resolve({
        data: {
          data: {
            id: 1,
            version: 1,
            microLimsDocumentId: "ML-DOC-001",
            companyDocumentCode: "DOC-TEST-001",
            title: "Test SOP",
            documentTypeId: 1,
            documentTypeCode: "SOP",
            documentTypeName: "Standard Operating Procedure",
            departmentId: null,
            departmentName: null,
            sectionId: null,
            sectionName: null,
            confidentiality: "Internal",
            recordStatus: "Active",
            documentOwnerUserId: 1,
            documentOwnerName: "Section Head",
            createdAt: "2026-12-01T10:00:00Z",
            createdByUserId: 1,
            createdByUserName: "Section Head",
            modifiedAt: null,
            modifiedByUserName: null,
            currentEffectiveRevisionId: 1,
            keywords: [],
            revisions: [
              {
                id: 1,
                documentMasterId: 1,
                revisionNumber: "1.0",
                revisionSequence: 1,
                revisionStatus: "Effective",
                effectiveDate: "2026-12-01",
                nextReviewDate: "2027-12-01",
                reviewCycleMonths: 12,
                revisionType: "Major",
                reasonForRevision: "Initial",
                changeReference: null,
                recordOrigin: "Native",
                createdAt: "2026-12-01T10:00:00Z",
                createdByUserId: 1,
                createdByUserName: "Section Head",
                cancelledAt: null,
                cancelledByUserId: null,
                cancelledByUserName: null,
                cancelReason: null,
                files: []
              }
            ],
            assignments: []
          }
        }
      });
    }
    if (/^\/oos-investigations\/\d+$/.test(url)) {
      return Promise.resolve({
        data: {
          data: {
            id: 1,
            number: "OOS-TEST-001",
            kind: "Oos",
            status: "PhaseOne",
            sampleId: 1,
            sampleReferenceNumber: "SMP-TEST-001",
            sampleCategory: "FinishedProduct",
            sampleDisplayName: "Test Tablet",
            batchNumber: "B-1",
            sectionId: 1,
            sectionName: "Microbiology",
            openedAtUtc: "2026-12-01T10:00:00Z",
            openedByUserId: 1,
            openedByName: "Analyst",
            phaseOneDueDate: null,
            dueDate: null,
            isOverdue: false,
            phaseOneAssessment: null,
            phaseOneCauseCategoryId: null,
            phaseOneCauseCategoryName: null,
            phaseOneCauseDescription: null,
            phaseOneSignedAtUtc: null,
            phaseOneSignedByUserId: null,
            phaseOneSignedByName: null,
            conclusion: null,
            rootCauseCategoryId: null,
            rootCauseCategoryName: null,
            rootCauseDescription: null,
            conclusionSummary: null,
            concludedAtUtc: null,
            concludedByUserId: null,
            concludedByName: null,
            version: 1,
            checklistItems: [],
            results: [],
            entries: [],
            retestPlans: [],
            reopenings: [],
            deviationRequests: [],
            timeline: []
          }
        }
      });
    }
    if (/^\/quality\/records\/\d+$/.test(url)) {
      return Promise.resolve({
        data: {
          data: {
            id: 1,
            number: "QE-TEST-001",
            type: "Deviation",
            title: "Test Quality Event",
            description: "Description",
            status: "Raised",
            sectionId: 1,
            sectionName: "Microbiology",
            classificationId: null,
            classificationName: null,
            raisedByUserId: 1,
            raisedByName: "Analyst",
            raisedAtUtc: "2026-12-01T10:00:00Z",
            ownerUserId: 1,
            ownerName: "Section Head",
            dueDate: null,
            isOverdue: false,
            isCancelled: false,
            cancelReason: null,
            version: 1,
            deviation: {
              status: "Raised",
              occurredAtUtc: "2026-12-01T10:00:00Z",
              location: null,
              immediateAction: "Containment",
              impactAssessment: null,
              rootCauseCategoryId: null,
              rootCauseCategoryName: null,
              rootCauseDescription: null,
              proposedActions: null,
              capaRequired: null,
              rejectionReason: null
            },
            capa: null,
            changeControl: null,
            complaint: null,
            pathSteps: [],
            timeline: [],
            actions: [],
            attachments: [],
            linksCount: 0
          }
        }
      });
    }
    if (url === "/hplc-workspace/instruments" || url === "/icp-workspace/instruments") {
      return Promise.resolve({ data: { data: [] } });
    }
    if (/^\/hplc-workspace\/instruments\/\d+\/runs$/.test(url) || /^\/icp-workspace\/instruments\/\d+\/runs$/.test(url)) {
      return Promise.resolve({ data: { data: [] } });
    }
    if (/^\/hplc-workspace\/runs\/\d+$/.test(url)) {
      return Promise.resolve({
        data: {
          data: {
            id: 1,
            version: 1,
            code: "HPLC-RUN-1",
            sectionId: 2,
            equipmentId: 1,
            equipmentCode: "HPLC-1",
            equipmentName: "HPLC System 1",
            chromatographyColumnId: 1,
            chromatographyColumnCode: "COL-1",
            hplcMethodId: 0,
            hplcMethodAbbreviation: "M1",
            analystUserId: 1,
            analystUserName: "Analyst",
            startedAt: "2026-12-01T10:00:00Z",
            status: "Open",
            mobilePhases: [],
            sst: { id: 1, code: "SST-1", status: "Pending", analytes: [] },
            samples: [],
            evidence: [],
            canConfirmSst: false,
            canAssignSamples: false,
            resultMode: "Assay"
          }
        }
      });
    }
    if (/^\/hplc-workspace\/samples\/\d+$/.test(url)) {
      return Promise.resolve({
        data: {
          data: {
            runSampleId: 1,
            hplcRunId: 1,
            runCode: "HPLC-RUN-1",
            sstCode: "SST-1",
            sstStatus: "Pending",
            testOrderId: 1,
            sampleNumber: "SMP-HPLC-1",
            testCode: "ASSAY",
            status: "Assigned",
            basis: "AsIs",
            resultMode: "Assay",
            methodWeights: [],
            replicates: [],
            preview: [],
            official: [],
            evidence: [],
            editable: false,
            submitted: false,
            canSubmit: false
          }
        }
      });
    }
    if (/^\/hplc-workspace\/qualification-samples\/\d+$/.test(url)) {
      return Promise.resolve({
        data: {
          data: {
            runSampleId: 1,
            hplcRunId: 1,
            runCode: "HPLC-RUN-1",
            sstCode: "SST-1",
            sstStatus: "Pending",
            qualificationId: 1,
            qualificationCode: "QUAL-HPLC-1",
            qualificationStatus: "Draft",
            materialName: "Reference Standard",
            batchNumber: "RS-1",
            methodWeights: [],
            requiredReplicates: 3,
            replicates: [],
            evidence: [],
            editable: false,
            submitted: false,
            canSubmit: false
          }
        }
      });
    }
    if (/^\/icp-workspace\/runs\/\d+$/.test(url)) {
      return Promise.resolve({
        data: {
          data: {
            id: 1,
            version: 1,
            code: "ICP-RUN-1",
            sectionId: 2,
            equipmentId: 1,
            equipmentCode: "ICP-1",
            equipmentName: "ICP System 1",
            analystUserId: 1,
            analystUserName: "Analyst",
            startedAt: "2026-12-01T10:00:00Z",
            status: "Open",
            calibration: {
              id: 1,
              code: "CAL-1",
              status: "Pending",
              minCorrelation: 0.999,
              elements: []
            },
            samples: [],
            evidence: [],
            canConfirmCalibration: false,
            canAssignSamples: false
          }
        }
      });
    }
    if (/^\/icp-workspace\/samples\/\d+$/.test(url)) {
      return Promise.resolve({
        data: {
          data: {
            runSampleId: 1,
            icpRunId: 1,
            runCode: "ICP-RUN-1",
            calibrationCode: "CAL-1",
            calibrationStatus: "Pending",
            testOrderId: 1,
            sampleNumber: "SMP-ICP-1",
            testCode: "ICP-ASSAY",
            status: "Assigned",
            mode: "Assay",
            elements: [],
            preview: [],
            official: [],
            evidence: [],
            editable: false,
            submitted: false,
            canSubmit: false
          }
        }
      });
    }
    if (
      /\/document-control\//.test(url) ||
      /\/quality\/dashboard/.test(url) ||
      /\/dashboard\//.test(url) ||
      /\/roles\/\d+/.test(url) ||
      /\/audit-trail-reviews\/\d+/.test(url) ||
      /\/stability\/protocols/.test(url) ||
      /\/auth\/me/.test(url) ||
      /\/hplc-workspace\//.test(url) ||
      /\/icp-workspace\//.test(url)
    ) {
      return Promise.reject({ response: { status: 404, data: { message: "Mocked boundary response" } } });
    }
    return new Promise(() => {});
  });
  vi.mocked(apiClient.post).mockResolvedValue({ data: { data: null } });
  vi.mocked(apiClient.put).mockResolvedValue({ data: { data: null } });
  vi.mocked(apiClient.delete).mockResolvedValue({ data: { data: null } });
}

beforeEach(() => {
  resetTestState();
  configureDefaultMocks();
});

afterEach(() => {
  resetTestState();
  vi.clearAllMocks();
});

const ALL_PERMISSIONS = Object.values(PERMISSIONS);

async function assertOutcomeMounted(outcome: ExpectedOutcome, layout: EffectiveAccessRow["layout"]) {
  if (layout === "english-only-print" && outcome.kind === "print") {
    const printRoot = await waitFor(() => {
      const container = document.querySelector(".report-root, .coa-root");
      if (!container) throw new Error("Print container not yet mounted");
      const match = within(container as HTMLElement).queryByText(outcome.text);
      if (!match) throw new Error(`Print text ${String(outcome.text)} not yet rendered`);
      return container;
    });
    expect(printRoot.closest('[data-testid="location-probe"]')).toBeNull();
    expect(document.getElementById("main-content")).toBeNull();
    return;
  }

  if (layout === "main-layout" || layout === "admin-layout") {
    await waitFor(() => {
      const mainEl = document.getElementById("main-content");
      if (!mainEl) throw new Error("#main-content not yet mounted");
      if (outcome.kind === "heading") {
        const heading = within(mainEl).queryByRole("heading", {
          name: outcome.name,
          ...(outcome.level ? { level: outcome.level } : {})
        });
        if (!heading) throw new Error(`Heading ${String(outcome.name)} not yet rendered inside <main>`);
      } else if (outcome.kind === "tab") {
        const tab = within(mainEl).queryByRole("tab", { name: outcome.name });
        if (!tab) throw new Error(`Tab ${String(outcome.name)} not yet rendered inside <main>`);
        if (outcome.selected && tab.getAttribute("aria-selected") !== "true") {
          throw new Error(`Tab ${String(outcome.name)} is not selected`);
        }
      }
    });
    expect(screen.queryByText(/Something went wrong/i)).toBeNull();
    return;
  }

  if (outcome.kind === "heading") {
    expect(
      await screen.findByRole("heading", {
        name: outcome.name,
        ...(outcome.level ? { level: outcome.level } : {})
      })
    ).toBeTruthy();
  }
  expect(screen.queryByText(/Something went wrong/i)).toBeNull();
}

describe("direct-URL access across all routes in effectiveAccessTable", () => {
  it.each(EFFECTIVE_ACCESS_TABLE)(
    "$path ($kind): permitted access lands on expected target and renders outcome",
    async (row) => {
      if (row.auth === "public") {
        const prevHref = window.location.href;
        try {
          if (row.path === "/sso-complete") {
            window.location.hash = "#error=cancelled";
          }
          renderApp(row.samplePath);
          await assertOutcomeMounted(row.expectedOutcome, row.layout);
          expect(currentLocation()).toBe(row.samplePath);
          if (row.path === "/sso-complete") {
            expect(await screen.findByRole("alert")).toBeTruthy();
          }
        } finally {
          window.history.replaceState(null, "", prevHref);
        }
        return;
      }

      if (row.auth === "mfa-challenge-or-auth") {
        renderApp({ pathname: "/mfa-enrol", state: { mfaToken: "challenge-tok-1" } });
        await assertOutcomeMounted(row.expectedOutcome, row.layout);
        expect(currentLocation()).toBe("/mfa-enrol");
        return;
      }

      // Authenticated routes: grant all permissions + all labs (role SectionHead, non-RdManager so /dashboard stays)
      seedSession("SectionHead", ALL_PERMISSIONS);
      const startUrl = row.redirect?.sampleQuery ? `${row.samplePath}${row.redirect.sampleQuery}` : row.samplePath;
      renderApp(startUrl);

      // Wait for the page-specific (or redirect target's) outcome FIRST, then assert the URL.
      const outcomeLayout = row.layout === "admin-layout" ? "admin-layout" : row.layout;
      await assertOutcomeMounted(row.expectedOutcome, outcomeLayout);

      const expectedUrl = row.kind === "redirect" && row.redirect ? row.redirect.expectedTarget : row.samplePath;
      expect(currentLocation()).toBe(expectedUrl);
    }
  );
});

const GUARDED_ROWS = EFFECTIVE_ACCESS_TABLE.filter((r) => r.permissionClauses.length > 0);

describe("direct-URL PermissionRoute denial (every guarded route)", () => {
  it.each(GUARDED_ROWS)(
    "$path renders Access not available at the requested URL when missing any required permission clause",
    async (row) => {
      for (let clauseIndex = 0; clauseIndex < row.permissionClauses.length; clauseIndex++) {
        if (clauseIndex > 0) {
          resetTestState();
        }
        const excluded = new Set(row.permissionClauses[clauseIndex]);
        const partialPermissions = ALL_PERMISSIONS.filter((p) => !excluded.has(p));
        seedSession("Analyst", partialPermissions);

        renderApp(row.samplePath);
        expect(await screen.findByRole("heading", { level: 1, name: "Access not available" })).toBeTruthy();
        const expectedDeniedUrl =
          row.kind === "redirect" && clauseIndex > 0 && row.redirect
            ? row.redirect.expectedTarget
            : row.samplePath;
        expect(currentLocation()).toBe(expectedDeniedUrl);
      }
    }
  );
});

describe("signed-out and signed-in auth boundary pins", () => {
  const SIGNED_OUT_SAMPLES = [
    "/my-work",
    "/dashboard",
    "/receiving",
    "/microbiology/workspace",
    "/stability/dashboard",
    "/retention/samples",
    "/document-control/audit",
    "/admin/users",
    "/samples/1/report",
    "/samples/1/coa",
    "/media/1/report",
    "/cryovials/1/report"
  ];

  it.each(SIGNED_OUT_SAMPLES)("signed-out user visiting %s redirects to /login", async (url) => {
    renderApp(url);
    await waitFor(() => expect(currentLocation()).toBe("/login"), { timeout: 2000 });
    expect(await screen.findByRole("heading", { level: 1, name: /^Sign in$/i })).toBeTruthy();
  });

  it.each(["/login", "/sso-complete", "/admin-recovery"])(
    "signed-in user visiting public route %s redirects to /my-work",
    async (url) => {
      seedSession("Analyst", []);
      renderApp(url);
      await waitFor(() => expect(currentLocation()).toBe("/my-work"), { timeout: 2000 });
    }
  );
});

describe("OR / AND permission guards", () => {
  const OR_CASES: { path: string; codes: readonly string[]; heading: RegExp }[] = [
    { path: "/receiving", codes: [PERMISSIONS.SAMPLES_RECEIVE, PERMISSIONS.SAMPLES_RECEIVE_OWN_LAB], heading: /^Receive Sample$/i },
    { path: "/identification/queues", codes: [PERMISSIONS.IDENTIFICATION_CONFIGURE, PERMISSIONS.IDENTIFICATION_CONFIRM], heading: /^Identification queues$/i },
    { path: "/quality/config", codes: [PERMISSIONS.QUALITY_APPROVE, PERMISSIONS.QUALITY_INVESTIGATE], heading: /^Quality Configuration$/i },
    { path: "/laboratory-configuration/items", codes: [PERMISSIONS.ITEMS_MANAGE, PERMISSIONS.NOT_APPLICABLE_TESTS_FINAL_APPROVE], heading: /^Items$/i },
    { path: "/document-control/reassignments", codes: [PERMISSIONS.DOCUMENTS_CONFIG_MANAGE, PERMISSIONS.DOCUMENTS_REASSIGN], heading: /^Needs reassignment$/i }
  ];

  it.each(OR_CASES)("$path accepts each alternative alone and denies when holding none", async ({ path, codes, heading }) => {
    for (const code of codes) {
      seedSession("Analyst", [code]);
      renderApp(path);
      expect(await screen.findByRole("heading", { level: 1, name: heading })).toBeTruthy();
      expect(currentLocation()).toBe(path);
      resetTestState();
    }

    seedSession("Analyst", []);
    renderApp(path);
    expect(await screen.findByRole("heading", { level: 1, name: "Access not available" })).toBeTruthy();
    expect(currentLocation()).toBe(path);
  });

  it("nested AND guard on /stability/dashboard requires BOTH Stability.View AND Stability.Approve", async () => {
    // Missing inner STABILITY_APPROVE
    seedSession("Analyst", [PERMISSIONS.STABILITY_VIEW]);
    renderApp("/stability/dashboard");
    expect(await screen.findByRole("heading", { level: 1, name: "Access not available" })).toBeTruthy();
    expect(currentLocation()).toBe("/stability/dashboard");
    resetTestState();

    // Missing outer STABILITY_VIEW
    seedSession("Analyst", [PERMISSIONS.STABILITY_APPROVE]);
    renderApp("/stability/dashboard");
    expect(await screen.findByRole("heading", { level: 1, name: "Access not available" })).toBeTruthy();
    expect(currentLocation()).toBe("/stability/dashboard");
    resetTestState();

    // Both present
    seedSession("Analyst", [PERMISSIONS.STABILITY_VIEW, PERMISSIONS.STABILITY_APPROVE]);
    renderApp("/stability/dashboard");
    expect(await screen.findByRole("heading", { level: 1, name: /^Stability dashboard$/i })).toBeTruthy();
    expect(currentLocation()).toBe("/stability/dashboard");
  });
});

describe("lab & FP-area membership in-place denial and permitted access", () => {
  it("non-MICRO member on /microbiology/workspace sees generic Access not available with URL unchanged", async () => {
    configureDefaultMocks([fpSection(["fp"])]);
    seedSession("Analyst", []);
    renderApp("/microbiology/workspace");

    expect(await screen.findByRole("heading", { level: 1, name: "Access not available" })).toBeTruthy();
    expect(screen.queryByText(/Microbiology laboratory/i)).toBeNull();
    expect(currentLocation()).toBe("/microbiology/workspace");
  });

  it("non-FP member on /physicochemical/workspace sees generic Access not available with URL unchanged", async () => {
    configureDefaultMocks([MICRO_SECTION]);
    seedSession("Analyst", []);
    renderApp("/physicochemical/workspace");

    expect(await screen.findByRole("heading", { level: 1, name: "Access not available" })).toBeTruthy();
    expect(screen.queryByText(/Physicochemical laboratory/i)).toBeNull();
    expect(currentLocation()).toBe("/physicochemical/workspace");
  });

  it("FP member with rmpm-only on /physicochemical/workspace sees generic Access not available with URL unchanged", async () => {
    configureDefaultMocks([fpSection(["rmpm"])]);
    seedSession("Analyst", []);
    renderApp("/physicochemical/workspace");

    expect(await screen.findByRole("heading", { level: 1, name: "Access not available" })).toBeTruthy();
    expect(screen.queryByText(/FP workspace/i)).toBeNull();
    expect(currentLocation()).toBe("/physicochemical/workspace");
  });

  it("FP member with fp-only on /physicochemical/rm-pm-workspace sees generic Access not available with URL unchanged", async () => {
    configureDefaultMocks([fpSection(["fp"])]);
    seedSession("Analyst", []);
    renderApp("/physicochemical/rm-pm-workspace");

    expect(await screen.findByRole("heading", { level: 1, name: "Access not available" })).toBeTruthy();
    expect(screen.queryByText(/RM & PM workspace/i)).toBeNull();
    expect(currentLocation()).toBe("/physicochemical/rm-pm-workspace");
  });

  it("no-lab user on /receiving-testing sees generic Access not available with URL unchanged", async () => {
    configureDefaultMocks([]);
    seedSession("Analyst", []);
    renderApp("/receiving-testing");

    expect(await screen.findByRole("heading", { level: 1, name: "Access not available" })).toBeTruthy();
    expect(screen.queryByText(/laboratory workspace/i)).toBeNull();
    expect(currentLocation()).toBe("/receiving-testing");
  });

  it("Analyst with MICRO membership (without Sections.ViewAll) accesses /microbiology/workspace", async () => {
    configureDefaultMocks([MICRO_SECTION]);
    seedSession("Analyst", []);
    renderApp("/microbiology/workspace");

    expect(await screen.findByRole("heading", { level: 1, name: /^Microbiology Workspace$/i })).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 1, name: "Access not available" })).toBeNull();
    expect(currentLocation()).toBe("/microbiology/workspace");
  });

  it("Analyst with FP [fp] membership (without Sections.ViewAll) accesses /physicochemical/workspace", async () => {
    configureDefaultMocks([fpSection(["fp"])]);
    seedSession("Analyst", []);
    renderApp("/physicochemical/workspace");

    expect(await screen.findByRole("heading", { level: 1, name: /^FP Workspace$/i })).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 1, name: "Access not available" })).toBeNull();
    expect(currentLocation()).toBe("/physicochemical/workspace");
  });

  it("Analyst with FP [rmpm] membership (without Sections.ViewAll) accesses /physicochemical/rm-pm-workspace", async () => {
    configureDefaultMocks([fpSection(["rmpm"])]);
    seedSession("Analyst", []);
    renderApp("/physicochemical/rm-pm-workspace");

    expect(await screen.findByRole("heading", { level: 1, name: /^RM & PM Workspace$/i })).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 1, name: "Access not available" })).toBeNull();
    expect(currentLocation()).toBe("/physicochemical/rm-pm-workspace");
  });

  it("Sections.ViewAll grants access to all three lab workspaces", async () => {
    const cases: { path: string; heading: RegExp }[] = [
      { path: "/microbiology/workspace", heading: /^Microbiology Workspace$/i },
      { path: "/physicochemical/workspace", heading: /^FP Workspace$/i },
      { path: "/physicochemical/rm-pm-workspace", heading: /^RM & PM Workspace$/i }
    ];
    for (const { path, heading } of cases) {
      configureDefaultMocks([]);
      seedSession("SystemAdministrator", [PERMISSIONS.SECTIONS_VIEW_ALL]);
      renderApp(path);
      expect(await screen.findByRole("heading", { level: 1, name: heading })).toBeTruthy();
      expect(screen.queryByRole("heading", { level: 1, name: "Access not available" })).toBeNull();
      expect(currentLocation()).toBe(path);
      resetTestState();
    }
  });
});

describe("KNOWN MISMATCH (04 §4) and NEW FINDING direct-URL pins", () => {
  it("KNOWN MISMATCH (04 §4): user with Stability.Approve only sees Access not available at /stability/dashboard", async () => {
    seedSession("Analyst", [PERMISSIONS.STABILITY_APPROVE]);
    renderApp("/stability/dashboard");
    expect(await screen.findByRole("heading", { level: 1, name: "Access not available" })).toBeTruthy();
    expect(currentLocation()).toBe("/stability/dashboard");
  });

  it("W5-1.3: authenticated Analyst without Reviewer/SectionHead/Audit.View sees Access not available on /document-control/audit and no audit request is sent", async () => {
    seedSession("Analyst", []);
    renderApp("/document-control/audit");
    expect(await screen.findByRole("heading", { level: 1, name: "Access not available" })).toBeTruthy();
    expect(currentLocation()).toBe("/document-control/audit");
    expect(vi.mocked(apiClient.get).mock.calls.filter(([url]) => String(url).includes("/document-control/audit"))).toHaveLength(0);
  });

  it("NEW FINDING: user with Media.Prepare and no MICRO lab membership still mounts /laboratory-configuration/media", async () => {
    configureDefaultMocks([]);
    seedSession("Analyst", [PERMISSIONS.MEDIA_PREPARE]);
    renderApp("/laboratory-configuration/media");
    expect(await screen.findByRole("heading", { level: 1, name: /^Media Preparation & Evaluation$/i })).toBeTruthy();
    expect(currentLocation()).toBe("/laboratory-configuration/media");
  });

  it("NEW FINDING: user with no FP lab membership and no permissions still mounts /working-standards and instrument workspaces", async () => {
    const cases: { path: string; heading: RegExp }[] = [
      { path: "/working-standards", heading: /^Working Standards$/i },
      { path: "/hplc-workspace", heading: /^HPLC Workspace$/i },
      { path: "/gc-workspace", heading: /^GC Workspace$/i },
      { path: "/icp-workspace", heading: /^ICP-OES Workspace$/i }
    ];
    for (const { path, heading } of cases) {
      configureDefaultMocks([]);
      seedSession("Analyst", []);
      renderApp(path);
      expect(await screen.findByRole("heading", { level: 1, name: heading })).toBeTruthy();
      expect(currentLocation()).toBe(path);
      resetTestState();
    }
  });
});

describe("print routes sit outside MainLayout", () => {
  it.each([
    { path: "/samples/1/report", expectedText: /sample summary report/i },
    { path: "/samples/1/coa", expectedText: /^Certificate of Analysis$/i },
    { path: "/media/1/report", expectedText: /media lot record/i },
    { path: "/cryovials/1/report", expectedText: /cryovial batch record/i }
  ])("$path renders its print record outside MainLayout chrome", async ({ path, expectedText }) => {
    seedSession("Analyst", []);
    renderApp(path);
    await waitFor(() => {
      const container = document.querySelector(".report-root, .coa-root");
      if (!container) throw new Error("Print container not yet mounted");
      const match = within(container as HTMLElement).queryByText(expectedText);
      if (!match) throw new Error(`Expected print text ${String(expectedText)} not yet rendered`);
    });
    expect(currentLocation()).toBe(path);
    expect(document.getElementById("main-content")).toBeNull();
    expect(screen.queryByRole("link", { name: "Skip to main content" })).toBeNull();
  });
});
