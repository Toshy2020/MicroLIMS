using MicroLIMS.Application.Services.Competency;
using System.Globalization;
using MicroLIMS.Application.Services.Monitoring;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;

namespace MicroLIMS.Application.Workflows;

public record WaterComparisonResult(decimal Average, string Status, string? ExceededLimit);

public record WaterReceiveRequest(
    int WaterDepartmentId, int CauseOfTestingId, string SampleQuantity, string SampledBy,
    string ControlNumber, int ReceivedByUserId, DateTime? SampledAt = null, int? LabSectionId = null);

public interface IWaterWorkflowEngine : IStatefulWorkflowEngine
{
    Task<Sample> ReceiveAsync(WaterReceiveRequest request);

    // The checklist screen: selecting which sampling points are included
    // in this batch generates the TestOrders (one per distinct TestCode
    // across every selected point) and the SampleLocation rows (one per
    // selected point x assigned test code).
    // storageCondition/storageTimeHours describe how the collected water was
    // held before testing - captured here because this is where a water
    // sample is actually prepared.
    Task<Sample> PrepareAsync(int sampleId, List<int> waterSamplingPointIds, int userId, string? storageCondition = null, int? storageTimeHours = null, IReadOnlyList<int>? monitoringOccurrenceIds = null, CancellationToken ct = default);

    // Receipt with chosen locations: the same preparation as "Prepare", but the tests start unassigned, so the
    // receiver's competency is not checked (it is checked on taking or assigning a test and at every recording).
    Task<Sample> PrepareAtReceiptAsync(int sampleId, List<int> waterSamplingPointIds, int userId, string? storageCondition, int? storageTimeHours, IReadOnlyList<int>? monitoringOccurrenceIds, CancellationToken ct = default);

    // Every refusal PrepareAtReceiptAsync would give for this sample, on an unsaved draft of it: nothing is written.
    Task CheckPreparationAsync(Sample draft, List<int> waterSamplingPointIds, int userId, string? storageCondition, int? storageTimeHours, IReadOnlyList<int>? monitoringOccurrenceIds, CancellationToken ct = default);

    // Calculation engine: averages the entered raw readings and compares
    // against Alert -> Action -> Specification limits, in that order of
    // severity (gap analysis #5). Legacy per-point samples only - see the
    // guard at the top of the method.

    Task<List<WaterComparisonResult>> GetDailyAggregateAsync(DateTime date, IReadOnlyCollection<int>? sectionIds = null);
}

public class WaterWorkflowEngine : IWaterWorkflowEngine
{
    private readonly IMicroLimsDbContext _db;
    private readonly Application.Services.ReferenceNumberGenerator _refNumbers;
    private readonly IUserSectionScopeService? _scope;
    private readonly MonitoringLinkService? _monitoring;
    private readonly ICompetencyGuard? _competency;

    public WaterWorkflowEngine(IMicroLimsDbContext db, Application.Services.ReferenceNumberGenerator refNumbers, IUserSectionScopeService? scope = null, MonitoringLinkService? monitoring = null, ICompetencyGuard? competency = null)
    {
        _db = db;
        _refNumbers = refNumbers;
        _scope = scope;
        _monitoring = monitoring;
        _competency = competency;
    }

    // Generating the reference number and saving the sample run as one
    // transaction, with the number's lock held (see ReferenceNumberGenerator).
    public Task<Sample> ReceiveAsync(WaterReceiveRequest request) =>
        UnitOfWork.RunAsync(_db, () => ReceiveCoreAsync(request));

