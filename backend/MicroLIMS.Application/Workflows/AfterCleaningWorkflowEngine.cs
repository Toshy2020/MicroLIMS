using MicroLIMS.Application.Services.Competency;
using System.Globalization;
using MicroLIMS.Application.Services.Monitoring;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;

namespace MicroLIMS.Application.Workflows;

public record PartTestRefusal(MachinePartConfiguration Config, BusinessRuleException Refusal);

public record AfterCleaningReceiveRequest(
    int MachineId,
    int CauseOfTestingId,
    string SampledBy,
    string ControlNumber,
    int ReceivedByUserId,
    string? PreviousProductName = null,
    string? PreviousProductBatchNumber = null,
    DateTime? SampledAt = null,
    int? LabSectionId = null,
    int? PreviousProductItemId = null,
    List<string>? Techniques = null
);

public interface IAfterCleaningWorkflowEngine : IStatefulWorkflowEngine
{
    Task<Sample> ReceiveAsync(AfterCleaningReceiveRequest request);

    // The checklist screen: selecting which machine parts are included
    // in this batch is what generates the TestOrders (one per distinct
    // TestCode across the selected parts' configurations) and the
    // SampleLocation rows (one per selected MachinePartConfiguration).
    Task<Sample> PrepareAsync(int sampleId, List<int> machinePartConfigurationIds, int userId, IReadOnlyList<int>? monitoringOccurrenceIds = null, CancellationToken ct = default);

    // Receipt with chosen locations: the same preparation as "Prepare", but the tests start unassigned, so the
    // receiver's competency is not checked (it is checked on taking or assigning a test and at every recording).
    Task<Sample> PrepareAtReceiptAsync(int sampleId, List<int> machinePartConfigurationIds, int userId, IReadOnlyList<int>? monitoringOccurrenceIds, CancellationToken ct = default);

    // Every refusal PrepareAtReceiptAsync would give for this sample, on an unsaved draft of it: nothing is written.
    Task CheckPreparationAsync(Sample draft, List<int> machinePartConfigurationIds, int userId, IReadOnlyList<int>? monitoringOccurrenceIds, CancellationToken ct = default);

    // The part tests preparing would refuse, with the reason of each.
    Task<List<PartTestRefusal>> RefusedPartTestsAsync(
        Sample sample, IReadOnlyList<MachinePartConfiguration> configs, IReadOnlyList<TestDefinition> testDefs,
        int labId, bool isPhyschem, CancellationToken ct = default);
}

public class AfterCleaningWorkflowEngine : IAfterCleaningWorkflowEngine
{
    private readonly IMicroLimsDbContext _db;
    private readonly Application.Services.ReferenceNumberGenerator _refNumbers;
    private readonly IUserSectionScopeService? _scope;
    private readonly MonitoringLinkService? _monitoring;
    private readonly ICompetencyGuard? _competency;

    public AfterCleaningWorkflowEngine(IMicroLimsDbContext db, Application.Services.ReferenceNumberGenerator refNumbers, IUserSectionScopeService? scope = null, MonitoringLinkService? monitoring = null, ICompetencyGuard? competency = null)
    {
        _db = db;
        _refNumbers = refNumbers;
        _scope = scope;
        _monitoring = monitoring;
        _competency = competency;
    }

    // Generating the reference number and saving the sample run as one
    // transaction, with the number's lock held (see ReferenceNumberGenerator).
    public Task<Sample> ReceiveAsync(AfterCleaningReceiveRequest request) =>
        UnitOfWork.RunAsync(_db, () => ReceiveCoreAsync(request));

