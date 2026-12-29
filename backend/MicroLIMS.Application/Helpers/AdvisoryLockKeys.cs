namespace MicroLIMS.Application.Helpers;

// PostgreSQL advisory lock keys for number generation. Values are chosen once and
// never reused or changed. A lock must cover generating the number and inserting
// the row in one transaction.
public static class AdvisoryLockKeys
{
    public const long SampleNumber = 7_300_000_001L;
    public const long OosNumber = 7_300_000_002L;
    public const long QualityDeviation = 7_300_000_003L;
    public const long QualityCapa = 7_300_000_004L;
    public const long QualityChangeControl = 7_300_000_005L;
    public const long QualityComplaint = 7_300_000_006L;
    public const long StabilityProtocol = 7_300_000_007L;
    public const long Isolate = 7_300_000_008L;
    public const long RetainedSample = 7_300_000_009L;
    public const long DisposalRequest = 7_300_000_010L;
    public const long EmTrendExecution = 7_300_000_013L;
    public const long EmSeasons = 7_300_000_014L;
    public const long EmGradeMapping = 7_300_000_012L;
    public const long QualityOverdueWorker = 7_300_000_011L;
    public const long WorkingHours = 7_300_000_015L;

    // Class of the two-integer advisory lock (class, sample id) that separates a void from the writers of a sample
    // (G88). The two-integer space is separate from the single-bigint keys above, so it cannot collide with them.
    public const int SampleVoidClass = 73_000_088;

    // Class of the two-integer advisory lock (class, sample id) that serializes SignatureRequest submission
    // against concurrent ERP outbox claims without risking an AB/BA deadlock with Samples row locks.
    public const int SignatureRequestOutboxClass = 73_000_089;
}
