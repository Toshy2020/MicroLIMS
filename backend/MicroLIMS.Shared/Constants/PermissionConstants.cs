namespace MicroLIMS.Shared.Constants;

// The permission codes from rbac-permission-catalog.md, reproducing
// today's 112 [Authorize(Roles=...)] occurrences exactly. Referenced by
// DbSeeder (seed rows), PermissionPolicyProvider (which policy names
// resolve dynamically), and eventually by controllers migrating off
// role-string attributes.
public static class PermissionConstants
{
    public const string UsersManage = "Users.Manage";
    public const string RolesManage = "Roles.Manage";
    public const string AuditView = "Audit.View";
    public const string ReportingAdmin = "Reporting.Admin";
    public const string ReportsBuild = "Reports.Build";
    public const string ReportsShare = "Reports.Share";
    public const string SamplesReview = "Samples.Review";
    public const string SamplesApprove = "Samples.Approve";
    public const string SamplesReceive = "Samples.Receive";
    public const string SamplesTrackAll = "Samples.TrackAll";
    public const string SignaturesManage = "Signatures.Manage";
    public const string IdentificationConfigure = "Identification.Configure";
    public const string IdentificationConfirm = "Identification.Confirm";
    public const string TestWorkflowExecute = "TestWorkflow.Execute";
    public const string TestWorkflowBiochemicalDecision = "TestWorkflow.BiochemicalDecision";
    public const string CryovialsManage = "Cryovials.Manage";
    public const string CryovialsApprove = "Cryovials.Approve";
    public const string MaterialsManage = "Materials.Manage";
    public const string MaterialsDocumentControl = "Materials.DocumentControl";
    public const string EquipmentManage = "Equipment.Manage";
    public const string EquipmentDocumentControl = "Equipment.DocumentControl";
    public const string ItemsManage = "Items.Manage";
    public const string ItemsDocumentUpload = "Items.DocumentUpload";
    public const string MasterDataManage = "MasterData.Manage";
    public const string DiscussionsView = "Discussions.View";
    public const string DiscussionsCreate = "Discussions.Create";
    public const string DiscussionsEditAny = "Discussions.EditAny";
    public const string MessagesUse = "Messages.Use";

    // Error Log & Monitoring admin page. Permission-gated from day
    // one - there is no legacy [Authorize(Roles=...)] equivalent.
    public const string SystemViewErrorLog = "System.ViewErrorLog";

    // Security Audit Trail (SecurityAuditEvent). Separate from AuditView,
    // which governs the GxP audit trail - the two are different domains
    // and are deliberately not granted together.
    public const string SystemViewSecurityAudit = "System.ViewSecurityAudit";

    // Change system operating settings (security thresholds, retention, worker limits) in the admin Settings registry. Never GxP data.
    public const string SystemConfigureSettings = "System.ConfigureSettings";

    // Document Control module. URS v1.1 §5 splits authority in two: "Global role
    // permissions determine which categories of function a user may access" and
    // "per-document assignments determine on which documents a user may exercise
    // review or approval authority", with both required. These codes are that
    // first half - category access only.
    //
    // Deliberately NOT permissions, and left as fixed rules in
    // DocumentAuthorizationService:
    //   * Voiding a Document Master. FS-1a-111 reserves it for the Document
    //     Controller "not even SystemAdministrator", so a Documents.Void code
    //     could hand admins exactly the capability the specification denies them.
    //   * The segregation-of-duties invariants (author != reviewer != approver).
    //     BR-013 states the restriction "cannot be overridden administratively",
    //     so it must not be expressible as a grant.
    //   * Overriding a revision number. FRS-1B §3.2:184 reserves it for the
    //     Document Controller and the FRS-1A matrix records System Administrator
    //     as No. Unlike Review or Approve it is sufficient on its own - there is
    //     no second per-document gate behind it - so as a permission inside All
    //     it would hand admins the capability outright.
    //
    // The codes below are all necessary-but-not-sufficient or legitimately the
    // administrator's: Review, Approve and PeriodicReview still require the
    // per-document assignment and pass the SoD checks, per the URS's
    // both-conditions rule.
    public const string DocumentsRegister = "Documents.Register";
    public const string DocumentsDraftEdit = "Documents.DraftEdit";
    public const string DocumentsRevisionCreate = "Documents.RevisionCreate";
    public const string DocumentsReview = "Documents.Review";
    public const string DocumentsApprove = "Documents.Approve";
    public const string DocumentsPeriodicReview = "Documents.PeriodicReview";
    public const string DocumentsTrainingAssign = "Documents.TrainingAssign";
    public const string DocumentsTrainingViewMatrix = "Documents.TrainingViewMatrix";
    public const string DocumentsConfigManage = "Documents.ConfigManage";