    private async Task<Sample> ReceiveCoreAsync(AfterCleaningReceiveRequest request)
    {
        var machine = await _db.Machines.FirstOrDefaultAsync(m => m.Id == request.MachineId)
            ?? throw new BusinessRuleException(
                MessageCodes.MonitoringMachineNotFound,
                $"Machine {request.MachineId} not found.",
                new Dictionary<string, string> { ["machineId"] = request.MachineId.ToString(CultureInfo.InvariantCulture) });
        if (!machine.IsActive)
            throw new BusinessRuleException(
                MessageCodes.MonitoringMachineInactiveForReceiving,
                $"Machine '{machine.Name}' is inactive and cannot receive samples.",
                new Dictionary<string, string> { ["machine"] = machine.Name });

        if (string.IsNullOrWhiteSpace(request.PreviousProductBatchNumber))
        {
            throw new BusinessRuleException(
                MessageCodes.MonitoringAfterCleaningBatchRequired,
                "Previous Product Batch Number is required for After Cleaning receiving.");
        }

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

        string? sectionCode = null;
        if (labSectionId.HasValue)
        {
            sectionCode = await _db.DocumentSections
                .Where(s => s.Id == labSectionId.Value)
                .Select(s => s.Code)
                .FirstOrDefaultAsync();

            if (string.Equals(sectionCode, PhyschemAreas.SectionCode, StringComparison.OrdinalIgnoreCase))
            {
                if (_scope != null)
                {
                    var areas = await _scope.GetPhyschemAreasAsync(request.ReceivedByUserId);
                    if (!areas.Contains(PhyschemAreas.OfCategory(SampleCategory.AfterCleaning)))
                    {
                        throw new UnauthorizedAccessException("After-cleaning samples are received by the FP area.");
                    }
                }
            }
        }

        bool isPhyschem = string.Equals(sectionCode, PhyschemAreas.SectionCode, StringComparison.OrdinalIgnoreCase);

        int? previousProductItemId = null;
        string? previousProductName = null;
        string? cleaningTechniques = null;

        if (request.PreviousProductItemId.HasValue)
        {
            var item = await _db.Items.FirstOrDefaultAsync(i => i.Id == request.PreviousProductItemId.Value)
                ?? throw new BusinessRuleException(
                    MessageCodes.MonitoringItemNotFound,
                    $"Item {request.PreviousProductItemId.Value} not found.",
                    new Dictionary<string, string> { ["itemId"] = request.PreviousProductItemId.Value.ToString(CultureInfo.InvariantCulture) });
            if (!item.IsActive)
                throw new BusinessRuleException(
                    MessageCodes.MonitoringItemInactive,
                    $"Item '{item.Name}' is inactive and cannot be selected.",
                    new Dictionary<string, string> { ["item"] = item.Name });
            if (item.Category != SampleCategory.FinishedProduct)
                throw new BusinessRuleException(
                    MessageCodes.MonitoringItemNotFinishedProduct,
                    $"Item '{item.Name}' is not a Finished Product.",
                    new Dictionary<string, string> { ["item"] = item.Name });

            previousProductItemId = item.Id;
            previousProductName = item.Name;
        }

        if (isPhyschem)
        {
            if (!request.PreviousProductItemId.HasValue)
            {
                throw new BusinessRuleException(
                    MessageCodes.MonitoringPreviousProductItemRequired,
                    "Previous product item is required for Physicochemical after-cleaning receiving.");
            }
            if (request.Techniques == null || !request.Techniques.Any(t => !string.IsNullOrWhiteSpace(t)))
            {
                throw new BusinessRuleException(
                    MessageCodes.MonitoringCleaningTechniqueRequired,
                    "At least one cleaning technique is required.");
            }
            cleaningTechniques = CleaningTechniques.Normalize(request.Techniques);
        }
        else
        {
            cleaningTechniques = null;
            if (!request.PreviousProductItemId.HasValue)
            {
                if (string.IsNullOrWhiteSpace(request.PreviousProductName))
                {
                    throw new BusinessRuleException(
                        MessageCodes.MonitoringPreviousProductRequired,
                        "Previous Product is required for After Cleaning receiving.");
                }
                previousProductName = request.PreviousProductName.Trim();
            }
        }

        var sample = new Sample
        {
            ReferenceNumber = await _refNumbers.GenerateAsync(SampleCategory.AfterCleaning),
            Category = SampleCategory.AfterCleaning,
            MachineId = machine.Id,
            ItemId = null,
            LabSectionId = labSectionId,
            PreviousProductItemId = previousProductItemId,
            PreviousProductName = previousProductName,
            PreviousProductBatchNumber = request.PreviousProductBatchNumber.Trim(),
            BatchNumber = request.PreviousProductBatchNumber.Trim(),
            CleaningTechniques = cleaningTechniques,
            CauseOfTestingId = request.CauseOfTestingId,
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
            sample.ReferenceNumber = await _refNumbers.GenerateAsync(SampleCategory.AfterCleaning);
            if (!await _db.TrySaveChangesAsync(UniqueIndexNames.SampleReferenceNumber))
                throw new BusinessRuleException(
                    MessageCodes.ReceivingReferenceNumberClash,
                    $"Reference number {sample.ReferenceNumber} was taken by another receipt at the same moment. Nothing was saved - receive the sample again.",
                    new Dictionary<string, string> { ["referenceNumber"] = sample.ReferenceNumber });
        }

        return sample;
    }

