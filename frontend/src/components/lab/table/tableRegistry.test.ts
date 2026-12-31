import { describe, expect, it } from "vitest";
import registryJson from "../../../tables/tableRegistry.json";
import { TABLES, getTable, type TableDefinition } from "./tableRegistry";

const pageSources = import.meta.glob<string>(
  ["/src/**/*.tsx", "!/src/**/*.test.tsx", "!/src/components/lab/RegisterTable.tsx", "!/src/devGallery/**"],
  { query: "?raw", eager: true, import: "default" }
);

const FILE_TO_TABLE_KEYS: Record<string, string[]> = {
  "/src/modules/auditReview/AuditTrailReviewDetailPage.tsx": ["auditReview.reviewEntries"],
  "/src/modules/auditReview/AuditTrailReviewsPage.tsx": ["auditReview.reviews"],
  "/src/modules/documentControl/pages/DocumentLibraryPage.tsx": ["documentControl.library"],
  "/src/modules/erp/ErpMappingPage.tsx": [
    "erp.plantMappings",
    "erp.categoryMappings",
    "erp.decisionMappings",
    "erp.characteristicMappings",
  ],
  "/src/modules/erp/ErpMessagesPage.tsx": ["erp.messages"],
  "/src/modules/erp/ExpectedSamples.tsx": ["erp.expectedSamples"],
  "/src/modules/erp/IntegrationClientsCard.tsx": ["erp.integrationClients"],
  "/src/modules/erp/ManualCorrectionTasks.tsx": ["erp.manualCorrectionTasks"],
  "/src/modules/notifications/NotificationsPage.tsx": ["notifications.centre"],
  "/src/modules/oosTracking/OosTrackingPage.tsx": ["oosTracking.register"],
  "/src/modules/quality/QualityRegisterPage.tsx": ["quality.register"],
  "/src/modules/stability/ConditionsPage.tsx": ["stability.conditions"],
  "/src/modules/stability/ProtocolPage.tsx": [
    "stability.batches", "stability.points", "stability.limits", "stability.stock", "stability.pulls", "stability.amendments"
  ],
  "/src/modules/stability/ReportPage.tsx": ["stability.reportAmendments", "stability.attachments"],
  "/src/modules/stability/ResultsGrid.tsx": ["stability.results"],
  "/src/modules/stability/StudiesPage.tsx": ["stability.register"],
  "/src/modules/retention/LocationsPage.tsx": ["retention.locations"],
  "/src/modules/retention/RetainedSamplesPage.tsx": ["retention.register", "retention.outTooLong"],
  "/src/modules/retention/RetainedSamplePage.tsx": ["retention.events"],
  "/src/modules/retention/RulesPage.tsx": ["retention.rules"],
  "/src/modules/retention/DisposalPage.tsx": ["retention.due", "retention.disposalRequests"],
  "/src/modules/retention/DisposalRequestPage.tsx": ["retention.disposalItems"],
  "/src/modules/identification/OpenIdentificationsPage.tsx": ["identification.open"],
  "/src/modules/identification/IsolatesPanel.tsx": ["identification.isolates"],
  "/src/modules/identification/SectionHeadQueuesPage.tsx": ["identification.queue", "identification.thresholds", "identification.mappings"],
  "/src/modules/hplcWorkspace/history/HplcRunHistoryTable.tsx": ["hplc.runHistory"],
  "/src/modules/hplcWorkspace/run/HplcInstrumentWorkspace.tsx": ["hplc.mobilePhases"],
  "/src/modules/hplcWorkspace/samples/SampleAssignmentPanel.tsx": ["hplc.runSamples"],
  "/src/modules/hplcWorkspace/sst/SstValuesTable.tsx": ["hplc.sstValues"],
  "/src/modules/icpWorkspace/history/IcpRunHistoryTable.tsx": ["icp.runHistory"],
  "/src/modules/inventory/approvedLists/ApprovedCryovialListPage.tsx": ["inventory.approvedCryovials"],
  "/src/modules/inventory/approvedLists/ApprovedMediaListPage.tsx": ["inventory.approvedMedia"],
  "/src/modules/inventory/equipment/EquipmentInventoryPage.tsx": ["inventory.equipment"],
  "/src/modules/inventory/materials/MaterialsPage.tsx": ["inventory.materials"],
  "/src/modules/laboratoryConfiguration/biologicalWaste/BiologicalWasteDestructionPage.tsx": ["labConfig.biologicalWaste"],
  "/src/modules/laboratoryConfiguration/cryovials/components/CryovialReviewTable.tsx": ["labConfig.cryovials"],
  "/src/modules/laboratoryConfiguration/labelFormats/LabelFormatsPage.tsx": ["labConfig.labelFormats"],
  "/src/modules/laboratoryConfiguration/masterDataSimple/ChromatographyColumnsPage.tsx": ["labConfig.chromatographyColumns"],
  "/src/modules/laboratoryConfiguration/masterDataSimple/EquationTypesPage.tsx": ["labConfig.equationTypes"],
  "/src/modules/laboratoryConfiguration/masterDataSimple/equipment/EquipmentSettingsPage.tsx": ["labConfig.equipmentSettings"],
  "/src/modules/laboratoryConfiguration/masterDataSimple/MaterialCategoriesDialog.tsx": ["labConfig.materialCategories"],
  "/src/modules/laboratoryConfiguration/masterDataSimple/MaterialMasterPage.tsx": ["labConfig.materialMaster"],
  "/src/modules/laboratoryConfiguration/masterDataSimple/OrganismsPage.tsx": ["labConfig.organisms"],
  "/src/modules/laboratoryConfiguration/masterDataSimple/ReferenceOrganismsSection.tsx": ["labConfig.referenceOrganisms"],
  "/src/modules/laboratoryConfiguration/masterDataSimple/SolutionMasterPage.tsx": ["labConfig.solutionMaster"],
  "/src/modules/laboratoryConfiguration/items/ItemsPage.tsx": ["labConfig.items"],
  "/src/modules/laboratoryConfiguration/masterDataSimple/TestMasterPage.tsx": ["labConfig.testMaster"],
  "/src/modules/laboratoryConfiguration/masterDataSimple/WorkingStandardCatalogSection.tsx": ["labConfig.workingStandardCatalog"],
  "/src/modules/laboratoryConfiguration/masterDataSimple/hplcMethod/HplcMethodTable.tsx": ["labConfig.hplcMethods"],
  "/src/modules/laboratoryConfiguration/masterDataWorkbook/MasterDataWorkbookPage.tsx": ["labConfig.workbookImports"],
  "/src/modules/laboratoryConfiguration/media/components/MediaLotRegisterTable.tsx": ["labConfig.mediaLots"],
  "/src/modules/laboratoryConfiguration/mediaEvaluation/MediaEvaluationPage.tsx": ["labConfig.mediaEvaluations"],
  "/src/modules/reports/builder/PreviewTable.tsx": ["reports.builderPreview", "reports.snapshot"],
  "/src/modules/reports/builder/MyReportsPage.tsx": ["reports.saved"],
  "/src/modules/reports/builder/ScheduleDialog.tsx": ["reports.schedules"],
  "/src/modules/reports/components/MediaGptResultsTable.tsx": ["reports.mediaGpt"],
  "/src/modules/reports/components/ReferenceStrainResultsTable.tsx": ["reports.referenceStrains"],
  "/src/modules/reports/components/ReportResultsTable.tsx": ["reports.results"],
  "/src/modules/receiving/components/SampleRegisterTable.tsx": ["samples.workspace.micro", "samples.workspace.fp", "samples.receiving"],
  "/src/modules/receiving/pilot/PilotRegister.tsx": ["samples.receivingPilot"],
  "/src/modules/solutionPreparation/PreparationListPage.tsx": ["solutionPrep.preparations"],
  "/src/modules/signatureRequests/SignatureRequestListPage.tsx": ["signatureRequests.list"],
  "/src/modules/testingWorkspace/GravimetricPanel.tsx": ["testing.gravimetricWeights"],
  "/src/modules/testingWorkspace/TitrationPanel.tsx": ["testing.titrationReadings"],
};