    // Hand a deactivated user's document responsibilities (custodianship, assignments, open review,
    // approval and periodic-review tasks) to another active member of the same department. Held by the
    // Section Head; it only applies within a department the holder is a member of, unless the holder
    // also has Documents.ConfigManage. Not a signing or SoD code: the new holder still meets every
    // permission and segregation rule of the role being handed over.
    public const string DocumentsReassign = "Documents.Reassign";

    // Gates that were [Authorize(Roles=...)] only, with no catalogue code
    // of their own. Each is granted by default to exactly the roles the
    // attribute named, so moving to them changed nobody's access.
    public const string DashboardsLabOverview = "Dashboards.LabOverview";
    public const string DashboardsReview = "Dashboards.Review";
    public const string KpiView = "Kpi.View";

    // KPI remodel S2: see other analysts' figures. Without it the server returns a viewer's own analyst figures only (D8).
    public const string KpiViewTeam = "Kpi.ViewTeam";

    // KPI remodel S1 - create and sign workflow profile versions (work units, analyst-stage targets).
    public const string KpiConfigureProfiles = "Kpi.ConfigureProfiles";
    public const string MediaPrepare = "Media.Prepare";
    public const string MediaRelease = "Media.Release";

    // Master Testing Materials: create and change Other Materials categories (reason + electronic signature).
    public const string MaterialCategoriesManage = "MaterialCategories.Manage";
    // Release a received stock lot whose category requires approval before use.
    public const string MaterialsRelease = "Materials.Release";
    public const string CompetencyView = "Competency.View";
    public const string CompetencyManage = "Competency.Manage";
    public const string CompetencyOverride = "Competency.Override";

    public const string OosManage = "Oos.Manage";
    public const string OosView = "Oos.View";
    public const string OosContribute = "Oos.Contribute";
    public const string OosRequestDeviation = "Oos.RequestDeviation";
    public const string TestWorkflowSupervise = "TestWorkflow.Supervise";
    public const string SamplesReceiveOwnLab = "Samples.ReceiveOwnLab";
    public const string SamplesCorrect = "Samples.Correct";
    public const string SamplesAssignAnalyst = "Samples.AssignAnalyst";

    // HPLC chain S4 - Solution Preparation area (spec 4). Gates every write
    // on a SolutionPreparation (start, save, complete, cancel, discard).
    public const string SolutionsPrepare = "Solutions.Prepare";
    // Release a prepared solution whose recipe requires release before use.
    public const string SolutionsRelease = "Solutions.Release";

    // HPLC chain S6 - HPLC Workspace (spec 5). Gates every write on an
    // HplcRun (start, save/confirm SST, assign/remove samples, replicate
    // entry, submission, evidence, abandon/complete).
    public const string HplcOperate = "Hplc.Operate";
    public const string WorkingStandardsQualify = "WorkingStandards.Qualify";

    // Annual Monitoring Plan: view the plan and calendar; generate revisions,
    // keep the lab calendar and settings, request skips; sign a revision.
    public const string MonitoringPlanView = "MonitoringPlan.View";
    public const string MonitoringPlanManage = "MonitoringPlan.Manage";
    public const string MonitoringPlanApprove = "MonitoringPlan.Approve";

    // Equipment Plan: manage schedules and revisions; sign a revision; record calibration and logbook; manage calendar events.
    public const string EquipmentPlanManage = "EquipmentPlan.Manage";
    public const string EquipmentPlanApprove = "EquipmentPlan.Approve";
    public const string EquipmentWorkRecord = "EquipmentWork.Record";
    public const string CalendarEventManage = "CalendarEvent.Manage";

    // Raw-material supporting records: a Section Head marks a test not applicable or outsources it;
    // the QC Manager (and only the QC Manager) gives final approval to a not-applicable test.
    public const string NotApplicableTestsManage = "tests.not-applicable.manage";
    public const string NotApplicableTestsFinalApprove = "tests.not-applicable.final-approve";
    public const string TestsOutsource = "tests.outsource";