    public Task<Sample> PrepareAsync(int sampleId, List<int> machinePartConfigurationIds, int userId, IReadOnlyList<int>? monitoringOccurrenceIds = null, CancellationToken ct = default) =>
        monitoringOccurrenceIds is { Count: > 0 }
            ? UnitOfWork.RunAsync(_db, () => PrepareCoreAsync(sampleId, machinePartConfigurationIds, userId, monitoringOccurrenceIds, false, ct), ct)
            : PrepareCoreAsync(sampleId, machinePartConfigurationIds, userId, null, false, ct);

    public Task<Sample> PrepareAtReceiptAsync(int sampleId, List<int> machinePartConfigurationIds, int userId, IReadOnlyList<int>? monitoringOccurrenceIds, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, () => PrepareCoreAsync(sampleId, machinePartConfigurationIds, userId, monitoringOccurrenceIds, true, ct), ct);

    public Task CheckPreparationAsync(Sample draft, List<int> machinePartConfigurationIds, int userId, IReadOnlyList<int>? monitoringOccurrenceIds, CancellationToken ct = default) =>
        ApplyPreparationAsync(draft, machinePartConfigurationIds, userId, monitoringOccurrenceIds, atReceipt: true, record: false, ct);

    private async Task<Sample> PrepareCoreAsync(int sampleId, List<int> machinePartConfigurationIds, int userId, IReadOnlyList<int>? monitoringOccurrenceIds, bool atReceipt, CancellationToken ct)
    {
        var sample = await _db.Samples
            .Include(s => s.TestOrders)
            .Include(s => s.Locations)
            .Include(s => s.PreviousProductItem)
            .FirstOrDefaultAsync(s => s.Id == sampleId, ct)
            ?? throw new NotFoundException(
                MessageCodes.SampleNotFound,
                $"Sample {sampleId} not found.",
                new Dictionary<string, string> { ["sampleId"] = sampleId.ToString(CultureInfo.InvariantCulture) });

        if (sample.PreparationStatus != SamplePreparationStatus.NeedsPreparation)
            throw new BusinessRuleException(
                MessageCodes.SampleAlreadyPrepared,
                "This sample has already been prepared.");

        await ApplyPreparationAsync(sample, machinePartConfigurationIds, userId, monitoringOccurrenceIds, atReceipt, record: true, ct);

        sample.PreparationStatus = SamplePreparationStatus.Ready;
        await _db.SaveChangesAsync(ct);
        return sample;
    }