    private async Task<Sample> ReceiveCoreAsync(WaterReceiveRequest request)
    {
        var department = await _db.WaterDepartments.FirstOrDefaultAsync(d => d.Id == request.WaterDepartmentId)
            ?? throw new BusinessRuleException(
                MessageCodes.MonitoringWaterDepartmentNotFound,
                $"Water department {request.WaterDepartmentId} not found.",
                new Dictionary<string, string> { ["departmentId"] = request.WaterDepartmentId.ToString(CultureInfo.InvariantCulture) });
        if (!department.IsActive)
            throw new BusinessRuleException(
                MessageCodes.MonitoringWaterDepartmentInactive,
                $"Water department '{department.Name}' is inactive and cannot receive samples.",
                new Dictionary<string, string> { ["department"] = department.Name });

        int? labSectionId;
        if (_scope != null)
        {
            labSectionId = await _scope.ResolveSectionForCreateAsync(request.ReceivedByUserId, request.LabSectionId);
        }
        else
        {
            labSectionId = request.LabSectionId
                ?? await _db.DocumentSections
                    .Where(s => s.Code == LaboratoryCodes.Microbiology)
                    .Select(s => (int?)s.Id)
                    .FirstOrDefaultAsync();
        }

        if (labSectionId.HasValue)
        {
            var sectionCode = await _db.DocumentSections
                .Where(s => s.Id == labSectionId.Value)
                .Select(s => s.Code)
                .FirstOrDefaultAsync();

            if (string.Equals(sectionCode, PhyschemAreas.SectionCode, StringComparison.OrdinalIgnoreCase))
            {
                if (_scope != null)
                {
                    var areas = await _scope.GetPhyschemAreasAsync(request.ReceivedByUserId);
                    if (!areas.Contains(PhyschemAreas.OfCategory(SampleCategory.Water)))
                    {
                        throw new UnauthorizedAccessException("Water samples are received by the RM & PM area.");
                    }
                }
            }
        }

        var sample = new Sample
        {
            ReferenceNumber = await _refNumbers.GenerateAsync(SampleCategory.Water),
            Category = SampleCategory.Water,
            WaterDepartmentId = department.Id,
            LabSectionId = labSectionId,
            CauseOfTestingId = request.CauseOfTestingId,
            SampleQuantity = request.SampleQuantity,
            SampledBy = request.SampledBy,
            ControlNumber = request.ControlNumber,
            ReceivedByUserId = request.ReceivedByUserId,
            SampledAt = request.SampledAt,
            Status = SampleStatus.Received,
            PreparationStatus = SamplePreparationStatus.NeedsPreparation
        };

        if (sample.SampledAt > sample.ReceivedAt)
            throw new BusinessRuleException(
                MessageCodes.MonitoringSamplingTimeAfterReceipt,
                "The sampling time cannot be after the time of receipt.");

        _db.Samples.Add(sample);

        // Two receipts at the same moment both pick the same next number.
        // The unique index rejects the second save, which then takes the
        // number after the one that won. A second clash in a row is
        // reported rather than retried again.
        if (!await _db.TrySaveChangesAsync(UniqueIndexNames.SampleReferenceNumber))
        {
            sample.ReferenceNumber = await _refNumbers.GenerateAsync(SampleCategory.Water);
            if (!await _db.TrySaveChangesAsync(UniqueIndexNames.SampleReferenceNumber))
                throw new BusinessRuleException(
                    MessageCodes.ReceivingReferenceNumberClash,
                    $"Reference number {sample.ReferenceNumber} was taken by another receipt at the same moment. Nothing was saved - receive the sample again.",
                    new Dictionary<string, string> { ["referenceNumber"] = sample.ReferenceNumber });
        }

        return sample;
    }

    public Task<Sample> PrepareAsync(int sampleId, List<int> waterSamplingPointIds, int userId, string? storageCondition = null, int? storageTimeHours = null, IReadOnlyList<int>? monitoringOccurrenceIds = null, CancellationToken ct = default) =>
        monitoringOccurrenceIds is { Count: > 0 }
            ? UnitOfWork.RunAsync(_db, () => PrepareCoreAsync(sampleId, waterSamplingPointIds, userId, storageCondition, storageTimeHours, monitoringOccurrenceIds, false, ct), ct)
            : PrepareCoreAsync(sampleId, waterSamplingPointIds, userId, storageCondition, storageTimeHours, null, false, ct);

    public Task<Sample> PrepareAtReceiptAsync(int sampleId, List<int> waterSamplingPointIds, int userId, string? storageCondition, int? storageTimeHours, IReadOnlyList<int>? monitoringOccurrenceIds, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, () => PrepareCoreAsync(sampleId, waterSamplingPointIds, userId, storageCondition, storageTimeHours, monitoringOccurrenceIds, true, ct), ct);

    public Task CheckPreparationAsync(Sample draft, List<int> waterSamplingPointIds, int userId, string? storageCondition, int? storageTimeHours, IReadOnlyList<int>? monitoringOccurrenceIds, CancellationToken ct = default) =>
        ApplyPreparationAsync(draft, waterSamplingPointIds, userId, storageCondition, storageTimeHours, monitoringOccurrenceIds, atReceipt: true, record: false, ct);

    private async Task<Sample> PrepareCoreAsync(int sampleId, List<int> waterSamplingPointIds, int userId, string? storageCondition, int? storageTimeHours, IReadOnlyList<int>? monitoringOccurrenceIds, bool atReceipt, CancellationToken ct)
    {
        var sample = await _db.Samples.Include(s => s.TestOrders).Include(s => s.Locations).FirstOrDefaultAsync(s => s.Id == sampleId, ct)
            ?? throw new NotFoundException(
                MessageCodes.SampleNotFound,
                $"Sample {sampleId} not found.",
                new Dictionary<string, string> { ["sampleId"] = sampleId.ToString(CultureInfo.InvariantCulture) });

        if (sample.PreparationStatus != SamplePreparationStatus.NeedsPreparation)
            throw new BusinessRuleException(
                MessageCodes.SampleAlreadyPrepared,
                "This sample has already been prepared.");

        await ApplyPreparationAsync(sample, waterSamplingPointIds, userId, storageCondition, storageTimeHours, monitoringOccurrenceIds, atReceipt, record: true, ct);

        sample.PreparationStatus = SamplePreparationStatus.Ready;
        await _db.SaveChangesAsync(ct);
        return sample;
    }

