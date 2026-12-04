using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using System.Globalization;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.SystemSettings;

// Keys of the settings registry. A key is a stable identifier: renaming one
// orphans its stored value and history.
public static class SystemSettingKeys
{
    public const string PasswordMinimumLength = "security.password.minimumLength";
    public const string PasswordHistoryLimit = "security.password.historyLimit";
    public const string LockoutMaxFailedAttempts = "security.lockout.maxFailedAttempts";
    public const string LockoutDurationMinutes = "security.lockout.durationMinutes";
    public const string RefreshTokenLifetimeDays = "security.refreshToken.lifetimeDays";
    public const string PasswordResetLifetimeMinutes = "security.passwordReset.lifetimeMinutes";
    public const string SignatureMaxFailedAttempts = "security.signature.maxFailedAttempts";
    public const string SignatureWindowMinutes = "security.signature.windowMinutes";
    public const string MfaPolicy = "security.mfa.policy";
    public const string MfaRequiredRoles = "security.mfa.requiredRoles";
    public const string MfaTrustedDeviceHours = "security.mfa.trustedDeviceHours";
    public const string MfaEnrolmentGraceDays = "security.mfa.enrolmentGraceDays";
    public const string SsoMode = "security.sso.mode";
    public const string SsoSessionMaxHours = "security.sso.sessionMaxHours";

    public const string PublicApiAccessLogRetentionDays = "retention.apiAccessLog.retentionDays";
    public const string ErrorLogLowSeverityDays = "retention.errorLog.lowSeverityDays";
    public const string ErrorLogHighSeverityDays = "retention.errorLog.highSeverityDays";
    public const string ErrorLogIntervalHours = "retention.errorLog.intervalHours";
    public const string SessionTokenRetentionDays = "retention.sessionTokens.retentionDays";
    public const string SessionTokenIntervalHours = "retention.sessionTokens.intervalHours";

    public const string SlowQueryThresholdMs = "monitoring.database.slowQueryThresholdMs";
    public const string BlockedQueryThresholdMs = "monitoring.database.blockedQueryThresholdMs";

    public const string AlertsCriticalRecipients = "Alerts.CriticalRecipients";

    public const string ReassignmentEscalationDays = "DocumentControl.ReassignmentEscalationDays";

    // Maintenance mode and the announcement banner (WP4.4).
    public const string MaintenanceMode = "System.MaintenanceMode";
    public const string MaintenanceMessage = "System.MaintenanceMessage";
    public const string AnnouncementBanner = "System.AnnouncementBanner";
    public const string AnnouncementSeverity = "System.AnnouncementSeverity";
    public const string AccessReviewDormantDays = "AccessReview.DormantDays";

    // My Work (landing page of waiting tasks).
    public const string MyWorkLookAheadDays = "myWork.lookAheadDays";
    public const string MyWorkReadOverdueHours = "myWork.readOverdueHours";
    // Bench and tablet mode (C2): how long a tablet keeps an analyst's unsaved local drafts.
    public const string BenchDraftRetentionHours = "bench.draftRetentionHours";
    // Faster data entry (C4): whether entry forms offer the analyst's last valid choice as a default.
    public const string CertificatesShowCustomer = "Certificates:ShowCustomer";
    public const string LastChoiceDefaultsEnabled = "entry.lastChoiceDefaults.enabled";

    // Notification centre and daily digest (C5).
    public const string NotificationsRetentionDays = "notifications.retentionDays";
    public const string NotificationsDigestHourLocal = "notifications.digestHourLocal";
    public const string NotificationsLookAheadDays = "notifications.lookAheadDays";

    // Internal system fact (not listed in SystemSettingDefinitions.All and not user-editable):
    // UTC instant when SOP revision capture was installed on this database.
    public const string SopCaptureStartDateUtc = "sopCapture.startDateUtc";

    // Instrument connectivity (E1).
    public const string InstrumentsAgentLateThresholdMinutes = "Instruments.AgentLateThresholdMinutes";

    // Retained sample storage (F3).
    public const string RetainedSampleMaxOutHours = "Retention:MaxOutHours";
}

