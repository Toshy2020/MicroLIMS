namespace MicroLIMS.Shared.Messages;

// Instrument.* refusal codes and the placeholders their sentences use (see MessageCodes.cs).
public static partial class MessageCodes
{
    public const string InstrumentAcquisitionTimeFormat = "Instrument.AcquisitionTimeFormat";
    public const string InstrumentAcquisitionYearRange = "Instrument.AcquisitionYearRange";
    public const string InstrumentAgentNameRequired = "Instrument.AgentNameRequired";
    public const string InstrumentAgentNotFound = "Instrument.AgentNotFound";
    public const string InstrumentAgentRevokeReasonRequired = "Instrument.AgentRevokeReasonRequired";
    public const string InstrumentAgentRevoked = "Instrument.AgentRevoked";
    public const string InstrumentAgentTimeZoneUnknown = "Instrument.AgentTimeZoneUnknown";
    public const string InstrumentAgentEquipmentAlreadyBoundToAgent = "Instrument.AgentEquipmentAlreadyBoundToAgent";
    public const string InstrumentAgentEquipmentDuplicateInRequest = "Instrument.AgentEquipmentDuplicateInRequest";
    public const string InstrumentEquipmentAlreadyHasActiveAgent = "Instrument.EquipmentAlreadyHasActiveAgent";
    public const string InstrumentEquipmentCodeTooLongForAgent = "Instrument.EquipmentCodeTooLongForAgent";
    public const string InstrumentEquipmentNotHplc = "Instrument.EquipmentNotHplc";
    public const string InstrumentEquipmentTypeNotSupported = "Instrument.EquipmentTypeNotSupported";
    public const string InstrumentFormatConfigInvalidJson = "Instrument.FormatConfigInvalidJson";
    public const string InstrumentFormatDuplicateName = "Instrument.FormatDuplicateName";
    public const string InstrumentFormatKindInvalid = "Instrument.FormatKindInvalid";
    public const string InstrumentFormatNameRequired = "Instrument.FormatNameRequired";
    public const string InstrumentFormatNameTooLong = "Instrument.FormatNameTooLong";
    public const string InstrumentFormatNotFound = "Instrument.FormatNotFound";
    public const string InstrumentFormatParserKeyInvalid = "Instrument.FormatParserKeyInvalid";
    public const string InstrumentFormatParserKindMismatch = "Instrument.FormatParserKindMismatch";
    public const string InstrumentFormatRegexInvalid = "Instrument.FormatRegexInvalid";
    public const string InstrumentFormatRegexRequired = "Instrument.FormatRegexRequired";
    public const string InstrumentFormatSampleRequired = "Instrument.FormatSampleRequired";
    public const string InstrumentIngestAgentClockInvalid = "Instrument.IngestAgentClockInvalid";
    public const string InstrumentIngestFormUnreadable = "Instrument.IngestFormUnreadable";
    public const string InstrumentIngestInjectionNumberRequired = "Instrument.IngestInjectionNumberRequired";
    public const string InstrumentIngestMultipartRequired = "Instrument.IngestMultipartRequired";
    public const string InstrumentIngestReportFileRequired = "Instrument.IngestReportFileRequired";
    public const string InstrumentInvalidTestEmailAddress = "Instrument.InvalidTestEmailAddress";
    public const string InstrumentManifestTooLarge = "Instrument.ManifestTooLarge";
    public const string InstrumentNoCriticalAlertRecipients = "Instrument.NoCriticalAlertRecipients";
    public const string InstrumentOperatorNameTooLong = "Instrument.OperatorNameTooLong";
    public const string InstrumentReportFileEmpty = "Instrument.ReportFileEmpty";
    public const string InstrumentReportFileNameInvalid = "Instrument.ReportFileNameInvalid";
    public const string InstrumentReportFileTooLarge = "Instrument.ReportFileTooLarge";
    public const string InstrumentReportHashFormat = "Instrument.ReportHashFormat";
    public const string InstrumentReportHashMismatch = "Instrument.ReportHashMismatch";
    public const string InstrumentReportNotFoundForHash = "Instrument.ReportNotFoundForHash";
    public const string InstrumentSequenceNameInvalid = "Instrument.SequenceNameInvalid";
    public const string InstrumentStorageProbeReadMismatch = "Instrument.StorageProbeReadMismatch";
    public const string InstrumentUnknownTimeZone = "Instrument.UnknownTimeZone";

    private static Dictionary<string, string[]> InstrumentParameters() => new()
    {
        [InstrumentAcquisitionTimeFormat] = ["format"],
        [InstrumentAcquisitionYearRange] = ["minYear", "maxYear"],
        [InstrumentAgentNameRequired] = [],
        [InstrumentAgentNotFound] = ["agentId"],
        [InstrumentAgentRevokeReasonRequired] = [],
        [InstrumentAgentRevoked] = ["agentCode"],
        [InstrumentAgentTimeZoneUnknown] = ["timeZoneId"],
        [InstrumentAgentEquipmentAlreadyBoundToAgent] = ["equipmentCode", "agentCode"],
        [InstrumentAgentEquipmentDuplicateInRequest] = ["equipmentId"],
        [InstrumentEquipmentAlreadyHasActiveAgent] = ["agentCode", "equipmentCode"],
        [InstrumentEquipmentCodeTooLongForAgent] = ["equipmentCode", "length", "maxLength"],
        [InstrumentEquipmentNotHplc] = ["equipmentCode"],
        [InstrumentEquipmentTypeNotSupported] = ["equipmentCode", "equipmentType"],
        [InstrumentFormatConfigInvalidJson] = [],
        [InstrumentFormatDuplicateName] = ["name"],
        [InstrumentFormatKindInvalid] = [],
        [InstrumentFormatNameRequired] = [],
        [InstrumentFormatNameTooLong] = ["maxLength"],
        [InstrumentFormatNotFound] = ["formatId"],
        [InstrumentFormatParserKeyInvalid] = ["parserKey"],
        [InstrumentFormatParserKindMismatch] = ["parserKey", "kind"],
        [InstrumentFormatRegexInvalid] = ["error"],
        [InstrumentFormatRegexRequired] = [],
        [InstrumentFormatSampleRequired] = [],
        [InstrumentIngestAgentClockInvalid] = [],
        [InstrumentIngestFormUnreadable] = ["error"],
        [InstrumentIngestInjectionNumberRequired] = [],
        [InstrumentIngestMultipartRequired] = [],
        [InstrumentIngestReportFileRequired] = [],
        [InstrumentInvalidTestEmailAddress] = [],
        [InstrumentManifestTooLarge] = ["maxMb"],
        [InstrumentNoCriticalAlertRecipients] = ["settingKey"],
        [InstrumentOperatorNameTooLong] = [],
        [InstrumentReportFileEmpty] = [],
        [InstrumentReportFileNameInvalid] = [],
        [InstrumentReportFileTooLarge] = ["maxMb"],
        [InstrumentReportHashFormat] = [],
        [InstrumentReportHashMismatch] = [],
        [InstrumentReportNotFoundForHash] = [],
        [InstrumentSequenceNameInvalid] = [],
        [InstrumentStorageProbeReadMismatch] = [],
        [InstrumentUnknownTimeZone] = ["timeZoneId"],
    };
}
