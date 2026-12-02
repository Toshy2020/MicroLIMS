namespace MicroLIMS.Shared.Messages;

// Erp.* refusal codes and the placeholders their sentences use (see MessageCodes.cs).
public static partial class MessageCodes
{
    public const string ErpClientCodeRequired = "Erp.ClientCodeRequired";
    public const string ErpClientCodeInvalid = "Erp.ClientCodeInvalid";
    public const string ErpClientDuplicateCode = "Erp.ClientDuplicateCode";
    public const string ErpClientNameRequired = "Erp.ClientNameRequired";
    public const string ErpClientNameTooLong = "Erp.ClientNameTooLong";
    public const string ErpClientKindInvalid = "Erp.ClientKindInvalid";
    public const string ErpClientExpiryInPast = "Erp.ClientExpiryInPast";
    public const string ErpClientNotFound = "Erp.ClientNotFound";
    public const string ErpClientRevoked = "Erp.ClientRevoked";
    public const string ErpClientKeyNotFound = "Erp.ClientKeyNotFound";
    public const string ErpClientKeyAlreadyRevoked = "Erp.ClientKeyAlreadyRevoked";
    public const string ErpClientOverlapNegative = "Erp.ClientOverlapNegative";
    public const string ErpClientRevokeReasonRequired = "Erp.ClientRevokeReasonRequired";
    public const string ErpClientRevokeReasonTooLong = "Erp.ClientRevokeReasonTooLong";

    public const string ErpPlantRequired = "Erp.PlantRequired";
    public const string ErpPlantTooLong = "Erp.PlantTooLong";
    public const string ErpSectionNotFound = "Erp.SectionNotFound";
    public const string ErpSectionInactive = "Erp.SectionInactive";
    public const string ErpPlantMappingDuplicate = "Erp.PlantMappingDuplicate";
    public const string ErpPlantMappingNotFound = "Erp.PlantMappingNotFound";

    public const string ErpSapCategoryRequired = "Erp.SapCategoryRequired";
    public const string ErpSapCategoryTooLong = "Erp.SapCategoryTooLong";
    public const string ErpSampleCategoryInvalid = "Erp.SampleCategoryInvalid";
    public const string ErpCategoryMappingDuplicate = "Erp.CategoryMappingDuplicate";
    public const string ErpCategoryMappingNotFound = "Erp.CategoryMappingNotFound";

    public const string ErpDecisionInvalid = "Erp.DecisionInvalid";
    public const string ErpSapCodeRequired = "Erp.SapCodeRequired";
    public const string ErpSapCodeTooLong = "Erp.SapCodeTooLong";
    public const string ErpDecisionMappingDuplicate = "Erp.DecisionMappingDuplicate";
    public const string ErpDecisionMappingNotFound = "Erp.DecisionMappingNotFound";

    public const string ErpTestCodeRequired = "Erp.TestCodeRequired";
    public const string ErpTestCodeTooLong = "Erp.TestCodeTooLong";
    public const string ErpTestDefinitionNotFound = "Erp.TestDefinitionNotFound";
    public const string ErpParameterNameTooLong = "Erp.ParameterNameTooLong";
    public const string ErpCharacteristicRequired = "Erp.CharacteristicRequired";
    public const string ErpCharacteristicTooLong = "Erp.CharacteristicTooLong";
    public const string ErpCharacteristicMappingDuplicate = "Erp.CharacteristicMappingDuplicate";
    public const string ErpCharacteristicMappingNotFound = "Erp.CharacteristicMappingNotFound";

    public const string ErpMessageIdRequired = "Erp.MessageIdRequired";
    public const string ErpMessageIdTooLong = "Erp.MessageIdTooLong";
    public const string ErpMessageTypeRequired = "Erp.MessageTypeRequired";
    public const string ErpMessageTypeTooLong = "Erp.MessageTypeTooLong";
    public const string ErpInboxMessageNotFound = "Erp.InboxMessageNotFound";
    public const string ErpInboxReprocessChanged = "Erp.InboxReprocessChanged";
    public const string ErpInboxNotRefused = "Erp.InboxNotRefused";
    public const string ErpOutboxMessageNotFound = "Erp.OutboxMessageNotFound";
    public const string ErpOutboxNotAwaitingAgent = "Erp.OutboxNotAwaitingAgent";
    public const string ErpOutboxAgentMismatch = "Erp.OutboxAgentMismatch";
    public const string ErpOutboxAttachmentHashMismatch = "Erp.OutboxAttachmentHashMismatch";
    public const string ErpOutboxNotFailed = "Erp.OutboxNotFailed";
    public const string ErpInboundProcessingFailed = "Erp.InboundProcessingFailed";
    public const string ErpInboundTransientFailure = "Erp.InboundTransientFailure";
    public const string ErpPostCommitNotificationFailed = "Erp.PostCommitNotificationFailed";

