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
import BugReportOutlinedIcon from "@mui/icons-material/BugReportOutlined";
import ManageSearchOutlinedIcon from "@mui/icons-material/ManageSearchOutlined";
import PolicyOutlinedIcon from "@mui/icons-material/PolicyOutlined";
import ScheduleOutlinedIcon from "@mui/icons-material/ScheduleOutlined";
import NotificationsActiveOutlinedIcon from "@mui/icons-material/NotificationsActiveOutlined";
import PeopleAltOutlinedIcon from "@mui/icons-material/PeopleAltOutlined";
import AdminPanelSettingsOutlinedIcon from "@mui/icons-material/AdminPanelSettingsOutlined";
import BiotechOutlinedIcon from "@mui/icons-material/BiotechOutlined";
import MedicationOutlinedIcon from "@mui/icons-material/MedicationOutlined";
import DeleteSweepOutlinedIcon from "@mui/icons-material/DeleteSweepOutlined";
import AcUnitOutlinedIcon from "@mui/icons-material/AcUnitOutlined";
import AirOutlinedIcon from "@mui/icons-material/AirOutlined";
import BlurOnOutlinedIcon from "@mui/icons-material/BlurOnOutlined";
import BubbleChartOutlinedIcon from "@mui/icons-material/BubbleChartOutlined";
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
import { Role } from "../modules/authentication/types/authTypes";
import { PERMISSIONS } from "./routes";
import type { CounterSource } from "../services/sectionCountersService";

export interface MenuItem {
  label: string;
  // On a parent: its landing page listing the children as cards.
  path?: string;
  icon?: ComponentType<{ fontSize?: "small" | "inherit" | "medium" | "large"; sx?: SxProps<Theme> }>;
  group?: string;
  children?: MenuItem[];
  // One line on the section's landing page card (SectionPage).
  description?: string;
  // Drawn larger on the landing page: the section's daily sample workspace.
  featured?: boolean;
  // Shown only to users holding this permission code (or any of the codes if an array) - the same code the
  // page's route guard and its main endpoint check, so a link never leads
  // to a page that bounces the user or answers 403.
  permission?: string | string[];
  // On a section: where its landing page's live card figures come from -
  // a laboratory (GET /api/section-counters?lab=...) or Document Control.
  counterSource?: CounterSource;
  // On a page inside such a section: which of those figures its card shows
  // (SectionCardKeys on the server).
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
  physchemAreas?: ("fp" | "rmpm")[];
}

