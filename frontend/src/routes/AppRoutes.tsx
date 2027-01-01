import { lazy, Suspense } from "react";
import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import { PublicRoutes } from "./PublicRoutes";
import { AuthenticatedRoutes } from "./AuthenticatedRoutes";
import { PermissionRoute } from "./PermissionRoute";
import { DocumentAuditRoute } from "./DocumentAuditRoute";
import { PERMISSIONS } from "./routes";
import { MainLayout } from "../layouts/MainLayout";
import { LoadingSpinner } from "../components/LoadingSpinner";
import { AppErrorBoundary } from "../components/AppErrorBoundary";
import { AdminLayout, AdminIndexRedirect } from "../modules/admin/AdminLayout";
import { EnglishOnly } from "../i18n/EnglishOnly";
import { LEGACY_ADMIN_REDIRECTS, LegacyPathRedirect } from "./legacyAdminRedirects";

// Every page-level route component below is lazy-loaded so the initial
// bundle only ships the shell (layout/auth guards + whichever page the
// user actually lands on) instead of every module in the app - see the
// bundle-size analysis in docs/superpowers if this changes again.
const LoginPage = lazy(() => import("../pages/Login").then((m) => ({ default: m.LoginPage })));
const SsoCompletePage = lazy(() => import("../pages/SsoComplete").then((m) => ({ default: m.SsoCompletePage })));
const MfaEnrolmentPage = lazy(() => import("../pages/MfaEnrolment").then((m) => ({ default: m.MfaEnrolmentPage })));
const AdminPasswordRecovery = lazy(() => import("../pages/AdminPasswordRecovery").then((m) => ({ default: m.AdminPasswordRecovery })));
const DashboardPage = lazy(() => import("../modules/dashboard/DashboardPage").then((m) => ({ default: m.DashboardPage })));
const MyWorkPage = lazy(() => import("../modules/myWork/MyWorkPage").then((m) => ({ default: m.MyWorkPage })));
const NotificationsPage = lazy(() => import("../modules/notifications/NotificationsPage").then((m) => ({ default: m.NotificationsPage })));
const SectionPage = lazy(() => import("../pages/Section").then((m) => ({ default: m.SectionPage })));
const NotFoundPage = lazy(() => import("../pages/NotFound").then((m) => ({ default: m.NotFoundPage })));
const ProfilePage = lazy(() => import("../pages/Profile").then((m) => ({ default: m.ProfilePage })));
const ChangePasswordPage = lazy(() => import("../pages/ChangePassword").then((m) => ({ default: m.ChangePasswordPage })));
const SetSigningPasswordPage = lazy(() => import("../pages/SetSigningPassword").then((m) => ({ default: m.SetSigningPasswordPage })));
const SnapshotPage = lazy(() => import("../modules/reports/builder/SnapshotPage"));
const SavedReportBuilderRoute = lazy(() => import("../modules/reports/builder/ReportBuilderPage").then(m => ({ default: m.SavedReportBuilderRoute })));
const ReportsPage = lazy(() => import("../pages/Reports").then((m) => ({ default: m.ReportsPage })));
const DiscussionsFeedPage = lazy(() => import("../modules/discussions/DiscussionsFeedPage").then((m) => ({ default: m.DiscussionsFeedPage })));
const DiscussionDetailPage = lazy(() => import("../modules/discussions/DiscussionDetailPage").then((m) => ({ default: m.DiscussionDetailPage })));
const MessagesPage = lazy(() => import("../modules/messages/MessagesPage").then((m) => ({ default: m.MessagesPage })));
// ReceivingTestingWorkspacePage is lazy-loaded inside LabWorkspaceRoute so
// denied lab routes and the no-lab branch of FirstLabWorkspaceRedirect never
// invoke the workspace page loader.
const LabWorkspaceRoute = lazy(() => import("../modules/receivingTesting/LabWorkspaceRoute").then((m) => ({ default: m.LabWorkspaceRoute })));
const FirstLabWorkspaceRedirect = lazy(() => import("../modules/receivingTesting/LabWorkspaceRoute").then((m) => ({ default: m.FirstLabWorkspaceRedirect })));
const ReceivingPage = lazy(() => import("../modules/receiving/ReceivingPage").then((m) => ({ default: m.ReceivingPage })));
const NewSamplesPage = lazy(() => import("../modules/receiving/newSamples/NewSamplesPage").then((m) => ({ default: m.NewSamplesPage })));
const TrackingBoardPage = lazy(() => import("../modules/receiving/TrackingBoardPage").then((m) => ({ default: m.TrackingBoardPage })));
const SampleReportPage = lazy(() => import("../modules/testingWorkspace/SampleReportPage").then((m) => ({ default: m.SampleReportPage })));
const SampleCoaPage = lazy(() => import("../modules/testingWorkspace/SampleCoaPage").then((m) => ({ default: m.SampleCoaPage })));
const MediaReportPage = lazy(() => import("../modules/laboratoryConfiguration/media/MediaReportPage").then((m) => ({ default: m.MediaReportPage })));
const CryovialReportPage = lazy(() => import("../modules/laboratoryConfiguration/cryovials/CryovialReportPage").then((m) => ({ default: m.CryovialReportPage })));
const ItemsPage = lazy(() => import("../modules/laboratoryConfiguration/items/ItemsPage").then((m) => ({ default: m.ItemsPage })));
const ItemRecordPage = lazy(() => import("../modules/laboratoryConfiguration/items/record/ItemRecordPage").then((m) => ({ default: m.ItemRecordPage })));
const TestMasterPage = lazy(() => import("../modules/laboratoryConfiguration/masterDataSimple/TestMasterPage").then((m) => ({ default: m.TestMasterPage })));
const TestMasterRecordPage = lazy(() => import("../modules/laboratoryConfiguration/masterDataSimple/testMaster/TestMasterRecordPage").then((m) => ({ default: m.TestMasterRecordPage })));
const EquationTypesPage = lazy(() => import("../modules/laboratoryConfiguration/masterDataSimple/EquationTypesPage").then((m) => ({ default: m.EquationTypesPage })));
const OrganismsPage = lazy(() => import("../modules/laboratoryConfiguration/masterDataSimple/OrganismsPage").then((m) => ({ default: m.OrganismsPage })));
const MasterDataWorkbookPage = lazy(() => import("../modules/laboratoryConfiguration/masterDataWorkbook/MasterDataWorkbookPage").then((m) => ({ default: m.MasterDataWorkbookPage })));
const SpecificationsPage = lazy(() => import("../modules/laboratoryConfiguration/specifications/SpecificationsPage").then((m) => ({ default: m.SpecificationsPage })));
const MediaPage = lazy(() => import("../modules/laboratoryConfiguration/media/MediaPage").then((m) => ({ default: m.MediaPage })));
const MediaLotRecordPage = lazy(() => import("../modules/laboratoryConfiguration/media/MediaLotRecordPage").then((m) => ({ default: m.MediaLotRecordPage })));
const MasterTestingMaterialsPage = lazy(() => import("../modules/laboratoryConfiguration/masterDataSimple/MasterTestingMaterialsPage").then((m) => ({ default: m.MasterTestingMaterialsPage })));
const MediaEvaluationPage = lazy(() => import("../modules/laboratoryConfiguration/mediaEvaluation/MediaEvaluationPage").then((m) => ({ default: m.MediaEvaluationPage })));
const MediaEvaluationRecordPage = lazy(() => import("../modules/laboratoryConfiguration/mediaEvaluation/MediaEvaluationRecordPage").then((m) => ({ default: m.MediaEvaluationRecordPage })));
const WaterConfigPage = lazy(() => import("../modules/laboratoryConfiguration/water/WaterConfigPage").then((m) => ({ default: m.WaterConfigPage })));
const EMConfigPage = lazy(() => import("../modules/laboratoryConfiguration/environmentalMonitoring/EMConfigPage").then((m) => ({ default: m.EMConfigPage })));
const AfterCleaningConfigPage = lazy(() => import("../modules/laboratoryConfiguration/afterCleaning/AfterCleaningConfigPage").then((m) => ({ default: m.AfterCleaningConfigPage })));
const BiologicalWasteDestructionPage = lazy(() => import("../modules/laboratoryConfiguration/biologicalWaste/BiologicalWasteDestructionPage").then((m) => ({ default: m.BiologicalWasteDestructionPage })));
const CryovialsPage = lazy(() => import("../modules/laboratoryConfiguration/cryovials/CryovialsPage").then((m) => ({ default: m.CryovialsPage })));
const ReceivingConfigurationPage = lazy(() => import("../modules/laboratoryConfiguration/masterDataSimple/ReceivingConfigurationPage").then((m) => ({ default: m.ReceivingConfigurationPage })));
const EquipmentPage = lazy(() => import("../modules/laboratoryConfiguration/masterDataSimple/EquipmentPage").then((m) => ({ default: m.EquipmentPage })));
const EquipmentSettingsRecordPage = lazy(() => import("../modules/laboratoryConfiguration/masterDataSimple/equipment/EquipmentRecordPage").then((m) => ({ default: m.EquipmentRecordPage })));
const ChromatographyColumnsPage = lazy(() => import("../modules/laboratoryConfiguration/masterDataSimple/ChromatographyColumnsPage").then((m) => ({ default: m.ChromatographyColumnsPage })));
const SolutionMasterPage = lazy(() => import("../modules/laboratoryConfiguration/masterDataSimple/SolutionMasterPage").then((m) => ({ default: m.SolutionMasterPage })));
const HplcMethodsPage = lazy(() => import("../modules/laboratoryConfiguration/masterDataSimple/HplcMethodsPage").then((m) => ({ default: m.HplcMethodsPage })));
const LabelFormatsPage = lazy(() => import("../modules/laboratoryConfiguration/labelFormats/LabelFormatsPage").then((m) => ({ default: m.LabelFormatsPage })));
const WorkingHoursPage = lazy(() => import("../modules/laboratoryConfiguration/escalation/WorkingHoursPage").then((m) => ({ default: m.WorkingHoursPage })));
const EscalationRulesPage = lazy(() => import("../modules/laboratoryConfiguration/escalation/EscalationRulesPage").then((m) => ({ default: m.EscalationRulesPage })));
const PreparationListPage = lazy(() => import("../modules/solutionPreparation/PreparationListPage").then((m) => ({ default: m.PreparationListPage })));
const PreparationWizardPage = lazy(() => import("../modules/solutionPreparation/PreparationWizardPage").then((m) => ({ default: m.PreparationWizardPage })));
const PreparationRecordPage = lazy(() => import("../modules/solutionPreparation/PreparationRecordPage").then((m) => ({ default: m.PreparationRecordPage })));
const HplcWorkspacePage = lazy(() => import("../modules/hplcWorkspace/overview/HplcWorkspacePage").then((m) => ({ default: m.HplcWorkspacePage })));
const HplcInstrumentWorkspace = lazy(() => import("../modules/hplcWorkspace/run/HplcInstrumentWorkspace").then((m) => ({ default: m.HplcInstrumentWorkspace })));
const StartHplcRunWizard = lazy(() => import("../modules/hplcWorkspace/run/StartHplcRunWizard").then((m) => ({ default: m.StartHplcRunWizard })));
const HplcSampleEntryPage = lazy(() => import("../modules/hplcWorkspace/entry/HplcSampleEntryPage").then((m) => ({ default: m.HplcSampleEntryPage })));
const IcpWorkspacePage = lazy(() => import("../modules/icpWorkspace/overview/IcpWorkspacePage").then((m) => ({ default: m.IcpWorkspacePage })));
const IcpRunWorkspace = lazy(() => import("../modules/icpWorkspace/run/IcpRunWorkspace").then((m) => ({ default: m.IcpRunWorkspace })));
const IcpSampleEntryPage = lazy(() => import("../modules/icpWorkspace/entry/IcpSampleEntryPage").then((m) => ({ default: m.IcpSampleEntryPage })));
const WorkingStandardsPage = lazy(() => import("../modules/workingStandards/WorkingStandardsPage").then((m) => ({ default: m.WorkingStandardsPage })));
const QualificationEntryPage = lazy(() => import("../modules/hplcWorkspace/entry/QualificationEntryPage").then((m) => ({ default: m.QualificationEntryPage })));
const UsersPage = lazy(() => import("../modules/users/UsersPage").then((m) => ({ default: m.UsersPage })));
const CompanySignInPage = lazy(() => import("../modules/admin/CompanySignInPage").then((m) => ({ default: m.CompanySignInPage })));
const RolesPage = lazy(() => import("../modules/roles/RolesPage").then((m) => ({ default: m.RolesPage })));
const RoleDetailPage = lazy(() => import("../modules/roles/RoleDetailPage").then((m) => ({ default: m.RoleDetailPage })));
const CreateRolePage = lazy(() => import("../modules/roles/CreateRolePage").then((m) => ({ default: m.CreateRolePage })));
const AuditSearchPage = lazy(() => import("../modules/auditSearch/AuditSearchPage").then((m) => ({ default: m.AuditSearchPage })));
const AuditTrailReviewsPage = lazy(() => import("../modules/auditReview/AuditTrailReviewsPage").then((m) => ({ default: m.AuditTrailReviewsPage })));
const SignatureRequestListPage = lazy(() => import("../modules/signatureRequests/SignatureRequestListPage").then((m) => ({ default: m.SignatureRequestListPage })));
const SignatureRequestPage = lazy(() => import("../modules/signatureRequests/SignatureRequestPage").then((m) => ({ default: m.SignatureRequestPage })));
const AuditTrailReviewDetailPage = lazy(() => import("../modules/auditReview/AuditTrailReviewDetailPage").then((m) => ({ default: m.AuditTrailReviewDetailPage })));
const MonitoringPlanPage = lazy(() => import("../modules/monitoringPlan/MonitoringPlanPage").then((m) => ({ default: m.MonitoringPlanPage })));
const DatabaseOverviewPage = lazy(() => import("../modules/admin/DatabaseOverviewPage").then((m) => ({ default: m.DatabaseOverviewPage })));
const ErrorMonitoringPage = lazy(() => import("../modules/errorMonitoring/ErrorMonitoringPage").then((m) => ({ default: m.ErrorMonitoringPage })));
const OosTrackingPage = lazy(() => import("../modules/oosTracking/OosTrackingPage").then((m) => ({ default: m.OosTrackingPage })));
const OosTrendsPage = lazy(() => import("../modules/oosTracking/OosTrendsPage").then((m) => ({ default: m.OosTrendsPage })));
const InvestigationPage = lazy(() => import("../modules/oosTracking/InvestigationPage").then((m) => ({ default: m.InvestigationPage })));
const QualityRegisterPage = lazy(() => import("../modules/quality/QualityRegisterPage").then((m) => ({ default: m.QualityRegisterPage })));
const QualityTrendsPage = lazy(() => import("../modules/quality/QualityTrendsPage").then((m) => ({ default: m.QualityTrendsPage })));
const QualityRecordPage = lazy(() => import("../modules/quality/QualityRecordRoute").then((m) => ({ default: m.QualityRecordPage })));
const QualityConfigPage = lazy(() => import("../modules/quality/QualityConfigPage").then((m) => ({ default: m.QualityConfigPage })));
const StudiesPage = lazy(() => import("../modules/stability/StudiesPage").then(m => ({ default: m.StudiesPage })));
const ProtocolEditorPage = lazy(() => import("../modules/stability/ProtocolEditorPage").then(m => ({ default: m.ProtocolEditorPage })));
const ProtocolPage = lazy(() => import("../modules/stability/ProtocolPage").then(m => ({ default: m.ProtocolPage })));
const StabilityReportPage = lazy(() => import("../modules/stability/ReportPage").then(m => ({ default: m.ReportPage })));
const StabilityConditionsPage = lazy(() => import("../modules/stability/ConditionsPage").then(m => ({ default: m.ConditionsPage })));
const StabilityDashboardPage = lazy(() => import("../modules/stability/StabilityDashboardPage").then(m => ({ default: m.StabilityDashboardPage })));

