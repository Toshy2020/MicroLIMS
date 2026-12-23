using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services.PublicApi;

public sealed record ChangeSampleCustomerRequest(int? CustomerId, string Reason, PostDecisionApproval? QaApproval = null);
public sealed record SampleCustomerDto(int SampleId, int? CustomerId, uint Version);

public sealed class SampleCustomerService(
    IMicroLimsDbContext db, IUserSectionScopeService scope, PostDecisionCorrectionGate postDecisionGate)
{
    public Task<SampleCustomerDto> ChangeAsync(
        int sampleId, ChangeSampleCustomerRequest request, int userId, string? ipAddress, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(db, () => ChangeCoreAsync(sampleId, request, userId, ipAddress, ct), ct);

    private async Task<SampleCustomerDto> ChangeCoreAsync(
        int sampleId, ChangeSampleCustomerRequest request, int userId, string? ipAddress, CancellationToken ct)
    {
        var reason = request.Reason?.Trim();
        if (string.IsNullOrEmpty(reason))
            throw new BusinessRuleException(MessageCodes.SampleCorrectionReasonRequired, "A reason for the correction is required.");

        await OosGate.LockSampleDecisionAsync(db, sampleId, ct);
        await scope.EnsureSampleAccessAsync(userId, sampleId, ct: ct);
        var sample = await db.Samples.SingleOrDefaultAsync(s => s.Id == sampleId, ct)
            ?? throw new NotFoundException(MessageCodes.SampleNotFound, "The sample could not be found.",
                new Dictionary<string, string> { ["sampleId"] = sampleId.ToString(System.Globalization.CultureInfo.InvariantCulture) });
        RecordVersion.EnsureCurrent(db, sample);
        ClosedSampleGuard.EnsureNotVoided(sample.Status);

        if (sample.CustomerId == request.CustomerId)
            return new SampleCustomerDto(sample.Id, sample.CustomerId, sample.Version);

        var decided = sample.Status is SampleStatus.Approved or SampleStatus.Rejected
            || await db.ArchivedRecords.AsNoTracking().AnyAsync(
                a => a.EntityType == ReviewEntityTypes.Sample && a.EntityId == sample.Id, ct)
            || (sample.ExpectedSampleId is not null && await db.IntegrationOutboxMessages.AsNoTracking().AnyAsync(
                m => m.SampleId == sample.Id && m.Channel == IntegrationOutboxChannel.Erp && m.Type == "UsageDecision", ct));
        if (decided && !await db.Users.AsNoTracking().AnyAsync(
                u => u.Id == userId && u.IsActive && u.Role != null && u.Role.IsActive && u.Role.Type == RoleType.SectionHead, ct))
            throw new CodedAccessDeniedException(MessageCodes.CustomerChangeSectionHeadRequired,
                "A Section Head must make a post-decision customer correction.");

        await CustomerService.EnsureActiveAsync(db, request.CustomerId, ct);
        db.CurrentUserId = userId;
        await postDecisionGate.EnsureAllowedAsync(sampleId, PostDecisionChangeKind.CustomerChange, request.QaApproval, ipAddress, ct);

        db.SetNextAuditReason(sample, reason);
        sample.CustomerId = request.CustomerId;
        await db.SaveChangesAsync(ct);

        return new SampleCustomerDto(sample.Id, sample.CustomerId, sample.Version);
    }
}
