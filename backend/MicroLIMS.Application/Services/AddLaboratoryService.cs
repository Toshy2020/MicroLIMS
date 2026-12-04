using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;

namespace MicroLIMS.Application.Services;

// Adds a second laboratory's tests to a sample already received - same
// sample, same reference - so one combined CoA still covers the batch.
public class AddLaboratoryService
{
    private readonly IMicroLimsDbContext _db;
    private readonly ReviewGateService _reviewGate;
    private readonly PostDecisionCorrectionGate? _postDecisionGate;

    public AddLaboratoryService(IMicroLimsDbContext db, ReviewGateService reviewGate, PostDecisionCorrectionGate? postDecisionGate = null)
    {
        _db = db;
        _reviewGate = reviewGate;
        _postDecisionGate = postDecisionGate;
    }

    public Task AddAsync(
        int sampleId,
        int sectionId,
        int userId,
        string password,
        string reason,
        string? ipAddress,
        PostDecisionApproval? qaApproval = null,
        CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, () => AddCoreAsync(sampleId, sectionId, userId, password, reason, ipAddress, qaApproval, ct), ct);

    private async Task AddCoreAsync(
        int sampleId,
        int sectionId,
        int userId,
        string password,
        string reason,
        string? ipAddress,
        PostDecisionApproval? qaApproval = null,
        CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(reason))
            throw new BusinessRuleException(
                MessageCodes.SampleAddLabReasonRequired,
                "A reason is required to add a laboratory.");

        var sample = await _db.Samples.Include(s => s.TestOrders).Include(s => s.SectionSignoffs)
            .FirstOrDefaultAsync(s => s.Id == sampleId, ct)
            ?? throw new NotFoundException(
                MessageCodes.SampleNotFound,
                $"Sample {sampleId} not found.",
                new Dictionary<string, string> { ["sampleId"] = sampleId.ToString() });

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

        var item = await _db.Items.Include(i => i.AssignedTests).FirstAsync(i => i.Id == itemId, ct);
        var sections = await TestSectionLookup.ResolveAsync(_db, item.AssignedTests.Select(t => t.TestCode), ct);
        var specificationScope = await SpecificationLookup.ForSampleScopeAsync(_db, sample.Id, ct);
        var itemSpecs = await specificationScope.AsNoTracking().Where(s => s.ItemId == itemId && !s.IsRetired).ToListAsync(ct);
        var notApplicable = await NotApplicableTestService.LoadApprovedAsync(_db, itemId, ct);
        var tests = item.AssignedTests
            .Where(t => sections[t.TestCode] == sectionId && ProductWorkflowEngine.AppliesToGrade(itemSpecs, notApplicable, t.TestCode, sample.Grade))
            .ToList();
        if (tests.Count == 0)
        {
            var name = await _db.DocumentSections.Where(s => s.Id == sectionId).Select(s => s.Name).FirstOrDefaultAsync(ct) ?? $"section {sectionId}";
            throw new BusinessRuleException(
                MessageCodes.ReceivingItemHasNoTestsForSection,
                $"Item '{item.Name}' has no tests for {name}.",
                new Dictionary<string, string> { ["item"] = item.Name, ["section"] = name });
        }

        _db.CurrentUserId = userId;
        if (_postDecisionGate is not null)
            await _postDecisionGate.EnsureAllowedAsync(sample.Id, PostDecisionChangeKind.Reopen, qaApproval, ipAddress, ct);

        SampleSectionRollup.FreezeOpenSections(sample);
        await _reviewGate.SignAndLogAsync(ReviewEntityTypes.Sample, sampleId, userId, password,
            SignatureMeaning.LaboratoryAdded, ReviewWorkflowEventType.LaboratoryAdded, reason.Trim(), ipAddress, null, sectionId);

        foreach (var test in tests)
            sample.TestOrders.Add(new TestOrder { TestCode = test.TestCode, SectionId = sectionId, Status = ApprovalStatus.Pending, CurrentStep = WorkflowStep.Waiting });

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
        var needs = await PreparationRules.InitialStatusAsync(_db, new[] { sectionId }, ct);
        if (needs == SamplePreparationStatus.NeedsPreparation && !await _db.SamplePreparations.AnyAsync(p => p.SampleId == sampleId, ct))
            sample.PreparationStatus = SamplePreparationStatus.NeedsPreparation;

        await _db.SaveChangesAsync(ct);
    }
}