    public const string ErpExpectedSampleNotFound = "Erp.ExpectedSampleNotFound";
    public const string ErpExpectedSampleOutsideScope = "Erp.ExpectedSampleOutsideScope";
    public const string ErpExpectedSampleCancelled = "Erp.ExpectedSampleCancelled";
    public const string ErpExpectedSampleAlreadyReceived = "Erp.ExpectedSampleAlreadyReceived";
    public const string ErpExpectedSampleChanged = "Erp.ExpectedSampleChanged";
    public const string ErpExpectedSampleControlNumberConflict = "Erp.ExpectedSampleControlNumberConflict";

    public const string ErpLinkedSampleLotNumberRequired = "Erp.LinkedSampleLotNumberRequired";
    public const string ErpDecisionMappingMissing = "Erp.DecisionMappingMissing";
    public const string ErpResultsNoMappedResults = "Erp.ResultsNoMappedResults";
    public const string ErpResultsDuplicateCharacteristic = "Erp.ResultsDuplicateCharacteristic";

    public const string ErpCorrectionApprovalRequired = "Erp.CorrectionApprovalRequired";
    public const string ErpCorrectionActingUserRequired = "Erp.CorrectionActingUserRequired";
    public const string ErpCorrectionQaUsernameRequired = "Erp.CorrectionQaUsernameRequired";
    public const string ErpCorrectionQaPasswordRequired = "Erp.CorrectionQaPasswordRequired";
    public const string ErpCorrectionReasonRequired = "Erp.CorrectionReasonRequired";
    public const string ErpCorrectionReasonTooLong = "Erp.CorrectionReasonTooLong";
    public const string ErpCorrectionApproverUnauthorized = "Erp.CorrectionApproverUnauthorized";
    public const string ErpCorrectionSelfApprovalRefused = "Erp.CorrectionSelfApprovalRefused";
    public const string ErpCorrectionOriginalApproverRefused = "Erp.CorrectionOriginalApproverRefused";

    public const string ErpOutboxNotHeld = "Erp.OutboxNotHeld";
    public const string ErpOutboxReleaseReasonRequired = "Erp.OutboxReleaseReasonRequired";
    public const string ErpOutboxReleaseReasonTooLong = "Erp.OutboxReleaseReasonTooLong";
    public const string ErpOutboxReleaseSampleNotDecided = "Erp.OutboxReleaseSampleNotDecided";
    public const string ErpOutboxReleaseOpenTaskExists = "Erp.OutboxReleaseOpenTaskExists";
    public const string ErpOutboxReleaseCertificateIncomplete = "Erp.OutboxReleaseCertificateIncomplete";

    public const string ErpManualTaskNotFound = "Erp.ManualTaskNotFound";
    public const string ErpManualTaskAlreadyClosed = "Erp.ManualTaskAlreadyClosed";
    public const string ErpManualTaskCloseCommentRequired = "Erp.ManualTaskCloseCommentRequired";
    public const string ErpManualTaskCloseCommentTooLong = "Erp.ManualTaskCloseCommentTooLong";