// Menu Items
const myWorkItem: MenuItem = { label: "My Work", path: "/my-work", description: "Tests, reviews, approvals, and tasks waiting for your action.", icon: ListAltOutlinedIcon, group: "OVERVIEW", badge: "myWork" };
const dashboardItem: MenuItem = { label: "Dashboard", path: "/dashboard", description: "Your work and the laboratory's queues at a glance.", icon: SpaceDashboardOutlinedIcon, group: "OVERVIEW" };
const erpMessagesItem: MenuItem = { label: "ERP Messages", path: "/erp/messages", icon: SwapHorizOutlinedIcon, group: "OVERVIEW", permission: PERMISSIONS.ERP_MONITOR };
const QUALITY_COMPLIANCE_GROUP = "QUALITY & COMPLIANCE";
const reportsItem: MenuItem = { label: "Reports", path: "/reports", description: "Laboratory KPIs, trends and exportable reports.", icon: DescriptionOutlinedIcon, group: QUALITY_COMPLIANCE_GROUP };
const oosTrackingItem: MenuItem = { label: "OOS Tracking", path: "/oos-tracking", description: "Out-of-specification investigations and their status.", icon: ReportProblemOutlinedIcon, group: QUALITY_COMPLIANCE_GROUP, permission: PERMISSIONS.OOS_VIEW };
const qualityEventsItem: MenuItem = { label: "Quality Events", path: "/quality", description: "Deviations, CAPAs, change controls and complaints with their approval path.", icon: AssignmentOutlinedIcon, group: QUALITY_COMPLIANCE_GROUP, permission: PERMISSIONS.QUALITY_VIEW };
const qualityConfigItem: MenuItem = { label: "Quality Configuration", path: "/quality/config", description: "Checklist templates, classifications, due rules, and section change-control gates.", icon: TuneOutlinedIcon, group: QUALITY_COMPLIANCE_GROUP, permission: [PERMISSIONS.QUALITY_APPROVE, PERMISSIONS.QUALITY_INVESTIGATE] };
const stabilityItems: MenuItem[] = [
  { label: "Stability studies", path: "/stability/studies", icon: ScienceOutlinedIcon, group: "STABILITY", permission: PERMISSIONS.STABILITY_VIEW },
  { label: "Stability dashboard", path: "/stability/dashboard", icon: DashboardOutlinedIcon, group: "STABILITY", permission: PERMISSIONS.STABILITY_APPROVE },
  { label: "Storage conditions", path: "/stability/conditions", icon: AcUnitOutlinedIcon, group: "STABILITY", permission: PERMISSIONS.STABILITY_VIEW }
];
const retentionItems: MenuItem[] = [
  { label: "Retained samples", path: "/retention/samples", icon: Inventory2OutlinedIcon, group: "RETENTION", permission: PERMISSIONS.RETENTION_VIEW },
  { label: "Storage locations", path: "/retention/locations", icon: AccountTreeOutlinedIcon, group: "RETENTION", permission: PERMISSIONS.RETENTION_VIEW },
  { label: "Retention rules", path: "/retention/rules", icon: ScheduleOutlinedIcon, group: "RETENTION", permission: PERMISSIONS.RETENTION_MANAGE },
  { label: "Disposal", path: "/retention/disposal", icon: DeleteSweepOutlinedIcon, group: "RETENTION", permission: PERMISSIONS.RETENTION_VIEW }
];
const monitoringPlanItem: MenuItem = { label: "Monitoring Plan", path: "/monitoring-plan", description: "Annual plan of water, environmental and after-cleaning monitoring.", icon: CalendarMonthOutlinedIcon, group: QUALITY_COMPLIANCE_GROUP, permission: PERMISSIONS.MONITORING_PLAN_VIEW };
const qualificationMatrixItem: MenuItem = { label: "Qualification Matrix", path: "/competency/matrix", description: "Analyst qualifications per test and laboratory competency gate.", icon: SchoolOutlinedIcon, group: QUALITY_COMPLIANCE_GROUP, permission: PERMISSIONS.COMPETENCY_VIEW };
const myQualificationsItem: MenuItem = { label: "My Qualifications", path: "/competency/my", description: "Your test qualifications, expiry dates and SOPs to read.", icon: WorkspacePremiumOutlinedIcon, group: QUALITY_COMPLIANCE_GROUP, permission: PERMISSIONS.COMPETENCY_VIEW };

// Receiving area: the main receiving desk and the cross-lab tracking board,
// gated on privileges rather than role or lab membership - any lab may
// receive here (ReceiptLabGuard).
const receiveSampleItem: MenuItem = {
  label: "Receive Sample",
  description: "Register incoming samples and send them to the labs.",
  path: "/receiving",
  icon: ScienceOutlinedIcon,
  group: "RECEIVING",
  permission: [PERMISSIONS.SAMPLES_RECEIVE, PERMISSIONS.SAMPLES_RECEIVE_OWN_LAB]
};
const trackingBoardItem: MenuItem = { label: "Tracking Board", path: "/receiving/tracking", description: "Every received sample with each lab's stage.", icon: FactCheckOutlinedIcon, group: "RECEIVING", permission: PERMISSIONS.SAMPLES_TRACK_ALL };