    // Sample Preparation writes (prepare, confirm, batch confirm). Every working role holds it; QC Manager (approval-only) does not.
    public const string SamplesPrepare = "samples.prepare";

    // Take an unassigned test in a section the user belongs to (My Work), and release it again while nothing is recorded on it. Granted to the Analyst role; a Section Head assigns instead (Samples.AssignAnalyst).
    public const string TestsSelfAssign = "Tests.SelfAssign";

    // Read every laboratory section's records without being a member. Read-only: writes always follow section membership, for administrators too (UserSectionScopeService).
    public const string SectionsViewAll = "Sections.ViewAll";

    // Configure master data and settings in every section, not only the user's own. Configuration only: GxP records still follow membership.
    public const string SectionsConfigureAll = "Sections.ConfigureAll";

    // View background-job status and run history, and run housekeeping jobs manually. GxP jobs are status-only for everyone.
    public const string SystemManageJobs = "System.ManageJobs";

    // Periodically review who holds which access (EU GMP Annex 11 s.12, 21 CFR 11.10(d)(g)): generate the access-review report, record findings, sign it. Deliberately NOT in a segregation-of-duties set, and held by the System Administrator only because it is read-and-attest, never GxP work.
    public const string AccessReview = "Access.Review";

    // Quality Assurance (RoleType.Qa): perform and sign periodic audit trail reviews, and decide and sign user access reviews. Never granted to SystemAdministrator.
    public const string AuditReview = "Audit.Review";
    public const string AccessReviewSign = "Access.Review.Sign";

    // Barcode labels and scanning (B1).
    public const string LabelsReprint = "Labels.Reprint";
    public const string LabelsConfigure = "Labels.Configure";

    // Smarter tables (C3): share a saved table view with a laboratory section, and export a table to CSV (audited).
    public const string TableViewsShare = "TableViews.Share";
    public const string DataExport = "Data.Export";

    // Notification centre and escalation (C5): mark notification types mandatory and configure escalation rules and working hours for your section.
    public const string NotificationsConfigure = "Notifications.Configure";

    // Quality events (D2): Deviation, CAPA, Change Control, Complaint.
    public const string QualityView = "Quality.View";
    public const string QualityRaise = "Quality.Raise";
    public const string QualityInvestigate = "Quality.Investigate";
    public const string QualityLabConclude = "Quality.LabConclude";
    public const string QualityApprove = "Quality.Approve";

    // Instrument connectivity (E1).
    public const string InstrumentsConfigure = "Instruments.Configure";
    public const string InstrumentsRead = "Instruments.Read";
    public const string InstrumentsManageChecks = "Instruments.ManageChecks";

    // ERP / SAP QM integration (E2).
    public const string ErpConfigure = "Erp.Configure";
    public const string ErpMonitor = "Erp.Monitor";
    public const string ErpApproveCorrection = "Erp.ApproveCorrection";

    public const string CustomersManage = "Customers.Manage";
    public const string ApiManage = "Api.Manage";
    public const string ApiViewAccessLog = "Api.ViewAccessLog";

    public const string StabilityView = "Stability.View";
    public const string StabilityManage = "Stability.Manage";
    public const string StabilityPull = "Stability.Pull";
    public const string StabilityApprove = "Stability.Approve";

    public const string EmAnalyticsView = "EmAnalytics.View";
    public const string EmAnalyticsConfigure = "EmAnalytics.Configure";
    public const string RetentionView = "Retention.View";
    public const string RetentionMove = "Retention.Move";
    public const string RetentionManage = "Retention.Manage";
    public const string RetentionApproveDisposal = "Retention.ApproveDisposal";

    // Review by exception: a Section Head sets the per-section review settings (near-expiry window). Laboratory configuration, so never the System Administrator.
    public const string ReviewConfigure = "Review.Configure";

    public static readonly IReadOnlyList<string> RdManagerGrants =
    [
        StabilityView, StabilityApprove, SectionsViewAll, SamplesTrackAll,
        DashboardsLabOverview, KpiView, MessagesUse, DiscussionsView
    ];

