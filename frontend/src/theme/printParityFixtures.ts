import type { SampleSummary } from "../modules/testingWorkspace/types/sampleSummaryTypes";
import type { InstrumentHistoryResponse } from "../modules/inventory/equipment/types/equipmentTypes";
import type { MediaSummary } from "../modules/laboratoryConfiguration/media/types/mediaSummaryTypes";
import type { CryovialSummary } from "../modules/laboratoryConfiguration/cryovials/types/cryovialSummaryTypes";
import type { ControlChartResult } from "../modules/reports/types/controlChartTypes";
import { DEFAULT_SETTINGS } from "../modules/reports/types/controlChartTypes";

export const sample: SampleSummary = {
  sampleId: 251,
  referenceNumber: "FP-251",
  category: "FinishedProduct",
  displayName: "Amoxicillin 500 mg",
  productionStage: "Final",
  causeOfTesting: "Routine",
  batchNumber: "B-251",
  grade: null,
  version: 9,
  stability: {
    protocolId: 1,
    protocolNumber: "STAB-251",
    conditionCode: "25C/60RH",
    conditionLabel: "25°C / 60% RH",
    months: 6,
    batchNumber: "B-251",
    pullId: 1
  },
  retentionQuantity: null,
  retentionQuantityUnit: null,
  controlNumber: "CTRL-251",
  status: "Approved",
  statusDisplay: "Approved",
  overallStatus: "Approved",
  receivedByName: "Receiver User",
  receivedAt: "2026-11-01T08:15:00Z",
  sampledBy: "Sampler User",
  sampleQuantity: "20 tablets",
  mfgDate: "2026-10-01",
  expDate: "2028-10-01",
  waterSamplingPointCode: null,
  waterSamplingPointLocation: null,
  storageCondition: null,
  storageTimeHours: null,
  reviewedByName: "Alex Morgan",
  reviewedAt: "2026-11-02T10:30:00Z",
  approvedByName: "Alex Morgan",
  approvedAt: "2026-11-03T14:45:00Z",
  approvalDecision: "Approve",
  certificateRemarks: "Released for distribution.",
  preparation: null,
  testOrders: [
    {
      testOrderId: 302,
      testCode: "Z-ASSAY",
      testDisplayName: "Assay (HPLC)",
      specificationText: "95.0 - 105.0%",
      status: "Approved",
      currentStep: "Completed",
      isSuperseded: false,
      sectionId: 10,
      sectionName: "Physicochemical",
      cancelledAtStep: null,
      cancelledAtStage: null,
      incubations: [],
      results: [{ rawValue: "99.4%", interpretedValue: null, type: "Measurement", enteredByName: "Analyst One", enteredAt: "2026-11-02T09:00:00Z" }],
      countTestReadings: [],
      pathogenObservations: [],
      biochemicalResults: [],
      workflowHistory: [],
      locations: []
    },
    {
      testOrderId: 301,
      testCode: "A-TAMC",
      testDisplayName: "Total Aerobic Microbial Count",
      specificationText: "<= 100 CFU/g",
      status: "Approved",
      currentStep: "Completed",
      isSuperseded: false,
      sectionId: 20,
      sectionName: "Microbiology",
      cancelledAtStep: null,
      cancelledAtStage: null,
      incubations: [],
      results: [{ rawValue: "10 CFU/g", interpretedValue: null, type: "Count", enteredByName: "Analyst Two", enteredAt: "2026-11-02T09:30:00Z" }],
      countTestReadings: [],
      pathogenObservations: [],
      biochemicalResults: [],
      workflowHistory: [],
      locations: [{ locationKey: "room-1", locationName: "Room 1", gradeClassification: null, alertLimit: null, actionLimit: null, specLimit: "100", cfuResult: 10, calculatedResult: 10, reportedResult: "10", status: "WithinLimits", unit: "CFU/g", enteredByName: "Analyst Two", enteredAt: "2026-11-02T09:30:00Z" }]
    }
  ],
  timeline: [
    { eventType: "SubmittedForReview", performedByName: "Analyst One", timestamp: "2026-11-02T09:45:00Z", comment: null, decision: null },
    { eventType: "ApprovalDecisionMade", performedByName: "Alex Morgan", timestamp: "2026-11-03T14:45:00Z", comment: null, decision: "Approve" }
  ],
  signatures: [
    {
      printedName: "Alex Morgan",
      username: "alex.rev",
      role: "Reviewer",
      meaning: "Reviewed",
      meaningText: "I reviewed the analytical data and confirm completeness.",
      signedAt: "2026-11-02T10:30:00Z",
      comment: "All raw chromatograms checked."
    },
    {
      printedName: "Alex Morgan",
      username: "alex.app",
      role: "SectionHead",
      meaning: "Approved",
      meaningText: "I approve release of this batch to specification.",
      signedAt: "2026-11-03T14:45:00Z",
      comment: null
    },
    {
      printedName: "Samira Haddad",
      username: "samira.qa",
      role: "QualityAssurance",
      meaning: "Responsibility",
      meaningText: "I take quality oversight responsibility for this record.",
      signedAt: "2026-11-04T07:10:00Z",
      comment: "Verified archival copy."
    }
  ],
  combinedCoaAvailable: true,
  allSectionsVisible: true,
  reviewSignature: { meaning: "Reviewed", meaningText: "Default server review statement." },
  decisionSignatures: {
    Approve: { meaning: "Approved", meaningText: "Default server approve statement." },
    Reject: { meaning: "Rejected", meaningText: "Default server reject statement." },
    RetestRetainedSample: { meaning: "RetestRequested", meaningText: "Default server retest statement." },
    NewSampleRequest: { meaning: "NewSampleRequested", meaningText: "Default server new sample statement." }
  },
  certificate: {
    sample: {
      matrix: null,
      simple: {
        overallComplies: true,
        rows: [
          {
            kind: "Tested",
            sectionId: 10,
            testOrderId: 302,
            testCode: "Z-ASSAY",
            testDisplayName: "Assay (HPLC)",
            specification: "95.0 - 105.0%",
            result: "99.4%",
            analystName: "Analyst One",
            analystAt: "2026-11-02T09:00:00Z",
            conform: true,
            limitsNotConfigured: false,
            noResult: false
          },
          {
            kind: "Tested",
            sectionId: 20,
            testOrderId: 301,
            testCode: "A-TAMC",
            testDisplayName: "Total Aerobic Microbial Count",
            specification: "<= 100 CFU/g",
            result: "10 CFU/g",
            analystName: "Analyst Two",
            analystAt: "2026-11-02T09:30:00Z",
            conform: true,
            limitsNotConfigured: false,
            noResult: false,
            reportableRetest: {
              referenceNumber: "FP-251-R1",
              retestNumber: 1,
              planRevision: 2,
              meaningText: "I authorize reporting this retest result.",
              signerFullName: "Dana Retest",
              signedAtUtc: "2026-11-02T16:20:00Z"
            }
          }
        ]
      },
      supportingRows: [],
      complies: true,
      conclusionText: "Complies with finished product specifications.",
      resultDate: "2026-11-02T09:30:00Z",
      methodDocuments: []
    },
    sections: []
  }
};