function StabilityRoute({ children }: { children: React.ReactNode }) {
  return <AppErrorBoundary inline><Suspense fallback={<LoadingSpinner />}>{children}</Suspense></AppErrorBoundary>;
}
const RetainedSamplesPage = lazy(() => import("../modules/retention/RetainedSamplesPage").then((m) => ({ default: m.RetainedSamplesPage })));
const OpenIdentificationsPage = lazy(() => import("../modules/identification/OpenIdentificationsPage").then((m) => ({ default: m.OpenIdentificationsPage })));
const SectionHeadQueuesPage = lazy(() => import("../modules/identification/SectionHeadQueuesPage").then((m) => ({ default: m.SectionHeadQueuesPage })));
const EmAnalyticsPage = lazy(() => import("../modules/emAnalytics/EmAnalyticsPage").then((m) => ({ default: m.EmAnalyticsPage })));
const RetainedSamplePage = lazy(() => import("../modules/retention/RetainedSamplePage").then((m) => ({ default: m.RetainedSamplePage })));
const DisposalRequestPage = lazy(() => import("../modules/retention/DisposalRequestPage").then((m) => ({ default: m.DisposalRequestPage })));
const RetentionLocationsPage = lazy(() => import("../modules/retention/LocationsPage").then((m) => ({ default: m.LocationsPage })));
const RetentionRulesPage = lazy(() => import("../modules/retention/RulesPage").then((m) => ({ default: m.RulesPage })));
const RetentionDisposalPage = lazy(() => import("../modules/retention/DisposalPage").then((m) => ({ default: m.DisposalPage })));