// One setting as defined in code: type, default, bounds, GxP relevance.
// Value precedence at runtime: database row, then the legacy configuration key
// (so an existing deployment keeps its appsettings value until it is changed
// here), then Default. Secrets are never definitions.
public sealed record SystemSettingDefinition(
    string Key,
    string Category,
    SystemSettingValueType Type,
    string Default,
    string Description,
    string? Unit = null,
    long? Min = null,
    long? Max = null,
    IReadOnlyList<string>? AllowedValues = null,
    bool IsGxpRelevant = false,
    string? LegacyConfigKey = null,
    // Text settings only: an empty value is meaningful (e.g. "no banner").
    bool AllowEmpty = false)
{
    // Checks the raw text against type, range and allowed values and returns the
    // canonical text to store. Throws InvalidOperationException (answered as 400).
    public string Normalize(string? raw)
    {
        var text = raw?.Trim();
        if (string.IsNullOrEmpty(text) && AllowEmpty && Type == SystemSettingValueType.String)
            return string.Empty;
        // An empty list is a valid value: it switches the recipients off.
        if (Type == SystemSettingValueType.EmailList)
            return EmailAddressList.Normalize(Key, text, (int)(Max ?? EmailAddressList.DefaultMaxAddresses));
        if (string.IsNullOrEmpty(text))
            throw new BusinessRuleException(
                MessageCodes.SettingsValueRequired,
                $"A value is required for '{Key}'.",
                new Dictionary<string, string> { ["key"] = Key });

        switch (Type)
        {
            case SystemSettingValueType.Integer:
                if (!long.TryParse(text, NumberStyles.Integer, CultureInfo.InvariantCulture, out var number))
                    throw new BusinessRuleException(
                        MessageCodes.SettingsMustBeWholeNumber,
                        $"'{Key}' must be a whole number.",
                        new Dictionary<string, string> { ["key"] = Key });
                if (Min is { } min && number < min)
                    throw new BusinessRuleException(
                        MessageCodes.SettingsMustBeAtLeast,
                        $"'{Key}' must be at least {min}{UnitSuffix()}.",
                        new Dictionary<string, string>
                        {
                            ["key"] = Key,
                            ["min"] = min.ToString(CultureInfo.InvariantCulture),
                            ["unitSuffix"] = UnitSuffix(),
                        });
                if (Max is { } max && number > max)
                    throw new BusinessRuleException(
                        MessageCodes.SettingsMustBeAtMost,
                        $"'{Key}' must be at most {max}{UnitSuffix()}.",
                        new Dictionary<string, string>
                        {
                            ["key"] = Key,
                            ["max"] = max.ToString(CultureInfo.InvariantCulture),
                            ["unitSuffix"] = UnitSuffix(),
                        });
                return number.ToString(CultureInfo.InvariantCulture);

            case SystemSettingValueType.Boolean:
                if (bool.TryParse(text, out var flag))
                    return flag ? "true" : "false";
                throw new BusinessRuleException(
                    MessageCodes.SettingsMustBeBoolean,
                    $"'{Key}' must be true or false.",
                    new Dictionary<string, string> { ["key"] = Key });

            default:
                if (AllowedValues is { Count: > 0 } && !AllowedValues.Contains(text, StringComparer.Ordinal))
                    throw new BusinessRuleException(
                        MessageCodes.SettingsMustBeOneOf,
                        $"'{Key}' must be one of: {string.Join(", ", AllowedValues)}.",
                        new Dictionary<string, string>
                        {
                            ["allowedValues"] = string.Join(", ", AllowedValues),
                            ["key"] = Key,
                        });
                if (text.Length > 500)
                    throw new BusinessRuleException(
                        MessageCodes.SettingsTooLong,
                        $"'{Key}' must be 500 characters or fewer.",
                        new Dictionary<string, string> { ["key"] = Key });
                return text;
        }
    }

    // Like Normalize but never throws: a stored or configured value that no
    // longer validates is ignored in favour of the next source.
    public bool TryNormalize(string? raw, out string normalized)
    {
        try
        {
            normalized = Normalize(raw);
            return true;
        }
        catch (InvalidOperationException)
        {
            normalized = string.Empty;
            return false;
        }
    }

    private string UnitSuffix() => Unit is null ? string.Empty : $" {Unit}";
}

public static class SystemSettingDefinitions
{
    public const string SecurityCategory = "Security";
    public const string RetentionCategory = "Retention";
    public const string MonitoringCategory = "Monitoring";
    public const string DocumentControlCategory = "Document Control";
    public const string SystemCategory = "System";

