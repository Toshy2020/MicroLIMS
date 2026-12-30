using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Quality;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.MasterData;

// Master data: after cleaning. Behind AfterCleaningMasterDataController
// (api/masterdata/...); the controller only maps HTTP to these calls.
public class AfterCleaningMasterDataService
{
    private readonly IMicroLimsDbContext _db;
    private readonly ChangeControlGate _gate;
    private readonly IUserSectionScopeService _scope;

    public AfterCleaningMasterDataService(IMicroLimsDbContext db, IUserSectionScopeService scope, ChangeControlGate? gate = null)
    {
        _db = db;
        _gate = gate ?? new ChangeControlGate(db, NullChangeControlContext.Instance, TimeProvider.System);
        _scope = scope;
    }

    public async Task<object> GetMachinesAsync()
    {
        // Shaped to avoid the Machine.Parts <-> MachinePart.Machine
        // navigation cycle EF's relationship fixup creates when both
        // sides are tracked in the same query.
        var machines = await _db.Machines
            .Select(m => new { m.Id, m.Version, m.Name, Parts = m.Parts.Select(p => new { p.Id, p.Version, p.Name, p.MachineId, p.IsActive }) })
            .ToListAsync();
        return machines;
    }

    public async Task<MachineResponse> CreateMachineAsync(CreateMachineRequest request)
    {
        var machine = new Machine { Name = request.Name };
        _db.Machines.Add(machine);
        await _db.SaveChangesAsync();
        return MachineResponse.From(machine);
    }

    public async Task<MachineResponse> UpdateMachineAsync(int id, UpdateMachineRequest request)
    {
        var machine = await _db.Machines.FirstOrDefaultAsync(m => m.Id == id)
            ?? throw new NotFoundException(
                MessageCodes.AfterCleaningMachineNotFound,
                $"Machine {id} not found.",
                new Dictionary<string, string> { ["id"] = id.ToString(CultureInfo.InvariantCulture) });
        RecordVersion.EnsureCurrent(_db, machine);
        if (request.IsActive.HasValue) machine.IsActive = request.IsActive.Value;
        machine.Name = request.Name;
        await _db.SaveChangesAsync();
        return MachineResponse.From(machine);
    }

    // Blocked if this machine still has parts, or any Sample has ever
    // referenced it directly (Sample.MachineId) - same "guard with a
    // clear message" pattern as ItemService.DeleteAsync.
    public async Task<object> DeleteMachineAsync(int id)
    {
        var machine = await _db.Machines.FirstOrDefaultAsync(m => m.Id == id)
            ?? throw new NotFoundException(
                MessageCodes.AfterCleaningMachineNotFound,
                $"Machine {id} not found.",
                new Dictionary<string, string> { ["id"] = id.ToString(CultureInfo.InvariantCulture) });

        var partCount = await _db.MachineParts.CountAsync(p => p.MachineId == id);
        if (partCount > 0)
            throw new BusinessRuleException(
                MessageCodes.AfterCleaningMachineHasParts,
                $"Cannot delete '{machine.Name}' - it still has {partCount} part(s). Delete those first.",
                new Dictionary<string, string>
                {
                    ["name"] = machine.Name,
                    ["partCount"] = partCount.ToString(CultureInfo.InvariantCulture)
                });

        var sampleCount = await _db.Samples.CountAsync(s => s.MachineId == id);
        if (sampleCount > 0)
            throw new BusinessRuleException(
                MessageCodes.AfterCleaningMachineUsedBySamples,
                $"Cannot delete '{machine.Name}' - it has been used to receive {sampleCount} sample(s).",
                new Dictionary<string, string>
                {
                    ["name"] = machine.Name,
                    ["sampleCount"] = sampleCount.ToString(CultureInfo.InvariantCulture)
                });

        _db.Machines.Remove(machine);
        await _db.SaveChangesAsync();
        return new { };
    }

    public async Task<MachinePartResponse> CreateMachinePartAsync(CreateMachinePartRequest request)
    {
        var part = new MachinePart { Name = request.Name, MachineId = request.MachineId };
        _db.MachineParts.Add(part);
        await _db.SaveChangesAsync();
        return MachinePartResponse.From(part);
    }

