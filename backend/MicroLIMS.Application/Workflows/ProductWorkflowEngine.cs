using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Responses;
using System.Globalization;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.PublicApi;
using MicroLIMS.Shared.Constants;

namespace MicroLIMS.Application.Workflows;

public record ItemBasedReceiveRequest(
    int ItemId, int CauseOfTestingId, string SampleQuantity, string SampledBy,
    string BatchNumber, string ControlNumber, DateTime? MfgDate, DateTime? ExpDate,
    string? ProductionStage, int ReceivedByUserId,
    // Which laboratories to create test orders for. Null keeps today's
    // behaviour (every assigned test, any section) for internal callers
    // that predate lab-targeted receipt; the HTTP endpoint always passes a
    // resolved, non-empty set (see ReceiptLabGuard).
    IReadOnlyCollection<int>? TargetSectionIds = null,
    // Raw materials: the grade stated on the supplier's CoA. Required when the
    // item has graded specifications; decides which assigned tests apply.
    string? Grade = null, int? CustomerId = null,
    decimal? RetentionQuantity = null, string? RetentionQuantityUnit = null, int? RetentionSectionId = null)
{
    internal IReadOnlyCollection<string>? ExplicitTestCodes { get; init; }
    internal int? StabilityPullId { get; init; }
    internal string? StabilityWarning { get; init; }
}

public interface IProductWorkflowEngine : IStatefulWorkflowEngine
{
    // Shared by Product, Raw Material, and Packaging Material - identical
    // receiving shape (Item.Category on the resolved Item determines which
    // of the three this actually is). ProductionStage is Product-only,
    // descriptive only - it does not change which tests get assigned.
    Task<Sample> ReceiveAsync(ItemBasedReceiveRequest request, CancellationToken ct = default);
}

// Receive Sample -> Read Item Configuration -> Generate Test Orders ->
// Assign Status -> Return Workspace Cards (the Automatic Test Order
// Generator - this is where it actually lives).
public class ProductWorkflowEngine : IProductWorkflowEngine
{
    private readonly IMicroLimsDbContext _db;
    private readonly Application.Services.ReferenceNumberGenerator _refNumbers;
    private readonly TimeProvider _time;
    private readonly Application.Services.Retention.RetainedSampleService? _retainedSamples;

    public ProductWorkflowEngine(
        IMicroLimsDbContext db,
        Application.Services.ReferenceNumberGenerator refNumbers,
        TimeProvider? timeProvider = null,
        Application.Services.Retention.RetainedSampleService? retainedSamples = null)
    {
        _time = timeProvider ?? TimeProvider.System;
        _db = db;
        _refNumbers = refNumbers;
        _retainedSamples = retainedSamples;
    }

    // The reference number is counted from the database, so generating it and
    // saving the sample run as one transaction with the number's lock held
    // (see ReferenceNumberGenerator).
    public Task<Sample> ReceiveAsync(ItemBasedReceiveRequest request, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, () => ReceiveCoreAsync(request, ct), ct);

    // User decision (2026-11-16): an item-based sample is refused when a sample with the same
    // batch number AND control number (trimmed, case-insensitive) is already registered, unless
    // that sample is Cancelled or Voided. The message deliberately names nothing about the other
    // sample: the receiving user may not be allowed to read it.
    internal const string DuplicateBatchAndControlMessage =
        "A sample with this batch and control number is already registered.";

    private async Task EnsureNoActiveSampleWithSameBatchAndControlAsync(ItemBasedReceiveRequest request, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(request.BatchNumber) || string.IsNullOrWhiteSpace(request.ControlNumber))
            return;

        var batch = request.BatchNumber.Trim().ToLower();
        var control = request.ControlNumber.Trim().ToLower();

        var exists = await _db.Samples.AsNoTracking().AnyAsync(s =>
            s.Status != SampleStatus.Cancelled &&
            s.Status != SampleStatus.Voided &&
            s.BatchNumber != null && s.BatchNumber.Trim().ToLower() == batch &&
            s.ControlNumber.Trim().ToLower() == control, ct);