    private static Dictionary<string, string[]> ErpParameters() => new()
    {
        [ErpClientCodeRequired] = [],
        [ErpClientCodeInvalid] = ["maxLength"],
        [ErpClientDuplicateCode] = ["code"],
        [ErpClientNameRequired] = [],
        [ErpClientNameTooLong] = ["maxLength"],
        [ErpClientKindInvalid] = [],
        [ErpClientExpiryInPast] = [],
        [ErpClientNotFound] = ["clientId"],
        [ErpClientRevoked] = ["clientCode"],
        [ErpClientKeyNotFound] = ["keyId"],
        [ErpClientKeyAlreadyRevoked] = [],
        [ErpClientOverlapNegative] = [],
        [ErpClientRevokeReasonRequired] = [],
        [ErpClientRevokeReasonTooLong] = ["maxLength"],
        [ErpPlantRequired] = [],
        [ErpPlantTooLong] = ["maxLength"],
        [ErpSectionNotFound] = ["sectionId"],
        [ErpSectionInactive] = ["sectionCode"],
        [ErpPlantMappingDuplicate] = ["plant", "sectionCode"],
        [ErpPlantMappingNotFound] = ["mappingId"],
        [ErpSapCategoryRequired] = [],
        [ErpSapCategoryTooLong] = ["maxLength"],
        [ErpSampleCategoryInvalid] = [],
        [ErpCategoryMappingDuplicate] = ["sapCategory"],
        [ErpCategoryMappingNotFound] = ["mappingId"],
        [ErpDecisionInvalid] = [],
        [ErpSapCodeRequired] = [],
        [ErpSapCodeTooLong] = ["maxLength"],
        [ErpDecisionMappingDuplicate] = ["decision"],
        [ErpDecisionMappingNotFound] = ["mappingId"],
        [ErpTestCodeRequired] = [],
        [ErpTestCodeTooLong] = ["maxLength"],
        [ErpTestDefinitionNotFound] = ["testCode"],
        [ErpParameterNameTooLong] = ["maxLength"],
        [ErpCharacteristicRequired] = [],
        [ErpCharacteristicTooLong] = ["maxLength"],
        [ErpCharacteristicMappingDuplicate] = ["testCode"],
        [ErpCharacteristicMappingNotFound] = ["mappingId"],
        [ErpMessageIdRequired] = [],
        [ErpMessageIdTooLong] = ["maxLength"],
        [ErpMessageTypeRequired] = [],
        [ErpMessageTypeTooLong] = ["maxLength"],
        [ErpInboxMessageNotFound] = ["inboxMessageId"],
        [ErpInboxNotRefused] = [],
        [ErpInboxReprocessChanged] = [],
        [ErpOutboxMessageNotFound] = ["messageId"],
        [ErpOutboxNotAwaitingAgent] = [],
        [ErpOutboxAgentMismatch] = [],
        [ErpOutboxAttachmentHashMismatch] = [],
        [ErpOutboxNotFailed] = [],
        [ErpInboundProcessingFailed] = [],
        [ErpInboundTransientFailure] = [],
        [ErpPostCommitNotificationFailed] = [],
        [ErpExpectedSampleNotFound] = [],
        [ErpExpectedSampleOutsideScope] = [],
        [ErpExpectedSampleCancelled] = [],
        [ErpExpectedSampleAlreadyReceived] = [],
        [ErpExpectedSampleChanged] = [],
        [ErpExpectedSampleControlNumberConflict] = [],
        [ErpLinkedSampleLotNumberRequired] = [],
        [ErpDecisionMappingMissing] = ["decision"],
        [ErpResultsNoMappedResults] = [],
        [ErpResultsDuplicateCharacteristic] = ["characteristic"],
        [ErpCorrectionApprovalRequired] = [],
        [ErpCorrectionActingUserRequired] = [],
        [ErpCorrectionQaUsernameRequired] = [],
        [ErpCorrectionQaPasswordRequired] = [],
        [ErpCorrectionReasonRequired] = [],
        [ErpCorrectionReasonTooLong] = ["maxLength"],
        [ErpCorrectionApproverUnauthorized] = [],
        [ErpCorrectionSelfApprovalRefused] = [],
        [ErpCorrectionOriginalApproverRefused] = [],
        [ErpOutboxNotHeld] = [],
        [ErpOutboxReleaseReasonRequired] = [],
        [ErpOutboxReleaseReasonTooLong] = ["maxLength"],
        [ErpOutboxReleaseSampleNotDecided] = [],
        [ErpOutboxReleaseOpenTaskExists] = [],
        [ErpOutboxReleaseCertificateIncomplete] = [],
        [ErpManualTaskNotFound] = ["taskId"],
        [ErpManualTaskAlreadyClosed] = [],
        [ErpManualTaskCloseCommentRequired] = [],
        [ErpManualTaskCloseCommentTooLong] = ["maxLength"],
    };
}