// Administration: one sidebar group, one entry per /admin tab, each behind the
// permission of its page and endpoint. The panel controls the system, never
// GxP data. The tabs themselves live in modules/admin/adminTabs.ts.
const ADMIN_GROUP = "ADMINISTRATION";
const adminItems: MenuItem[] = [
  { label: "Service Accounts", path: "/public-api/accounts", icon: AdminPanelSettingsOutlinedIcon, group: ADMIN_GROUP, permission: PERMISSIONS.API_MANAGE },
  { label: "Webhooks", path: "/public-api/webhooks", icon: SwapHorizOutlinedIcon, group: ADMIN_GROUP, permission: PERMISSIONS.API_MANAGE },
  { label: "API Access Log", path: "/public-api/access-log", icon: ManageSearchOutlinedIcon, group: ADMIN_GROUP, permission: PERMISSIONS.API_VIEW_ACCESS_LOG },
  { label: "Customers", path: "/customers", icon: PeopleAltOutlinedIcon, group: ADMIN_GROUP, permission: PERMISSIONS.CUSTOMERS_MANAGE },
  { label: "Users", path: "/admin/users", description: "Create accounts, lock or unlock them, reset passwords.", icon: PeopleAltOutlinedIcon, group: ADMIN_GROUP, permission: PERMISSIONS.USERS_MANAGE },
  { label: "Roles", path: "/admin/roles", description: "Roles, permissions and segregation of duties.", icon: AdminPanelSettingsOutlinedIcon, group: ADMIN_GROUP, permission: PERMISSIONS.ROLES_MANAGE },
  { label: "Audit Trail", path: "/admin/audit", description: "Search the audit trail of every record and signature.", icon: ManageSearchOutlinedIcon, group: ADMIN_GROUP, permission: PERMISSIONS.AUDIT_VIEW },
  { label: "Audit Trail Reviews", path: "/audit-trail-reviews", description: "Periodic signed reviews of the audit trail.", icon: FactCheckOutlinedIcon, group: ADMIN_GROUP, permission: PERMISSIONS.AUDIT_VIEW },
  { label: "Error Log", path: "/admin/error-log", description: "Application errors reported by the system.", icon: BugReportOutlinedIcon, group: ADMIN_GROUP, permission: PERMISSIONS.SYSTEM_VIEW_ERROR_LOG },
  { label: "Settings", path: "/admin/settings", description: "Password, lockout, session, e-signature, retention and monitoring settings.", icon: PolicyOutlinedIcon, group: ADMIN_GROUP, permission: PERMISSIONS.SYSTEM_CONFIGURE_SETTINGS },
  { label: "Organization", path: "/admin/organization", description: "Departments, sections and who belongs to them.", icon: AccountTreeOutlinedIcon, group: ADMIN_GROUP, permission: PERMISSIONS.DOCUMENTS_CONFIG_MANAGE },
  { label: "Jobs", path: "/admin/jobs", description: "Background job status, run history and housekeeping runs.", icon: ScheduleOutlinedIcon, group: ADMIN_GROUP, permission: PERMISSIONS.SYSTEM_MANAGE_JOBS },
  { label: "Access Review", path: "/admin/access-review", description: "Periodic review of who holds which access, with findings and a signed conclusion.", icon: FactCheckOutlinedIcon, group: ADMIN_GROUP, permission: PERMISSIONS.ACCESS_REVIEW }
];

// The document audit trail is open server-side to Reviewers and Section Heads
// by role, and to anyone else only by holding Audit.View
// (DocumentAuthorizationService.CanQueryGlobalAuditAsync), so its link mirrors that pair.
function canQueryDocumentAudit(role: Role | null, permissions: string[]): boolean {
  return role === "Reviewer" || role === "SectionHead" || permissions.includes(PERMISSIONS.AUDIT_VIEW);
}

function documentControlItem(role: Role | null, permissions: string[]): MenuItem {
  return {
    label: "Document Control",
    description: "Controlled documents, reading lists and training.",
    path: "/sections/document-control",
    counterSource: "document-control",
    icon: DescriptionOutlinedIcon,
    group: QUALITY_COMPLIANCE_GROUP,
    children: [
      { label: "Dashboard", path: "/document-control", icon: DashboardOutlinedIcon, description: "Overview of documents due for review, approval and training." },
      { label: "My Reading List", path: "/document-control/my-reading-list", icon: MenuBookOutlinedIcon, counterKey: "reading-list", description: "SOPs and documents you must read and acknowledge." },
      { label: "Training Matrix", path: "/document-control/training-matrix", icon: SchoolOutlinedIcon, description: "Who is trained on which document, and what is outstanding." },
      { label: "Compliance Dashboard", path: "/document-control/compliance-dashboard", icon: InsightsOutlinedIcon, description: "Training and document compliance across sections." },
      { label: "Document Library", path: "/document-control/library", icon: LocalLibraryOutlinedIcon, description: "Search and open every controlled document and its versions." },
      ...(canQueryDocumentAudit(role, permissions) ? [{ label: "Audit Trail", path: "/document-control/audit", icon: HistoryOutlinedIcon, description: "Audit trail of all document actions and signatures." }] : []),
      { label: "Needs Reassignment", path: "/document-control/reassignments", icon: SwapHorizOutlinedIcon, permission: [PERMISSIONS.DOCUMENTS_CONFIG_MANAGE, PERMISSIONS.DOCUMENTS_REASSIGN], counterKey: "reassignments", description: "Document responsibilities held by deactivated users, waiting for a new owner." },
      { label: "Configuration", path: "/document-control/configuration", icon: TuneOutlinedIcon, permission: PERMISSIONS.DOCUMENTS_CONFIG_MANAGE, description: "Document types, sections and workflow settings." }
    ]
  };
}