    public async Task<MachinePartResponse> UpdateMachinePartAsync(int id, UpdateMachinePartRequest request)
    {
        var part = await _db.MachineParts.FirstOrDefaultAsync(p => p.Id == id)
            ?? throw new NotFoundException(
                MessageCodes.AfterCleaningMachinePartNotFound,
                $"Machine part {id} not found.",
                new Dictionary<string, string> { ["id"] = id.ToString(CultureInfo.InvariantCulture) });
        RecordVersion.EnsureCurrent(_db, part);
        if (request.IsActive.HasValue) part.IsActive = request.IsActive.Value;
        part.Name = request.Name;
        part.MachineId = request.MachineId;
        await _db.SaveChangesAsync();
        return MachinePartResponse.From(part);
    }

    // Blocked if this part still has test configurations - configurations
    // have no downstream dependents of their own (TestOrder.TestCode is a
    // copied string, not an FK), so removing those first is enough.
    public async Task<object> DeleteMachinePartAsync(int id)
    {
        var part = await _db.MachineParts.FirstOrDefaultAsync(p => p.Id == id)
            ?? throw new NotFoundException(
                MessageCodes.AfterCleaningMachinePartNotFound,
                $"Machine part {id} not found.",
                new Dictionary<string, string> { ["id"] = id.ToString(CultureInfo.InvariantCulture) });

        var configCount = await _db.MachinePartConfigurations.CountAsync(c => c.MachinePartId == id);
        if (configCount > 0)
            throw new BusinessRuleException(
                MessageCodes.AfterCleaningMachinePartHasConfigs,
                $"Cannot delete '{part.Name}' - it still has {configCount} test configuration(s). Delete those first.",
                new Dictionary<string, string>
                {
                    ["name"] = part.Name,
                    ["configCount"] = configCount.ToString(CultureInfo.InvariantCulture)
                });

        _db.MachineParts.Remove(part);
        await _db.SaveChangesAsync();
        return new { };
    }

    public async Task<List<MachinePartConfigurationResponse>> GetMachinePartConfigurationsAsync(int machinePartId, CancellationToken ct = default) =>
        await ToResponsesAsync(await _db.MachinePartConfigurations.AsNoTracking().Where(c => c.MachinePartId == machinePartId).ToListAsync(ct), ct);

    private async Task<List<MachinePartConfigurationResponse>> ToResponsesAsync(List<MachinePartConfiguration> configs, CancellationToken ct = default)
    {
        var codes = configs.Select(c => c.TestCode).Distinct().ToList();
        var defs = await _db.TestDefinitions.AsNoTracking()
            .Where(t => codes.Contains(t.Code))
            .Select(t => new { t.Code, t.WorkflowType, t.CleaningGroup })
            .ToDictionaryAsync(t => t.Code, ct);
        // A limit that is switched off, or on a part that is, cannot be prepared anyway.
        var partIds = configs.Select(c => c.MachinePartId).Distinct().ToList();
        var activeParts = (await _db.MachineParts.AsNoTracking()
            .Where(p => partIds.Contains(p.Id) && p.IsActive).Select(p => p.Id).ToListAsync(ct)).ToHashSet();
        return configs.Select(c => MachinePartConfigurationResponse.From(c,
            c.IsActive && activeParts.Contains(c.MachinePartId)
            && defs.TryGetValue(c.TestCode, out var def) && CleaningTechniques.StillExpectsUvScanResult(c, def.WorkflowType, def.CleaningGroup))).ToList();
    }

    // A part may carry several tests (e.g. a swab count plus several
    // pathogens), but the same test type + test code only once - a
    // duplicate would put the part in the same TestOrder twice.
    private async Task EnsureNotDuplicateAsync(int machinePartId, string testType, string testCode, int? exceptId)
    {
        var duplicate = await _db.MachinePartConfigurations.AnyAsync(c =>
            c.MachinePartId == machinePartId && c.TestType == testType && c.TestCode == testCode && c.Id != exceptId);
        if (duplicate)
            throw new BusinessRuleException(
                MessageCodes.AfterCleaningPartTestAlreadyConfigured,
                $"{testCode} ({testType}) is already configured for this part.",
                new Dictionary<string, string>
                {
                    ["testCode"] = testCode,
                    ["testType"] = testType
                });
    }

