import { ComponentType } from "react";
import { SxProps, Theme } from "@mui/material";
import SpaceDashboardOutlinedIcon from "@mui/icons-material/SpaceDashboardOutlined";
import ScienceOutlinedIcon from "@mui/icons-material/ScienceOutlined";
import Inventory2OutlinedIcon from "@mui/icons-material/Inventory2Outlined";
import FactCheckOutlinedIcon from "@mui/icons-material/FactCheckOutlined";
import TableViewOutlinedIcon from "@mui/icons-material/TableViewOutlined";
import DescriptionOutlinedIcon from "@mui/icons-material/DescriptionOutlined";
import ReportProblemOutlinedIcon from "@mui/icons-material/ReportProblemOutlined";
import AssignmentOutlinedIcon from "@mui/icons-material/AssignmentOutlined";
import CalendarMonthOutlinedIcon from "@mui/icons-material/CalendarMonthOutlined";
import ManageSearchOutlinedIcon from "@mui/icons-material/ManageSearchOutlined";
import PolicyOutlinedIcon from "@mui/icons-material/PolicyOutlined";
import ScheduleOutlinedIcon from "@mui/icons-material/ScheduleOutlined";
import NotificationsActiveOutlinedIcon from "@mui/icons-material/NotificationsActiveOutlined";
import NotificationsOutlinedIcon from "@mui/icons-material/NotificationsOutlined";
import PeopleAltOutlinedIcon from "@mui/icons-material/PeopleAltOutlined";
import AdminPanelSettingsOutlinedIcon from "@mui/icons-material/AdminPanelSettingsOutlined";
import BiotechOutlinedIcon from "@mui/icons-material/BiotechOutlined";
import MedicationOutlinedIcon from "@mui/icons-material/MedicationOutlined";
import DeleteSweepOutlinedIcon from "@mui/icons-material/DeleteSweepOutlined";
import AcUnitOutlinedIcon from "@mui/icons-material/AcUnitOutlined";
import AirOutlinedIcon from "@mui/icons-material/AirOutlined";
import BlurOnOutlinedIcon from "@mui/icons-material/BlurOnOutlined";
import BubbleChartOutlinedIcon from "@mui/icons-material/BubbleChartOutlined";
import BugReportOutlinedIcon from "@mui/icons-material/BugReportOutlined";
import CleaningServicesOutlinedIcon from "@mui/icons-material/CleaningServicesOutlined";
import DashboardOutlinedIcon from "@mui/icons-material/DashboardOutlined";
import FunctionsOutlinedIcon from "@mui/icons-material/FunctionsOutlined";
import GrainOutlinedIcon from "@mui/icons-material/GrainOutlined";
import HistoryOutlinedIcon from "@mui/icons-material/HistoryOutlined";
import InsightsOutlinedIcon from "@mui/icons-material/InsightsOutlined";
import ListAltOutlinedIcon from "@mui/icons-material/ListAltOutlined";
import LocalLibraryOutlinedIcon from "@mui/icons-material/LocalLibraryOutlined";
import LocalShippingOutlinedIcon from "@mui/icons-material/LocalShippingOutlined";
import MemoryOutlinedIcon from "@mui/icons-material/MemoryOutlined";
import MenuBookOutlinedIcon from "@mui/icons-material/MenuBookOutlined";
import OpacityOutlinedIcon from "@mui/icons-material/OpacityOutlined";
import PrecisionManufacturingOutlinedIcon from "@mui/icons-material/PrecisionManufacturingOutlined";
import SchoolOutlinedIcon from "@mui/icons-material/SchoolOutlined";
import SettingsOutlinedIcon from "@mui/icons-material/SettingsOutlined";
import TuneOutlinedIcon from "@mui/icons-material/TuneOutlined";
import AccountTreeOutlinedIcon from "@mui/icons-material/AccountTreeOutlined";
import SwapHorizOutlinedIcon from "@mui/icons-material/SwapHorizOutlined";
import ViewColumnOutlinedIcon from "@mui/icons-material/ViewColumnOutlined";
import WaterDropOutlinedIcon from "@mui/icons-material/WaterDropOutlined";
import WaterOutlinedIcon from "@mui/icons-material/WaterOutlined";
import WhatshotOutlinedIcon from "@mui/icons-material/WhatshotOutlined";
import WorkspacePremiumOutlinedIcon from "@mui/icons-material/WorkspacePremiumOutlined";
import QrCode2OutlinedIcon from "@mui/icons-material/QrCode2Outlined";
import GavelOutlinedIcon from "@mui/icons-material/GavelOutlined";
import HubOutlinedIcon from "@mui/icons-material/HubOutlined";
import StorageOutlinedIcon from "@mui/icons-material/StorageOutlined";
import KeyOutlinedIcon from "@mui/icons-material/KeyOutlined";
import WebhookOutlinedIcon from "@mui/icons-material/WebhookOutlined";
import { Role } from "../modules/authentication/types/authTypes";
import { PERMISSIONS } from "./routes";
import { canQueryDocumentAudit } from "./documentAuditAccess";
import type { CounterSource } from "../services/sectionCountersService";

