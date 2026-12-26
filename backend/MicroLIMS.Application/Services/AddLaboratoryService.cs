using System.Text.Json;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Application.Services.SignatureRequests;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;

namespace MicroLIMS.Application.Services;

public sealed record AddLaboratoryOutcome(bool Waiting, SignatureRequestDto? Request);
public sealed record AddLaboratoryPayload(int SectionId, string SectionName, IReadOnlyList<string> TestCodes);

// Adds a second laboratory's tests to a sample already received - same
// sample, same reference - so one combined CoA still covers the batch.
public class AddLaboratoryService
{
    private readonly IMicroLimsDbContext _db;
    private readonly ReviewGateService _reviewGate;
    private readonly SignatureRequestService _signatureRequests;

    public AddLaboratoryService(IMicroLimsDbContext db, ReviewGateService reviewGate, SignatureRequestService signatureRequests)
    {
        _db = db;
        _reviewGate = reviewGate;
        _signatureRequests = signatureRequests;
    }

    public Task<AddLaboratoryOutcome> AddAsync(
        int sampleId,
        int sectionId,
        int userId,
        string password,
        string reason,
        string? ipAddress,
        CancellationToken ct = default,
        string? expectedMeaning = null) =>
        UnitOfWork.RunAsync(_db, () => AddCoreAsync(sampleId, sectionId, userId, password, reason, ipAddress, ct, expectedMeaning), ct);

    private async Task<AddLaboratoryOutcome> AddCoreAsync(
        int sampleId,
        int sectionId,
        int userId,
        string password,
        string reason,
        string? ipAddress,
        CancellationToken ct,
        string? expectedMeaning = null)
    {
        if (string.IsNullOrWhiteSpace(reason))
            throw new BusinessRuleException(
                MessageCodes.SampleAddLabReasonRequired,
                "A reason is required to add a laboratory.");

        // Shared with release, so neither can race the other.
        await OosGate.LockSampleDecisionAsync(_db, sampleId, ct);
        var sample = await LoadAsync(_db, sampleId, ct);
        var tests = await CheckAddAsync(_db, sample, sectionId, ct);

        _db.CurrentUserId = userId;
        var (qaRequired, _) = await PostDecisionCorrectionGate.RequiresQaApprovalAsync(
            _db, sample.Id, PostDecisionChangeKind.Reopen, null, ct);
        PostDecisionCorrectionGate.EnsureExpectedMeaning(
            expectedMeaning,
            qaRequired ? SignatureMeaning.LaboratoryAddedRequested : SignatureMeaning.LaboratoryAdded);
        if (qaRequired)
        {
            // Bind to the record version the requester saw.
            RecordVersion.EnsureCurrent(_db, sample);
            var sectionName = await _db.DocumentSections.AsNoTracking().Where(s => s.Id == sectionId)
                .Select(s => s.Name).SingleAsync(ct);
            var request = await _signatureRequests.SubmitAsync(new SubmitSignatureRequestCommand(
                Kind: SignatureRequestKind.SampleAddLaboratory,
                EntityType: ReviewEntityTypes.Sample,
                EntityId: sample.Id,
                SampleId: sample.Id,
                SectionId: sectionId,
                ExpectedVersion: sample.Version,
                ProposedPayloadJson: JsonSerializer.Serialize(new AddLaboratoryPayload(sectionId, sectionName, tests)),
                SubjectSummary: sample.ReferenceNumber,
                Reason: reason.Trim(),
                RequiredPermission: PermissionConstants.ErpApproveCorrection,
                RequesterUserId: userId,
                Targets: [],
                FirstSignatureMeaning: SignatureMeaning.LaboratoryAddedRequested,
                RequesterPassword: password,
                ApplyErpHold: true,
                IpAddress: ipAddress), ct);
            return new AddLaboratoryOutcome(true, request);
        }

        await _reviewGate.SignAndLogAsync(ReviewEntityTypes.Sample, sampleId, userId, password,
            SignatureMeaning.LaboratoryAdded, ReviewWorkflowEventType.LaboratoryAdded, reason.Trim(), ipAddress, null, sectionId);
        await ApplyAddAsync(_db, sample, sectionId, tests, ct);
        return new AddLaboratoryOutcome(false, null);
    }

