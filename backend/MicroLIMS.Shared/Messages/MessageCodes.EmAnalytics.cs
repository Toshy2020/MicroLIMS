namespace MicroLIMS.Shared.Messages;

public static partial class MessageCodes
{
    public const string EmAreaAccessDenied = "EmAnalytics.AreaAccessDenied";
    public const string EmAreaInvalid = "EmAnalytics.AreaInvalid";
    public const string EmAreaNotFound = "EmAnalytics.AreaNotFound";
    public const string EmDrawingNotFound = "EmAnalytics.DrawingNotFound";
    public const string EmDrawingPdfUnsupported = "EmAnalytics.DrawingPdfUnsupported";
    public const string EmDrawingSize = "EmAnalytics.DrawingSize";
    public const string EmDrawingType = "EmAnalytics.DrawingType";
    public const string EmExcursionReadingUnrecorded = "EmAnalytics.ExcursionReadingUnrecorded";
    public const string EmExcursionReadingInvalid = "EmAnalytics.ExcursionReadingInvalid";
    public const string EmExcursionSourceInvalid = "EmAnalytics.ExcursionSourceInvalid";
    public const string EmGradeDuplicate = "EmAnalytics.GradeDuplicate";
    public const string EmGradeInUse = "EmAnalytics.GradeInUse";
    public const string EmGradeVersionRequired = "EmAnalytics.GradeVersionRequired";
    public const string EmGradeInvalid = "EmAnalytics.GradeInvalid";
    public const string EmGradeMappingComplete = "EmAnalytics.GradeMappingComplete";
    public const string EmGradeMappingInvalid = "EmAnalytics.GradeMappingInvalid";
    public const string EmGradeNotFound = "EmAnalytics.GradeNotFound";
    public const string EmMarkerDuplicate = "EmAnalytics.MarkerDuplicate";
    public const string EmMarkerInvalid = "EmAnalytics.MarkerInvalid";
    public const string EmMarkerNotFound = "EmAnalytics.MarkerNotFound";
    public const string EmPeriodInvalid = "EmAnalytics.PeriodInvalid";

    private static Dictionary<string, string[]> EmAnalyticsParameters() => new()
    {
        [EmAreaAccessDenied] = [],
        [EmAreaInvalid] = [],
        [EmAreaNotFound] = [],
        [EmDrawingNotFound] = [],
        [EmDrawingPdfUnsupported] = [],
        [EmDrawingSize] = [],
        [EmDrawingType] = [],
        [EmExcursionReadingUnrecorded] = [],
        [EmExcursionReadingInvalid] = [],
        [EmExcursionSourceInvalid] = [],
        [EmGradeDuplicate] = [],
        [EmGradeInUse] = [],
        [EmGradeVersionRequired] = [],
        [EmGradeInvalid] = [],
        [EmGradeMappingComplete] = [],
        [EmGradeMappingInvalid] = [],
        [EmGradeNotFound] = [],
        [EmMarkerDuplicate] = [],
        [EmMarkerInvalid] = [],
        [EmMarkerNotFound] = [],
        [EmPeriodInvalid] = [],
    };
}
