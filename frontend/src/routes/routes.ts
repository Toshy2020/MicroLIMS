/**
 * Centralized Application Route Constants and Resolvers for MicroLIMS.
 * 
 * All routes match the active route tree in AppRoutes.tsx.
 * Do not invent routes or use deprecated paths.
 */

export const APP_ROUTES = {
  // Public
  LOGIN: "/login",
  SSO_COMPLETE: "/sso-complete",
  MFA_ENROL: "/mfa-enrol",

  // Core & Authenticated
  ROOT: "/",
  DASHBOARD: "/dashboard",
  PROFILE: "/profile",
  CHANGE_PASSWORD: "/change-password",
  SET_SIGNING_PASSWORD: "/set-signing-password",
  REPORTS: "/reports",

  // Core Laboratory Workflows
  RECEIVING_TESTING: "/receiving-testing",
  RECEIVING: "/receiving",
  RECEIVING_TRACKING: "/receiving/tracking",
  TESTING_WORKSPACE: "/receiving-testing",
  SOLUTION_PREPARATION: "/preparation",
  SOLUTION_PREPARATION_NEW: "/preparation/new",
  SOLUTION_PREPARATION_EDIT: (id: number | string) => `/preparation/${id}/edit`,
  SOLUTION_PREPARATION_DETAIL: (id: number | string) => `/preparation/${id}`,
  HPLC_WORKSPACE: "/hplc-workspace",
  HPLC_WORKSPACE_INSTRUMENT: (instrumentId: number | string) => `/hplc-workspace/${instrumentId}`,
  HPLC_WORKSPACE_NEW_RUN: (instrumentId: number | string) => `/hplc-workspace/${instrumentId}/new-run`,
  HPLC_WORKSPACE_RUN: (instrumentId: number | string, runId: number | string) => `/hplc-workspace/${instrumentId}/run/${runId}`,
  HPLC_WORKSPACE_SST: (instrumentId: number | string, runId: number | string) => `/hplc-workspace/${instrumentId}/run/${runId}/sst`,
  HPLC_WORKSPACE_SAMPLES: (instrumentId: number | string, runId: number | string) => `/hplc-workspace/${instrumentId}/run/${runId}/samples`,
  HPLC_WORKSPACE_SAMPLE_ENTRY: (instrumentId: number | string, runId: number | string, runSampleId: number | string) => `/hplc-workspace/${instrumentId}/run/${runId}/sample/${runSampleId}`,
  HPLC_WORKSPACE_HISTORY: (instrumentId: number | string) => `/hplc-workspace/${instrumentId}/history`,

  // Laboratory Configuration & Master Data
  MEDIA_PREPARATION: "/laboratory-configuration/media",
  MEDIA_EVALUATION: "/laboratory-configuration/media-evaluation",
  CRYOVIALS: "/laboratory-configuration/cryovials",
  TEST_MASTER: "/laboratory-configuration/test-master",
  TEST_MASTER_DETAIL: (id: number | string) => `/laboratory-configuration/test-master/${id}`,
  FP_TEST_MASTER: "/laboratory-configuration/test-master?lab=FP&area=fp",
  EQUATION_TYPES: "/laboratory-configuration/equation-types",
  ORGANISMS: "/laboratory-configuration/organisms",
  MASTER_DATA_WORKBOOK: "/laboratory-configuration/master-data-workbook",
  ITEMS: "/laboratory-configuration/items",
  MASTER_TESTING_MATERIALS: "/laboratory-configuration/master-testing-materials",
  // Old pages, now tabs of Master Testing Materials; the routes redirect.
  MEDIA_CONFIGURATIONS: "/laboratory-configuration/master-testing-materials?tab=media",
  WATER: "/laboratory-configuration/water",
  ENVIRONMENTAL_MONITORING: "/laboratory-configuration/environmental-monitoring",
  AFTER_CLEANING: "/laboratory-configuration/after-cleaning",
  MONITORING_PLAN: "/monitoring-plan",
  RECEIVING_CONFIGURATION: "/laboratory-configuration/receiving-configuration",
  LAB_EQUIPMENT: "/laboratory-configuration/equipment",
  CHROMATOGRAPHY_COLUMNS: "/laboratory-configuration/columns",
  MATERIAL_MASTER: "/laboratory-configuration/master-testing-materials?tab=reagents",
  SOLUTION_MASTER: "/laboratory-configuration/solution-master",
  HPLC_METHODS: "/laboratory-configuration/hplc-methods",
  FP_INSTRUMENTS: "/laboratory-configuration/equipment?lab=FP",
  LABEL_FORMATS: "/laboratory-configuration/label-formats",
  WORKING_HOURS: "/laboratory-configuration/working-hours",
  ESCALATION_RULES: "/laboratory-configuration/escalation-rules",
  OOS_TEMPLATES: "/laboratory-configuration/oos-templates",

  // Inventory & Stock
  INVENTORY_MATERIALS: "/inventory/materials",
  INVENTORY_EQUIPMENT: "/inventory/equipment",

  // Document Control (Release 1a / 1c)
  DOCUMENT_CONTROL_DASHBOARD: "/document-control",
  DOCUMENT_CONTROL_MY_READING_LIST: "/document-control/my-reading-list",
  DOCUMENT_CONTROL_TRAINING_MATRIX: "/document-control/training-matrix",
  DOCUMENT_CONTROL_COMPLIANCE_DASHBOARD: "/document-control/compliance-dashboard",
  DOCUMENT_CONTROL_LIBRARY: "/document-control/library",
  DOCUMENT_CONTROL_DETAIL: (id: number | string) => `/document-control/documents/${id}`,
  DOCUMENT_CONTROL_AUDIT: "/document-control/audit",
  DOCUMENT_CONTROL_CONFIGURATION: "/document-control/configuration",
  DOCUMENT_CONTROL_REASSIGNMENTS: "/document-control/reassignments",

  // Competency Gate (D4)
  COMPETENCY_MATRIX: "/competency/matrix",
  MY_QUALIFICATIONS: "/competency/my",

  // Audit
  AUDIT_SEARCH: "/admin/audit",
  AUDIT_TRAIL_REVIEWS: "/audit-trail-reviews",
  AUDIT_TRAIL_REVIEW_DETAIL: (id: number | string) => `/audit-trail-reviews/${id}`,
  ERROR_MONITORING: "/admin/error-log",
  OOS_TRACKING: "/oos-tracking",
  QUALITY: "/quality",
  QUALITY_CONFIG: "/quality/config",
  QUALITY_DETAIL: (id: number | string) => `/quality/${id}`,

  // Administration
  ADMIN: "/admin",
  USERS: "/admin/users",
  ROLES: "/admin/roles",
  ROLE_NEW: "/admin/roles/new",
  ROLE_DETAIL: (id: number | string) => `/admin/roles/${id}`,
  SETTINGS: "/admin/settings",
  ADMIN_JOBS: "/admin/jobs",
  ADMIN_ORGANIZATION: "/admin/organization",

  // Printable Report Pages (standalone rendering outside MainLayout)
  SAMPLE_REPORT: (id: number | string) => `/samples/${id}/report`,
  MEDIA_REPORT: (id: number | string) => `/media/${id}/report`,
  CRYOVIAL_REPORT: (id: number | string) => `/cryovials/${id}/report`,

  // Retained Samples (F3)
  RETENTION_SAMPLES: "/retention/samples",
  RETENTION_LOCATIONS: "/retention/locations",
  RETENTION_RULES: "/retention/rules",
  RETENTION_DISPOSAL: "/retention/disposal",

  // Environmental Monitoring Analytics (F1)
  EM_ANALYTICS: "/em-analytics"
} as const;