    // What preparing an after-cleaning sample does, on the sample in memory: checks, the test orders, one location
    // row per part and test, and the plan links. Shared by "Prepare", receipt and the check before receipt.
    private async Task ApplyPreparationAsync(Sample sample, List<int> machinePartConfigurationIds, int userId, IReadOnlyList<int>? monitoringOccurrenceIds, bool atReceipt, bool record, CancellationToken ct)
    {
        if (machinePartConfigurationIds.Count == 0)
            throw new BusinessRuleException(
                MessageCodes.MonitoringMachinePartRequired,
                "At least one machine part must be selected.");

        var configs = await _db.MachinePartConfigurations
            .Include(c => c.MachinePart)
            .Where(c => machinePartConfigurationIds.Contains(c.Id))
            .ToListAsync(ct);

        var missing = machinePartConfigurationIds.Except(configs.Select(c => c.Id)).ToList();
        if (missing.Count > 0)
        {
            var ids = string.Join(", ", missing);
            throw new BusinessRuleException(
                MessageCodes.MonitoringMachinePartConfigsNotFound,
                $"Machine part configuration(s) not found: {ids}.",
                new Dictionary<string, string> { ["ids"] = ids });
        }

        var inactive = configs.Where(c => !c.IsActive || c.MachinePart?.IsActive == false).ToList();
        if (inactive.Count > 0)
        {
            var parts = string.Join(", ", inactive.Select(c => c.MachinePart?.Name));
            throw new BusinessRuleException(
                MessageCodes.MonitoringMachinePartsInactiveCannotPrepare,
                $"Part(s) {parts} are inactive and cannot be prepared.",
                new Dictionary<string, string> { ["parts"] = parts });
        }

        var wrongMachine = configs.Where(c => c.MachinePart?.MachineId != sample.MachineId).ToList();
        if (wrongMachine.Count > 0)
        {
            var parts = string.Join(", ", wrongMachine.Select(c => c.MachinePart?.Name));
            throw new BusinessRuleException(
                MessageCodes.MonitoringMachinePartsWrongSampleMachine,
                $"Part(s) {parts} do not belong to this sample's machine.",
                new Dictionary<string, string> { ["parts"] = parts });
        }

        var microSection = await _db.DocumentSections
            .FirstOrDefaultAsync(s => s.Code == LaboratoryCodes.Microbiology);
        var labId = sample.LabSectionId ?? microSection?.Id ?? 0;
        var labSection = await _db.DocumentSections
            .FirstOrDefaultAsync(s => s.Id == labId);
        bool isPhyschem = string.Equals(labSection?.Code, PhyschemAreas.SectionCode, StringComparison.OrdinalIgnoreCase);

        var allCodes = configs.Select(c => c.TestCode).Distinct().ToList();
        var testDefs = await _db.TestDefinitions
            .Include(t => t.HplcMethod)
            .Where(t => allCodes.Contains(t.Code))
            .ToListAsync(ct);
        var defsByCode = testDefs.ToDictionary(t => t.Code, StringComparer.Ordinal);

        var refusals = await RefusedPartTestsAsync(sample, configs, testDefs, labId, isPhyschem, ct);
        if (refusals.Count > 0)
            throw refusals[0].Refusal;

        if (_scope is not null)
            await _scope.EnsureSectionsAccessAsync(userId, new[] { labId }, ct: ct);

        if (_competency is not null && !atReceipt)
            await _competency.EnsureSubjectsAllowedAsync(userId, configs.Select(config => new CompetencySubject(config.TestCode, labId, sample.ItemId)).ToArray(), ct);

        var testOrdersByCode = new Dictionary<string, TestOrder>();
        foreach (var config in configs)
        {
            var testDef = defsByCode.TryGetValue(config.TestCode, out var td) ? td : null;
            var isHplcOrIcp = isPhyschem && testDef != null &&
                (testDef.WorkflowType is WorkflowType.HplcMethodAssay or WorkflowType.IcpMethodAssay);

            if (isHplcOrIcp)
            {
                var order = new TestOrder
                {
                    TestCode = config.TestCode,
                    SectionId = labId,
                    Status = ApprovalStatus.Pending,
                    CurrentStep = WorkflowStep.Waiting,
                    AssignedAnalystId = atReceipt ? null : userId
                };
                sample.TestOrders.Add(order);

                sample.Locations.Add(new SampleLocation
                {
                    TestOrder = order,
                    LocationType = LocationType.MachinePart,
                    MachinePartConfigurationId = config.Id
                });
            }
            else
            {
                if (!testOrdersByCode.TryGetValue(config.TestCode, out var order))
                {
                    order = new TestOrder
                    {
                        TestCode = config.TestCode,
                        SectionId = labId,
                        Status = ApprovalStatus.Pending,
                        CurrentStep = WorkflowStep.Waiting,
                        AssignedAnalystId = atReceipt ? null : userId
                    };
                    sample.TestOrders.Add(order);
                    testOrdersByCode[config.TestCode] = order;
                }

                sample.Locations.Add(new SampleLocation
                {
                    TestOrder = order,
                    LocationType = LocationType.MachinePart,
                    MachinePartConfigurationId = config.Id
                });
            }
        }

        if (monitoringOccurrenceIds is { Count: > 0 })
        {
            if (_monitoring is null)
                throw new BusinessRuleException(
                    MessageCodes.MonitoringPlanLinkingNotAvailable,
                    "Monitoring plan linking is not available.");
            await _monitoring.LinkAsync(sample, monitoringOccurrenceIds, userId, record);
        }
    }

    // A sample is prepared once, so leaving such a test out of a chosen part would drop it for
    // good: the whole part waits until the limit is corrected. All tests of the part are checked,
    // not only the submitted ones.
    // Why part tests cannot be prepared for this sample, in the order preparing refuses them: another laboratory's
    // test, then technique and HPLC cleaning method, then a part limit awaiting correction (only when "Other tests"
    // is ticked). Preparing gives the first; the chooser at receipt shows each on its part test.
    public async Task<List<PartTestRefusal>> RefusedPartTestsAsync(
        Sample sample, IReadOnlyList<MachinePartConfiguration> configs, IReadOnlyList<TestDefinition> testDefs,
        int labId, bool isPhyschem, CancellationToken ct = default)
    {
        var refusals = new List<PartTestRefusal>();
        var allowedCodes = testDefs
            .Where(t => t.SectionId == labId &&
                (!isPhyschem || PhyschemAreas.Includes(t.PhyschemArea, PhyschemAreas.OfCategory(sample.Category))))
            .Select(t => t.Code)
            .ToHashSet(StringComparer.Ordinal);

        foreach (var config in configs.Where(c => !allowedCodes.Contains(c.TestCode)))
            refusals.Add(new(config, new BusinessRuleException(
                MessageCodes.MonitoringPartTestWrongLab,
                $"Part test {config.TestCode} belongs to another laboratory.",
                new Dictionary<string, string> { ["testCode"] = config.TestCode })));

        if (!isPhyschem) return refusals;

        var defsByCode = testDefs.ToDictionary(t => t.Code, StringComparer.Ordinal);
        var chosenTechniques = (sample.CleaningTechniques ?? "")
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);