// Administration lists and the short lists on the document dashboard and page use RegisterTable without a
// tableKey, so no saved views, URL state or
// export, and therefore no registry entry. A keyed table in one of these files still needs one.
const UNKEYED_FILES = [
  "/src/modules/admin/AccessReviewPage.tsx",
  "/src/modules/documentControl/pages/ComplianceDashboardPage.tsx",
  "/src/modules/documentControl/pages/DocumentAuditPage.tsx",
  "/src/modules/documentControl/pages/DocumentConfigurationPage.tsx",
  "/src/modules/documentControl/pages/DocumentControlDashboardPage.tsx",
  "/src/modules/documentControl/pages/MyReadingListPage.tsx",
  "/src/modules/documentControl/pages/ReassignmentsPage.tsx",
  "/src/modules/documentControl/record/HistoryTab.tsx",
  "/src/modules/documentControl/record/RevisionsTab.tsx",
  "/src/modules/documentControl/record/WorkflowTab.tsx",
  "/src/modules/errorMonitoring/components/IncidentTable.tsx",
  "/src/modules/kpi/components/WorkloadTable.tsx",
  "/src/modules/laboratoryConfiguration/escalation/EscalationRulesPage.tsx",
  "/src/modules/admin/OrganizationPage.tsx",
  "/src/modules/roles/RolesPage.tsx",
  "/src/modules/users/UsersPage.tsx",
];