    internal static async Task<Sample> LoadAsync(IMicroLimsDbContext db, int sampleId, CancellationToken ct) =>
        await db.Samples.Include(s => s.TestOrders).Include(s => s.SectionSignoffs)
            .FirstOrDefaultAsync(s => s.Id == sampleId, ct)
            ?? throw new NotFoundException(
                MessageCodes.SampleNotFound,
                $"Sample {sampleId} not found.",
                new Dictionary<string, string> { ["sampleId"] = sampleId.ToString(System.Globalization.CultureInfo.InvariantCulture) });

    // Every rule of adding this laboratory, for the direct path and again when QA signs. Returns the tests it adds.
    internal static async Task<List<string>> CheckAddAsync(
        IMicroLimsDbContext db, Sample sample, int sectionId, CancellationToken ct)
    {
        if (SampleSectionRollup.Overall(sample) is OverallSampleStatus.Rejected or OverallSampleStatus.Voided or OverallSampleStatus.Cancelled)
            throw new BusinessRuleException(
                MessageCodes.SampleAddLabClosedSample,
                "A laboratory cannot be added to a rejected, voided or cancelled sample.");
        if (sample.AwaitingTestSelection)
            throw new BusinessRuleException(
                MessageCodes.SampleAddLabAwaitingTestSelection,
                "The tests for this periodic retest have not been chosen yet; a laboratory cannot be added until they are.");
        if (sample.TestOrders.Any(t => t.SectionId == sectionId))
            throw new BusinessRuleException(
                MessageCodes.SampleAddLabAlreadyTesting,
                "This laboratory is already testing the sample.");
        if (sample.ItemId is not int itemId)
            throw new BusinessRuleException(
                MessageCodes.SampleAddLabCategoryNotAllowed,
                "A laboratory can be added only to a product, raw material or packaging material sample.");

        var item = await db.Items.Include(i => i.AssignedTests).FirstAsync(i => i.Id == itemId, ct);
        var sections = await TestSectionLookup.ResolveAsync(db, item.AssignedTests.Select(t => t.TestCode), ct);
        var specificationScope = await SpecificationLookup.ForSampleScopeAsync(db, sample.Id, ct);
        var itemSpecs = await specificationScope.AsNoTracking().Where(s => s.ItemId == itemId && !s.IsRetired).ToListAsync(ct);
        var notApplicable = await NotApplicableTestService.LoadApprovedAsync(db, itemId, ct);
        var tests = item.AssignedTests
            .Where(t => sections[t.TestCode] == sectionId && ProductWorkflowEngine.AppliesToGrade(itemSpecs, notApplicable, t.TestCode, sample.Grade))
            .ToList();
        if (tests.Count == 0)
        {
            var name = await db.DocumentSections.Where(s => s.Id == sectionId).Select(s => s.Name).FirstOrDefaultAsync(ct) ?? $"section {sectionId}";
            throw new BusinessRuleException(
                MessageCodes.ReceivingItemHasNoTestsForSection,
                $"Item '{item.Name}' has no tests for {name}.",
                new Dictionary<string, string> { ["item"] = item.Name, ["section"] = name });
        }

        return tests.Select(t => t.TestCode).ToList();
    }

    internal static async Task ApplyAddAsync(
        IMicroLimsDbContext db, Sample sample, int sectionId, IReadOnlyList<string> tests, CancellationToken ct)
    {
        SampleSectionRollup.FreezeOpenSections(sample);

        foreach (var testCode in tests)
            sample.TestOrders.Add(new TestOrder { TestCode = testCode, SectionId = sectionId, Status = ApprovalStatus.Pending, CurrentStep = WorkflowStep.Waiting });

        // New work re-opens a sample whose other labs had already finished.
        SampleSectionRollup.GetOrAdd(sample, sectionId).Status = SectionSignoffStatus.InTesting;
        SampleSectionRollup.Apply(sample);
        if (sample.Status == SampleStatus.InTesting && sample.ApprovalDecision == ApprovalDecision.Approve)
        {
            sample.ApprovalDecision = null;
            sample.ApprovedAt = null;
            sample.ApprovedByUserId = null;
        }

        // Microbiology tests need the sample prepared; a sample made Ready by
        // physicochemical-only testing goes back to needing preparation.
        var needs = await PreparationRules.InitialStatusAsync(db, new[] { sectionId }, ct);
        if (needs == SamplePreparationStatus.NeedsPreparation && !await db.SamplePreparations.AnyAsync(p => p.SampleId == sample.Id, ct))
            sample.PreparationStatus = SamplePreparationStatus.NeedsPreparation;

        await db.SaveChangesAsync(ct);
    }
}