    // What preparing a water sample does, on the sample in memory: checks, one test order per test, one location
    // row per point and test, storage and the plan links. Shared by "Prepare", receipt and the check before receipt.
    private async Task ApplyPreparationAsync(Sample sample, List<int> waterSamplingPointIds, int userId, string? storageCondition, int? storageTimeHours, IReadOnlyList<int>? monitoringOccurrenceIds, bool atReceipt, bool record, CancellationToken ct)
    {
        if (waterSamplingPointIds.Count == 0)
            throw new BusinessRuleException(
                MessageCodes.MonitoringWaterPointRequired,
                "At least one sampling point must be selected.");

        // Refrigerated water has a hold-time limit, so the duration has to be
        // recorded alongside the condition.
        if (string.IsNullOrWhiteSpace(storageCondition))
            throw new BusinessRuleException(
                MessageCodes.MonitoringWaterStorageConditionRequired,
                "Storage condition is required for water samples.");
        if (storageCondition == "Refrigerator" && storageTimeHours is null)
            throw new BusinessRuleException(
                MessageCodes.SampleStorageTimeRequired,
                "Storage time is required when a water sample was refrigerated.");
        if (storageTimeHours < 0)
            throw new BusinessRuleException(
                MessageCodes.SampleStorageTimeNegative,
                "Storage time cannot be negative.");

        var points = await _db.WaterSamplingPoints
            .Where(p => waterSamplingPointIds.Contains(p.Id))
            .ToListAsync(ct);

        var missing = waterSamplingPointIds.Except(points.Select(p => p.Id)).ToList();
        if (missing.Count > 0)
        {
            var ids = string.Join(", ", missing);
            throw new BusinessRuleException(
                MessageCodes.MonitoringWaterPointsNotFound,
                $"Sampling point(s) not found: {ids}.",
                new Dictionary<string, string> { ["ids"] = ids });
        }

        var inactive = points.Where(p => !p.IsActive).ToList();
        if (inactive.Count > 0)
        {
            var pointCodes = string.Join(", ", inactive.Select(p => p.Code));
            throw new BusinessRuleException(
                MessageCodes.MonitoringWaterPointsInactiveCannotPrepare,
                $"Sampling point(s) {pointCodes} are inactive and cannot be prepared.",
                new Dictionary<string, string> { ["points"] = pointCodes });
        }

        var wrongDepartment = points.Where(p => p.WaterDepartmentId != sample.WaterDepartmentId).ToList();
        if (wrongDepartment.Count > 0)
        {
            var pointCodes = string.Join(", ", wrongDepartment.Select(p => p.Code));
            throw new BusinessRuleException(
                MessageCodes.MonitoringWaterPointsWrongDepartment,
                $"Sampling point(s) {pointCodes} do not belong to this sample's department.",
                new Dictionary<string, string> { ["points"] = pointCodes });
        }

        var microSection = await _db.DocumentSections
            .FirstOrDefaultAsync(s => s.Code == LaboratoryCodes.Microbiology);
        var labId = sample.LabSectionId ?? microSection?.Id ?? 0;
        var labSection = await _db.DocumentSections
            .FirstOrDefaultAsync(s => s.Id == labId);
        var labName = labSection?.Name ?? "Microbiology";
        bool isPhyschem = string.Equals(labSection?.Code, PhyschemAreas.SectionCode, StringComparison.OrdinalIgnoreCase);

        var allCodes = points.SelectMany(p => p.AssignedTestCodes).Distinct().ToList();
        var testDefs = await _db.TestDefinitions
            .Where(t => allCodes.Contains(t.Code))
            .ToListAsync(ct);

        var allowedDefs = testDefs.Where(t =>
            t.SectionId == labId &&
            (!isPhyschem || PhyschemAreas.Includes(t.PhyschemArea, PhyschemAreas.OfCategory(sample.Category)))
        ).ToList();
        var allowedCodes = allowedDefs.Select(t => t.Code).ToHashSet(StringComparer.Ordinal);

        if (allowedCodes.Count == 0)
            throw new BusinessRuleException(
                MessageCodes.MonitoringWaterPointsNoLabTests,
                $"None of the selected sampling points has {labName} tests assigned.",
                new Dictionary<string, string> { ["labName"] = labName });

        var countTestCodeSet = allowedDefs
            .Where(t => t.WorkflowType == WorkflowType.CountTest)
            .Select(t => t.Code)
            .ToHashSet();

        var configs = await _db.SamplingConfigurations
            .Where(c => waterSamplingPointIds.Contains(c.WaterSamplingPointId))
            .ToListAsync(ct);

        if (_scope is not null)
            await _scope.EnsureSectionsAccessAsync(userId, new[] { labId }, ct: ct);

        if (_competency is not null && !atReceipt)
            await _competency.EnsureSubjectsAllowedAsync(userId, allowedCodes.Select(code => new CompetencySubject(code, labId, sample.ItemId)).ToArray(), ct);

        var testOrdersByCode = new Dictionary<string, TestOrder>();
        foreach (var point in points)
        {
            foreach (var testCode in point.AssignedTestCodes)
            {
                if (!allowedCodes.Contains(testCode))
                    continue;

                if (!testOrdersByCode.TryGetValue(testCode, out var order))
                {
                    order = new TestOrder
                    {
                        TestCode = testCode,
                        SectionId = labId,
                        Status = ApprovalStatus.Pending,
                        CurrentStep = WorkflowStep.Waiting,
                        AssignedAnalystId = atReceipt ? null : userId
                    };
                    sample.TestOrders.Add(order);
                    testOrdersByCode[testCode] = order;
                }

                var location = new SampleLocation
                {
                    TestOrder = order,
                    LocationType = LocationType.WaterSamplingPoint,
                    WaterSamplingPointId = point.Id
                };

                var config = configs.FirstOrDefault(c => c.WaterSamplingPointId == point.Id && c.TestCode == testCode);
                if (config != null)
                    location.SamplingConfigurationId = config.Id;

                sample.Locations.Add(location);
            }
        }

        // Set only once every validation above has passed, so a rejected
        // preparation never leaves the tracked sample half-mutated.
        sample.StorageCondition = storageCondition;
        sample.StorageTimeHours = storageCondition == "Refrigerator" ? storageTimeHours : null;

        if (monitoringOccurrenceIds is { Count: > 0 })
        {
            if (_monitoring is null)
                throw new BusinessRuleException(
                    MessageCodes.MonitoringPlanLinkingNotAvailable,
                    "Monitoring plan linking is not available.");
            await _monitoring.LinkAsync(sample, monitoringOccurrenceIds, userId, record);
        }
    }