// Laboratory areas: one collapsible section per laboratory, shown only to
// its members (useMyLabs). Each bundles that lab's workspace, its
// analyst-facing pages and its own materials/equipment inventory; each
// page link also needs the permission its endpoints check.
const microArea: MenuItem = {
  label: "Microbiology Laboratory",
  description: "Sample testing, media, cryovials and lab stock.",
  path: "/sections/microbiology-laboratory",
  counterSource: "MICRO",
  icon: BiotechOutlinedIcon,
  group: "LABORATORIES",
  children: [
    { label: "Workspace", path: "/microbiology/workspace", icon: BiotechOutlinedIcon, featured: true, counterKey: "workspace", description: "Receive, test, review and approve microbiology samples." },
    { label: "Media Preparation & Evaluation", path: "/laboratory-configuration/media", icon: ScienceOutlinedIcon, permission: PERMISSIONS.MEDIA_PREPARE, counterKey: "media", description: "Prepare media lots and record growth promotion and sterility checks." },
    { label: "Solution Preparation", path: "/preparation?lab=MICRO", icon: OpacityOutlinedIcon, permission: PERMISSIONS.SOLUTIONS_PREPARE, description: "Prepare diluents, reagents and neutralizers." },
    { label: "Reference Cryovials", path: "/laboratory-configuration/cryovials", icon: AcUnitOutlinedIcon, permission: PERMISSIONS.CRYOVIALS_MANAGE, counterKey: "cryovials", description: "Reference strain cryovials: preparation, use and stock." },
    { label: "Biological Waste Destruction", path: "/laboratory-configuration/biological-waste", icon: DeleteSweepOutlinedIcon, permission: PERMISSIONS.CRYOVIALS_MANAGE, description: "Autoclave destruction of used cryovial vials and other biological waste." },
    { label: "Materials Stock", path: "/inventory/materials?lab=MICRO", icon: Inventory2OutlinedIcon, permission: PERMISSIONS.MATERIALS_MANAGE, counterKey: "materials", description: "Receive and track microbiology reagents and consumables." },
    { label: "Equipment Inventory", path: "/inventory/equipment?lab=MICRO", icon: PrecisionManufacturingOutlinedIcon, permission: PERMISSIONS.EQUIPMENT_MANAGE, counterKey: "equipment", description: "Microbiology instruments, calibration and maintenance status." }
  ]
};

const labelFormatsMenuItem: MenuItem = {
  label: "Label Formats",
  path: "/laboratory-configuration/label-formats",
  icon: QrCode2OutlinedIcon,
  permission: PERMISSIONS.LABELS_CONFIGURE,
  description: "Barcode label dimensions, layouts and default copy counts."
};

const microConfigArea: MenuItem = {
  label: "Microbiology Configuration",
  description: "Tests, organisms, media and sampling-point master data.",
  path: "/sections/microbiology-configuration",
  icon: BiotechOutlinedIcon,
  group: "LABORATORIES",
  children: [
    { label: "Test Master", path: "/laboratory-configuration/test-master", icon: ListAltOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE, description: "Microbiology test definitions, steps, media and limits." },
    { label: "Environmental Monitoring", path: "/laboratory-configuration/environmental-monitoring", icon: AirOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE, description: "EM locations, sampling methods and alert/action limits." },
    { label: "Solutions", path: "/laboratory-configuration/solution-master?lab=MICRO", icon: WaterOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE, description: "Diluent, reagent and neutralizer recipes." },
    { label: "Equipment", path: "/laboratory-configuration/equipment", icon: SettingsOutlinedIcon, permission: PERMISSIONS.MASTER_DATA_MANAGE, description: "Equipment types and settings used by microbiology tests." },
    labelFormatsMenuItem
  ]
};