export type LabCode = "MICRO" | "FP";
export type PhyschemArea = "fp" | "rmpm";

export interface MenuItem {
  label: string;
  // On a leaf: its route. On a landing section: its /sections/* page.
  path?: string;
  icon?: ComponentType<{ fontSize?: "small" | "inherit" | "medium" | "large"; sx?: SxProps<Theme> }>;
  group?: string;
  children?: MenuItem[];
  // One line on the section's landing page card (SectionPage).
  description?: string;
  // Drawn larger on the landing page: the section's daily sample workspace.
  featured?: boolean;
  // Shown only to users holding this permission code (or ANY of the codes if an array).
  permission?: string | string[];
  // Shown only to users holding ALL of these permission codes.
  allPermissions?: string[];
  // Shown only when the user belongs to this lab (or ANY of the labs if an array).
  lab?: LabCode | LabCode[];
  // Shown only when the user holds this physicochemical area.
  physchemArea?: PhyschemArea;
  // On a section: where its landing page's live card figures come from.
  counterSource?: CounterSource;
  // On a page inside such a section: which of those figures its card shows.
  counterKey?: string;
  // Live badge source rendered beside the label in the sidebar.
  badge?: "myWork";
}

export interface MenuGroup {
  groupName: string;
  items: MenuItem[];
}

export interface MenuContext {
  role: Role | null;
  permissions: string[];
  labCodes: string[];
  physchemAreas?: PhyschemArea[];
}

// Top-level sidebar group names (CLAUDE.md principle 3: LABORATORY CONFIGURATION
// and ADMINISTRATION are separate groups and never share a parent).
export const MENU_GROUPS = {
  HOME: "HOME",
  SAMPLES: "SAMPLES",
  LABORATORY: "LABORATORY",
  REVIEW_QUALITY: "REVIEW & QUALITY",
  DOCUMENTS: "DOCUMENTS",
  INVENTORY: "INVENTORY",
  REPORTS_ANALYTICS: "REPORTS & ANALYTICS",
  LAB_CONFIGURATION: "LABORATORY CONFIGURATION",
  ADMINISTRATION: "ADMINISTRATION"
} as const;

const labelFormatsMenuItem: MenuItem = {
  label: "Label Formats",
  path: "/laboratory-configuration/label-formats",
  icon: QrCode2OutlinedIcon,
  permission: PERMISSIONS.LABELS_CONFIGURE,
  lab: ["MICRO", "FP"],
  description: "Barcode label dimensions, layouts and default copy counts."
};