function RetentionRoute({ children }: { children: React.ReactNode }) {
  return <AppErrorBoundary inline><Suspense fallback={<LoadingSpinner />}>{children}</Suspense></AppErrorBoundary>;
}

export function retentionRoutes() {
  return (
    <>
      <Route element={<PermissionRoute code={PERMISSIONS.RETENTION_VIEW} />}>
        <Route path="/retention" element={<Navigate to="/retention/samples" replace />} />
        <Route path="/retention/samples" element={<RetentionRoute><RetainedSamplesPage /></RetentionRoute>} />
        <Route path="/retention/samples/:id" element={<RetentionRoute><RetainedSamplePage /></RetentionRoute>} />
        <Route path="/retention/locations" element={<RetentionRoute><RetentionLocationsPage /></RetentionRoute>} />
        <Route path="/retention/disposal" element={<RetentionRoute><RetentionDisposalPage /></RetentionRoute>} />
        <Route path="/retention/disposal/:requestId" element={<RetentionRoute><DisposalRequestPage /></RetentionRoute>} />
      </Route>
      <Route element={<PermissionRoute code={PERMISSIONS.RETENTION_MANAGE} />}>
        <Route path="/retention/rules" element={<RetentionRoute><RetentionRulesPage /></RetentionRoute>} />
      </Route>
    </>
  );
}
const OosTemplatesPage = lazy(() => import("../modules/oosTracking/OosTemplatesPage").then((m) => ({ default: m.OosTemplatesPage })));
const MaterialsPage = lazy(() => import("../modules/inventory/materials/MaterialsPage").then((m) => ({ default: m.MaterialsPage })));
const MaterialRecordPage = lazy(() => import("../modules/inventory/materials/MaterialRecordPage").then((m) => ({ default: m.MaterialRecordPage })));
const EquipmentInventoryPage = lazy(() => import("../modules/inventory/equipment/EquipmentInventoryPage").then((m) => ({ default: m.EquipmentInventoryPage })));
const EquipmentRecordPage = lazy(() => import("../modules/inventory/equipment/EquipmentRecordPage").then((m) => ({ default: m.EquipmentRecordPage })));
const DocumentControlDashboardPage = lazy(() => import("../modules/documentControl/pages/DocumentControlDashboardPage").then((m) => ({ default: m.DocumentControlDashboardPage })));
const DocumentLibraryPage = lazy(() => import("../modules/documentControl/pages/DocumentLibraryPage").then((m) => ({ default: m.DocumentLibraryPage })));
const MyReadingListPage = lazy(() => import("../modules/documentControl/pages/MyReadingListPage").then((m) => ({ default: m.MyReadingListPage })));
const TrainingMatrixPage = lazy(() => import("../modules/documentControl/pages/TrainingMatrixPage").then((m) => ({ default: m.TrainingMatrixPage })));
const ComplianceDashboardPage = lazy(() => import("../modules/documentControl/pages/ComplianceDashboardPage").then((m) => ({ default: m.ComplianceDashboardPage })));
const DocumentDetailPage = lazy(() => import("../modules/documentControl/pages/DocumentDetailPage").then((m) => ({ default: m.DocumentDetailPage })));
const DocumentConfigurationPage = lazy(() => import("../modules/documentControl/pages/DocumentConfigurationPage").then((m) => ({ default: m.DocumentConfigurationPage })));
const QualificationMatrixPage = lazy(() => import("../modules/competency/QualificationMatrixPage").then((m) => ({ default: m.QualificationMatrixPage })));
const MyQualificationsPage = lazy(() => import("../modules/competency/MyQualificationsPage").then((m) => ({ default: m.MyQualificationsPage })));
const AccessReviewPage = lazy(() => import("../modules/admin/AccessReviewPage").then((m) => ({ default: m.AccessReviewPage })));
const SettingsPage = lazy(() => import("../modules/admin/SettingsPage").then((m) => ({ default: m.SettingsPage })));
const ServiceAccountsPage = lazy(() => import("../modules/publicApi/ServiceAccountsPage").then(m => ({ default: m.ServiceAccountsPage })));
const WebhooksPage = lazy(() => import("../modules/publicApi/WebhooksPage").then(m => ({ default: m.WebhooksPage })));
const AccessLogPage = lazy(() => import("../modules/publicApi/AccessLogPage").then(m => ({ default: m.AccessLogPage })));
const CustomersPage = lazy(() => import("../modules/customers/CustomersPage").then(m => ({ default: m.CustomersPage })));
const ErpMessagesPage = lazy(() => import("../modules/erp/ErpMessagesPage").then(m => ({ default: m.ErpMessagesPage })));
const ErpMappingPage = lazy(() => import("../modules/erp/ErpMappingPage").then(m => ({ default: m.ErpMappingPage })));
const IntegrationsPage = lazy(() => import("../modules/admin/IntegrationsPage").then((m) => ({ default: m.IntegrationsPage })));
const OrganizationPage = lazy(() => import("../modules/admin/OrganizationPage").then((m) => ({ default: m.OrganizationPage })));
const ReassignmentsPage = lazy(() => import("../modules/documentControl/pages/ReassignmentsPage").then((m) => ({ default: m.ReassignmentsPage })));
const JobsPage = lazy(() => import("../modules/admin/JobsPage").then((m) => ({ default: m.JobsPage })));
const DocumentAuditPage = lazy(() => import("../modules/documentControl/pages/DocumentAuditPage").then((m) => ({ default: m.DocumentAuditPage })));