describe("tableRegistry", () => {
  it("registry: every key is unique, has an idColumn that exists in columns and is defaultVisible", () => {
    expect(Array.isArray(registryJson)).toBe(true);
    const seenKeys = new Set<string>();
    for (const entry of registryJson as TableDefinition[]) {
      expect(entry.key).toMatch(/^[a-zA-Z0-9]+(\.[a-zA-Z0-9]+)+$/);
      expect(seenKeys.has(entry.key)).toBe(false);
      seenKeys.add(entry.key);

      expect(entry.columns.length).toBeGreaterThan(0);
      const idCol = entry.columns.find((c) => c.key === entry.idColumn);
      expect(idCol, `Table ${entry.key} idColumn "${entry.idColumn}" must exist in columns`).toBeDefined();
      expect(idCol?.defaultVisible, `Table ${entry.key} idColumn "${entry.idColumn}" must be defaultVisible`).toBe(true);

      expect(TABLES[entry.key]).toEqual(entry);
      expect(getTable(entry.key)).toEqual(entry);
    }
  });

  it("getTable throws on an unknown key", () => {
    expect(() => getTable("nonexistent.table")).toThrow(/unknown table/i);
  });

  it("every page rendering <RegisterTable has a registry entry", () => {
    const registerFiles = Object.entries(pageSources)
      .filter(([, source]) => /<RegisterTable\b/.test(source))
      .map(([path]) => path)
      .filter((path) => !UNKEYED_FILES.includes(path) || pageSources[path].includes("tableKey="))
      .sort();

    expect(registerFiles.length).toBe(Object.keys(FILE_TO_TABLE_KEYS).length);
    for (const file of registerFiles) {
      const keys = FILE_TO_TABLE_KEYS[file];
      expect(keys, `Missing registry mapping for ${file}`).toBeDefined();
      for (const key of keys) {
        expect(TABLES[key], `Missing TABLES entry "${key}" for ${file}`).toBeDefined();
      }
    }

    const mappedKeys = new Set(Object.values(FILE_TO_TABLE_KEYS).flat());
    for (const key of Object.keys(TABLES)) {
      expect(mappedKeys.has(key), `Unmapped registry key "${key}"`).toBe(true);
    }
  });
});