// --- Landing sections (separate from the sidebar tree) ---
// Kept alive so /sections/* pages render all today's cards, descriptions,
// featured flags, and live section counters unchanged.
function buildLandingSections(role: Role | null, permissions: string[]): MenuItem[] {
  return [
    {
      label: "Microbiology Laboratory",
      description: "Sample testing, media, cryovials and lab stock.",
      path: "/sections/microbiology-laboratory",
      counterSource: "MICRO",
      icon: BiotechOutlinedIcon,
      lab: "MICRO",
      children: [
        { label: "Microbiology Workspace", path: "/microbiology/workspace", icon: BiotechOutlinedIcon, featured: true, counterKey: "workspace", description: "Receive, test, review and approve microbiology samples." },
        { label: "Media Preparation & Evaluation", path: "/laboratory-configuration/media", icon: ScienceOutlinedIcon, permission: PERMISSIONS.MEDIA_PREPARE, counterKey: "media", description: "Prepare media lots and record growth promotion and sterility checks." },
        { label: "Solution Preparation", path: "/preparation?lab=MICRO", icon: OpacityOutlinedIcon, permission: PERMISSIONS.SOLUTIONS_PREPARE, description: "Prepare diluents, reagents and neutralizers." },
        { label: "Reference Cryovials", path: "/laboratory-configuration/cryovials", icon: AcUnitOutlinedIcon, permission: PERMISSIONS.CRYOVIALS_MANAGE, counterKey: "cryovials", description: "Reference strain cryovials: preparation, use and stock." },
        { label: "Biological Waste Destruction", path: "/laboratory-configuration/biological-waste", icon: DeleteSweepOutlinedIcon, permission: PERMISSIONS.CRYOVIALS_MANAGE, description: "Autoclave destruction of used cryovial vials and other biological waste." },
        { label: "Materials Stock", path: "/inventory/materials?lab=MICRO", icon: Inventory2OutlinedIcon, permission: PERMISSIONS.MATERIALS_MANAGE, counterKey: "materials", description: "Receive and track microbiology reagents and consumables." },
        { label: "Equipment Inventory", path: "/inventory/equipment?lab=MICRO", icon: PrecisionManufacturingOutlinedIcon, permission: PERMISSIONS.EQUIPMENT_MANAGE, counterKey: "equipment", description: "Microbiology instruments, calibration and maintenance status." }
      ]
    },
    {
      label: "Microbiology Configuration",
      description: "Tests, organisms, media and sampling-point master data.",
      path: "/sections/microbiology-configuration",
      icon: BiotechOutlinedIcon,
      lab: "MICRO",
      children: [
        { label: "Test Master", path: "/laboratory-configuration/test-master", icon: ListAltOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE, description: "Microbiology test definitions, steps, media and limits." },
        { label: "Environmental Monitoring", path: "/laboratory-configuration/environmental-monitoring", icon: AirOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE, description: "EM locations, sampling methods and alert/action limits." },
        { label: "Solutions", path: "/laboratory-configuration/solution-master?lab=MICRO", icon: WaterOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE, description: "Diluent, reagent and neutralizer recipes." },
        { label: "Equipment", path: "/laboratory-configuration/equipment", icon: SettingsOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE, description: "Equipment types and settings used by microbiology tests." },
        labelFormatsMenuItem
      ]
    },
    {
      label: "Physicochemical Laboratory",
      description: "Sample testing, instruments, solutions and lab stock.",
      path: "/sections/physicochemical-laboratory",
      counterSource: "FP",
      icon: MedicationOutlinedIcon,
      lab: "FP",
      children: [
        { label: "FP Workspace", path: "/physicochemical/workspace", icon: MedicationOutlinedIcon, featured: true, counterKey: "fp-workspace", physchemArea: "fp", description: "Receive and test finished product samples." },
        { label: "RM & PM Workspace", path: "/physicochemical/rm-pm-workspace", icon: LocalShippingOutlinedIcon, featured: true, counterKey: "rmpm-workspace", physchemArea: "rmpm", description: "Receive and test raw material and packaging samples." },
        { label: "Solution Preparation", path: "/preparation", icon: OpacityOutlinedIcon, permission: PERMISSIONS.SOLUTIONS_PREPARE, counterKey: "solutions", description: "Prepare and standardize reagent and volumetric solutions." },
        { label: "Working Standards", path: "/working-standards", icon: WorkspacePremiumOutlinedIcon, counterKey: "working-standards", description: "Qualify and track in-house working standards." },
        { label: "HPLC Workspace", path: "/hplc-workspace", icon: ViewColumnOutlinedIcon, counterKey: "hplc", description: "HPLC runs: sequences, system suitability and results." },
        { label: "GC Workspace", path: "/gc-workspace", icon: WhatshotOutlinedIcon, counterKey: "gc", description: "GC runs: sequences, system suitability and results." },
        { label: "ICP Workspace", path: "/icp-workspace", icon: BlurOnOutlinedIcon, counterKey: "icp", description: "ICP runs: calibration, samples and results." },
        { label: "Materials Stock", path: "/inventory/materials?lab=FP", icon: Inventory2OutlinedIcon, permission: PERMISSIONS.MATERIALS_MANAGE, counterKey: "materials", description: "Receive and track physicochemical reagents and standards." },
        { label: "Equipment Inventory", path: "/inventory/equipment?lab=FP", icon: PrecisionManufacturingOutlinedIcon, permission: PERMISSIONS.EQUIPMENT_MANAGE, counterKey: "equipment", description: "Physicochemical instruments, calibration and maintenance status." }
      ]
    },
    {
      label: "Physicochemical Configuration",
      description: "Test masters, methods, instruments and reagents.",
      path: "/sections/physicochemical-configuration",
      icon: MedicationOutlinedIcon,
      lab: "FP",
      children: [
        { label: "FP Test Master", path: "/laboratory-configuration/fp-test-master", icon: ListAltOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE, description: "Finished product test definitions and specifications." },
        { label: "RM & PM Test Master", path: "/laboratory-configuration/rm-pm-test-master", icon: FactCheckOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE, description: "Raw material and packaging test definitions." },
        { label: "Equation Types", path: "/laboratory-configuration/equation-types", icon: FunctionsOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE, description: "Calculation equations used by physicochemical tests." },
        { label: "Physicochemical Instruments", path: "/laboratory-configuration/fp-instruments", icon: MemoryOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE, description: "Instrument types available to physicochemical tests." },
        { label: "Chromatography Columns", path: "/laboratory-configuration/columns", icon: ViewColumnOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE, description: "Chromatography columns and their usage history." },
        { label: "Solutions", path: "/laboratory-configuration/solution-master", icon: WaterOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE, description: "Solution recipes and standardization rules." },
        { label: "HPLC Methods", path: "/laboratory-configuration/hplc-methods", icon: BubbleChartOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE, description: "HPLC methods: conditions, analytes and suitability criteria." },
        labelFormatsMenuItem
      ]
    },
    {
      label: "Document Control",
      description: "Controlled documents, reading lists and training.",
      path: "/sections/document-control",
      counterSource: "document-control",
      icon: DescriptionOutlinedIcon,
      children: [
        { label: "Document Control Dashboard", path: "/document-control", icon: DashboardOutlinedIcon, description: "Overview of documents due for review, approval and training." },
        { label: "My Reading List", path: "/document-control/my-reading-list", icon: MenuBookOutlinedIcon, counterKey: "reading-list", description: "SOPs and documents you must read and acknowledge." },
        { label: "Training Matrix", path: "/document-control/training-matrix", icon: SchoolOutlinedIcon, description: "Who is trained on which document, and what is outstanding." },
        { label: "Compliance Dashboard", path: "/document-control/compliance-dashboard", icon: InsightsOutlinedIcon, description: "Training and document compliance across sections." },
        { label: "Document Library", path: "/document-control/library", icon: LocalLibraryOutlinedIcon, description: "Search and open every controlled document and its versions." },
        ...(canQueryDocumentAudit(role, permissions) ? [{ label: "Document Audit Trail", path: "/document-control/audit", icon: HistoryOutlinedIcon, description: "Audit trail of all document actions and signatures." }] : []),
        { label: "Needs Reassignment", path: "/document-control/reassignments", icon: SwapHorizOutlinedIcon, permission: [PERMISSIONS.DOCUMENTS_CONFIG_MANAGE, PERMISSIONS.DOCUMENTS_REASSIGN], counterKey: "reassignments", description: "Document responsibilities held by deactivated users, waiting for a new owner." },
        { label: "Document Control Configuration", path: "/document-control/configuration", icon: TuneOutlinedIcon, permission: PERMISSIONS.DOCUMENTS_CONFIG_MANAGE, description: "Document types, sections and workflow settings." }
      ]
    }
  ];
}