        foreach (var config in configs.Where(c => allowedCodes.Contains(c.TestCode)))
        {
            if (!defsByCode.TryGetValue(config.TestCode, out var testDef)) continue;

            var technique = CleaningTechniques.Of(testDef.WorkflowType, testDef.CleaningGroup);
            if (!chosenTechniques.Contains(technique))
            {
                refusals.Add(new(config, new BusinessRuleException(
                    MessageCodes.MonitoringPartTestTechniqueNotChosen,
                    $"Part test {config.TestCode} is {technique}, which was not chosen at receipt.",
                    new Dictionary<string, string> { ["testCode"] = config.TestCode, ["technique"] = technique })));
                continue;
            }

            if (testDef.WorkflowType != WorkflowType.HplcMethodAssay) continue;
            var method = testDef.HplcMethod;
            if (method == null || method.ResultMode != HplcResultMode.CleaningResidue || method.ProductItemId != sample.PreviousProductItemId)
            {
                var productName = sample.PreviousProductItem?.Name
                    ?? (await _db.Items.Where(i => i.Id == sample.PreviousProductItemId).Select(i => i.Name).FirstOrDefaultAsync(ct))
                    ?? "the previous product";
                refusals.Add(new(config, new BusinessRuleException(
                    MessageCodes.MonitoringNoCleaningHplcMethod,
                    $"No cleaning HPLC method for {productName} on test {testDef.Code}.",
                    new Dictionary<string, string> { ["productName"] = productName, ["testCode"] = testDef.Code })));
            }
        }

        if (chosenTechniques.Contains(CleaningTechniques.Other))
            refusals.AddRange(await PartLimitsAwaitingCorrectionAsync(configs, labId, sample.Category, ct));

        return refusals;
    }

    // A part waits as a whole while one of its limits still has to be corrected: each of its given part tests is refused.
    private async Task<List<PartTestRefusal>> PartLimitsAwaitingCorrectionAsync(IReadOnlyList<MachinePartConfiguration> selected, int labId, SampleCategory category, CancellationToken ct)
    {
        var partIds = selected.Select(c => c.MachinePartId).Distinct().ToList();
        var partConfigs = await _db.MachinePartConfigurations.AsNoTracking()
            .Include(c => c.MachinePart)
            .Where(c => partIds.Contains(c.MachinePartId) && c.IsActive)
            .OrderBy(c => c.MachinePartId).ThenBy(c => c.TestCode)
            .ToListAsync(ct);
        var codes = partConfigs.Select(c => c.TestCode).Distinct().ToList();
        var defs = (await _db.TestDefinitions.AsNoTracking()
                .Where(t => codes.Contains(t.Code) && t.SectionId == labId)
                .ToListAsync(ct))
            .Where(t => PhyschemAreas.Includes(t.PhyschemArea, PhyschemAreas.OfCategory(category)))
            .ToDictionary(t => t.Code, StringComparer.Ordinal);

        var refusals = new List<PartTestRefusal>();
        foreach (var waiting in partConfigs.Where(c =>
            defs.TryGetValue(c.TestCode, out var def) && CleaningTechniques.StillExpectsUvScanResult(c, def.WorkflowType, def.CleaningGroup)))
        {
            var part = waiting.MachinePart?.Name ?? string.Empty;
            var refusal = new BusinessRuleException(
                MessageCodes.MonitoringPartTestLimitExpectsUvResult,
                $"{waiting.TestCode} on part {part} is an Other test but its limit still expects 'No peaks'. Correct the limit in After Cleaning before preparing this part.",
                new Dictionary<string, string> { ["testCode"] = waiting.TestCode, ["part"] = part });
            refusals.AddRange(selected.Where(c => c.MachinePartId == waiting.MachinePartId)
                .Select(c => new PartTestRefusal(c, refusal)));
        }
        return refusals;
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
        if (order.CurrentStep is WorkflowStep.Waiting or WorkflowStep.Running or WorkflowStep.Incubating)
            errors.Add("Batch results must be entered for every location before this test order can proceed.");
        return errors;
    }

    public async Task<bool> IsCompleteAsync(int testOrderId)
    {
        var order = await WorkflowStateMachine.LoadOrThrowAsync(_db, testOrderId);
        return order.CurrentStep == WorkflowStep.Approved;
    }
}
