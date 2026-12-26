using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.SignatureRequests;

// A change waiting for the second signature, for the notice on the record's own screen. EntityType and EntityId
// name the record the request is filed under.
public sealed record PendingSignatureRequest(
    int RequestId, SignatureRequestKind Kind, int RequestedByUserId, string RequestedBy, DateTime RequestedAtUtc,
    string EntityType, int EntityId);

// The waiting requests of the records a screen shows, always in one query for the whole list.
public static class SignatureRequestNotices
{
    // A record has at most one waiting request as a target (the target index).
    public static async Task<Dictionary<int, PendingSignatureRequest>> ByTargetAsync(
        IMicroLimsDbContext db, string entityType, int[] entityIds, CancellationToken ct = default)
    {
        if (entityIds.Length == 0)
            return new Dictionary<int, PendingSignatureRequest>();
        var rows = await (
            from target in db.SignatureRequestTargets.AsNoTracking()
            join request in db.SignatureRequests.AsNoTracking() on target.SignatureRequestId equals request.Id
            join user in db.Users.AsNoTracking() on request.RequestedByUserId equals user.Id
            where target.IsWaiting && target.EntityType == entityType && entityIds.Contains(target.EntityId)
            select new
            {
                TargetId = target.EntityId, request.Id, request.Kind, request.RequestedByUserId, user.FullName,
                request.RequestedAtUtc, request.EntityType, request.EntityId
            }).ToListAsync(ct);
        return rows.ToDictionary(r => r.TargetId, r => new PendingSignatureRequest(
            r.Id, r.Kind, r.RequestedByUserId, r.FullName, r.RequestedAtUtc, r.EntityType, r.EntityId));
    }

    // Every waiting request about a sample: void, customer, laboratory and identity replacements.
    // Identity replacements belonging to a section outside readableSectionIds are left out.
    public static async Task<ILookup<int, PendingSignatureRequest>> BySampleAsync(
        IMicroLimsDbContext db, int[] sampleIds, CancellationToken ct = default,
        IReadOnlyCollection<int>? readableSectionIds = null)
    {
        var sectionArray = readableSectionIds?.ToArray();
        var rows = sampleIds.Length == 0 ? [] : await (
            from request in db.SignatureRequests.AsNoTracking()
            join user in db.Users.AsNoTracking() on request.RequestedByUserId equals user.Id
            where request.Status == SignatureRequestStatus.Waiting
                && request.SampleId != null && sampleIds.Contains(request.SampleId.Value)
                && (request.Kind != SignatureRequestKind.IdentificationReplacement
                    || sectionArray == null
                    || (request.SectionId != null && sectionArray.Contains(request.SectionId.Value)))
            orderby request.RequestedAtUtc, request.Id
            select new
            {
                SampleId = request.SampleId!.Value, request.Id, request.Kind, request.RequestedByUserId, user.FullName,
                request.RequestedAtUtc, request.EntityType, request.EntityId
            }).ToListAsync(ct);
        return rows.ToLookup(r => r.SampleId, r => new PendingSignatureRequest(
            r.Id, r.Kind, r.RequestedByUserId, r.FullName, r.RequestedAtUtc, r.EntityType, r.EntityId));
    }
}