    public static readonly IReadOnlyList<string> All = new[]
    {
        ReportsBuild, ReportsShare,
        UsersManage, RolesManage, AuditView, ReportingAdmin,
        StabilityView, StabilityManage, StabilityPull, StabilityApprove,
        EmAnalyticsView, EmAnalyticsConfigure,
        RetentionView, RetentionMove, RetentionManage, RetentionApproveDisposal,
        SamplesReview, SamplesApprove, SamplesReceive, SamplesTrackAll, SignaturesManage,
        TestWorkflowExecute, TestWorkflowBiochemicalDecision, IdentificationConfigure, IdentificationConfirm,
        CryovialsManage, CryovialsApprove,
        MaterialsManage, MaterialsDocumentControl,
        EquipmentManage, EquipmentDocumentControl,
        ItemsManage, ItemsDocumentUpload,
        MasterDataManage,
        DiscussionsView, DiscussionsCreate, DiscussionsEditAny, MessagesUse,
        SystemViewErrorLog, SystemViewSecurityAudit, SystemConfigureSettings,
        DocumentsRegister, DocumentsDraftEdit, DocumentsRevisionCreate,
        DocumentsReview, DocumentsApprove, DocumentsPeriodicReview,
        DocumentsTrainingAssign, DocumentsTrainingViewMatrix, DocumentsConfigManage, DocumentsReassign,
        DashboardsLabOverview, DashboardsReview, KpiView, KpiViewTeam, KpiConfigureProfiles,
        MediaPrepare, MediaRelease, MaterialCategoriesManage, MaterialsRelease, OosManage, OosView, OosContribute, OosRequestDeviation, TestWorkflowSupervise,
        SamplesReceiveOwnLab, SamplesCorrect, SamplesAssignAnalyst,
        SolutionsPrepare, SolutionsRelease, HplcOperate, WorkingStandardsQualify,
        MonitoringPlanView, MonitoringPlanManage, MonitoringPlanApprove,
        EquipmentPlanManage, EquipmentPlanApprove, EquipmentWorkRecord, CalendarEventManage,
        NotApplicableTestsManage, NotApplicableTestsFinalApprove, TestsOutsource,
        SamplesPrepare, TestsSelfAssign,
        SectionsViewAll, SectionsConfigureAll, SystemManageJobs, AccessReview,
        AuditReview, AccessReviewSign,
        LabelsReprint, LabelsConfigure,
        TableViewsShare, DataExport,
        CompetencyView, CompetencyManage, CompetencyOverride,
        NotificationsConfigure,
        QualityView, QualityRaise, QualityInvestigate, QualityLabConclude, QualityApprove,
        InstrumentsConfigure, InstrumentsRead, InstrumentsManageChecks,
        ErpConfigure, ErpMonitor, ErpApproveCorrection, ApiManage, ApiViewAccessLog, CustomersManage,
        ReviewConfigure
    };

    // What the built-in System Administrator role holds. Segregation of duties
    // (21 CFR Part 11 §11.10(d)(g), EU GMP Annex 11 §12): administrators control
    // the system - users, roles, configuration, master data - and may read the
    // GxP record, but never execute, review or approve GxP data. Codes that
    // perform or sign laboratory work (sample review/approval, test workflow,
    // media, cryovials, OOS, document review/approval, plan approval and so on)
    // must never be added here.
    public static readonly IReadOnlyList<string> SystemAdministratorGrants = new[]
    {
        UsersManage, RolesManage, AuditView, ReportingAdmin,
        SystemViewErrorLog, SystemViewSecurityAudit, SystemConfigureSettings,
        MasterDataManage, ItemsManage, DocumentsConfigManage, KpiConfigureProfiles,
        DiscussionsView, DiscussionsCreate, MessagesUse,
        SignaturesManage,   // read-only signature trail
        DashboardsLabOverview, DashboardsReview, KpiView, KpiViewTeam,
        SamplesTrackAll, MonitoringPlanView, DocumentsTrainingViewMatrix,
        SectionsViewAll, SectionsConfigureAll, SystemManageJobs, AccessReview,
        InstrumentsConfigure, ErpConfigure, ErpMonitor, ApiManage, ApiViewAccessLog, CustomersManage
    };

