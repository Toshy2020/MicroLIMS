namespace MicroLIMS.Shared.Messages;

public static partial class MessageCodes
{
    public const string EvidencePhotoPendingTargetAlreadyRecorded = "EvidencePhoto.PendingTargetAlreadyRecorded";
    public const string EvidencePhotoRequired = "EvidencePhoto.Required";
    public const string EvidencePhotoNotFound = "EvidencePhoto.NotFound";
    public const string EvidencePhotoFileTooLarge = "EvidencePhoto.FileTooLarge";
    public const string EvidencePhotoFileEmpty = "EvidencePhoto.FileEmpty";
    public const string EvidencePhotoUnsupportedFileType = "EvidencePhoto.UnsupportedFileType";
    public const string EvidencePhotoContentTypeMismatch = "EvidencePhoto.ContentTypeMismatch";
    public const string EvidencePhotoInvalidContent = "EvidencePhoto.InvalidContent";
    public const string EvidencePhotoInvalidImage = "EvidencePhoto.InvalidImage";
    public const string EvidencePhotoInvalidTarget = "EvidencePhoto.InvalidTarget";
    public const string EvidencePhotoTargetNotFound = "EvidencePhoto.TargetNotFound";
    public const string EvidencePhotoSectionClosed = "EvidencePhoto.SectionClosed";
    public const string EvidencePhotoMediaEvaluationCompleted = "EvidencePhoto.MediaEvaluationCompleted";
    public const string EvidencePhotoAddedLaterReasonRequired = "EvidencePhoto.AddedLaterReasonRequired";
    public const string EvidencePhotoAddedLaterReasonUnexpected = "EvidencePhoto.AddedLaterReasonUnexpected";
    public const string EvidencePhotoCaptionTooLong = "EvidencePhoto.CaptionTooLong";
    public const string EvidencePhotoDeviceTimeTooLong = "EvidencePhoto.DeviceTimeTooLong";
    public const string EvidencePhotoVoidReasonRequired = "EvidencePhoto.VoidReasonRequired";
    public const string EvidencePhotoAlreadyVoided = "EvidencePhoto.AlreadyVoided";
    public const string EvidencePhotoFileMissing = "EvidencePhoto.FileMissing";
    public const string EvidencePhotoIntegrityFailed = "EvidencePhoto.IntegrityFailed";
    public const string EvidencePhotoStepTypeNotSupported = "EvidencePhoto.StepTypeNotSupported";

    private static Dictionary<string, string[]> EvidencePhotoParameters() => new()
    {
        [EvidencePhotoPendingTargetAlreadyRecorded] = [],
        [EvidencePhotoRequired] = [],
        [EvidencePhotoNotFound] = ["photoId"],
        [EvidencePhotoFileTooLarge] = ["maxMb"],
        [EvidencePhotoFileEmpty] = [],
        [EvidencePhotoUnsupportedFileType] = ["extension"],
        [EvidencePhotoContentTypeMismatch] = ["contentType", "extension"],
        [EvidencePhotoInvalidContent] = [],
        [EvidencePhotoInvalidImage] = [],
        [EvidencePhotoInvalidTarget] = [],
        [EvidencePhotoTargetNotFound] = [],
        [EvidencePhotoSectionClosed] = [],
        [EvidencePhotoMediaEvaluationCompleted] = [],
        [EvidencePhotoAddedLaterReasonRequired] = [],
        [EvidencePhotoAddedLaterReasonUnexpected] = [],
        [EvidencePhotoCaptionTooLong] = [],
        [EvidencePhotoDeviceTimeTooLong] = [],
        [EvidencePhotoVoidReasonRequired] = [],
        [EvidencePhotoAlreadyVoided] = [],
        [EvidencePhotoFileMissing] = [],
        [EvidencePhotoIntegrityFailed] = [],
        [EvidencePhotoStepTypeNotSupported] = [],
    };
}
