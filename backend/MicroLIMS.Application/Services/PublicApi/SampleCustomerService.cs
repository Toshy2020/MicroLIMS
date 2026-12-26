using System.Text.Json;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Application.Services.SignatureRequests;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services.PublicApi;

public sealed record ChangeSampleCustomerRequest(int? CustomerId, string Reason, bool? ExpectedQaRequired = null);
public sealed record SampleCustomerDto(int SampleId, int? CustomerId, uint Version);
public sealed record SampleCustomerOutcome(bool Waiting, SampleCustomerDto? Result, SignatureRequestDto? Request);

public sealed class SampleCustomerService(
    IMicroLimsDbContext db,
    IUserSectionScopeService scope,
    SignatureRequestService? signatureRequests = null)
{
    public Task<SampleCustomerOutcome> ChangeAsync(
        int sampleId, ChangeSampleCustomerRequest request, int userId, string? ipAddress, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(db, () => ChangeCoreAsync(sampleId, request, userId, ipAddress, ct), ct);

    private async Task<SampleCustomerOutcome> ChangeCoreAsync(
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
        var (qaRequired, _) = await PostDecisionCorrectionGate.RequiresQaApprovalAsync(
            db, sampleId, PostDecisionChangeKind.CustomerChange, null, ct);
        if (request.ExpectedQaRequired is bool expectedQa && expectedQa != qaRequired)
            throw new BusinessRuleException(
                MessageCodes.SignatureRequestMeaningChanged,
                "Whether QA approval is required changed because the sample state changed. Reload and try again.");
        RecordVersion.EnsureCurrent(db, sample);
        ClosedSampleGuard.EnsureNotVoided(sample.Status);

        if (sample.CustomerId == request.CustomerId)
            return new SampleCustomerOutcome(false, new SampleCustomerDto(sample.Id, sample.CustomerId, sample.Version), null);

        await CheckCustomerRulesAsync(db, sample, request.CustomerId, userId, ct);

        if (qaRequired)
        {
            if (signatureRequests is null)
                throw new BusinessRuleException(
                    MessageCodes.ErpCorrectionApprovalRequired,
                    "QA approval is required to modify an ERP-linked sample after its final decision.");

            // Bind to the record version the requester saw.
            RecordVersion.EnsureCurrent(db, sample);

            var oldLabel = await CustomerLabelAsync(sample.CustomerId, ct);
            var newLabel = await CustomerLabelAsync(request.CustomerId, ct);
            var payload = JsonSerializer.Serialize(new SampleCustomerChangePayload(
                sample.CustomerId, oldLabel, request.CustomerId, newLabel));

            var req = await signatureRequests.SubmitAsync(new SubmitSignatureRequestCommand(
                Kind: SignatureRequestKind.SampleCustomerChange,
                EntityType: ReviewEntityTypes.Sample,
                EntityId: sample.Id,
                SampleId: sample.Id,
                SectionId: null,
                ExpectedVersion: sample.Version,
                ProposedPayloadJson: payload,
                SubjectSummary: sample.ReferenceNumber,
                Reason: reason,
                RequiredPermission: PermissionConstants.ErpApproveCorrection,
                RequesterUserId: userId,
                Targets: [],
                FirstSignatureMeaning: null, // No requester signature today.
                RequesterPassword: null,
                ApplyErpHold: true,
                TakeOverConfigurationHolds: false,
                IpAddress: ipAddress), ct);

            return new SampleCustomerOutcome(Waiting: true, Result: null, Request: req);
        }

        // Direct path (non-SAP or pre-decision).
        db.CurrentUserId = userId;
        await ApplyCustomerChangeAsync(db, sample, request.CustomerId, reason, ct);
        return new SampleCustomerOutcome(false, new SampleCustomerDto(sample.Id, sample.CustomerId, sample.Version), null);
    }

    internal static async Task<bool> IsDecidedAsync(IMicroLimsDbContext db, int sampleId, CancellationToken ct)
    {
        var sample = await db.Samples.AsNoTracking()
            .Where(s => s.Id == sampleId)
            .Select(s => new { s.Status, s.ExpectedSampleId })
            .SingleOrDefaultAsync(ct);
        if (sample is null)
            return false;

        return sample.Status is SampleStatus.Approved or SampleStatus.Rejected
            || await db.ArchivedRecords.AsNoTracking().AnyAsync(
                a => a.EntityType == ReviewEntityTypes.Sample && a.EntityId == sampleId, ct)
            || (sample.ExpectedSampleId is not null && await db.IntegrationOutboxMessages.AsNoTracking().AnyAsync(
                m => m.SampleId == sampleId && m.Channel == IntegrationOutboxChannel.Erp && m.Type == "UsageDecision", ct));
    }

    internal static Task<bool> IsActiveSectionHeadAsync(IMicroLimsDbContext db, int userId, CancellationToken ct) =>
        db.Users.AsNoTracking().AnyAsync(
            u => u.Id == userId && u.IsActive && u.Role != null && u.Role.IsActive && u.Role.Type == RoleType.SectionHead, ct);

    internal static async Task CheckCustomerRulesAsync(
        IMicroLimsDbContext db, Sample sample, int? newCustomerId, int actingUserId, CancellationToken ct)
    {
        ClosedSampleGuard.EnsureNotVoided(sample.Status);
        if (await IsDecidedAsync(db, sample.Id, ct) && !await IsActiveSectionHeadAsync(db, actingUserId, ct))
            throw new CodedAccessDeniedException(MessageCodes.CustomerChangeSectionHeadRequired,
                "A Section Head must make a post-decision customer correction.");

        await CustomerService.EnsureActiveAsync(db, newCustomerId, ct);
    }

    internal static async Task ApplyCustomerChangeAsync(
        IMicroLimsDbContext db, Sample sample, int? newCustomerId, string reason, CancellationToken ct)
    {
        db.SetNextAuditReason(sample, reason);
        sample.CustomerId = newCustomerId;
        await db.SaveChangesAsync(ct);
    }

    private async Task<string?> CustomerLabelAsync(int? customerId, CancellationToken ct)
    {
        if (customerId is not int id)
            return null;
        return await db.Customers.AsNoTracking()
            .Where(c => c.Id == id)
            .Select(c => $"{c.Code} · {c.Name}")
            .SingleOrDefaultAsync(ct);
    }
}