function buildPhyschemArea(physchemAreas: ("fp" | "rmpm")[]): MenuItem {
  const children: MenuItem[] = [];
  if (physchemAreas.includes("fp")) {
    children.push({ label: "FP Workspace", path: "/physicochemical/workspace", icon: MedicationOutlinedIcon, featured: true, counterKey: "fp-workspace", description: "Receive and test finished product samples." });
  }
  if (physchemAreas.includes("rmpm")) {
    children.push({ label: "RM & PM Workspace", path: "/physicochemical/rm-pm-workspace", icon: LocalShippingOutlinedIcon, featured: true, counterKey: "rmpm-workspace", description: "Receive and test raw material and packaging samples." });
  }
  children.push(
    { label: "Solution Preparation", path: "/preparation", icon: OpacityOutlinedIcon, permission: PERMISSIONS.SOLUTIONS_PREPARE, counterKey: "solutions", description: "Prepare and standardize reagent and volumetric solutions." },
    { label: "Working Standards", path: "/working-standards", icon: WorkspacePremiumOutlinedIcon, counterKey: "working-standards", description: "Qualify and track in-house working standards." },
    { label: "HPLC Workspace", path: "/hplc-workspace", icon: ViewColumnOutlinedIcon, counterKey: "hplc", description: "HPLC runs: sequences, system suitability and results." },
    { label: "GC Workspace", path: "/gc-workspace", icon: WhatshotOutlinedIcon, counterKey: "gc", description: "GC runs: sequences, system suitability and results." },
    { label: "ICP Workspace", path: "/icp-workspace", icon: BlurOnOutlinedIcon, counterKey: "icp", description: "ICP runs: calibration, samples and results." },
    { label: "Materials Stock", path: "/inventory/materials?lab=FP", icon: Inventory2OutlinedIcon, permission: PERMISSIONS.MATERIALS_MANAGE, counterKey: "materials", description: "Receive and track physicochemical reagents and standards." },
    { label: "Equipment Inventory", path: "/inventory/equipment?lab=FP", icon: PrecisionManufacturingOutlinedIcon, permission: PERMISSIONS.EQUIPMENT_MANAGE, counterKey: "equipment", description: "Physicochemical instruments, calibration and maintenance status." }
  );

  return {
    label: "Physicochemical Laboratory",
    description: "Sample testing, instruments, solutions and lab stock.",
    path: "/sections/physicochemical-laboratory",
    counterSource: "FP",
    icon: MedicationOutlinedIcon,
    group: "LABORATORIES",
    children
  };
}

const physchemConfigArea: MenuItem = {
  label: "Physicochemical Configuration",
  description: "Test masters, methods, instruments and reagents.",
  path: "/sections/physicochemical-configuration",
  icon: MedicationOutlinedIcon,
  group: "LABORATORIES",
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
};

// Shared across both labs, not tied to either one's membership.
const itemsItem: MenuItem = { label: "Items", path: "/laboratory-configuration/items", description: "Items the labs test and the tests auto-assigned on receipt.", icon: Inventory2OutlinedIcon, group: "GENERAL LABORATORY CONFIGURATION", permission: [PERMISSIONS.ITEMS_MANAGE, PERMISSIONS.NOT_APPLICABLE_TESTS_FINAL_APPROVE] };
const masterTestingMaterialsItem: MenuItem = { label: "Master Testing Materials", description: "Reagents, standards, culture media, reference organisms and other materials the labs receive into stock.", path: "/laboratory-configuration/master-testing-materials", icon: GrainOutlinedIcon, group: "GENERAL LABORATORY CONFIGURATION", permission: PERMISSIONS.MASTER_DATA_MANAGE };
const receivingConfigItem: MenuItem = { label: "Receiving Configuration", description: "Reference lists offered on the sample receiving form.", path: "/laboratory-configuration/receiving-configuration", icon: FactCheckOutlinedIcon, group: "GENERAL LABORATORY CONFIGURATION", permission: PERMISSIONS.MASTER_DATA_MANAGE };
const masterDataWorkbookItem: MenuItem = { label: "Master Data Workbook", description: "Load master data and specifications from one Excel workbook.", path: "/laboratory-configuration/master-data-workbook", icon: TableViewOutlinedIcon, group: "GENERAL LABORATORY CONFIGURATION", permission: PERMISSIONS.MASTER_DATA_MANAGE };
const waterItem: MenuItem = { label: "Water", path: "/laboratory-configuration/water", description: "Water systems, sampling points and each lab's tests and limits.", icon: WaterDropOutlinedIcon, group: "GENERAL LABORATORY CONFIGURATION", permission: PERMISSIONS.MASTER_DATA_MANAGE };
const afterCleaningItem: MenuItem = { label: "After Cleaning", path: "/laboratory-configuration/after-cleaning", description: "Machines, parts and each lab's after-cleaning tests and limits.", icon: CleaningServicesOutlinedIcon, group: "GENERAL LABORATORY CONFIGURATION", permission: PERMISSIONS.MASTER_DATA_MANAGE };
const workingHoursItem: MenuItem = { label: "Working Hours", path: "/laboratory-configuration/working-hours", description: "Weekly working days and hours used to count escalation thresholds.", icon: ScheduleOutlinedIcon, group: "GENERAL LABORATORY CONFIGURATION", permission: PERMISSIONS.NOTIFICATIONS_CONFIGURE };
const escalationRulesItem: MenuItem = { label: "Escalation Rules", path: "/laboratory-configuration/escalation-rules", description: "Per-section working-hours rules for overdue reviews, tests, and documents.", icon: NotificationsActiveOutlinedIcon, group: "GENERAL LABORATORY CONFIGURATION", permission: PERMISSIONS.NOTIFICATIONS_CONFIGURE };
const oosTemplatesItem: MenuItem = { label: "OOS Templates", path: "/laboratory-configuration/oos-templates", description: "Per-section OOS and excursion checklist templates and cause categories.", icon: ReportProblemOutlinedIcon, group: "GENERAL LABORATORY CONFIGURATION", permission: PERMISSIONS.OOS_MANAGE };