    public const string DefaultMaintenanceMessage =
        "MicroLIMS is in maintenance mode. Changes cannot be saved right now; please try again shortly.";

    public const string AlertsCategory = "Alerts";
    public const string AccessReviewCategory = "Access Review";
    public const string MyWorkCategory = "My Work";
    public const string WorkflowCategory = "Workflow";
    public const string BenchCategory = "Bench";
    public const string NotificationsCategory = "Notifications";

    // The defaults below are the values that were hard-coded or configured
    // before the registry existed; AuthenticationService and
    // ElectronicSignatureService keep exposing them as constants for the same reason.
    public static readonly IReadOnlyList<SystemSettingDefinition> All = new SystemSettingDefinition[]
    {
        new(SystemSettingKeys.PasswordMinimumLength, SecurityCategory, SystemSettingValueType.Integer, "8",
            "Minimum password length. Applies to passwords set or changed from now on; existing passwords are not re-checked.",
            "characters", 8, 64, IsGxpRelevant: true),
        new(SystemSettingKeys.PasswordHistoryLimit, SecurityCategory, SystemSettingValueType.Integer, "5",
            "How many of a user's last passwords cannot be reused.",
            "passwords", 1, 24, IsGxpRelevant: true),
        new(SystemSettingKeys.LockoutMaxFailedAttempts, SecurityCategory, SystemSettingValueType.Integer, "5",
            "Failed sign-ins before the account is locked.",
            "attempts", 3, 20, IsGxpRelevant: true),
        new(SystemSettingKeys.LockoutDurationMinutes, SecurityCategory, SystemSettingValueType.Integer, "15",
            "How long a locked account stays locked.",
            "minutes", 1, 1440, IsGxpRelevant: true),
        new(SystemSettingKeys.RefreshTokenLifetimeDays, SecurityCategory, SystemSettingValueType.Integer, "7",
            "Refresh token lifetime, i.e. how long a session can stay signed in without a password. Applies to sessions started or refreshed from now on.",
            "days", 1, 30, IsGxpRelevant: true),
        new(SystemSettingKeys.PasswordResetLifetimeMinutes, SecurityCategory, SystemSettingValueType.Integer, "60",
            "How long a password reset link stays valid.",
            "minutes", 5, 1440, IsGxpRelevant: true),
        new(SystemSettingKeys.SignatureMaxFailedAttempts, SecurityCategory, SystemSettingValueType.Integer, "5",
            "Failed electronic signatures within the window before further attempts are refused (the login account is not locked).",
            "attempts", 3, 20, IsGxpRelevant: true),
        new(SystemSettingKeys.SignatureWindowMinutes, SecurityCategory, SystemSettingValueType.Integer, "15",
            "Window in which failed electronic signatures are counted; also how long a throttled signer must wait.",
            "minutes", 1, 1440, IsGxpRelevant: true),
        new(SystemSettingKeys.MfaPolicy, SecurityCategory, SystemSettingValueType.String, "RequiredForRoles",
            "Who must sign in with a second factor: Off, Optional, RequiredForRoles, or RequiredForAll.",
            AllowedValues: new[] { "Off", "Optional", "RequiredForRoles", "RequiredForAll" }, IsGxpRelevant: true),
        new(SystemSettingKeys.MfaRequiredRoles, SecurityCategory, SystemSettingValueType.String, "SystemAdministrator,SectionHead,QcManager,Qa",
            "Comma-separated role types that require a second factor when the policy is RequiredForRoles.",
            IsGxpRelevant: true),
        new(SystemSettingKeys.MfaTrustedDeviceHours, SecurityCategory, SystemSettingValueType.Integer, "12",
            "How long a trusted computer skips the second-factor prompt; 0 asks at every sign-in.",
            "hours", 0, 24, IsGxpRelevant: true),
        new(SystemSettingKeys.MfaEnrolmentGraceDays, SecurityCategory, SystemSettingValueType.Integer, "7",
            "Days a newly required user may still sign in before second-factor enrolment becomes mandatory; 0 requires enrolment immediately.",
            "days", 0, 30, IsGxpRelevant: true),
        new(SystemSettingKeys.SsoMode, SecurityCategory, SystemSettingValueType.String, "Off",
            "Single sign-on mode: Off, OpenIdConnect, or ActiveDirectory.",
            AllowedValues: new[] { "Off", "OpenIdConnect", "ActiveDirectory" }, IsGxpRelevant: true),
        new(SystemSettingKeys.SsoSessionMaxHours, SecurityCategory, SystemSettingValueType.Integer, "12",
            "Maximum hours a directory sign-in session may stay active before requiring a fresh sign-in with the company provider.",
            "hours", 1, 24, IsGxpRelevant: true),

        new(SystemSettingKeys.PublicApiAccessLogRetentionDays, RetentionCategory, SystemSettingValueType.Integer, "730",
            "How long public API access log entries are kept before pruning.",
            "days", 30, 3650, LegacyConfigKey: "PublicApi:AccessLogRetentionDays"),
        new(SystemSettingKeys.ErrorLogLowSeverityDays, RetentionCategory, SystemSettingValueType.Integer, "180",
            "How long Info and Warning incidents are kept in the technical error log before they are pruned.",
            "days", 30, 3650, LegacyConfigKey: "ErrorMonitoring:Retention:LowSeverityRetentionDays"),
        new(SystemSettingKeys.ErrorLogHighSeverityDays, RetentionCategory, SystemSettingValueType.Integer, "365",
            "How long Error and Critical incidents are kept in the technical error log before they are pruned.",
            "days", 30, 3650, LegacyConfigKey: "ErrorMonitoring:Retention:HighSeverityRetentionDays"),
        new(SystemSettingKeys.ErrorLogIntervalHours, RetentionCategory, SystemSettingValueType.Integer, "24",
            "How often the error log is pruned. Takes effect after the next pruning run.",
            "hours", 1, 168, LegacyConfigKey: "ErrorMonitoring:Retention:IntervalHours"),
        new(SystemSettingKeys.SessionTokenRetentionDays, RetentionCategory, SystemSettingValueType.Integer, "30",
            "How long expired or revoked session and password-reset tokens are kept before they are deleted.",
            "days", 1, 365, LegacyConfigKey: "SessionTokenCleanup:RetentionDays"),
        new(SystemSettingKeys.SessionTokenIntervalHours, RetentionCategory, SystemSettingValueType.Integer, "24",
            "How often dead session tokens are cleaned up. Takes effect after the next cleanup run.",
            "hours", 1, 168, LegacyConfigKey: "SessionTokenCleanup:IntervalHours"),

        new(SystemSettingKeys.SlowQueryThresholdMs, MonitoringCategory, SystemSettingValueType.Integer, "1000",
            "A database query running longer than this is reported as slow.",
            "ms", 100, 60000, LegacyConfigKey: "ErrorMonitoring:DatabaseHealth:SlowQueryThresholdMs"),
        new(SystemSettingKeys.BlockedQueryThresholdMs, MonitoringCategory, SystemSettingValueType.Integer, "5000",
            "A database query waiting on a lock longer than this is reported as blocked.",
            "ms", 500, 600000, LegacyConfigKey: "ErrorMonitoring:DatabaseHealth:BlockedQueryThresholdMs"),

        new(SystemSettingKeys.AlertsCriticalRecipients, AlertsCategory, SystemSettingValueType.EmailList, "",
            "Who is emailed when an incident reaches Critical severity, and who receives the test alert. Up to 20 addresses, separated by commas or new lines; empty means nobody. Alerting itself is switched on by ErrorMonitoring:CriticalAlerts:Enabled.",
            "addresses", Max: EmailAddressList.DefaultMaxAddresses, LegacyConfigKey: "ErrorMonitoring:CriticalAlerts:Recipient"),

        new(SystemSettingKeys.ReassignmentEscalationDays, DocumentControlCategory, SystemSettingValueType.Integer, "7",
            "Days a deactivated user's document responsibilities may wait for reassignment before they are flagged overdue and the department's Section Heads are notified. Nothing is reassigned automatically.",
            "days", 1, 90),

        new(SystemSettingKeys.MaintenanceMode, SystemCategory, SystemSettingValueType.Boolean, "false",
            "While on, every change made through the application (anything other than reading) is refused with the maintenance message. Sign-in, sign-out and this administration area stay available so maintenance can be ended.",
            IsGxpRelevant: true),
        new(SystemSettingKeys.MaintenanceMessage, SystemCategory, SystemSettingValueType.String, DefaultMaintenanceMessage,
            "Message shown to users, and returned with the refusal, while maintenance mode is on."),
        new(SystemSettingKeys.AnnouncementBanner, SystemCategory, SystemSettingValueType.String, "",
            "Announcement shown in a banner on every page, including the sign-in page. Leave empty for no banner.",
            AllowEmpty: true),
        new(SystemSettingKeys.AnnouncementSeverity, SystemCategory, SystemSettingValueType.String, "info",
            "How the announcement banner is styled.",
            AllowedValues: new[] { "info", "warning" }),
        new(SystemSettingKeys.AccessReviewDormantDays, AccessReviewCategory, SystemSettingValueType.Integer, "90",
            "An active account whose last successful sign-in is older than this (or that has never signed in and is older than this) is flagged dormant in the access-review report. A review already generated keeps the value it was generated with.",
            "days", 1, 3650),
        new(SystemSettingKeys.MyWorkLookAheadDays, MyWorkCategory, SystemSettingValueType.Integer, "7",
            "How many days ahead My Work lists upcoming work such as expiring documents, due equipment tasks and expiring materials.",
            "days", 1, 30),
        new(SystemSettingKeys.MyWorkReadOverdueHours, MyWorkCategory, SystemSettingValueType.Integer, "0",
            "Hours an incubation may wait after it is ready to read before My Work marks it overdue; 0 switches the overdue marking off.",
            "hours", 0, 168),

        new(SystemSettingKeys.BenchDraftRetentionHours, BenchCategory, SystemSettingValueType.Integer, "24",
            "How long a bench tablet keeps an analyst's unsaved entries (local drafts, never records) before they are removed from the tablet. Read by the browser through the client-settings endpoint.",
            "hours", 1, 72),
        new(SystemSettingKeys.CertificatesShowCustomer, WorkflowCategory, SystemSettingValueType.Boolean, "false",
            "Show the customer on sample reports and certificates.", IsGxpRelevant: true,
            LegacyConfigKey: SystemSettingKeys.CertificatesShowCustomer),
        new(SystemSettingKeys.LastChoiceDefaultsEnabled, WorkflowCategory, SystemSettingValueType.Boolean, "true",
            "Whether entry forms pre-fill the analyst's last valid equipment, media lot, sampled-by or cause of testing choice. A pre-filled media lot still requires confirmation before saving.",
            IsGxpRelevant: true),

        new(SystemSettingKeys.NotificationsRetentionDays, NotificationsCategory, SystemSettingValueType.Integer, "90",
            "How many days of notifications are kept before the background job removes old rows. Audit logs are untouched.",
            "days", 30, 365),
        new(SystemSettingKeys.NotificationsDigestHourLocal, NotificationsCategory, SystemSettingValueType.Integer, "7",
            "Hour of the day (0-23, laboratory local time) at or after which the daily notification digest email is sent.",
            "hour", 0, 23),
        new(SystemSettingKeys.NotificationsLookAheadDays, NotificationsCategory, SystemSettingValueType.Integer, "7",
            "How many days ahead expiring media, solutions and reference strains generate notifications.",
            "days", 1, 30),
        new(SystemSettingKeys.InstrumentsAgentLateThresholdMinutes, MonitoringCategory, SystemSettingValueType.Integer, "5",
            "Minutes without a heartbeat before an active instrument agent is marked Late; three times this marks it Offline.",
            "minutes", 1, 1440, LegacyConfigKey: "Instruments:AgentLateThresholdMinutes"),
        new(SystemSettingKeys.RetainedSampleMaxOutHours, RetentionCategory, SystemSettingValueType.String, "",
            "Maximum hours a retained sample may stay checked out before appearing on the out-too-long list. Empty disables the check.",
            "hours", AllowEmpty: true, LegacyConfigKey: "Retention:MaxOutHours"),
    };

    private static readonly Dictionary<string, SystemSettingDefinition> ByKey =
        All.ToDictionary(d => d.Key, StringComparer.Ordinal);

    public static SystemSettingDefinition? Find(string key) => ByKey.GetValueOrDefault(key);

    public static SystemSettingDefinition Get(string key) =>
        Find(key) ?? throw new ArgumentException($"Unknown system setting '{key}'.", nameof(key));

    public static int DefaultInt(string key) =>
        int.Parse(Get(key).Default, CultureInfo.InvariantCulture);
}