export const equipment: InstrumentHistoryResponse = {
  equipmentId: 1,
  equipmentCode: "EQ-001",
  instrumentType: "Incubator",
  manufacturerName: "Memmert",
  serialNumber: "SN-12345",
  location: "Cleanroom 2",
  status: "InService",
  calibrationIntervalDescription: "Every 12 months",
  pmIntervalDescription: "Every 6 months",
  tasks: [
    {
      id: 1,
      equipmentId: 1,
      equipmentCode: "EQ-001",
      instrumentType: "Incubator",
      type: "Calibration",
      originalDueDate: "2026-03-10",
      dueDate: "2026-04-14",
      completedOn: "2026-04-14",
      status: "Done",
      evidenceLabel: "cert_2026.pdf"
    }
  ],
  reschedules: [
    {
      taskId: 1,
      taskType: "Calibration",
      oldValue: "2026-03-10",
      newValue: "2026-04-14",
      reason: "Vendor delay",
      performedAt: "2026-03-09T08:00:00Z",
      performedByUserId: 1,
      performedByName: "Alice"
    }
  ],
  statusChanges: [
    {
      id: 1,
      previousStatus: "OutOfService",
      newStatus: "InService",
      comment: "Calibration recorded; returned to service",
      changedAt: "2026-04-14T11:00:00Z",
      changedByUserId: 1,
      changedByName: "Alice"
    }
  ],
  logbook: [
    {
      id: 1,
      equipmentInventoryId: 1,
      entryType: "PreventiveMaintenance",
      performedOn: "2026-04-14",
      performedByUserId: 1,
      performedByUserName: "Alice",
      workDone: "Routine inspection and cleaning",
      partsReplaced: null,
      findings: "Good condition",
      calendarEventId: null,
      recordedAt: "2026-04-14T11:30:00Z",
      voidedAt: null,
      voidedByUserId: null,
      voidReason: null,
      electronicSignatureId: 10
    }
  ],
  calibrationBaseline: {
    date: "2025-03-10",
    label: "Baseline"
  },
  pmBaseline: {
    date: "2025-10-15",
    label: "Baseline"
  },
  nextCalibrationDue: "2027-04-14",
  nextPmDue: "2026-10-14"
};