// --- Sidebar tree (9 groups) ---
function buildSidebarItems(role: Role | null, permissions: string[]): MenuItem[] {
  const {
    HOME, SAMPLES, LABORATORY, REVIEW_QUALITY, DOCUMENTS,
    INVENTORY, REPORTS_ANALYTICS, LAB_CONFIGURATION, ADMINISTRATION
  } = MENU_GROUPS;

  return [
    // HOME
    { label: "My Work", path: "/my-work", description: "Tests, reviews, approvals, and tasks waiting for your action.", icon: ListAltOutlinedIcon, group: HOME, badge: "myWork" },
    { label: "Dashboard", path: "/dashboard", description: "Your work and the laboratory's queues at a glance.", icon: SpaceDashboardOutlinedIcon, group: HOME },
    { label: "Notifications", path: "/notifications", description: "Alerts, deadlines and status updates waiting for you.", icon: NotificationsOutlinedIcon, group: HOME },

    // SAMPLES
    {
      label: "Receive Sample",
      description: "Register incoming samples and send them to the labs.",
      path: "/receiving",
      icon: ScienceOutlinedIcon,
      group: SAMPLES,
      permission: [PERMISSIONS.SAMPLES_RECEIVE, PERMISSIONS.SAMPLES_RECEIVE_OWN_LAB]
    },
    { label: "Tracking Board", path: "/receiving/tracking", description: "Every received sample with each lab's stage.", icon: FactCheckOutlinedIcon, group: SAMPLES, permission: PERMISSIONS.SAMPLES_TRACK_ALL },
    {
      label: "Retention",
      icon: Inventory2OutlinedIcon,
      group: SAMPLES,
      children: [
        { label: "Retained samples", path: "/retention/samples", icon: Inventory2OutlinedIcon, permission: PERMISSIONS.RETENTION_VIEW },
        { label: "Storage locations", path: "/retention/locations", icon: AccountTreeOutlinedIcon, permission: PERMISSIONS.RETENTION_VIEW },
        { label: "Disposal", path: "/retention/disposal", icon: DeleteSweepOutlinedIcon, permission: PERMISSIONS.RETENTION_VIEW }
      ]
    },
    {
      label: "Stability",
      icon: AcUnitOutlinedIcon,
      group: SAMPLES,
      children: [
        { label: "Stability studies", path: "/stability/studies", icon: ScienceOutlinedIcon, permission: PERMISSIONS.STABILITY_VIEW },
        {
          label: "Stability dashboard",
          path: "/stability/dashboard",
          icon: DashboardOutlinedIcon,
          allPermissions: [PERMISSIONS.STABILITY_VIEW, PERMISSIONS.STABILITY_APPROVE]
        },
        { label: "Storage conditions", path: "/stability/conditions", icon: AcUnitOutlinedIcon, permission: PERMISSIONS.STABILITY_VIEW }
      ]
    },

    // LABORATORY
    {
      label: "Microbiology Laboratory",
      description: "Sample testing, media, cryovials and lab stock.",
      path: "/sections/microbiology-laboratory",
      counterSource: "MICRO",
      icon: BiotechOutlinedIcon,
      group: LABORATORY,
      lab: "MICRO"
    },
    {
      label: "Physicochemical Laboratory",
      description: "Sample testing, instruments, solutions and lab stock.",
      path: "/sections/physicochemical-laboratory",
      counterSource: "FP",
      icon: MedicationOutlinedIcon,
      group: LABORATORY,
      lab: "FP"
    },
    {
      label: "Workspaces",
      icon: ScienceOutlinedIcon,
      group: LABORATORY,
      children: [
        { label: "Microbiology Workspace", path: "/microbiology/workspace", icon: BiotechOutlinedIcon, lab: "MICRO", description: "Receive, test, review and approve microbiology samples." },
        { label: "FP Workspace", path: "/physicochemical/workspace", icon: MedicationOutlinedIcon, lab: "FP", physchemArea: "fp", description: "Receive and test finished product samples." },
        { label: "RM & PM Workspace", path: "/physicochemical/rm-pm-workspace", icon: LocalShippingOutlinedIcon, lab: "FP", physchemArea: "rmpm", description: "Receive and test raw material and packaging samples." }
      ]
    },
    {
      label: "Instrument Runs",
      icon: PrecisionManufacturingOutlinedIcon,
      group: LABORATORY,
      children: [
        { label: "HPLC Workspace", path: "/hplc-workspace", icon: ViewColumnOutlinedIcon, lab: "FP", description: "HPLC runs: sequences, system suitability and results." },
        { label: "GC Workspace", path: "/gc-workspace", icon: WhatshotOutlinedIcon, lab: "FP", description: "GC runs: sequences, system suitability and results." },
        { label: "ICP Workspace", path: "/icp-workspace", icon: BlurOnOutlinedIcon, lab: "FP", description: "ICP runs: calibration, samples and results." }
      ]
    },
    {
      label: "Preparation",
      icon: OpacityOutlinedIcon,
      group: LABORATORY,
      children: [
        { label: "Media Preparation & Evaluation", path: "/laboratory-configuration/media", icon: ScienceOutlinedIcon, permission: PERMISSIONS.MEDIA_PREPARE, lab: "MICRO", description: "Prepare media lots and record growth promotion and sterility checks." },
        { label: "Media Evaluation", path: "/laboratory-configuration/media-evaluation", icon: FactCheckOutlinedIcon, permission: PERMISSIONS.TEST_WORKFLOW_EXECUTE, lab: "MICRO", description: "Record growth promotion, indication/inhibition and enrichment evaluations." },
        { label: "Solution Preparation", path: "/preparation", icon: OpacityOutlinedIcon, permission: PERMISSIONS.SOLUTIONS_PREPARE, lab: ["MICRO", "FP"], description: "Prepare and standardize diluent, reagent and volumetric solutions." },
        { label: "Working Standards", path: "/working-standards", icon: WorkspacePremiumOutlinedIcon, lab: "FP", description: "Qualify and track in-house working standards." },
        { label: "Reference Cryovials", path: "/laboratory-configuration/cryovials", icon: AcUnitOutlinedIcon, permission: PERMISSIONS.CRYOVIALS_MANAGE, lab: "MICRO", description: "Reference strain cryovials: preparation, use and stock." },
        { label: "Biological Waste Destruction", path: "/laboratory-configuration/biological-waste", icon: DeleteSweepOutlinedIcon, permission: PERMISSIONS.CRYOVIALS_MANAGE, lab: "MICRO", description: "Autoclave destruction of used cryovial vials and other biological waste." }
      ]
    },
    {
      label: "Identification",
      icon: FactCheckOutlinedIcon,
      group: LABORATORY,
      children: [
        { label: "Open identifications", path: "/identification/open", icon: FactCheckOutlinedIcon, permission: PERMISSIONS.TEST_WORKFLOW_EXECUTE },
        { label: "Identification queues", path: "/identification/queues", icon: ListAltOutlinedIcon, permission: [PERMISSIONS.IDENTIFICATION_CONFIGURE, PERMISSIONS.IDENTIFICATION_CONFIRM] }
      ]
    },
    { label: "EM Analytics", path: "/em-analytics", description: "Cleanroom floor plans, trends, flora, adverse-trend rules and grades.", icon: InsightsOutlinedIcon, group: LABORATORY, permission: PERMISSIONS.EM_ANALYTICS_VIEW },

    // REVIEW & QUALITY
    { label: "OOS Tracking", path: "/oos-tracking", description: "Out-of-specification investigations and their status.", icon: ReportProblemOutlinedIcon, group: REVIEW_QUALITY, permission: PERMISSIONS.OOS_VIEW },
    { label: "OOS Trends", path: "/oos-tracking/trends", description: "Trends across out-of-specification investigations.", icon: InsightsOutlinedIcon, group: REVIEW_QUALITY, permission: PERMISSIONS.OOS_VIEW },
    { label: "Quality Events", path: "/quality", description: "Deviations, CAPAs, change controls and complaints with their approval path.", icon: AssignmentOutlinedIcon, group: REVIEW_QUALITY, permission: PERMISSIONS.QUALITY_VIEW },
    { label: "Quality Trends", path: "/quality/trends", description: "Trends across deviations, CAPAs, change controls and complaints.", icon: InsightsOutlinedIcon, group: REVIEW_QUALITY, permission: PERMISSIONS.QUALITY_VIEW },
    { label: "Audit Trail Reviews", path: "/audit-trail-reviews", description: "Periodic signed reviews of the audit trail.", icon: FactCheckOutlinedIcon, group: REVIEW_QUALITY, permission: PERMISSIONS.AUDIT_VIEW },
    { label: "Monitoring Plan", path: "/monitoring-plan", description: "Annual plan of water, environmental and after-cleaning monitoring.", icon: CalendarMonthOutlinedIcon, group: REVIEW_QUALITY, permission: PERMISSIONS.MONITORING_PLAN_VIEW },
    { label: "Qualification Matrix", path: "/competency/matrix", description: "Analyst qualifications per test and laboratory competency gate.", icon: SchoolOutlinedIcon, group: REVIEW_QUALITY, permission: PERMISSIONS.COMPETENCY_VIEW },
    { label: "My Qualifications", path: "/competency/my", description: "Your test qualifications, expiry dates and SOPs to read.", icon: WorkspacePremiumOutlinedIcon, group: REVIEW_QUALITY, permission: PERMISSIONS.COMPETENCY_VIEW },

    // DOCUMENTS
    { label: "Document Control Dashboard", path: "/document-control", icon: DashboardOutlinedIcon, group: DOCUMENTS, description: "Overview of documents due for review, approval and training." },
    { label: "Document Library", path: "/document-control/library", icon: LocalLibraryOutlinedIcon, group: DOCUMENTS, description: "Search and open every controlled document and its versions." },
    { label: "My Reading List", path: "/document-control/my-reading-list", icon: MenuBookOutlinedIcon, group: DOCUMENTS, description: "SOPs and documents you must read and acknowledge." },
    { label: "Training Matrix", path: "/document-control/training-matrix", icon: SchoolOutlinedIcon, group: DOCUMENTS, description: "Who is trained on which document, and what is outstanding." },
    { label: "Compliance Dashboard", path: "/document-control/compliance-dashboard", icon: InsightsOutlinedIcon, group: DOCUMENTS, description: "Training and document compliance across sections." },
    { label: "Needs Reassignment", path: "/document-control/reassignments", icon: SwapHorizOutlinedIcon, group: DOCUMENTS, permission: [PERMISSIONS.DOCUMENTS_CONFIG_MANAGE, PERMISSIONS.DOCUMENTS_REASSIGN], description: "Document responsibilities held by deactivated users, waiting for a new owner." },
    ...(canQueryDocumentAudit(role, permissions)
      ? [{ label: "Document Audit Trail", path: "/document-control/audit", icon: HistoryOutlinedIcon, group: DOCUMENTS, description: "Audit trail of all document actions and signatures." }]
      : []),

    // INVENTORY
    { label: "Materials Stock", path: "/inventory/materials", icon: Inventory2OutlinedIcon, group: INVENTORY, permission: PERMISSIONS.MATERIALS_MANAGE, lab: ["MICRO", "FP"], description: "Receive and track reagents, standards and consumables." },
    { label: "Equipment Inventory", path: "/inventory/equipment", icon: PrecisionManufacturingOutlinedIcon, group: INVENTORY, permission: PERMISSIONS.EQUIPMENT_MANAGE, lab: ["MICRO", "FP"], description: "Instruments, calibration and maintenance status." },

    // REPORTS & ANALYTICS
    { label: "Reports", path: "/reports", description: "Laboratory KPIs, trends and exportable reports.", icon: DescriptionOutlinedIcon, group: REPORTS_ANALYTICS },
    { label: "ERP Messages", path: "/erp/messages", icon: SwapHorizOutlinedIcon, group: REPORTS_ANALYTICS, permission: PERMISSIONS.ERP_MONITOR },

    // LABORATORY CONFIGURATION
    {
      label: "Master Data",
      icon: GrainOutlinedIcon,
      group: LAB_CONFIGURATION,
      children: [
        { label: "Items", path: "/laboratory-configuration/items", description: "Items the labs test and the tests auto-assigned on receipt.", icon: Inventory2OutlinedIcon, permission: [PERMISSIONS.ITEMS_MANAGE, PERMISSIONS.NOT_APPLICABLE_TESTS_FINAL_APPROVE] },
        { label: "Test Master", path: "/laboratory-configuration/test-master", icon: ListAltOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE, lab: "MICRO", description: "Microbiology test definitions, steps, media and limits." },
        { label: "FP Test Master", path: "/laboratory-configuration/fp-test-master", icon: ListAltOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE, lab: "FP", description: "Finished product test definitions and specifications." },
        { label: "RM & PM Test Master", path: "/laboratory-configuration/rm-pm-test-master", icon: FactCheckOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE, lab: "FP", description: "Raw material and packaging test definitions." },
        { label: "Organisms", path: "/laboratory-configuration/organisms", icon: BiotechOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE, description: "Reference and environmental organism master list." },
        { label: "Master Testing Materials", description: "Reagents, standards, culture media, reference organisms and other materials the labs receive into stock.", path: "/laboratory-configuration/master-testing-materials", icon: GrainOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE },
        { label: "Master Data Workbook", description: "Load master data and specifications from one Excel workbook.", path: "/laboratory-configuration/master-data-workbook", icon: TableViewOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE }
      ]
    },
    {
      label: "Methods",
      icon: FunctionsOutlinedIcon,
      group: LAB_CONFIGURATION,
      children: [
        { label: "HPLC Methods", path: "/laboratory-configuration/hplc-methods", icon: BubbleChartOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE, lab: "FP", description: "HPLC methods: conditions, analytes and suitability criteria." },
        { label: "Equation Types", path: "/laboratory-configuration/equation-types", icon: FunctionsOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE, lab: "FP", description: "Calculation equations used by physicochemical tests." },
        { label: "Solutions", path: "/laboratory-configuration/solution-master", icon: WaterOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE, lab: ["MICRO", "FP"], description: "Diluent, reagent, neutralizer and solution recipes." }
      ]
    },
    {
      label: "Laboratory Setup",
      icon: SettingsOutlinedIcon,
      group: LAB_CONFIGURATION,
      children: [
        { label: "Equipment", path: "/laboratory-configuration/equipment", icon: SettingsOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE, lab: "MICRO", description: "Equipment types and settings used by microbiology tests." },
        { label: "Physicochemical Instruments", path: "/laboratory-configuration/fp-instruments", icon: MemoryOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE, lab: "FP", description: "Instrument types available to physicochemical tests." },
        { label: "Chromatography Columns", path: "/laboratory-configuration/columns", icon: ViewColumnOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE, lab: "FP", description: "Chromatography columns and their usage history." },
        labelFormatsMenuItem,
        { label: "Receiving Configuration", description: "Reference lists offered on the sample receiving form.", path: "/laboratory-configuration/receiving-configuration", icon: FactCheckOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE },
        { label: "Water", path: "/laboratory-configuration/water", description: "Water systems, sampling points and each lab's tests and limits.", icon: WaterDropOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE },
        { label: "Environmental Monitoring", path: "/laboratory-configuration/environmental-monitoring", icon: AirOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE, lab: "MICRO", description: "EM locations, sampling methods and alert/action limits." },
        { label: "After Cleaning", path: "/laboratory-configuration/after-cleaning", description: "Machines, parts and each lab's after-cleaning tests and limits.", icon: CleaningServicesOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE }
      ]
    },
    {
      label: "Rules",
      icon: GavelOutlinedIcon,
      group: LAB_CONFIGURATION,
      children: [
        { label: "Working Hours", path: "/laboratory-configuration/working-hours", description: "Weekly working days and hours used to count escalation thresholds.", icon: ScheduleOutlinedIcon, permission: PERMISSIONS.NOTIFICATIONS_CONFIGURE },
        { label: "Escalation Rules", path: "/laboratory-configuration/escalation-rules", description: "Per-section working-hours rules for overdue reviews, tests, and documents.", icon: NotificationsActiveOutlinedIcon, permission: PERMISSIONS.NOTIFICATIONS_CONFIGURE },
        { label: "OOS Templates", path: "/laboratory-configuration/oos-templates", description: "Per-section OOS and excursion checklist templates and cause categories.", icon: ReportProblemOutlinedIcon, permission: PERMISSIONS.OOS_MANAGE },
        { label: "Quality Configuration", path: "/quality/config", description: "Checklist templates, classifications, due rules, and section change-control gates.", icon: TuneOutlinedIcon, permission: [PERMISSIONS.QUALITY_APPROVE, PERMISSIONS.QUALITY_INVESTIGATE] },
        { label: "Retention rules", path: "/retention/rules", icon: ScheduleOutlinedIcon, permission: PERMISSIONS.RETENTION_MANAGE }
      ]
    },

    // ADMINISTRATION
    {
      label: "People & Access",
      icon: PeopleAltOutlinedIcon,
      group: ADMINISTRATION,
      children: [
        { label: "Users", path: "/admin/users", description: "Create accounts, lock or unlock them, reset passwords.", icon: PeopleAltOutlinedIcon, permission: PERMISSIONS.USERS_MANAGE },
        { label: "Roles", path: "/admin/roles", description: "Roles, permissions and segregation of duties.", icon: AdminPanelSettingsOutlinedIcon, permission: PERMISSIONS.ROLES_MANAGE },
        { label: "Access Review", path: "/admin/access-review", description: "Periodic review of who holds which access, with findings and a signed conclusion.", icon: FactCheckOutlinedIcon, permission: PERMISSIONS.ACCESS_REVIEW },
        { label: "Company sign-in", path: "/admin/company-sign-in", description: "Single sign-on status, readiness blockers and users still to be linked.", icon: KeyOutlinedIcon, permission: PERMISSIONS.USERS_MANAGE }
      ]
    },
    {
      label: "System",
      icon: PolicyOutlinedIcon,
      group: ADMINISTRATION,
      children: [
        { label: "Settings", path: "/admin/settings", description: "Password, lockout, session, e-signature, retention and monitoring settings.", icon: PolicyOutlinedIcon, permission: PERMISSIONS.SYSTEM_CONFIGURE_SETTINGS },
        { label: "Organization", path: "/admin/organization", description: "Departments, sections and who belongs to them.", icon: AccountTreeOutlinedIcon, permission: PERMISSIONS.DOCUMENTS_CONFIG_MANAGE },
        { label: "Jobs", path: "/admin/jobs", description: "Background job status, run history and housekeeping runs.", icon: ScheduleOutlinedIcon, permission: PERMISSIONS.SYSTEM_MANAGE_JOBS },
        { label: "Error Log", path: "/admin/error-log", description: "Application errors reported by the system.", icon: BugReportOutlinedIcon, permission: PERMISSIONS.SYSTEM_VIEW_ERROR_LOG },
        { label: "Database overview", path: "/admin/overview", description: "Size of the database and the status of the last backup.", icon: StorageOutlinedIcon, permission: PERMISSIONS.SYSTEM_VIEW_ERROR_LOG },
        { label: "Document Control Configuration", path: "/document-control/configuration", icon: TuneOutlinedIcon, permission: PERMISSIONS.DOCUMENTS_CONFIG_MANAGE, description: "Document types, sections and workflow settings." }
      ]
    },
    {
      label: "Integrations",
      icon: HubOutlinedIcon,
      group: ADMINISTRATION,
      children: [
        { label: "Integrations settings", path: "/admin/integrations", description: "Instrument agents, email and file storage.", icon: HubOutlinedIcon, permission: PERMISSIONS.SYSTEM_CONFIGURE_SETTINGS },
        { label: "Service Accounts", path: "/public-api/accounts", icon: AdminPanelSettingsOutlinedIcon, permission: PERMISSIONS.API_MANAGE },
        { label: "Webhooks", path: "/public-api/webhooks", icon: WebhookOutlinedIcon, permission: PERMISSIONS.API_MANAGE },
        { label: "API Access Log", path: "/public-api/access-log", icon: ManageSearchOutlinedIcon, permission: PERMISSIONS.API_VIEW_ACCESS_LOG },
        { label: "ERP Mappings", path: "/erp/mappings", icon: SwapHorizOutlinedIcon, permission: PERMISSIONS.ERP_CONFIGURE }
      ]
    },
    { label: "Customers", path: "/customers", icon: PeopleAltOutlinedIcon, group: ADMINISTRATION, permission: PERMISSIONS.CUSTOMERS_MANAGE },
    { label: "System Audit Trail", path: "/admin/audit", description: "Search the audit trail of every record and signature.", icon: ManageSearchOutlinedIcon, group: ADMINISTRATION, permission: PERMISSIONS.AUDIT_VIEW }
  ];
}