        if (exists)
            throw new FieldValidationException(
                MessageCodes.SampleDuplicateBatchAndControl,
                DuplicateBatchAndControlMessage,
                new[] { new FieldError("controlNumber", DuplicateBatchAndControlMessage) });
    }

    private async Task<Sample> ReceiveCoreAsync(ItemBasedReceiveRequest request, CancellationToken ct = default)
    {
        await CustomerService.EnsureActiveAsync(_db, request.CustomerId, ct);
        await EnsureNoActiveSampleWithSameBatchAndControlAsync(request, ct);

        var item = await _db.Items
            .Include(i => i.AssignedTests)
            .FirstOrDefaultAsync(i => i.Id == request.ItemId, ct)
            ?? throw new BusinessRuleException(
                MessageCodes.ReceivingItemNotConfigured,
                $"Item {request.ItemId} not found or not configured.",
                new Dictionary<string, string> { ["itemId"] = request.ItemId.ToString(CultureInfo.InvariantCulture) });

        if (!item.IsActive)
            throw new BusinessRuleException(
                MessageCodes.ReceivingItemFrozen,
                $"Item '{item.Name}' is frozen and cannot be used to receive new samples.",
                new Dictionary<string, string> { ["item"] = item.Name });

        if (item.AssignedTests.Count == 0)
            throw new BusinessRuleException(
                MessageCodes.ReceivingItemHasNoAssignedTests,
                $"Item '{item.Name}' has no assigned tests. Configuration must be completed " +
                "by the Section Head before samples can be received.",
                new Dictionary<string, string> { ["item"] = item.Name });

        // FP-only: a Finished Product sample must name a known production
        // stage - stage-dependent tests (replicate counts) resolve it by
        // ProductionStageId, and a sample without one can never run them.
        int? productionStageId = null;
        if (item.Category == SampleCategory.FinishedProduct)
        {
            if (string.IsNullOrWhiteSpace(request.ProductionStage))
                throw new BusinessRuleException(
                    MessageCodes.ReceivingProductionStageRequired,
                    "Production stage is required for a Finished Product sample.");
            var stageName = request.ProductionStage.Trim();
            productionStageId = await _db.ProductionStages
                .Where(p => p.Name.ToLower() == stageName.ToLower())
                .Select(p => (int?)p.Id)
                .FirstOrDefaultAsync(ct)
                ?? throw new BusinessRuleException(
                    MessageCodes.ReceivingProductionStageUnknown,
                    $"Production stage '{stageName}' is not a known stage.",
                    new Dictionary<string, string> { ["stage"] = stageName });
        }

        var itemSpecs = await _db.Specifications.Routine().AsNoTracking().Where(s => s.ItemId == item.Id && !s.IsRetired).ToListAsync(ct);
        var grade = request.ExplicitTestCodes is null ? ResolveGrade(itemSpecs, request.Grade) : null;

        decimal? retentionQty = null;
        string? retentionUnit = null;
        if (request.RetentionQuantity is not null || !string.IsNullOrWhiteSpace(request.RetentionQuantityUnit))
        {
            if (request.StabilityPullId is not null
                || !Application.Services.Retention.RetentionHelpers.IsRetentionCategory(item.Category))
            {
                throw new BusinessRuleException(
                    MessageCodes.SampleRetentionNotApplicable,
                    "Retention quantity only applies to routine Finished Product, Raw Material and Packaging Material samples.");
            }

            retentionUnit = Application.Services.Retention.RetentionHelpers.ValidateAndNormalizeQuantity(
                request.RetentionQuantity, request.RetentionQuantityUnit, out var validatedQty);
            retentionQty = validatedQty;
        }

        var sample = new Sample
        {
            Grade = grade,
            ReferenceNumber = string.Empty, // generated just before the save, to hold the number's lock as briefly as possible
            Category = item.Category,
            ItemId = item.Id,
            StabilityPullId = request.StabilityPullId,
            RetentionQuantity = retentionQty,
            RetentionQuantityUnit = retentionUnit,
            CustomerId = request.CustomerId,
            ProductionStage = item.Category == SampleCategory.FinishedProduct ? request.ProductionStage : null,
            ProductionStageId = item.Category == SampleCategory.FinishedProduct ? productionStageId : null,
            CauseOfTestingId = request.CauseOfTestingId,
            SampleQuantity = request.SampleQuantity,
            SampledBy = request.SampledBy,
            BatchNumber = request.BatchNumber,
            ControlNumber = request.ControlNumber,
            MfgDate = request.MfgDate,
            ExpDate = request.ExpDate,
            ReceivedByUserId = request.ReceivedByUserId,
            ReceivedAt = _time.GetUtcNow().UtcDateTime,
            Status = SampleStatus.Received,
            PreparationStatus = SamplePreparationStatus.NeedsPreparation
        };

        var candidates = item.AssignedTests.ToList();
        if (request.ExplicitTestCodes is { } requested)
        {
            var wanted = requested.ToHashSet(StringComparer.Ordinal);
            candidates = candidates.Where(t => wanted.Contains(t.TestCode)).ToList();
            if (wanted.Count == 0 || !wanted.SetEquals(candidates.Select(t => t.TestCode)))
                throw new BusinessRuleException(MessageCodes.StabilityExplicitTestsNotAssigned,
                    "Every requested stability test must be assigned to the product.");
        }
        var testSections = await TestSectionLookup.ResolveAsync(_db, candidates.Select(t => t.TestCode), ct);

        // A targeted receipt (the Receiving page's lab picker) only creates
        // test orders for the chosen laboratories - a lab user receiving
        // from inside its own workspace must never silently create the
        // other lab's work. Null keeps every assigned test (internal
        // callers that predate this).
        var notApplicable = await NotApplicableTestService.LoadApprovedAsync(_db, item.Id, ct);
        var assigned = request.ExplicitTestCodes is null
            ? candidates.Where(t => AppliesToGrade(itemSpecs, notApplicable, t.TestCode, grade)).ToList()
            : candidates;
        if (assigned.Count == 0)
        {
            if (grade is not null)
                throw new BusinessRuleException(
                    MessageCodes.ReceivingGradeAppliesToNoTests,
                    $"Grade {grade} applies to none of the tests assigned to '{item.Name}'.",
                    new Dictionary<string, string> { ["grade"] = grade, ["item"] = item.Name });
            if (item.AssignedTests.Count > 0)
                throw new BusinessRuleException(
                    MessageCodes.ReceivingAllTestsNotApplicable,
                    $"Every test assigned to '{item.Name}' is declared not applicable; there is nothing to test.",
                    new Dictionary<string, string> { ["item"] = item.Name });
        }
        if (request.TargetSectionIds is { } targets)
        {
            foreach (var sectionId in targets)
            {
                if (!assigned.Any(t => testSections[t.TestCode] == sectionId))
                {
                    var name = await _db.DocumentSections.Where(s => s.Id == sectionId).Select(s => s.Name).FirstOrDefaultAsync(ct)
                        ?? $"section {sectionId}";
                    throw new BusinessRuleException(
                        MessageCodes.ReceivingItemHasNoTestsForSection,
                        $"Item '{item.Name}' has no tests for {name}.",
                        new Dictionary<string, string> { ["item"] = item.Name, ["section"] = name });
                }
            }
            assigned = assigned.Where(t => targets.Contains(testSections[t.TestCode])).ToList();
        }

        int? retentionSectionId = null;
        if (retentionQty.HasValue)
        {
            ArgumentNullException.ThrowIfNull(_retainedSamples);
            retentionSectionId = await _retainedSamples.ResolveReceiptSectionAsync(
                assigned.Select(t => testSections[t.TestCode]).Distinct().ToArray(),
                request.RetentionSectionId, request.ReceivedByUserId, ct);
        }

        // Periodic retest: no orders yet - a Section Head or Supervisor
        // chooses the tests later. The laboratories are remembered on the sample.
        var requiresSelection = request.ExplicitTestCodes is null && await _db.CausesOfTesting
            .Where(c => c.Id == request.CauseOfTestingId)
            .Select(c => c.RequiresTestSelection)
            .FirstOrDefaultAsync(ct);
        if (requiresSelection)
        {
            sample.AwaitingTestSelection = true;
            sample.PendingTargetSectionIds = SampleSectionRollup.FormatPendingSectionIds(assigned.Select(t => testSections[t.TestCode]));
            sample.PreparationStatus = SamplePreparationStatus.Ready; // nothing to prepare until tests exist
        }
        else
        {
            foreach (var test in assigned)
            {
                sample.TestOrders.Add(new TestOrder
                {
                    TestCode = test.TestCode,
                    SectionId = testSections[test.TestCode],
                    Status = ApprovalStatus.Pending,
                    CurrentStep = WorkflowStep.Waiting
                });
            }

            sample.PreparationStatus = await PreparationRules.InitialStatusAsync(_db, sample.TestOrders.Select(o => o.SectionId), ct);
        }

        var warnings = new List<string>();
        var minQty = requiresSelection ? item.MinRetestSampleQuantity : item.MinSampleQuantity;
        if (minQty.HasValue)
        {
            var actualQty = LeadingQuantity(request.SampleQuantity);
            if (actualQty.HasValue)
            {
                var actualUnit = ExtractUnit(request.SampleQuantity);
                var expectedUnit = item.MinSampleQuantityUnit?.Trim();

                if (string.IsNullOrEmpty(expectedUnit))
                {
                    // When the item unit is empty, warn only when the quantity is a bare number (no unit text)
                    if (string.IsNullOrEmpty(actualUnit) && actualQty.Value < minQty.Value)
                    {
                        warnings.Add($"Sample quantity {request.SampleQuantity} is below the STM minimum of {minQty.Value.ToString("G29", CultureInfo.InvariantCulture)}.");
                    }
                }
                else
                {
                    // When the item unit is specified: bare numbers are read in the item unit;
                    // mass and volume are converted into the item's unit; other unit pairs give no warning.
                    if (TryConvertToExpectedUnit(actualQty.Value, actualUnit, expectedUnit, out var convertedQty))
                    {
                        if (convertedQty < minQty.Value)
                        {
                            warnings.Add($"Sample quantity {request.SampleQuantity} is below the STM minimum of {minQty.Value.ToString("G29", CultureInfo.InvariantCulture)} {expectedUnit}.");
                        }
                    }
                }
            }
        }
        if (request.StabilityWarning is { } stabilityWarning)
            warnings.Add(stabilityWarning);
        sample.Warnings = warnings;

        sample.ReferenceNumber = await _refNumbers.GenerateAsync(item.Category, ct);
        _db.Samples.Add(sample);

        // The number's lock makes a clash impossible while every receipt goes
        // through it; the unique index stays as the backstop. A failed save
        // is rolled back to a savepoint by EF Core, so the one retry is valid
        // inside the transaction. A second clash in a row is reported.
        if (request.CustomerId is not null || retentionQty is not null)
            _db.CurrentUserId = request.ReceivedByUserId;

        if (!await _db.TrySaveChangesAsync(ct, UniqueIndexNames.SampleReferenceNumber))
        {
            sample.ReferenceNumber = await _refNumbers.GenerateAsync(item.Category, ct);
            if (!await _db.TrySaveChangesAsync(ct, UniqueIndexNames.SampleReferenceNumber))
                throw new BusinessRuleException(
                    MessageCodes.ReceivingReferenceNumberClash,
                    $"Reference number {sample.ReferenceNumber} was taken by another receipt at the same moment. Nothing was saved - receive the sample again.",
                    new Dictionary<string, string> { ["referenceNumber"] = sample.ReferenceNumber });
        }

        if (retentionQty is decimal qty && retentionUnit is string unit && retentionSectionId is int owner)
        {
            ArgumentNullException.ThrowIfNull(_retainedSamples);
            await _retainedSamples.RegisterAtReceiptAsync(sample, qty, unit, owner, request.ReceivedByUserId, ct);
        }

        return sample;
    }

    public static decimal? LeadingQuantity(string? sampleQuantity)
    {
        if (string.IsNullOrWhiteSpace(sampleQuantity)) return null;
        var match = Regex.Match(sampleQuantity, @"^\s*([0-9]+(?:[.,][0-9]+)?)");
        if (!match.Success) return null;
        var text = match.Groups[1].Value.Replace(',', '.');
        return decimal.TryParse(text, NumberStyles.Number, CultureInfo.InvariantCulture, out var val) ? val : null;
    }

    private static string ExtractUnit(string? sampleQuantity)
    {
        if (string.IsNullOrWhiteSpace(sampleQuantity)) return string.Empty;
        var match = Regex.Match(sampleQuantity, @"^\s*[0-9]+(?:[.,][0-9]+)?\s*(.*)$");
        return match.Success ? match.Groups[1].Value.Trim() : string.Empty;
    }

    private static bool TryConvertToExpectedUnit(decimal actualQty, string actualUnit, string expectedUnit, out decimal convertedQty)
    {
        if (string.IsNullOrEmpty(actualUnit))
        {
            // A bare number (e.g. "80") is read in the item's unit
            convertedQty = actualQty;
            return true;
        }

        if (string.Equals(actualUnit, expectedUnit, StringComparison.OrdinalIgnoreCase))
        {
            convertedQty = actualQty;
            return true;
        }

        if (TryNormalizeMass(actualUnit, out var actualMassFactor) && TryNormalizeMass(expectedUnit, out var expectedMassFactor))
        {
            convertedQty = actualQty * actualMassFactor / expectedMassFactor;
            return true;
        }

        if (TryNormalizeVolume(actualUnit, out var actualVolFactor) && TryNormalizeVolume(expectedUnit, out var expectedVolFactor))
        {
            convertedQty = actualQty * actualVolFactor / expectedVolFactor;
            return true;
        }

        convertedQty = 0;
        return false;
    }

    private static bool TryNormalizeMass(string unit, out decimal factorInGrams)
    {
        var u = unit.Trim().TrimEnd('.').ToLowerInvariant();
        switch (u)
        {
            case "mg":
            case "mg(s)":
            case "milligram":
            case "milligrams":
            case "milligram(s)":
                factorInGrams = 0.001m;
                return true;
            case "g":
            case "gm":
            case "gms":
            case "gram":
            case "grams":
            case "gram(s)":
                factorInGrams = 1m;
                return true;
            case "kg":
            case "kgs":
            case "kg(s)":
            case "kilogram":
            case "kilograms":
            case "kilogram(s)":
                factorInGrams = 1000m;
                return true;
            default:
                factorInGrams = 0;
                return false;
        }
    }

    private static bool TryNormalizeVolume(string unit, out decimal factorInMl)
    {
        var u = unit.Trim().TrimEnd('.').ToLowerInvariant();
        switch (u)
        {
            case "ml":
            case "ml(s)":
            case "milliliter":
            case "milliliters":
            case "milliliter(s)":
            case "millilitre":
            case "millilitres":
            case "millilitre(s)":
                factorInMl = 1m;
                return true;
            case "l":
            case "l(s)":
            case "liter":
            case "liters":
            case "liter(s)":
            case "litre":
            case "litres":
            case "litre(s)":
                factorInMl = 1000m;
                return true;
            default:
                factorInMl = 0;
                return false;
        }
    }

    // A test applies to a graded sample when it has no specification rows at
    // all, an ungraded row, or a row of that grade. (A test whose rows are all
    // of other grades is skipped: e.g. a USP-only test on a BP receipt.)
    public static bool TestAppliesToGrade(IEnumerable<Specification> rowsForTest, string? grade)
    {
        var rows = rowsForTest.ToList();
        return rows.Count == 0
            || rows.Any(r => r.Grade == null)
            || (grade != null && rows.Any(r => string.Equals(r.Grade, grade, StringComparison.OrdinalIgnoreCase)));
    }

    public static bool AppliesToGrade(
        IEnumerable<Specification> itemSpecs,
        IReadOnlyCollection<NotApplicableTest> notApplicable,
        string testCode,
        string? grade)
    {
        if (notApplicable.Any(na => string.Equals(na.TestCode, testCode, StringComparison.OrdinalIgnoreCase)
            && IsApprovedNotApplicableFor(na, grade)))
        {
            return false;
        }

        return TestAppliesToGrade(itemSpecs.Where(s => s.TestCode == testCode), grade);
    }

    // An approved not-applicable record covers a sample when it names no
    // grade or the sample's grade (the test code is matched separately).
    public static bool IsApprovedNotApplicableFor(NotApplicableTest na, string? grade) =>
        na.Status == NotApplicableStatus.Approved
        && (na.Grade == null || (grade != null && string.Equals(na.Grade, grade, StringComparison.OrdinalIgnoreCase)));

    // The grade to store for a receipt / correction: required (and must match
    // one of the item's grades, case-insensitively) when the item has graded
    // specifications; null for an ungraded item. Returns the item's own
    // spelling of the grade so later lookups match exactly.
    public static string? ResolveGrade(IReadOnlyCollection<Specification> itemSpecs, string? requested)
    {
        var requestedGrade = SpecificationService.NormalizeGrade(requested);
        var itemGrades = itemSpecs.Where(s => s.Grade != null).Select(s => s.Grade!).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        if (itemGrades.Count == 0)
        {
            if (requestedGrade != null)
                throw new BusinessRuleException(
                    MessageCodes.ReceivingGradeHasNoSpecification,
                    $"Grade {requestedGrade} has no specification for this item.",
                    new Dictionary<string, string> { ["grade"] = requestedGrade });
            return null;
        }
        if (requestedGrade == null)
            throw new BusinessRuleException(
                MessageCodes.ReceivingGradeRequired,
                "Choose the grade stated on the supplier's CoA.");
        return itemGrades.FirstOrDefault(g => string.Equals(g, requestedGrade, StringComparison.OrdinalIgnoreCase))
            ?? throw new BusinessRuleException(
                MessageCodes.ReceivingGradeHasNoSpecification,
                $"Grade {requestedGrade} has no specification for this item.",
                new Dictionary<string, string> { ["grade"] = requestedGrade });
    }

    public async Task<WorkflowStep> AdvanceAsync(int testOrderId, int performedByUserId, string? note = null)
    {
        var order = await WorkflowStateMachine.LoadOrThrowAsync(_db, testOrderId);

        if (order.CurrentStep == WorkflowStep.Waiting && !await PreparationRules.TestOrderSkipsPreparationAsync(_db, testOrderId))
        {
            var sample = await _db.Samples
                .Where(s => s.Id == order.SampleId)
                .Select(s => new { s.Id, s.Category, s.PreparationStatus, s.ItemId, s.ReferenceNumber })
                .FirstAsync();

            var isPrepared = sample.PreparationStatus == SamplePreparationStatus.Ready;
            if (isPrepared && sample.ItemId != null)
            {
                isPrepared = await _db.SamplePreparations.AnyAsync(p => p.SampleId == sample.Id);
            }

            if (!isPrepared)
            {
                _db.AuditLogs.Add(new AuditLog
                {
                    EntityName = "TestOrder",
                    EntityId = testOrderId.ToString(),
                    Action = "TestStartRefused",
                    UserId = performedByUserId,
                    SampleId = sample.Id,
                    TestOrderId = testOrderId,
                    SampleReferenceNumber = sample.ReferenceNumber,
                    Reason = $"GMP Refusal: Test preparation stage must be confirmed for sample {sample.ReferenceNumber} before testing can start."
                });

                _db.WorkflowHistories.Add(new WorkflowHistory
                {
                    TestOrderId = testOrderId,
                    FromStep = order.CurrentStep,
                    ToStep = order.CurrentStep,
                    Note = $"Transition refused: Test preparation not confirmed for sample {sample.ReferenceNumber}.",
                    PerformedByUserId = performedByUserId,
                    Timestamp = _time.GetUtcNow().UtcDateTime
                });

                await _db.SaveChangesAsync();

                throw new WorkflowStepException(
                    WorkflowErrorCodes.PreparationNotConfirmed,
                    $"Test Preparation must be completed and confirmed for sample {sample.ReferenceNumber} before testing can start.");
            }
        }

        var errors = await ValidateCodedAsync(testOrderId);
        if (errors.Count > 0)
        {
            var (code, message, parameters) = errors[0];
            throw new BusinessRuleException(code, message, parameters);
        }

        var next = order.CurrentStep switch
        {
            WorkflowStep.Waiting => WorkflowStep.Running,
            WorkflowStep.Running => WorkflowStep.Ready,
            WorkflowStep.Ready => WorkflowStep.Reviewed,
            WorkflowStep.Reviewed => WorkflowStep.Approved,
            _ => order.CurrentStep
        };
        return await WorkflowStateMachine.TransitionAsync(_db, order, next, performedByUserId, note);
    }

    public async Task<List<string>> ValidateAsync(int testOrderId) =>
        (await ValidateCodedAsync(testOrderId)).Select(e => e.Message).ToList();

    private async Task<List<(string Code, string Message, IReadOnlyDictionary<string, string>? Parameters)>> ValidateCodedAsync(int testOrderId)
    {
        var order = await WorkflowStateMachine.LoadOrThrowAsync(_db, testOrderId);
        var errors = new List<(string Code, string Message, IReadOnlyDictionary<string, string>? Parameters)>();

        if (order.CurrentStep == WorkflowStep.Waiting && !await PreparationRules.TestOrderSkipsPreparationAsync(_db, testOrderId))
        {
            var sample = await _db.Samples
                .Where(s => s.Id == order.SampleId)
                .Select(s => new { s.Category, s.PreparationStatus, s.ItemId, s.ReferenceNumber })
                .FirstOrDefaultAsync();

            if (sample != null)
            {
                var isPrepared = sample.PreparationStatus == SamplePreparationStatus.Ready;
                if (isPrepared && sample.ItemId != null)
                    isPrepared = await _db.SamplePreparations.AnyAsync(p => p.SampleId == order.SampleId);

                if (!isPrepared)
                    errors.Add((
                        MessageCodes.TestPreparationNotConfirmed,
                        $"Test preparation must be completed and confirmed for sample {sample.ReferenceNumber} before testing can start.",
                        new Dictionary<string, string> { ["sampleReference"] = sample.ReferenceNumber }));
            }
        }

        if (order.CurrentStep == WorkflowStep.Running && order.Results.Count == 0)
            errors.Add((
                MessageCodes.TestNoResultEntered,
                "No result has been entered for this test yet.",
                null));
        return errors;
    }

    public async Task<bool> IsCompleteAsync(int testOrderId)
    {
        var order = await WorkflowStateMachine.LoadOrThrowAsync(_db, testOrderId);
        return order.CurrentStep == WorkflowStep.Approved;
    }
}
