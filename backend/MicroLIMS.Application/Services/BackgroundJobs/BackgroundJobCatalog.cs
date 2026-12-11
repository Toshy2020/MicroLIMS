namespace MicroLIMS.Application.Services.BackgroundJobs;

public enum BackgroundJobClassification
{
    // Prunes or monitors operational data that is not a GxP record. Administrators may run it by hand.
    Housekeeping = 0,
    // Changes GxP state, or sends external notifications. Status only: it runs on its schedule and nobody triggers it.
    Gxp = 1
}

public sealed record BackgroundJobDefinition(
    string Name,
    BackgroundJobClassification Classification,
    string Description,
    string Schedule,
    string ClassificationReason,
    // False for high-frequency jobs: an idle, successful scheduled pass leaves no row
    // (it would be thousands of empty rows a week). Failures, passes that processed
    // something and every manual run are always recorded.
    bool RecordIdleScheduledPasses = true);

// The one place that decides which background jobs an administrator may run by hand
// (decision Q10: housekeeping only). A test fails when a registered worker is missing
// here. When unsure, classify as Gxp: it is the safe direction.
public static class BackgroundJobCatalog
{
    public static readonly IReadOnlyList<BackgroundJobDefinition> All = new[]
    {
        new BackgroundJobDefinition(
            "SessionTokenCleanupWorker", BackgroundJobClassification.Housekeeping,
            "Deletes long-dead refresh and password-reset tokens.",
            "Every 24 hours (SessionTokenCleanup:IntervalHours)",
            "Touches only RefreshTokens and PasswordResetTokens, which nothing references; no GxP record, audit trail or signature is read or changed. Safe to repeat."),
        new BackgroundJobDefinition(
            "ApiAccessLogRetentionWorker", BackgroundJobClassification.Housekeeping,
            "Prunes public API access log entries past retention.",
            "Every 24 hours",
            "Deletes expired access log entries under the approved retention policy. Safe to repeat."),
        new BackgroundJobDefinition(
            "ErrorLogRetentionWorker", BackgroundJobClassification.Housekeeping,
            "Prunes incidents and error logs past their retention period.",
            "Every 24 hours (ErrorMonitoring:Retention:IntervalHours)",
            "Prunes technical error-monitoring tables that are explicitly outside the GxP record set. Safe to repeat."),
        new BackgroundJobDefinition(
            "DatabaseHealthMonitorWorker", BackgroundJobClassification.Housekeeping,
            "Polls PostgreSQL for slow and blocked queries and reports them as incidents.",
            "Every 60 seconds (ErrorMonitoring:DatabaseHealth:PollIntervalSeconds)",
            "A read-only health check; its only output is technical error-monitoring incidents. Safe to repeat.",
            RecordIdleScheduledPasses: false),
        new BackgroundJobDefinition(
            "CriticalAlertWorker", BackgroundJobClassification.Gxp,
            "Emails an alert for Critical incidents that have not been alerted yet.",
            "Every 60 seconds (ErrorMonitoring:CriticalAlerts:PollIntervalSeconds), only when enabled",
            "Sends outbound email and stamps Incident.AlertedAtUtc, so a manual pass could send or suppress an alert out of band. Not on the approved housekeeping list; status only.",
            RecordIdleScheduledPasses: false),
        new BackgroundJobDefinition(
            "SolutionPreparationExpiryWorker", BackgroundJobClassification.Gxp,
            "Flips due Solution Preparation records to Expired.",
            "Every 5 minutes",
            "Changes the status of GxP solution preparation records.",
            RecordIdleScheduledPasses: false),
        new BackgroundJobDefinition(
            "DocumentEffectiveDateWorker", BackgroundJobClassification.Gxp,
            "Activates document revisions that reached their effective date, generates periodic review tasks and training escalations, and notifies Section Heads of overdue reassignments.",
            "Every 60 minutes (DocumentControl:EffectiveDateWorkerIntervalMinutes)",
            "Moves controlled-document revisions into effect, creates review and training tasks and sends notifications; effective dates must follow the schedule, not an administrator. The reassignment reminder only notifies; it never reassigns."),
        new BackgroundJobDefinition(
            "EmTrendWorker", BackgroundJobClassification.Gxp,
            "Processes EM trend evaluation requests and closed laboratory periods.",
            "Every 5 minutes and once per laboratory date",
            "Records adverse trend firings and links readings to excursion reviews."),
        new BackgroundJobDefinition(
            "MonitoringDeviationWorker", BackgroundJobClassification.Gxp,
            "Opens deviations for missed monitoring occurrences and over-limit results.",
            "Every 60 minutes (MonitoringDeviations:IntervalMinutes)",
            "Opens GxP deviations and follow-up sampling occurrences."),
        new BackgroundJobDefinition(
            "StabilityPullWorker", BackgroundJobClassification.Gxp,
            "Marks expired stability pulls missed and opens deviations.",
            "Every 60 minutes (StabilityPulls:IntervalMinutes)",
            "Changes the recorded status of stability pulls and raises regulated deviations."),
        new BackgroundJobDefinition(
            "EquipmentOverdueWorker", BackgroundJobClassification.Gxp,
            "Takes instruments with overdue calibration or maintenance out of service.",
            "Every 60 minutes (EquipmentOverdue:IntervalMinutes)",
            "Changes equipment status, which gates whether an instrument may be used for GxP work."),
        new BackgroundJobDefinition(
            "DirectoryLeaverWorker", BackgroundJobClassification.Gxp,
            "In Active Directory mode, deactivates users the company directory reports disabled or removed and ends their sessions.",
            "Every 60 minutes",
            "Deactivates user accounts, revokes sessions and emails System Administrators; account status is a regulated security record, so it runs on its schedule only. Changes nothing when the directory cannot be reached."),
        new BackgroundJobDefinition(
            "NotificationWorker", BackgroundJobClassification.Gxp,
            "Evaluates scheduled notifications (incubations, expiries, calibrations, overdue items, config approvals, daily digests) and dispatches due email outbox messages.",
            "Every 5 minutes",
            "Sends external notification emails and runs retention/digest scheduling; regulated communication runs on schedule only."),
        new BackgroundJobDefinition(
            "QualityOverdueWorker", BackgroundJobClassification.Gxp,
            "Sends daily overdue notifications for open quality records and unfinished quality actions.",
            "Every 60 minutes (QualityOverdue:IntervalMinutes)",
            "Sends regulated quality overdue notifications on schedule only; deduplicated per item per laboratory day."),
        new BackgroundJobDefinition(
            "InstrumentHealthWorker", BackgroundJobClassification.Gxp,
            "Sweeps active instrument agents and notifies administrators and section heads when heartbeats go Late or Offline.",
            "Every 60 seconds (InstrumentHealthWorker.Interval)",
            "Notifies administrators and section heads of regulated instrument agent availability changes and advances alert state; runs on schedule only.",
            RecordIdleScheduledPasses: false),
        new BackgroundJobDefinition(
            "IntegrationOutboxWorker", BackgroundJobClassification.Gxp,
            "Dispatches queued ERP and webhook integration outbox messages and handles retry backoff.",
            "Every 30 seconds (Erp:Outbound:IntervalSeconds), only when enabled (Erp:Outbound:Enabled)",
            "Delivers regulated ERP usage decisions, results, certificates, and webhook events; runs on schedule only so deliveries and retries follow the configured order and backoff.",
            RecordIdleScheduledPasses: false),
        new BackgroundJobDefinition(
            "ReportScheduleWorker", BackgroundJobClassification.Gxp,
            "Runs due scheduled reports as the report owner, stores scoped snapshots, and queues recipient notifications and link-only emails.",
            "Every 60 seconds (ReportSchedules:IntervalSeconds)",
            "Executes scheduled reports, updates schedule failure/pause state, and sends external notification emails; runs on schedule only (same precedent as NotificationWorker and QualityOverdueWorker).",
            RecordIdleScheduledPasses: false),
        new BackgroundJobDefinition(
            "ScheduledReportSnapshotRetentionWorker", BackgroundJobClassification.Housekeeping,
            "Deletes scheduled report snapshots past the configured retention window with explicit summary audit entries.",
            "Every 24 hours (Reports:SnapshotRetentionIntervalHours)",
            "Prunes expired stored report snapshots under the approved retention policy (Reports:SnapshotRetentionDays) and records summary audit logs; safe to repeat.")
    };

    public static BackgroundJobDefinition? Find(string? name) =>
        All.FirstOrDefault(j => string.Equals(j.Name, name, StringComparison.OrdinalIgnoreCase));
}