/**
 * Resolves an Audit Traceability navigation key or entity type to its
 * REAL existing MicroLIMS route. Returns null if no dedicated page exists.
 */
export function resolveTraceabilityRoute(
  navigationTarget?: string | null,
  nodeType?: string | null
): string | null {
  const target = navigationTarget?.toLowerCase().trim();
  const type = nodeType?.toLowerCase().trim();

  // 1. Check explicit navigationTarget
  if (target === "receiving-testing" || target === "testing" || target === "samples" || target === "testorders" || target === "results") {
    return APP_ROUTES.RECEIVING_TESTING;
  }
  if (target === "receiving") {
    return APP_ROUTES.RECEIVING_TESTING;
  }
  if (target === "media") {
    return APP_ROUTES.MEDIA_PREPARATION;
  }
  if (target === "media-configurations" || target === "mediaconfigurations" || target === "media-configuration") {
    return APP_ROUTES.MEDIA_CONFIGURATIONS;
  }
  if (target === "media-evaluation" || target === "mediaevaluation") {
    return APP_ROUTES.MEDIA_EVALUATION;
  }
  if (target === "materials") {
    return APP_ROUTES.INVENTORY_MATERIALS;
  }
  if (target === "cryovials") {
    return APP_ROUTES.CRYOVIALS;
  }
  if (target === "equipment") {
    return APP_ROUTES.INVENTORY_EQUIPMENT;
  }
  if (target === "columns" || target === "chromatography-columns") {
    return APP_ROUTES.CHROMATOGRAPHY_COLUMNS;
  }
  if (target === "material-master" || target === "material-masters" || target === "reagents-standards") {
    return APP_ROUTES.MATERIAL_MASTER;
  }
  if (target === "solution-master" || target === "solution-masters" || target === "solutions") {
    return APP_ROUTES.SOLUTION_MASTER;
  }
  if (target === "preparation" || target === "solution-preparations" || target === "solutionpreparation") {
    return APP_ROUTES.SOLUTION_PREPARATION;
  }
  if (target === "hplc-methods" || target === "hplc-method" || target === "hplcmethod") {
    return APP_ROUTES.HPLC_METHODS;
  }
  if (target === "items") {
    return APP_ROUTES.ITEMS;
  }
  if (target === "organisms") {
    return APP_ROUTES.ORGANISMS;
  }
  if (target === "reference-organisms" || target === "referenceorganisms") {
    return "/laboratory-configuration/master-testing-materials?tab=organisms";
  }
  if (target === "water") {
    return APP_ROUTES.WATER;
  }
  if (target === "environmental-monitoring" || target === "em") {
    return APP_ROUTES.ENVIRONMENTAL_MONITORING;
  }
  if (target === "reports") {
    return APP_ROUTES.REPORTS;
  }

  // 2. Fallback to nodeType
  if (type === "sample" || type === "testorder" || type === "result" || type === "review" || type === "electronicsignature") {
    return APP_ROUTES.RECEIVING_TESTING;
  }
  if (type === "item") {
    return APP_ROUTES.ITEMS;
  }
  if (type === "samplingpoint") {
    return APP_ROUTES.WATER;
  }
  if (type === "department") {
    return APP_ROUTES.ENVIRONMENTAL_MONITORING;
  }
  if (type === "media") {
    return APP_ROUTES.MEDIA_PREPARATION;
  }
  if (type === "mediaevaluation") {
    return APP_ROUTES.MEDIA_EVALUATION;
  }
  if (type === "material" || type === "materialdocument") {
    return APP_ROUTES.INVENTORY_MATERIALS;
  }
  if (type === "cryovial") {
    return APP_ROUTES.CRYOVIALS;
  }
  if (type === "organism") {
    return APP_ROUTES.ORGANISMS;
  }
  if (type === "referenceorganism") {
    return "/laboratory-configuration/master-testing-materials?tab=organisms";
  }
  if (type === "equipment" || type === "equipmentdocument" || type === "equipmentstatushistory") {
    return APP_ROUTES.INVENTORY_EQUIPMENT;
  }
  if (type === "column" || type === "chromatographycolumn") {
    return APP_ROUTES.CHROMATOGRAPHY_COLUMNS;
  }
  if (type === "materialmaster" || type === "materialmasterentry") {
    return APP_ROUTES.MATERIAL_MASTER;
  }
  if (type === "solutionmaster" || type === "solution") {
    return APP_ROUTES.SOLUTION_MASTER;
  }
  if (type === "solutionpreparation" || type === "preparation") {
    return APP_ROUTES.SOLUTION_PREPARATION;
  }
  if (type === "hplcmethod" || type === "hplcmethods") {
    return APP_ROUTES.HPLC_METHODS;
  }
  if (type === "hplcrun" || type === "hplcworkspace" || target === "hplc-workspace") {
    return APP_ROUTES.HPLC_WORKSPACE;
  }

  return null;
}