    // HPLC and ICP part tests take the limit from the cleaning method (MACO) or the ICP test (ppm).
    private async Task EnsureNoLocationLimitOnMethodTestAsync(string testCode, LimitType? limitType)
    {
        if (limitType == null) return;
        var workflowType = await _db.TestDefinitions.Where(d => d.Code == testCode).Select(d => (WorkflowType?)d.WorkflowType).FirstOrDefaultAsync();
        if (workflowType is WorkflowType.HplcMethodAssay or WorkflowType.IcpMethodAssay)
        {
            if (workflowType == WorkflowType.HplcMethodAssay)
                throw new BusinessRuleException(
                    MessageCodes.AfterCleaningPartLimitFromHplcMethod,
                    $"{testCode} takes its limit from the cleaning HPLC method; leave the part limit empty.",
                    new Dictionary<string, string> { ["testCode"] = testCode });
            throw new BusinessRuleException(
                MessageCodes.AfterCleaningPartLimitFromIcpTest,
                $"{testCode} takes its limit from the ICP test; leave the part limit empty.",
                new Dictionary<string, string> { ["testCode"] = testCode });
        }
    }

    public Task<MachinePartConfigurationResponse> CreateMachinePartConfigurationAsync(int currentUserId, CreateMachinePartConfigRequest request, CancellationToken ct = default) => UnitOfWork.RunAsync(_db, async () =>
    {
        LocationChemistryLimitRules.Validate(request.LimitType, request.LowerLimit, request.UpperLimit, request.ExpectedResultText);
        await EnsureNoLocationLimitOnMethodTestAsync(request.TestCode, request.LimitType);
        await EnsureNotDuplicateAsync(request.MachinePartId, request.TestType, request.TestCode, null);
        var grant = await _gate.EnsureAllowedForTestsAsync([request.TestCode],
            QualityLinkTargetType.MachinePartConfiguration, null, PlannedChangeControlTarget.Code(request.MachinePartId, request.TestType, request.TestCode), ct,
            ensureOwnership: token => TestCodeOwnership.EnsureCanEditAsync(_db, _scope, currentUserId, request.TestCode, "Machine part configuration", token));
        if (_db.CurrentUserId is null && currentUserId > 0)
            _db.CurrentUserId = currentUserId;
        using var auditReason = AuditReasonScope.Append(_db, grant is null ? null : $"Change control {grant.Number}");

        var entity = new MachinePartConfiguration
        {
            MachinePartId = request.MachinePartId,
            TestType = request.TestType,
            TestCode = request.TestCode,
            AlertLimit = request.AlertLimit ?? string.Empty,
            ActionLimit = request.ActionLimit ?? string.Empty,
            SpecLimit = request.SpecLimit ?? string.Empty,
            IsPathogenTest = request.IsPathogenTest,
            Unit = request.Unit ?? string.Empty,
            LimitType = request.LimitType,
            LowerLimit = request.LowerLimit,
            UpperLimit = request.UpperLimit,
            LowerInclusive = request.LowerInclusive,
            UpperInclusive = request.UpperInclusive,
            ExpectedResultText = request.ExpectedResultText
        };
        _db.MachinePartConfigurations.Add(entity);
        await _db.SaveChangesAsync(ct);
        await _gate.RecordAppliedAsync(grant, nameof(MachinePartConfiguration), entity.Id.ToString(CultureInfo.InvariantCulture), ct, createdTargetId: entity.Id);
        return (await ToResponsesAsync([entity], ct))[0];
    }, ct);