export const chart: ControlChartResult = {
    testCode: "TEST", testDisplayName: "Test", subjectName: "Room A", unit: "U", settings: DEFAULT_SETTINGS,
    capabilityBasis: "SpecLimit", imputedPointCount: 0,
    currentLimits: { alert: null, action: null, specLower: null, specUpper: null },
    statistics: { count: 1, mean: 1, median: 1, min: 1, max: 1, standardDeviation: null,
      sigmaWithin: null, sigmaUsed: null, movingRangeMean: null, movingRangeUcl: null, movingRangeLcl: null,
      belowMinimumPoints: true, limits: { alertUpper: null, actionUpper: null, alertLower: null, actionLower: null },
      movingRanges: [null], ruleViolations: [[]], capability: { lsl: null, usl: null, cp: null, cpk: null, cpu: null,
        cpl: null, pp: null, ppk: null, observedPercentOutside: null, expectedPercentOutside: null }, histogram: [], box: null,
      referencePercentiles: { p95: 2, p99: 3, resultCount: 1, p95NearMaximum: true, p99NearMaximum: true } },
    points: [{ recordId: 1, referenceNumber: "R1", date: "2026-12-08T00:00:00Z", value: 1, reportedValue: "1",
      isImputed: false, movingRange: null, resultLevel: "WithinLimit", inCalculation: true, rules: [],
      alertLimit: null, actionLimit: null, specLimit: null }], monthly: [], limitTargets: []
  };

export const media: MediaSummary = {
  mediaId: 311, lotNumber: "MEDIA-311", mediaClass: "PreparedMedia", materialName: "Prepared medium",
  manufacturerName: "Supplier", manufacturerLot: "LOT-311", totalWeight: 10, totalVolume: "100 mL",
  autoclaveName: "Autoclave 1", autoclaveProgram: "P1", loadType: "Liquid", temperature: 121, cycleTime: 15,
  cycleNumber: 24, ph: 7, expiryDate: "2027-01-01", preparedAt: "2026-11-02T09:00:00Z",
  preparedByName: "Analyst One", status: "Available", approvalStatus: "Approved", isReleasedForUse: true,
  approvedByName: "Alex Morgan", approvedAt: "2026-11-03T14:45:00Z", additives: [], evaluation: null,
  timeline: sample.timeline, signatures: sample.signatures
};

export const cryovial: CryovialSummary = {
  cryovialId: 312, code: "CRYO-312", organismName: "Reference strain", manufacturerName: "Supplier",
  materialName: "Reference material", materialBatchNumber: "B-312", expiryDate: "2027-01-01",
  numberOfVialsPrepared: 10, vialsRemaining: 8, storageCondition: "-70 C", physicalCheckConfirmed: true,
  physicalCheckText: "", preparedAt: "2026-11-02T09:00:00Z", preparedByName: "Analyst One",
  approvalStatus: "Approved", approvedByName: "Alex Morgan", approvedAt: "2026-11-03T14:45:00Z",
  isDestroyed: false, identityConfirmations: [], unthawedVialsDestruction: null, thawHistory: [],
  timeline: sample.timeline, signatures: sample.signatures
};