// Drops every item whose permission the user lacks, then any parent left
// with no children.
function visibleItems(items: MenuItem[], permissions: string[]): MenuItem[] {
  const result: MenuItem[] = [];
  for (const item of items) {
    if (item.permission) {
      const allowed = Array.isArray(item.permission)
        ? item.permission.some((p) => permissions.includes(p))
        : permissions.includes(item.permission);
      if (!allowed) continue;
    }
    if (item.children) {
      const children = visibleItems(item.children, permissions);
      if (children.length === 0) continue;
      result.push({ ...item, children });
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
  return Object.entries(groups).map(([groupName, groupItems]) => ({
    groupName,
    items: groupItems
  }));
}

// Builds the sidebar from the user's permissions and lab membership: each
// link needs the permission its page's route guard checks, and each
// laboratory area also needs membership in that lab (useMyLabs), or the
// Sections.ViewAll permission for the read-only view of every lab.
export function getGroupedMenu({ role, permissions, labCodes, physchemAreas }: MenuContext): MenuGroup[] {
  const items: MenuItem[] = [myWorkItem, dashboardItem, erpMessagesItem, receiveSampleItem, trackingBoardItem];
  if (labCodes.includes("MICRO")) items.push(microArea, microConfigArea);
  if (labCodes.includes("FP")) {
    const areas = physchemAreas ?? ["fp", "rmpm"];
    items.push(buildPhyschemArea(areas), physchemConfigArea);
  }
  items.push(
    itemsItem, masterTestingMaterialsItem, receivingConfigItem, masterDataWorkbookItem, waterItem, afterCleaningItem, workingHoursItem, escalationRulesItem, oosTemplatesItem,
    documentControlItem(role, permissions), qualificationMatrixItem, myQualificationsItem, reportsItem, monitoringPlanItem, oosTrackingItem, qualityEventsItem, qualityConfigItem,
    ...stabilityItems,
    ...retentionItems,
    { label: "Open identifications", path: "/identification/open", icon: FactCheckOutlinedIcon, group: "LABORATORIES", permission: PERMISSIONS.TEST_WORKFLOW_EXECUTE },
    { label: "Identification queues", path: "/identification/queues", icon: FactCheckOutlinedIcon, group: "LABORATORIES", permission: [PERMISSIONS.IDENTIFICATION_CONFIGURE, PERMISSIONS.IDENTIFICATION_CONFIRM] },
    { label: "EM Analytics", path: "/em-analytics", description: "Cleanroom floor plans, trends, flora, adverse-trend rules and grades.", icon: InsightsOutlinedIcon, group: "LABORATORIES", permission: PERMISSIONS.EM_ANALYTICS_VIEW },
    ...adminItems
  );
  return groupItems(visibleItems(items, permissions));
}