function isAllowed(
  item: MenuItem,
  permissions: string[],
  labCodes: string[],
  physchemAreas: PhyschemArea[]
): boolean {
  if (item.permission) {
    const allowed = Array.isArray(item.permission)
      ? item.permission.some((p) => permissions.includes(p))
      : permissions.includes(item.permission);
    if (!allowed) return false;
  }
  if (item.allPermissions && !item.allPermissions.every((p) => permissions.includes(p))) {
    return false;
  }
  if (item.lab) {
    const labAllowed = Array.isArray(item.lab)
      ? item.lab.some((code) => labCodes.includes(code))
      : labCodes.includes(item.lab);
    if (!labAllowed) return false;
  }
  if (item.physchemArea && !physchemAreas.includes(item.physchemArea)) {
    return false;
  }
  return true;
}

// Filters items by permission, lab membership and physchem area.
// In sidebar mode (collapseSingleChild=true), an empty parent disappears and a
// parent with exactly one visible child promotes that child directly.
function visibleItems(
  items: MenuItem[],
  context: { permissions: string[]; labCodes: string[]; physchemAreas: PhyschemArea[] },
  collapseSingleChild: boolean
): MenuItem[] {
  const result: MenuItem[] = [];
  for (const item of items) {
    if (!isAllowed(item, context.permissions, context.labCodes, context.physchemAreas)) {
      continue;
    }
    if (item.children) {
      const children = visibleItems(item.children, context, collapseSingleChild);
      if (children.length === 0) continue;
      if (collapseSingleChild && children.length === 1) {
        result.push(item.group ? { ...children[0], group: item.group } : children[0]);
      } else {
        result.push({ ...item, children });
      }
    } else {
      result.push(item);
    }
  }
  return result;
}

function groupItems(items: MenuItem[]): MenuGroup[] {
  const groups: Record<string, MenuItem[]> = {};
  for (const item of items) {
    const g = item.group || "OTHER";
    if (!groups[g]) groups[g] = [];
    groups[g].push(item);
  }
  return Object.entries(groups).map(([groupName, groupEntries]) => ({
    groupName,
    items: groupEntries
  }));
}

// Builds the sidebar from the user's permissions, lab membership and area.
export function getGroupedMenu({ role, permissions, labCodes, physchemAreas }: MenuContext): MenuGroup[] {
  const areas = physchemAreas ?? ["fp", "rmpm"];
  return groupItems(visibleItems(buildSidebarItems(role, permissions), { permissions, labCodes, physchemAreas: areas }, true));
}

// Builds the /sections/* landing pages filtered by the exact same rules,
// separate from the sidebar tree so every existing landing URL keeps its cards,
// descriptions, featured flags and live counters.
export function getLandingSections({ role, permissions, labCodes, physchemAreas }: MenuContext): MenuItem[] {
  const areas = physchemAreas ?? ["fp", "rmpm"];
  return visibleItems(buildLandingSections(role, permissions), { permissions, labCodes, physchemAreas: areas }, false);
}