const HelpPage = lazy(() => import("../modules/help/HelpPage").then((m) => ({ default: m.HelpPage })));

function LegacyRedirect({ to }: { to: string }) {
  const location = useLocation();
  return <Navigate to={`${to}${location.search}`} replace />;
}

export function LegacyFpInstrumentsRedirect() {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  if (!params.has("lab")) params.set("lab", "FP");
  return <Navigate to={`/laboratory-configuration/equipment?${params.toString()}`} replace />;
}

export function LegacyTestMasterRedirect({ area }: { area: "fp" | "rmpm" }) {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const testId = params.get("test");
  params.set("lab", "FP");
  params.set("area", area);
  if (testId && /^\d+$/.test(testId)) {
    params.delete("test");
    const from = `/laboratory-configuration/test-master?${params.toString()}`;
    return <Navigate to={`/laboratory-configuration/test-master/${testId}`} state={{ from }} replace />;
  }
  return <Navigate to={`/laboratory-configuration/test-master?${params.toString()}`} replace />;
}

export function AppRoutes() {
  return (
    <Suspense fallback={<LoadingSpinner />}>
      <Routes>
        <Route element={<PublicRoutes />}>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/sso-complete" element={<SsoCompletePage />} />
          <Route path="/admin-recovery" element={<AdminPasswordRecovery />} />
        </Route>

        {/* Reachable both before full sign-in (forced enrolment via router state) and when signed in. */}
        <Route path="/mfa-enrol" element={<MfaEnrolmentPage />} />

        <Route element={<AuthenticatedRoutes />}>
          {/* Printable records are English and left-to-right for every user, whatever their interface language. */}
          <Route path="/samples/:id/report" element={<EnglishOnly><SampleReportPage /></EnglishOnly>} />
          <Route path="/samples/:id/coa" element={<EnglishOnly><SampleCoaPage /></EnglishOnly>} />
          <Route path="/media/:id/report" element={<EnglishOnly><MediaReportPage /></EnglishOnly>} />
          <Route path="/cryovials/:id/report" element={<EnglishOnly><CryovialReportPage /></EnglishOnly>} />

          <Route element={<MainLayout />}>
            <Route path="/" element={<Navigate to="/my-work" replace />} />
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route
              path="/my-work"
              element={
                <AppErrorBoundary inline>
                  <Suspense fallback={<LoadingSpinner />}>
                    <MyWorkPage />
                  </Suspense>
                </AppErrorBoundary>
              }
            />
            <Route
              path="/signature-requests"
              element={
                <AppErrorBoundary inline>
                  <Suspense fallback={<LoadingSpinner />}>
                    <SignatureRequestListPage />
                  </Suspense>
                </AppErrorBoundary>
              }
            />
            <Route
              path="/signature-requests/:id"
              element={
                <AppErrorBoundary inline>
                  <Suspense fallback={<LoadingSpinner />}>
                    <SignatureRequestPage />
                  </Suspense>
                </AppErrorBoundary>
              }
            />
            <Route
              path="/notifications"
              element={
                <AppErrorBoundary inline>
                  <Suspense fallback={<LoadingSpinner />}>
                    <NotificationsPage />
                  </Suspense>
                </AppErrorBoundary>
              }
            />
            <Route path="/help" element={<HelpPage />} />
            <Route path="/help/:chapterId" element={<HelpPage />} />
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="/change-password" element={<ChangePasswordPage />} />
            <Route path="/set-signing-password" element={<SetSigningPasswordPage />} />
            <Route path="/discussions" element={<DiscussionsFeedPage />} />
            <Route path="/discussions/:id" element={<DiscussionDetailPage />} />
            <Route path="/messages" element={<MessagesPage />} />
            <Route path="/reports" element={<ReportsPage />} />
            <Route path="/reports/snapshots/:id" element={<SnapshotPage />} />
            <Route element={<PermissionRoute code={PERMISSIONS.REPORTS_BUILD} />}>
              <Route path="/reports/saved/:id" element={<SavedReportBuilderRoute />} />
            </Route>
            <Route path="/sections/:slug" element={<SectionPage />} />
            <Route path="/groups/:slug" element={<SectionPage />} />

            {/* Lab Workspaces (Task 13a): each laboratory gets its own scoped
                Receiving & Testing Workspace instance. /receiving-testing has
                no lab of its own any more - it redirects to the first lab
                workspace the caller belongs to (Microbiology first). */}
            {/* Keyed on lab code so switching between the two workspaces
                forces a full remount (LabWorkspaceRoute -> ReceivingTesting-
                WorkspacePage) instead of React reusing the same component
                instance in place - otherwise the previous lab's records,
                selection and filters stay on screen under the new lab's
                title until some unrelated state change happens to refetch
                them (review finding, design.md §3.2 lab isolation). */}
            <Route path="/microbiology/workspace" element={<LabWorkspaceRoute key="MICRO" code="MICRO" />} />
            <Route path="/physicochemical/workspace" element={<LabWorkspaceRoute key="FP-fp" code="FP" area="fp" />} />
            <Route path="/physicochemical/rm-pm-workspace" element={<LabWorkspaceRoute key="FP-rmpm" code="FP" area="rmpm" />} />
            <Route path="/receiving-testing" element={<FirstLabWorkspaceRedirect />} />

            {/* Receiving area: the main receiving desk and the cross-lab
                tracking board (design.md §3.1, §3.4) - gated on the
                Samples.Receive or Samples.ReceiveOwnLab / Samples.TrackAll privileges, not role or
                lab membership. /receiving used to redirect into the
                workspace; it now owns the Receiving page itself. */}
            {/* New samples: the receive endpoint requires the own-lab permission. */}
            <Route element={<PermissionRoute code={PERMISSIONS.SAMPLES_RECEIVE_OWN_LAB} />}>
              <Route path="/receiving/new" element={<NewSamplesPage />} />
            </Route>
            <Route element={<PermissionRoute code={[PERMISSIONS.SAMPLES_RECEIVE, PERMISSIONS.SAMPLES_RECEIVE_OWN_LAB]} />}>
              <Route path="/receiving" element={<ReceivingPage />} />
              {/* The retired pilot register: old links land on the register. */}
              <Route path="/receiving/pilot" element={<Navigate to="/receiving" replace />} />
            </Route>
            <Route element={<PermissionRoute code={PERMISSIONS.SAMPLES_TRACK_ALL} />}>
              <Route path="/receiving/tracking" element={<TrackingBoardPage />} />
            </Route>

            {/* Backward-Compatible Query-Preserving Legacy Redirects */}
            {/* Chains through FirstLabWorkspaceRedirect above rather than
                pointing at a lab workspace directly - one place decides
                "first lab the user belongs to". */}
            <Route path="/testing-workspace" element={<LegacyRedirect to="/receiving-testing" />} />
            {/* Every page below is guarded by the permission its main
                endpoints check, matching the sidebar (menuConfig.ts), so a
                role granted or denied a code on the Roles screen gets or
                loses the page with it. The server enforces each endpoint
                on its own. */}
            <Route element={<PermissionRoute code={PERMISSIONS.MEDIA_PREPARE} />}>
              <Route path="/laboratory-configuration/media" element={<MediaPage />} />
              <Route path="/laboratory-configuration/media/:id" element={<MediaLotRecordPage />} />
            </Route>
            <Route element={<PermissionRoute code={PERMISSIONS.TEST_WORKFLOW_EXECUTE} />}>
              <Route path="/laboratory-configuration/media-evaluation" element={<MediaEvaluationPage />} />
              <Route path="/laboratory-configuration/media-evaluation/:id" element={<MediaEvaluationRecordPage />} />
            </Route>
            <Route element={<PermissionRoute code={PERMISSIONS.CRYOVIALS_MANAGE} />}>
              <Route path="/laboratory-configuration/cryovials" element={<CryovialsPage />} />
              <Route path="/laboratory-configuration/biological-waste" element={<BiologicalWasteDestructionPage />} />
            </Route>
            <Route element={<PermissionRoute code={PERMISSIONS.SOLUTIONS_PREPARE} />}>
              <Route path="/preparation" element={<PreparationListPage />} />
              <Route path="/preparation/new" element={<PreparationWizardPage />} />
              <Route path="/preparation/:id/edit" element={<PreparationWizardPage />} />
              <Route path="/preparation/:id" element={<PreparationRecordPage />} />
            </Route>

            {/* HPLC Workspace (spec §5, Task S7a) */}
            <Route path="/hplc-workspace" element={<HplcWorkspacePage />} />
            <Route path="/hplc-workspace/:instrumentId" element={<HplcInstrumentWorkspace />} />
            <Route path="/hplc-workspace/:instrumentId/new-run" element={<StartHplcRunWizard />} />
            <Route path="/hplc-workspace/:instrumentId/run/:runId" element={<HplcInstrumentWorkspace />} />
            <Route path="/hplc-workspace/:instrumentId/run/:runId/sst" element={<HplcInstrumentWorkspace />} />
            <Route path="/hplc-workspace/:instrumentId/run/:runId/samples" element={<HplcInstrumentWorkspace />} />
            <Route path="/hplc-workspace/:instrumentId/run/:runId/evidence" element={<HplcInstrumentWorkspace />} />
            <Route path="/hplc-workspace/:instrumentId/run/:runId/history" element={<HplcInstrumentWorkspace />} />
            <Route path="/hplc-workspace/:instrumentId/run/:runId/sample/:runSampleId" element={<HplcSampleEntryPage />} />
            <Route path="/hplc-workspace/:instrumentId/run/:runId/qualification/:runSampleId" element={<QualificationEntryPage />} />
            <Route path="/hplc-workspace/:instrumentId/history" element={<HplcInstrumentWorkspace />} />

            {/* GC Workspace (slice G2b) */}
            <Route path="/gc-workspace" element={<HplcWorkspacePage />} />
            <Route path="/gc-workspace/:instrumentId" element={<HplcInstrumentWorkspace />} />
            <Route path="/gc-workspace/:instrumentId/new-run" element={<StartHplcRunWizard />} />
            <Route path="/gc-workspace/:instrumentId/run/:runId" element={<HplcInstrumentWorkspace />} />
            <Route path="/gc-workspace/:instrumentId/run/:runId/sst" element={<HplcInstrumentWorkspace />} />
            <Route path="/gc-workspace/:instrumentId/run/:runId/samples" element={<HplcInstrumentWorkspace />} />
            <Route path="/gc-workspace/:instrumentId/run/:runId/evidence" element={<HplcInstrumentWorkspace />} />
            <Route path="/gc-workspace/:instrumentId/run/:runId/history" element={<HplcInstrumentWorkspace />} />
            <Route path="/gc-workspace/:instrumentId/run/:runId/sample/:runSampleId" element={<HplcSampleEntryPage />} />
            <Route path="/gc-workspace/:instrumentId/run/:runId/qualification/:runSampleId" element={<QualificationEntryPage />} />
            <Route path="/gc-workspace/:instrumentId/history" element={<HplcInstrumentWorkspace />} />

            {/* ICP Workspace */}
            <Route path="/icp-workspace" element={<IcpWorkspacePage />} />
            <Route path="/icp-workspace/:instrumentId" element={<IcpRunWorkspace />} />
            <Route path="/icp-workspace/:instrumentId/run/:runId" element={<IcpRunWorkspace />} />
            <Route path="/icp-workspace/:instrumentId/run/:runId/calibration" element={<IcpRunWorkspace />} />
            <Route path="/icp-workspace/:instrumentId/run/:runId/samples" element={<IcpRunWorkspace />} />
            <Route path="/icp-workspace/:instrumentId/run/:runId/evidence" element={<IcpRunWorkspace />} />
            <Route path="/icp-workspace/:instrumentId/run/:runId/history" element={<IcpRunWorkspace />} />
            <Route path="/icp-workspace/:instrumentId/run/:runId/sample/:runSampleId" element={<IcpSampleEntryPage />} />
            <Route path="/icp-workspace/:instrumentId/history" element={<IcpRunWorkspace />} />

            <Route path="/working-standards" element={<WorkingStandardsPage />} />

            <Route element={<PermissionRoute code={PERMISSIONS.API_MANAGE} />}>
              <Route path="public-api/accounts" element={<AppErrorBoundary inline><Suspense fallback={<LoadingSpinner />}><ServiceAccountsPage /></Suspense></AppErrorBoundary>} />
              <Route path="public-api/webhooks" element={<AppErrorBoundary inline><Suspense fallback={<LoadingSpinner />}><WebhooksPage /></Suspense></AppErrorBoundary>} />
            </Route>
            <Route element={<PermissionRoute code={PERMISSIONS.API_VIEW_ACCESS_LOG} />}>
              <Route path="public-api/access-log" element={<AppErrorBoundary inline><Suspense fallback={<LoadingSpinner />}><AccessLogPage /></Suspense></AppErrorBoundary>} />
            </Route>
            <Route element={<PermissionRoute code={PERMISSIONS.CUSTOMERS_MANAGE} />}>
              <Route path="customers" element={<AppErrorBoundary inline><Suspense fallback={<LoadingSpinner />}><CustomersPage /></Suspense></AppErrorBoundary>} />
            </Route>
            <Route element={<PermissionRoute code={PERMISSIONS.ERP_MONITOR} />}>
              <Route path="erp/messages" element={<AppErrorBoundary inline><Suspense fallback={<LoadingSpinner />}><ErpMessagesPage /></Suspense></AppErrorBoundary>} />
            </Route>
            <Route element={<PermissionRoute code={PERMISSIONS.ERP_CONFIGURE} />}>
              <Route path="erp/mappings" element={<AppErrorBoundary inline><Suspense fallback={<LoadingSpinner />}><ErpMappingPage /></Suspense></AppErrorBoundary>} />
            </Route>
            <Route element={<PermissionRoute code={PERMISSIONS.OOS_VIEW} />}>
              <Route path="/oos-tracking" element={<OosTrackingPage />} />
              <Route path="/oos-tracking/trends" element={<OosTrendsPage />} />
              <Route path="/oos-tracking/:id" element={<InvestigationPage />} />
            </Route>
            <Route element={<PermissionRoute code={PERMISSIONS.STABILITY_VIEW} />}>
              <Route path="/stability" element={<Navigate to="/stability/studies" replace />} />
              <Route path="/stability/studies" element={<StabilityRoute><StudiesPage /></StabilityRoute>} />
              <Route path="/stability/studies/:id" element={<StabilityRoute><ProtocolPage /></StabilityRoute>} />
              <Route path="/stability/studies/:id/report" element={<StabilityRoute><StabilityReportPage /></StabilityRoute>} />
              <Route path="/stability/conditions" element={<StabilityRoute><StabilityConditionsPage /></StabilityRoute>} />
              <Route element={<PermissionRoute code={PERMISSIONS.STABILITY_MANAGE} />}>
                <Route path="/stability/studies/new" element={<StabilityRoute><ProtocolEditorPage /></StabilityRoute>} />
                <Route path="/stability/studies/:id/edit" element={<StabilityRoute><ProtocolEditorPage /></StabilityRoute>} />
              </Route>
              <Route element={<PermissionRoute code={PERMISSIONS.STABILITY_APPROVE} />}>
                <Route path="/stability/dashboard" element={<StabilityRoute><StabilityDashboardPage /></StabilityRoute>} />
              </Route>
            </Route>
            {retentionRoutes()}
            <Route element={<PermissionRoute code={[PERMISSIONS.IDENTIFICATION_CONFIGURE, PERMISSIONS.IDENTIFICATION_CONFIRM]} />}>
              <Route path="/identification/queues" element={
                <AppErrorBoundary inline><Suspense fallback={<LoadingSpinner />}><SectionHeadQueuesPage /></Suspense></AppErrorBoundary>
              } />
            </Route>
            <Route element={<PermissionRoute code={PERMISSIONS.TEST_WORKFLOW_EXECUTE} />}>
              <Route path="/identification/open" element={
                <AppErrorBoundary inline><Suspense fallback={<LoadingSpinner />}><OpenIdentificationsPage /></Suspense></AppErrorBoundary>
              } />
            </Route>
            <Route element={<PermissionRoute code={PERMISSIONS.EM_ANALYTICS_VIEW} />}>
              <Route path="/em-analytics" element={
                <AppErrorBoundary inline><Suspense fallback={<LoadingSpinner />}><EmAnalyticsPage /></Suspense></AppErrorBoundary>
              } />
            </Route>
            <Route element={<PermissionRoute code={PERMISSIONS.QUALITY_VIEW} />}>
              <Route path="/quality" element={<QualityRegisterPage />} />
              <Route path="/quality/trends" element={<QualityTrendsPage />} />
              <Route path="/quality/:id" element={<QualityRecordPage />} />
            </Route>
            <Route element={<PermissionRoute code={[PERMISSIONS.QUALITY_APPROVE, PERMISSIONS.QUALITY_INVESTIGATE]} />}>
              <Route path="/quality/config" element={<QualityConfigPage />} />
            </Route>
            <Route element={<PermissionRoute code={PERMISSIONS.AUDIT_VIEW} />}>
              <Route path="/audit-trail-reviews" element={<AuditTrailReviewsPage />} />
              <Route path="/audit-trail-reviews/:id" element={<AuditTrailReviewDetailPage />} />
            </Route>
            <Route element={<PermissionRoute code={[PERMISSIONS.ITEMS_MANAGE, PERMISSIONS.NOT_APPLICABLE_TESTS_FINAL_APPROVE]} />}>
              <Route path="/laboratory-configuration/items" element={<ItemsPage />} />
              <Route path="/laboratory-configuration/items/:id" element={<ItemRecordPage />} />
            </Route>
            <Route element={<PermissionRoute code={PERMISSIONS.MASTER_DATA_MANAGE} />}>
              <Route path="/laboratory-configuration/test-master" element={<TestMasterPage />} />
              <Route path="/laboratory-configuration/test-master/:id" element={<TestMasterRecordPage />} />
              <Route path="/laboratory-configuration/fp-test-master" element={<LegacyTestMasterRedirect area="fp" />} />
              <Route path="/laboratory-configuration/rm-pm-test-master" element={<LegacyTestMasterRedirect area="rmpm" />} />
              <Route path="/laboratory-configuration/equation-types" element={<EquationTypesPage />} />
              <Route path="/laboratory-configuration/organisms" element={<OrganismsPage />} />
              <Route path="/laboratory-configuration/master-data-workbook" element={<MasterDataWorkbookPage />} />
              <Route path="/laboratory-configuration/specifications" element={<SpecificationsPage />} />
              <Route path="/laboratory-configuration/master-testing-materials" element={<MasterTestingMaterialsPage />} />
              {/* Old pages: now tabs of Master Testing Materials. */}
              <Route path="/laboratory-configuration/media-configurations" element={<Navigate to="/laboratory-configuration/master-testing-materials?tab=media" replace />} />
              <Route path="/laboratory-configuration/water" element={<WaterConfigPage />} />
              <Route path="/laboratory-configuration/environmental-monitoring" element={<EMConfigPage />} />
              <Route path="/laboratory-configuration/after-cleaning" element={<AfterCleaningConfigPage />} />
              <Route path="/laboratory-configuration/receiving-configuration" element={<ReceivingConfigurationPage />} />
              <Route path="/laboratory-configuration/cause-of-testing" element={<LegacyRedirect to="/laboratory-configuration/receiving-configuration" />} />
              <Route path="/laboratory-configuration/equipment" element={<EquipmentPage />} />
              <Route path="/laboratory-configuration/equipment/:id" element={<EquipmentSettingsRecordPage />} />
              <Route path="/laboratory-configuration/fp-instruments" element={<LegacyFpInstrumentsRedirect />} />
              <Route path="/laboratory-configuration/material-master" element={<Navigate to="/laboratory-configuration/master-testing-materials?tab=reagents" replace />} />
              <Route path="/laboratory-configuration/solution-master" element={<SolutionMasterPage />} />
              <Route path="/laboratory-configuration/hplc-methods" element={<HplcMethodsPage />} />
            </Route>
            <Route element={<PermissionRoute code={PERMISSIONS.LABELS_CONFIGURE} />}>
              <Route path="/laboratory-configuration/label-formats" element={<LabelFormatsPage />} />
            </Route>
            <Route element={<PermissionRoute code={PERMISSIONS.NOTIFICATIONS_CONFIGURE} />}>
              <Route path="/laboratory-configuration/working-hours" element={<WorkingHoursPage />} />
              <Route path="/laboratory-configuration/escalation-rules" element={<EscalationRulesPage />} />
            </Route>
            <Route element={<PermissionRoute code={PERMISSIONS.OOS_MANAGE} />}>
              <Route path="/laboratory-configuration/oos-templates" element={<OosTemplatesPage />} />
            </Route>

            {/* Document Control Module (Release 1a) */}
            <Route path="/document-control" element={<DocumentControlDashboardPage />} />
            <Route path="/document-control/my-reading-list" element={<MyReadingListPage />} />
            <Route path="/document-control/training-matrix" element={<TrainingMatrixPage />} />
            <Route path="/document-control/compliance-dashboard" element={<ComplianceDashboardPage />} />
            <Route path="/document-control/library" element={<DocumentLibraryPage />} />
            <Route path="/document-control/documents/:id" element={<DocumentDetailPage />} />
            <Route element={<DocumentAuditRoute />}>
              <Route path="/document-control/audit" element={<DocumentAuditPage />} />
            </Route>

            <Route element={<PermissionRoute code={PERMISSIONS.MATERIALS_MANAGE} />}>
              <Route path="/inventory/materials" element={<MaterialsPage />} />
              <Route path="/inventory/materials/:materialId" element={<MaterialRecordPage />} />
            </Route>
            <Route element={<PermissionRoute code={PERMISSIONS.EQUIPMENT_MANAGE} />}>
              <Route path="/laboratory-configuration/columns" element={<ChromatographyColumnsPage />} />
              <Route path="/inventory/equipment" element={<EquipmentInventoryPage />} />
              <Route path="/inventory/equipment/:equipmentId" element={<EquipmentRecordPage />} />
            </Route>
            {/* Old bookmarks: the approved lists now live as tabs on their host pages. */}
            <Route path="/inventory/approved-media" element={<Navigate to="/laboratory-configuration/media?tab=approved" replace />} />
            <Route path="/inventory/approved-cryovials" element={<Navigate to="/laboratory-configuration/cryovials?tab=approved" replace />} />

            <Route element={<PermissionRoute code={PERMISSIONS.MONITORING_PLAN_VIEW} />}>
              <Route path="/monitoring-plan" element={<MonitoringPlanPage />} />
            </Route>

            <Route element={<PermissionRoute code={PERMISSIONS.DOCUMENTS_CONFIG_MANAGE} />}>
              <Route path="/document-control/configuration" element={<DocumentConfigurationPage />} />
            </Route>
            <Route element={<PermissionRoute code={PERMISSIONS.COMPETENCY_VIEW} />}>
              <Route path="/competency/matrix" element={<QualificationMatrixPage />} />
              <Route path="/competency/my" element={<MyQualificationsPage />} />
            </Route>
            {/* Hand over a deactivated user's document responsibilities: ConfigManage anywhere, Reassign within one's departments (the server decides per item). */}
            <Route element={<PermissionRoute code={[PERMISSIONS.DOCUMENTS_CONFIG_MANAGE, PERMISSIONS.DOCUMENTS_REASSIGN]} />}>
              <Route path="/document-control/reassignments" element={<ReassignmentsPage />} />
            </Route>
            {/* Administration: one shell, a tab per page, each tab behind
                its own permission. The panel controls the system, never
                GxP data. */}
            <Route path="/admin" element={<AdminLayout />}>
              <Route index element={<AdminIndexRedirect />} />
              <Route element={<PermissionRoute code={PERMISSIONS.USERS_MANAGE} />}>
                <Route path="users" element={<UsersPage />} />
                <Route path="company-sign-in" element={<CompanySignInPage />} />
              </Route>
              <Route element={<PermissionRoute code={PERMISSIONS.SYSTEM_CONFIGURE_SETTINGS} />}>
                <Route path="settings" element={<SettingsPage />} />
                <Route path="integrations" element={<IntegrationsPage />} />
              </Route>
              <Route element={<PermissionRoute code={PERMISSIONS.ACCESS_REVIEW} />}>
                <Route path="access-review" element={<AccessReviewPage />} />
              </Route>
              <Route element={<PermissionRoute code={PERMISSIONS.DOCUMENTS_CONFIG_MANAGE} />}>
                <Route path="organization" element={<OrganizationPage />} />
              </Route>
              <Route element={<PermissionRoute code={PERMISSIONS.SYSTEM_MANAGE_JOBS} />}>
                <Route path="jobs" element={<JobsPage />} />
              </Route>
              <Route element={<PermissionRoute code={PERMISSIONS.ROLES_MANAGE} />}>
                <Route path="roles" element={<RolesPage />} />
                <Route path="roles/new" element={<CreateRolePage />} />
                <Route path="roles/:id" element={<RoleDetailPage />} />
              </Route>
              <Route element={<PermissionRoute code={PERMISSIONS.AUDIT_VIEW} />}>
                <Route path="audit" element={<AuditSearchPage />} />
              </Route>
              <Route element={<PermissionRoute code={PERMISSIONS.SYSTEM_VIEW_ERROR_LOG} />}>
                <Route path="error-log" element={<ErrorMonitoringPage />} />
                <Route path="overview" element={<DatabaseOverviewPage />} />
              </Route>
            </Route>

            {/* Old paths from before the pages moved under /admin. */}
            {LEGACY_ADMIN_REDIRECTS.map((r) => (
              <Route key={r.from} path={r.from} element={<LegacyPathRedirect to={r.to} />} />
            ))}

            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Route>
      </Routes>
    </Suspense>
  );
}
