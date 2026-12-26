using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.SignatureRequests;

public static class SampleSignatureQueries
{
    // The one definition of "the signatures of a sample record", for every screen and report: the signatures made
    // on the sample itself, and both signatures of a signature request on it once that request is Signed. Starts
    // from the sample's own signed requests rather than scanning all request signatures.
    public static IQueryable<ElectronicSignature> SignaturesOfSample(this IMicroLimsDbContext db, int sampleId)
    {
        var signed = db.SignatureRequests
            .Where(r => r.SampleId == sampleId && r.Status == SignatureRequestStatus.Signed);
        var requestSigIds = signed.Where(r => r.FirstSignatureId != null).Select(r => r.FirstSignatureId!.Value)
            .Concat(signed.Where(r => r.SecondSignatureId != null).Select(r => r.SecondSignatureId!.Value));
        return db.ElectronicSignatures.Where(s =>
            (s.EntityType == ReviewEntityTypes.Sample && s.EntityId == sampleId)
            || requestSigIds.Contains(s.Id));
    }

    // The same for an identification attempt: its own signatures and those of a signed replacement request.
    public static IQueryable<ElectronicSignature> SignaturesOfAttempt(this IMicroLimsDbContext db, int attemptId)
    {
        var signed = db.SignatureRequests.Where(r =>
            r.Kind == SignatureRequestKind.IdentificationReplacement && r.EntityId == attemptId
            && r.Status == SignatureRequestStatus.Signed);
        var requestSigIds = signed.Where(r => r.FirstSignatureId != null).Select(r => r.FirstSignatureId!.Value)
            .Concat(signed.Where(r => r.SecondSignatureId != null).Select(r => r.SecondSignatureId!.Value));
        return db.ElectronicSignatures.Where(s =>
            (s.EntityType == nameof(IdentificationAttempt) && s.EntityId == attemptId)
            || requestSigIds.Contains(s.Id));
    }

    // Signatures of a target record (such as a MonitoringOccurrence or every MonitoringDeviation in a batch closure)
    // including both signatures of any Signed request covering that target via SignatureRequestTargets.
    public static IQueryable<ElectronicSignature> SignaturesOfTarget(this IMicroLimsDbContext db, string entityType, int entityId)
    {
        var signed = db.SignatureRequests.Where(r => r.Status == SignatureRequestStatus.Signed
            && ((r.EntityType == entityType && r.EntityId == entityId)
                || r.Targets.Any(t => t.EntityType == entityType && t.EntityId == entityId)));
        var requestSigIds = signed.Where(r => r.FirstSignatureId != null).Select(r => r.FirstSignatureId!.Value)
            .Concat(signed.Where(r => r.SecondSignatureId != null).Select(r => r.SecondSignatureId!.Value));
        return db.ElectronicSignatures.Where(s =>
            (s.EntityType == entityType && s.EntityId == entityId)
            || requestSigIds.Contains(s.Id));
    }
}
