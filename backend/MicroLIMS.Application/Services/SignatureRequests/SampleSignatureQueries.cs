using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.SignatureRequests;

public static class SampleSignatureQueries
{
    // The one definition of "the signatures of a sample record", for every screen and report: the signatures made
    // on the sample itself, and both signatures of a signature request on it once that request is Signed. The
    // requester's signature of a waiting, refused, withdrawn or outdated request is never one of them.
    public static IQueryable<ElectronicSignature> SignaturesOfSample(this IMicroLimsDbContext db, int sampleId) =>
        db.ElectronicSignatures.Where(s => (s.EntityType == ReviewEntityTypes.Sample && s.EntityId == sampleId)
            || (s.EntityType == nameof(SignatureRequest) && db.SignatureRequests.Any(r =>
                r.Id == s.EntityId && r.SampleId == sampleId && r.Status == SignatureRequestStatus.Signed
                && (r.FirstSignatureId == s.Id || r.SecondSignatureId == s.Id))));

    // The same for an identification attempt: its own signatures and those of a signed replacement request.
    public static IQueryable<ElectronicSignature> SignaturesOfAttempt(this IMicroLimsDbContext db, int attemptId) =>
        db.ElectronicSignatures.Where(s => (s.EntityType == nameof(IdentificationAttempt) && s.EntityId == attemptId)
            || (s.EntityType == nameof(SignatureRequest) && db.SignatureRequests.Any(r =>
                r.Id == s.EntityId && r.Kind == SignatureRequestKind.IdentificationReplacement && r.EntityId == attemptId
                && r.Status == SignatureRequestStatus.Signed
                && (r.FirstSignatureId == s.Id || r.SecondSignatureId == s.Id))));
}