    // Default grants for the built-in Quality Assurance role (RoleType.Qa):
    // QC Manager view/read baseline minus tests.not-applicable.final-approve,
    // plus cross-section read, audit/security review, access review, dashboards/KPIs,
    // messaging, and Document Control review/approval/training matrix.
    public static readonly IReadOnlyList<string> QaGrants = new[]
    {
        DiscussionsView, MonitoringPlanView, AuditView, AuditReview, AccessReview, AccessReviewSign,
        SectionsViewAll, SamplesTrackAll, DashboardsLabOverview, DashboardsReview,
        KpiView, KpiViewTeam, MessagesUse, SystemViewSecurityAudit,
        DocumentsReview, DocumentsApprove, DocumentsPeriodicReview, DocumentsTrainingViewMatrix, CompetencyView, OosView, OosRequestDeviation,
        QualityView, QualityRaise, QualityApprove, InstrumentsRead,
        ErpMonitor, ErpApproveCorrection, ApiViewAccessLog, StabilityView, RetentionView, RetentionApproveDisposal
    };

    // The codes some endpoint or service actually checks. The rest are
    // declared for the Roles screen but not yet enforced anywhere; the
    // screen shows which is which (Permission.IsEnforced).
    // D1 Task 4 provisions the OOS investigation codes as enforced ahead of their endpoint checks.
    public static readonly IReadOnlySet<string> Enforced = new HashSet<string>
    {
        StabilityView, StabilityManage, StabilityPull, StabilityApprove,
        EmAnalyticsView, EmAnalyticsConfigure,
        RetentionView, RetentionMove, RetentionManage, RetentionApproveDisposal,
        AuditView, CryovialsApprove, CryovialsManage, DashboardsLabOverview, DashboardsReview,
        DiscussionsEditAny, DocumentsApprove, DocumentsConfigManage, DocumentsDraftEdit, DocumentsPeriodicReview, DocumentsReassign, DocumentsRegister, DocumentsReview, DocumentsRevisionCreate, DocumentsTrainingAssign, DocumentsTrainingViewMatrix,
        EquipmentDocumentControl, EquipmentManage, ItemsDocumentUpload, ItemsManage, KpiView, KpiViewTeam, KpiConfigureProfiles,
        CompetencyManage, CompetencyView, CompetencyOverride,
        MasterDataManage, MaterialsDocumentControl, MaterialsManage, MaterialCategoriesManage, MaterialsRelease, MediaPrepare, MediaRelease, OosManage, OosView, OosContribute, OosRequestDeviation,
        ReportingAdmin, ReportsBuild, ReportsShare, RolesManage, SamplesApprove, SamplesAssignAnalyst, SamplesCorrect, SamplesReceive,
        SamplesReceiveOwnLab, SamplesReview, SamplesTrackAll, SignaturesManage, SystemViewErrorLog, SystemViewSecurityAudit, SystemConfigureSettings,
        TestWorkflowBiochemicalDecision, TestWorkflowExecute, TestWorkflowSupervise, UsersManage,
        IdentificationConfigure, IdentificationConfirm,
        SolutionsPrepare, SolutionsRelease, HplcOperate, WorkingStandardsQualify,
        MonitoringPlanView, MonitoringPlanManage, MonitoringPlanApprove,
        EquipmentPlanManage, EquipmentPlanApprove, EquipmentWorkRecord, CalendarEventManage,
        NotApplicableTestsManage, NotApplicableTestsFinalApprove, TestsOutsource,
        SamplesPrepare, TestsSelfAssign,
        SectionsViewAll, SectionsConfigureAll, SystemManageJobs, AccessReview,
        AuditReview, AccessReviewSign,
        LabelsReprint, LabelsConfigure,
        TableViewsShare, DataExport,
        NotificationsConfigure,
        QualityView, QualityRaise, QualityInvestigate, QualityLabConclude, QualityApprove,
        InstrumentsConfigure, InstrumentsRead, InstrumentsManageChecks,
        ErpConfigure, ErpMonitor, ErpApproveCorrection, ApiManage, ApiViewAccessLog, CustomersManage,
        ReviewConfigure
    };

    // Declared and granted, but no feature checks them yet. Kept in the
    // database (rows and grants are never deleted) and left off the Roles
    // screen: the Roles API neither lists them nor lets them be granted, and a
    // permission edit preserves the grants a role already holds.
    public static readonly IReadOnlySet<string> Hidden = new HashSet<string>
    {
        DiscussionsView, DiscussionsCreate, MessagesUse
    };
}
