namespace MicroLIMS.Shared.Messages;

public static partial class MessageCodes
{
    public static class Reports
    {
        public const string UnknownDataset = "Reports.UnknownDataset";
        public const string InvalidShape = "Reports.InvalidShape";
        public const string GroupLimit = "Reports.GroupLimit";
        public const string InvalidOperator = "Reports.InvalidOperator";
        public const string InvalidValues = "Reports.InvalidValues";
        public const string InvalidAggregate = "Reports.InvalidAggregate";
        public const string NotSummable = "Reports.NotSummable";
        public const string MixedUnits = "Reports.MixedUnits";
        public const string InvalidChart = "Reports.InvalidChart";
        public const string UnknownField = "Reports.UnknownField";
        public const string RowLimit = "Reports.RowLimit";
        public const string UnknownFormat = "Reports.UnknownFormat";
        public const string UnknownUser = "Reports.UnknownUser";
        public const string RecordIdsRequired = "Reports.RecordIdsRequired";
        public const string SavedReportNotFound = "Reports.SavedReportNotFound";
        public const string NameRequired = "Reports.NameRequired";
        public const string NameTooLong = "Reports.NameTooLong";
        public const string DuplicateName = "Reports.DuplicateName";
        public const string OwnerOnly = "Reports.OwnerOnly";
        public const string SharePermissionRequired = "Reports.SharePermissionRequired";
        public const string ShareTargetRequired = "Reports.ShareTargetRequired";
        public const string ShareEveryoneRequiresViewAll = "Reports.ShareEveryoneRequiresViewAll";
        public const string ShareSectionNotReadable = "Reports.ShareSectionNotReadable";
        public const string ShareSectionNotFound = "Reports.ShareSectionNotFound";
        public const string SpecUnreadable = "Reports.SpecUnreadable";
        public const string ScheduleNotFound = "Reports.ScheduleNotFound";
        public const string ScheduleInvalidFrequency = "Reports.ScheduleInvalidFrequency";
        public const string ScheduleWeekdayRequired = "Reports.ScheduleWeekdayRequired";
        public const string ScheduleDayOfMonthInvalid = "Reports.ScheduleDayOfMonthInvalid";
        public const string ScheduleRecipientRequired = "Reports.ScheduleRecipientRequired";
        public const string ScheduleBuildPermissionRequired = "Reports.ScheduleBuildPermissionRequired";
        public const string ScheduleSharePermissionRequired = "Reports.ScheduleSharePermissionRequired";
        public const string ScheduleRecipientUserInactive = "Reports.ScheduleRecipientUserInactive";
        public const string ScheduleSectionNotReadable = "Reports.ScheduleSectionNotReadable";
        public const string ScheduleSectionNotFound = "Reports.ScheduleSectionNotFound";
        public const string SnapshotNotFound = "Reports.SnapshotNotFound";
    }

    private static Dictionary<string, string[]> ReportsParameters() => new()
    {
        [Reports.UnknownDataset] = [],
        [Reports.InvalidShape] = [],
        [Reports.GroupLimit] = [],
        [Reports.InvalidOperator] = [],
        [Reports.InvalidValues] = [],
        [Reports.InvalidAggregate] = [],
        [Reports.NotSummable] = [],
        [Reports.MixedUnits] = [],
        [Reports.InvalidChart] = [],
        [Reports.UnknownField] = [],
        [Reports.RowLimit] = ["max"],
        [Reports.UnknownFormat] = [],
        [Reports.UnknownUser] = [],
        [Reports.RecordIdsRequired] = [],
        [Reports.SavedReportNotFound] = [],
        [Reports.NameRequired] = [],
        [Reports.NameTooLong] = [],
        [Reports.DuplicateName] = [],
        [Reports.OwnerOnly] = [],
        [Reports.SharePermissionRequired] = [],
        [Reports.ShareTargetRequired] = [],
        [Reports.ShareEveryoneRequiresViewAll] = [],
        [Reports.ShareSectionNotReadable] = [],
        [Reports.ShareSectionNotFound] = [],
        [Reports.SpecUnreadable] = [],
        [Reports.ScheduleNotFound] = [],
        [Reports.ScheduleInvalidFrequency] = [],
        [Reports.ScheduleWeekdayRequired] = [],
        [Reports.ScheduleDayOfMonthInvalid] = [],
        [Reports.ScheduleRecipientRequired] = [],
        [Reports.ScheduleBuildPermissionRequired] = [],
        [Reports.ScheduleSharePermissionRequired] = [],
        [Reports.ScheduleRecipientUserInactive] = [],
        [Reports.ScheduleSectionNotReadable] = [],
        [Reports.ScheduleSectionNotFound] = [],
        [Reports.SnapshotNotFound] = [],
    };
}