// Permission codes the frontend gates on. Mirrors
// MicroLIMS.Shared/Constants/PermissionConstants.cs - the backend is
// still the enforcement point; this only decides what to render.
export const PERMISSIONS = {
  API_MANAGE: "Api.Manage",
  API_VIEW_ACCESS_LOG: "Api.ViewAccessLog",
  CUSTOMERS_MANAGE: "Customers.Manage",
  ERP_CONFIGURE: "Erp.Configure",
  ERP_MONITOR: "Erp.Monitor",
  ERP_APPROVE_CORRECTION: "Erp.ApproveCorrection",
  USERS_MANAGE: "Users.Manage",
  ROLES_MANAGE: "Roles.Manage",
  AUDIT_VIEW: "Audit.View",
  AUDIT_REVIEW: "Audit.Review",
  SAMPLES_REVIEW: "Samples.Review",
  REVIEW_CONFIGURE: "Review.Configure",
  SAMPLES_APPROVE: "Samples.Approve",
  SAMPLES_RECEIVE: "Samples.Receive",
  SAMPLES_RECEIVE_OWN_LAB: "Samples.ReceiveOwnLab",
  SAMPLES_TRACK_ALL: "Samples.TrackAll",
  SAMPLES_CORRECT: "Samples.Correct",
  SAMPLES_ASSIGN_ANALYST: "Samples.AssignAnalyst",
  SECTIONS_VIEW_ALL: "Sections.ViewAll",
  SECTIONS_CONFIGURE_ALL: "Sections.ConfigureAll",
  TEST_WORKFLOW_EXECUTE: "TestWorkflow.Execute",
  IDENTIFICATION_CONFIGURE: "Identification.Configure",
  IDENTIFICATION_CONFIRM: "Identification.Confirm",
  SIGNATURES_MANAGE: "Signatures.Manage",
  TEST_WORKFLOW_SUPERVISE: "TestWorkflow.Supervise",
  CRYOVIALS_MANAGE: "Cryovials.Manage",
  CRYOVIALS_APPROVE: "Cryovials.Approve",
  MATERIALS_MANAGE: "Materials.Manage",
  MATERIALS_DOCUMENT_CONTROL: "Materials.DocumentControl",
  MATERIALS_RELEASE: "Materials.Release",
  MATERIAL_CATEGORIES_MANAGE: "MaterialCategories.Manage",
  EQUIPMENT_MANAGE: "Equipment.Manage",
  EQUIPMENT_DOCUMENT_CONTROL: "Equipment.DocumentControl",
  ITEMS_MANAGE: "Items.Manage",
  ITEMS_DOCUMENT_UPLOAD: "Items.DocumentUpload",
  MASTER_DATA_MANAGE: "MasterData.Manage",
  DISCUSSIONS_EDIT_ANY: "Discussions.EditAny",
  SYSTEM_VIEW_ERROR_LOG: "System.ViewErrorLog",
  SYSTEM_CONFIGURE_SETTINGS: "System.ConfigureSettings",
  SYSTEM_MANAGE_JOBS: "System.ManageJobs",
  ACCESS_REVIEW: "Access.Review",
  ACCESS_REVIEW_SIGN: "Access.Review.Sign",
  DOCUMENTS_REGISTER: "Documents.Register",
  DOCUMENTS_CONFIG_MANAGE: "Documents.ConfigManage",
  DOCUMENTS_REASSIGN: "Documents.Reassign",
  KPI_VIEW: "Kpi.View",
  KPI_VIEW_TEAM: "Kpi.ViewTeam",
  KPI_CONFIGURE_PROFILES: "Kpi.ConfigureProfiles",
  MEDIA_PREPARE: "Media.Prepare",
  MEDIA_RELEASE: "Media.Release",
  OOS_VIEW: "Oos.View",
  OOS_CONTRIBUTE: "Oos.Contribute",
  OOS_MANAGE: "Oos.Manage",
  OOS_REQUEST_DEVIATION: "Oos.RequestDeviation",
  QUALITY_VIEW: "Quality.View",
  STABILITY_VIEW: "Stability.View",
  STABILITY_MANAGE: "Stability.Manage",
  STABILITY_APPROVE: "Stability.Approve",
  STABILITY_PULL: "Stability.Pull",
  RETENTION_VIEW: "Retention.View",
  RETENTION_MOVE: "Retention.Move",
  RETENTION_MANAGE: "Retention.Manage",
  RETENTION_APPROVE_DISPOSAL: "Retention.ApproveDisposal",
  QUALITY_RAISE: "Quality.Raise",
  QUALITY_INVESTIGATE: "Quality.Investigate",
  QUALITY_LAB_CONCLUDE: "Quality.LabConclude",
  QUALITY_APPROVE: "Quality.Approve",
  SOLUTIONS_PREPARE: "Solutions.Prepare",
  SOLUTIONS_RELEASE: "Solutions.Release",
  WORKING_STANDARDS_QUALIFY: "WorkingStandards.Qualify",
  HPLC_OPERATE: "Hplc.Operate",
  MONITORING_PLAN_VIEW: "MonitoringPlan.View",
  MONITORING_PLAN_MANAGE: "MonitoringPlan.Manage",
  MONITORING_PLAN_APPROVE: "MonitoringPlan.Approve",
  DASHBOARDS_LAB_OVERVIEW: "Dashboards.LabOverview",
  DASHBOARDS_REVIEW: "Dashboards.Review",
  NOT_APPLICABLE_TESTS_MANAGE: "tests.not-applicable.manage",
  NOT_APPLICABLE_TESTS_FINAL_APPROVE: "tests.not-applicable.final-approve",
  TESTS_OUTSOURCE: "tests.outsource",
  SAMPLES_PREPARE: "samples.prepare",
  LABELS_REPRINT: "Labels.Reprint",
  LABELS_CONFIGURE: "Labels.Configure",
  TABLE_VIEWS_SHARE: "TableViews.Share",
  REPORTS_BUILD: "Reports.Build",
  REPORTS_SHARE: "Reports.Share",
  DATA_EXPORT: "Data.Export",
  NOTIFICATIONS_CONFIGURE: "Notifications.Configure",
  COMPETENCY_VIEW: "Competency.View",
  COMPETENCY_MANAGE: "Competency.Manage",
  COMPETENCY_OVERRIDE: "Competency.Override",
  EM_ANALYTICS_VIEW: "EmAnalytics.View",
  EM_ANALYTICS_CONFIGURE: "EmAnalytics.Configure"
} as const;

export type PermissionCode = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];