    public Task<MachinePartConfigurationResponse> UpdateMachinePartConfigurationAsync(int currentUserId, int id, UpdateMachinePartConfigRequest request, CancellationToken ct = default) => UnitOfWork.RunAsync(_db, async () =>
    {
        var entity = await _db.MachinePartConfigurations.FirstOrDefaultAsync(c => c.Id == id, ct)
            ?? throw new NotFoundException(
                MessageCodes.AfterCleaningMachinePartConfigNotFound,
                $"Machine part configuration {id} not found.",
                new Dictionary<string, string> { ["id"] = id.ToString(CultureInfo.InvariantCulture) });
        RecordVersion.EnsureCurrent(_db, entity);

        LocationChemistryLimitRules.Validate(request.LimitType, request.LowerLimit, request.UpperLimit, request.ExpectedResultText);
        await EnsureNoLocationLimitOnMethodTestAsync(request.TestCode, request.LimitType);

        var grant = await _gate.EnsureAllowedForTestsAsync([entity.TestCode, request.TestCode],
            QualityLinkTargetType.MachinePartConfiguration, id, null, ct,
            ensureOwnership: token => TestCodeOwnership.EnsureCanEditAsync(_db, _scope, currentUserId, new[] { entity.TestCode, request.TestCode }, "Machine part configuration", token));
        if (_db.CurrentUserId is null && currentUserId > 0)
            _db.CurrentUserId = currentUserId;
        using var auditReason = AuditReasonScope.Append(_db, grant is null ? null : $"Change control {grant.Number}");

        if (request.IsActive.HasValue) entity.IsActive = request.IsActive.Value;
        await EnsureNotDuplicateAsync(entity.MachinePartId, request.TestType, request.TestCode, entity.Id);
        entity.TestType = request.TestType;
        entity.TestCode = request.TestCode;
        entity.AlertLimit = request.AlertLimit ?? string.Empty;
        entity.ActionLimit = request.ActionLimit ?? string.Empty;
        entity.SpecLimit = request.SpecLimit ?? string.Empty;
        entity.IsPathogenTest = request.IsPathogenTest;
        entity.Unit = request.Unit ?? string.Empty;
        entity.LimitType = request.LimitType;
        entity.LowerLimit = request.LowerLimit;
        entity.UpperLimit = request.UpperLimit;
        entity.LowerInclusive = request.LowerInclusive;
        entity.UpperInclusive = request.UpperInclusive;
        entity.ExpectedResultText = request.ExpectedResultText;
        await _db.SaveChangesAsync(ct);
        await _gate.RecordAppliedAsync(grant, nameof(MachinePartConfiguration), entity.Id.ToString(CultureInfo.InvariantCulture), ct);
        return (await ToResponsesAsync([entity], ct))[0];
    }, ct);

    // TestOrder.TestCode is a copied string, but SampleLocation keeps a
    // restricted FK to this row - refuse with a clear message rather than
    // a raw FK error once samples have used it.
    public Task<object> DeleteMachinePartConfigurationAsync(int currentUserId, int id, CancellationToken ct = default) => UnitOfWork.RunAsync<object>(_db, async () =>
    {
        var entity = await _db.MachinePartConfigurations.FirstOrDefaultAsync(c => c.Id == id, ct)
            ?? throw new NotFoundException(
                MessageCodes.AfterCleaningMachinePartConfigNotFound,
                $"Machine part configuration {id} not found.",
                new Dictionary<string, string> { ["id"] = id.ToString(CultureInfo.InvariantCulture) });

        var usedBy = await _db.SampleLocations.CountAsync(l => l.MachinePartConfigurationId == id, ct);
        if (usedBy > 0)
            throw new BusinessRuleException(
                MessageCodes.AfterCleaningMachinePartConfigUsedBySamples,
                $"{entity.TestCode} has already been tested on this part ({usedBy} sample location(s)), so it cannot be removed.",
                new Dictionary<string, string>
                {
                    ["testCode"] = entity.TestCode,
                    ["usedBy"] = usedBy.ToString(CultureInfo.InvariantCulture)
                });
        var grant = await _gate.EnsureAllowedForTestsAsync([entity.TestCode],
            QualityLinkTargetType.MachinePartConfiguration, id, null, ct,
            ensureOwnership: token => TestCodeOwnership.EnsureCanEditAsync(_db, _scope, currentUserId, entity.TestCode, "Machine part configuration", token));
        if (_db.CurrentUserId is null && currentUserId > 0)
            _db.CurrentUserId = currentUserId;
        using var auditReason = AuditReasonScope.Append(_db, grant is null ? null : $"Change control {grant.Number}");

        _db.MachinePartConfigurations.Remove(entity);
        await _db.SaveChangesAsync(ct);
        await _gate.RecordAppliedAsync(grant, nameof(MachinePartConfiguration), entity.Id.ToString(CultureInfo.InvariantCulture), ct);
        return new { };
    }, ct);
}