    // Alert -> Action -> Specification, in ascending order of severity -
    // the first limit exceeded (starting from Spec, the most severe) wins.
    public static (ResultStatus status, string? exceeded) Compare(decimal average, string? alert, string? action, string? spec) =>
        SpecLimitParser.Compare(average, alert, action, spec);

    public async Task<List<WaterComparisonResult>> GetDailyAggregateAsync(DateTime date, IReadOnlyCollection<int>? sectionIds = null)
    {
        var results = await _db.Results
            .Where(r => r.EnteredAt.Date == date.Date)
            .Where(r => sectionIds == null || _db.TestOrders.Any(t => t.Id == r.TestOrderId && sectionIds.Contains(t.SectionId)))
            .Where(r => _db.TestOrders.Any(t => t.Id == r.TestOrderId &&
                        _db.Samples.Any(s => s.Id == t.SampleId && s.Category == SampleCategory.Water)))
            .ToListAsync();

        return results.Select(ParseAggregateResult).ToList();
    }

    private static WaterComparisonResult ParseAggregateResult(Result r)
    {
        var parts = r.InterpretedValue?.Split('(', ')') ?? Array.Empty<string>();
        var avg = parts.Length > 0 && decimal.TryParse(parts[0].Trim(), out var a) ? a : 0m;
        var status = parts.Length > 1 ? parts[1].Trim() : "Unknown";
        return new WaterComparisonResult(avg, status, null);
    }

    public async Task<WorkflowStep> AdvanceAsync(int testOrderId, int performedByUserId, string? note = null)
    {
        var order = await WorkflowStateMachine.LoadOrThrowAsync(_db, testOrderId);
        var errors = await ValidateAsync(testOrderId);
        if (errors.Count > 0)
        {
            var message = string.Join(" ", errors);
            throw new BusinessRuleException(
                MessageCodes.MonitoringAdvanceValidationFailed,
                message,
                new Dictionary<string, string> { ["message"] = message });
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

    public async Task<List<string>> ValidateAsync(int testOrderId)
    {
        var order = await WorkflowStateMachine.LoadOrThrowAsync(_db, testOrderId);
        var errors = new List<string>();
        if (order.CurrentStep == WorkflowStep.Running && order.Results.Count == 0)
            errors.Add("No readings have been entered for this test yet.");
        return errors;
    }

    public async Task<bool> IsCompleteAsync(int testOrderId)
    {
        var order = await WorkflowStateMachine.LoadOrThrowAsync(_db, testOrderId);
        return order.CurrentStep == WorkflowStep.Approved;
    }
}
