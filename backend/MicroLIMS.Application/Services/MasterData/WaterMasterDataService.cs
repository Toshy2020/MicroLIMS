using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Quality;
using MicroLIMS.Application.Services.Monitoring;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.Application.Services.MasterData;

// Master data: water. Behind WaterMasterDataController
// (api/masterdata/...); the controller only maps HTTP to these calls.
public class WaterMasterDataService
{
    private readonly IMicroLimsDbContext _db;
    private readonly ChangeControlGate _gate;
    private readonly IUserSectionScopeService _scope;
    private readonly MasterDataBatchService _batch;

    public WaterMasterDataService(IMicroLimsDbContext db, IUserSectionScopeService scope, MasterDataBatchService? batchService = null, ChangeControlGate? gate = null)
    {
        _db = db;
        _gate = gate ?? new ChangeControlGate(db, NullChangeControlContext.Instance, TimeProvider.System);
        _scope = scope;
        _batch = batchService ?? new MasterDataBatchService(db);
    }

    public async Task<List<WaterSamplingPointResponse>> GetWaterSamplingPointsAsync() =>
        (await _db.WaterSamplingPoints.AsNoTracking()
            .Include(p => p.LabFrequencies).ThenInclude(f => f.Section)
            .ToListAsync()).Select(WaterSamplingPointResponse.From).ToList();

    public async Task<WaterPointLabFrequencyResponse> GetWaterPointLabFrequencyAsync(int currentUserId, int id, int sectionId)
    {
        var point = await _db.WaterSamplingPoints.AsNoTracking().FirstOrDefaultAsync(p => p.Id == id)
            ?? throw new NotFoundException(
                MessageCodes.MonitoringSamplingPointNotFound,
                $"Sampling point {id} not found.",
                new Dictionary<string, string> { ["id"] = id.ToString(CultureInfo.InvariantCulture) });

        var section = await _db.DocumentSections.AsNoTracking().FirstOrDefaultAsync(s => s.Id == sectionId)
            ?? throw new NotFoundException(
                MessageCodes.MonitoringLabSectionNotFound,
                $"Section {sectionId} not found.",
                new Dictionary<string, string> { ["sectionId"] = sectionId.ToString(CultureInfo.InvariantCulture) });

        var existing = await _db.WaterPointLabFrequencies.AsNoTracking()
            .Include(f => f.Section)
            .FirstOrDefaultAsync(f => f.WaterSamplingPointId == id && f.SectionId == sectionId);

        if (existing is null)
            throw new NotFoundException(
                MessageCodes.MonitoringWaterPointLabFrequencyNotFound,
                $"No frequency override found for point {id} and section {sectionId}.",
                new Dictionary<string, string>
                {
                    ["id"] = id.ToString(CultureInfo.InvariantCulture),
                    ["sectionId"] = sectionId.ToString(CultureInfo.InvariantCulture)
                });

        return WaterPointLabFrequencyResponse.From(existing);
    }

    public async Task<WaterPointLabFrequencyResponse> SetWaterPointLabFrequencyAsync(
        int currentUserId, int id, int sectionId, SetWaterPointLabFrequencyRequest request)
    {
        var point = await _db.WaterSamplingPoints.FirstOrDefaultAsync(p => p.Id == id)
            ?? throw new NotFoundException(
                MessageCodes.MonitoringSamplingPointNotFound,
                $"Sampling point {id} not found.",
                new Dictionary<string, string> { ["id"] = id.ToString(CultureInfo.InvariantCulture) });

        var section = await _db.DocumentSections.FirstOrDefaultAsync(s => s.Id == sectionId)
            ?? throw new NotFoundException(
                MessageCodes.MonitoringLabSectionNotFound,
                $"Section {sectionId} not found.",
                new Dictionary<string, string> { ["sectionId"] = sectionId.ToString(CultureInfo.InvariantCulture) });

        var configurable = await _scope.GetConfigurableSectionIdsAsync(currentUserId);
        if (configurable is not null && !configurable.Contains(sectionId))
            throw new UnauthorizedAccessException($"You do not have permission to configure section {sectionId}.");

        var rule = request.ToRuleDto();
        if (rule is not null && FrequencyRules.Validate(rule, weekdayRequired: true) is { } problem)
        {
            var (code, parameters, message) = problem;
            throw new BusinessRuleException(code, message, parameters);
        }

        var existing = await _db.WaterPointLabFrequencies
            .FirstOrDefaultAsync(f => f.WaterSamplingPointId == id && f.SectionId == sectionId);

        if (existing is null)
        {
            existing = new WaterPointLabFrequency
            {
                WaterSamplingPointId = id,
                SectionId = sectionId,
            };
            ApplyFrequency(existing, rule);
            _db.WaterPointLabFrequencies.Add(existing);
        }
        else
        {
            RecordVersion.EnsureCurrent(_db, existing);
            ApplyFrequency(existing, rule);
        }

        await _db.SaveChangesAsync();
        existing.Section = section;
        return WaterPointLabFrequencyResponse.From(existing);
    }

    public async Task<object> DeleteWaterPointLabFrequencyAsync(int currentUserId, int id, int sectionId)
    {
        var point = await _db.WaterSamplingPoints.FirstOrDefaultAsync(p => p.Id == id)
            ?? throw new NotFoundException(
                MessageCodes.MonitoringSamplingPointNotFound,
                $"Sampling point {id} not found.",
                new Dictionary<string, string> { ["id"] = id.ToString(CultureInfo.InvariantCulture) });

        var configurable = await _scope.GetConfigurableSectionIdsAsync(currentUserId);
        if (configurable is not null && !configurable.Contains(sectionId))
            throw new UnauthorizedAccessException($"You do not have permission to configure section {sectionId}.");

        var existing = await _db.WaterPointLabFrequencies
            .FirstOrDefaultAsync(f => f.WaterSamplingPointId == id && f.SectionId == sectionId);

        if (existing is not null)
        {
            _db.WaterPointLabFrequencies.Remove(existing);
            await _db.SaveChangesAsync();
        }

        return new { };
    }

    // A weekly Water point must say which weekday it is sampled on.
    private static void ApplyFrequency(IHasFrequency target, FrequencyRuleDto? rule)
    {
        if (rule is not null && FrequencyRules.Validate(rule, weekdayRequired: true) is { } problem)
        {
            var (code, parameters, message) = problem;
            throw new BusinessRuleException(code, message, parameters);
        }
        FrequencyRules.Apply(target, rule);
    }

    private static List<FieldError> ValidateCreateWaterSamplingPointFields(CreateWaterSamplingPointRequest request, int? row = null)
    {
        var errors = new List<FieldError>();
        if (string.IsNullOrWhiteSpace(request.Code))
        {
            errors.Add(new FieldError("code", "Point code is required.", row));
        }

        // Same rule ApplyFrequency enforces on create, reported per row before anything is written.
        if (request.Frequency is not null && FrequencyRules.Validate(request.Frequency, weekdayRequired: true) is { } problem)
        {
            errors.Add(new FieldError("frequency", problem.Message, row));
        }

        return errors;
    }

    private async Task<IReadOnlyList<FieldError>> ValidateCreateWaterSamplingPointAsync(
        int currentUserId,
        CreateWaterSamplingPointRequest request,
        int row,
        CancellationToken ct)
    {
        var errors = ValidateCreateWaterSamplingPointFields(request, row);

        if (request.WaterDepartmentId is int deptId)
        {
            var exists = await _db.WaterDepartments.AsNoTracking().AnyAsync(d => d.Id == deptId, ct);
            if (!exists)
            {
                errors.Add(new FieldError("waterDepartmentId", $"Water department {deptId} not found.", row));
            }
        }

        if (request.AssignedTestCodes is { Count: > 0 })
        {
            try
            {
                await TestCodeOwnership.EnsureCanEditAsync(_db, _scope, currentUserId, request.AssignedTestCodes, "Water sampling point", ct);
            }
            catch (Exception ex) when (ex is BusinessRuleException or UnauthorizedAccessException)
            {
                errors.Add(new FieldError("assignedTestCodes", ex.Message, row));
            }
        }

        return errors;
    }

    public Task<IReadOnlyList<WaterSamplingPointResponse>> CreateWaterSamplingPointsBatchAsync(
        int currentUserId,
        IReadOnlyList<CreateWaterSamplingPointRequest>? requests,
        CancellationToken ct = default) =>
        _batch.ExecuteAsync(
            requests,
            (row, index, token) => ValidateCreateWaterSamplingPointAsync(currentUserId, row, index, token),
            row => CreateWaterSamplingPointAsync(currentUserId, row),
            getCode: row => row.Code,
            codeField: "code",
            getExistingCodesAsync: async (codes, token) =>
            {
                var lowered = codes.Select(c => c.ToLowerInvariant()).ToList();
                var existing = await _db.WaterSamplingPoints
                    .AsNoTracking()
                    .Where(p => lowered.Contains(p.Code.ToLower()))
                    .Select(p => p.Code)
                    .ToListAsync(token);
                return new HashSet<string>(existing.Select(c => c.Trim()), StringComparer.OrdinalIgnoreCase);
            },
            ct: ct);

    public async Task<WaterSamplingPointResponse> CreateWaterSamplingPointAsync(int currentUserId, CreateWaterSamplingPointRequest request)
    {
        if (request.AssignedTestCodes is { Count: > 0 })
        {
            await TestCodeOwnership.EnsureCanEditAsync(_db, _scope, currentUserId, request.AssignedTestCodes, "Water sampling point");
        }

        var point = new WaterSamplingPoint
        {
            Code = request.Code,
            Location = request.Location,
            TestingFrequency = request.TestingFrequency,
            AssignedTestCodes = request.AssignedTestCodes ?? new List<string>(),
            WaterDepartmentId = request.WaterDepartmentId
        };
        ApplyFrequency(point, request.Frequency);
        _db.WaterSamplingPoints.Add(point);
        await _db.SaveChangesAsync();
        return WaterSamplingPointResponse.From(point);
    }

    public Task<WaterSamplingPointResponse> UpdateWaterSamplingPointAsync(int currentUserId, int id, UpdateWaterSamplingPointRequest request, CancellationToken ct = default) => UnitOfWork.RunAsync(_db, async () =>
    {
        var point = await _db.WaterSamplingPoints
            .Include(p => p.LabFrequencies).ThenInclude(f => f.Section)
            .FirstOrDefaultAsync(p => p.Id == id, ct)
            ?? throw new NotFoundException(
                MessageCodes.MonitoringSamplingPointNotFound,
                $"Sampling point {id} not found.",
                new Dictionary<string, string> { ["id"] = id.ToString(CultureInfo.InvariantCulture) });
        RecordVersion.EnsureCurrent(_db, point);

        var storedCodes = new HashSet<string>(point.AssignedTestCodes ?? new List<string>(), StringComparer.Ordinal);
        var newCodes = new HashSet<string>(request.AssignedTestCodes ?? new List<string>(), StringComparer.Ordinal);
        var changedCodes = newCodes.Except(storedCodes, StringComparer.Ordinal)
            .Concat(storedCodes.Except(newCodes, StringComparer.Ordinal))
            .ToList();

        if (changedCodes.Count > 0)
        {
            await TestCodeOwnership.EnsureCanEditAsync(_db, _scope, currentUserId, changedCodes, "Water sampling point", ct);
        }

        var locationGrant = request.IsActive is bool active && active != point.IsActive
            ? await _gate.EnsureAllowedForLocationAsync(QualityLinkTargetType.WaterSamplingPoint, id, storedCodes.Concat(newCodes), _scope, currentUserId, ct)
            : null;
        var allLimitsAffected = point.WaterDepartmentId != request.WaterDepartmentId;
        IReadOnlyList<ChangeControlGrant> grants = [];
        if (allLimitsAffected || changedCodes.Count > 0)
        {
            var configurations = await _db.SamplingConfigurations.AsNoTracking().Where(c => c.WaterSamplingPointId == id)
                .Where(c => allLimitsAffected || changedCodes.Contains(c.TestCode))
                .Select(c => new { c.Id, c.TestCode }).ToListAsync(ct);
            grants = await _gate.EnsureAllowedForLocationsAsync(
                configurations.Select(c => (c.Id, c.TestCode)).ToArray(),
                QualityLinkTargetType.WaterSamplingConfiguration, _scope, currentUserId, ct);
        }
        var grant = locationGrant ?? grants.FirstOrDefault();
        if (_db.CurrentUserId is null && currentUserId > 0)
            _db.CurrentUserId = currentUserId;
        using var auditReason = AuditReasonScope.Append(_db, grant is null ? null : $"Change control {grant.Number}");

        if (request.IsActive.HasValue) point.IsActive = request.IsActive.Value;
        point.Code = request.Code;
        point.Location = request.Location;
        point.TestingFrequency = request.TestingFrequency;
        point.AssignedTestCodes = request.AssignedTestCodes ?? new List<string>();
        point.WaterDepartmentId = request.WaterDepartmentId;
        ApplyFrequency(point, request.Frequency);
        await _db.SaveChangesAsync(ct);
        await _gate.RecordAppliedAsync(locationGrant, nameof(WaterSamplingPoint), id.ToString(CultureInfo.InvariantCulture), ct);
        foreach (var applied in grants)
            await _gate.RecordAppliedAsync(applied, nameof(WaterSamplingPoint), id.ToString(CultureInfo.InvariantCulture), ct);
        return WaterSamplingPointResponse.From(point);
    }, ct);

    // Blocked if any Sample, SampleLocation or SamplingConfiguration still references
    // this point - same "guard with a clear message" pattern as
    // ItemService.DeleteAsync.
    public Task<object> DeleteWaterSamplingPointAsync(int currentUserId, int id, CancellationToken ct = default) => UnitOfWork.RunAsync<object>(_db, async () =>
    {
        var point = await _db.WaterSamplingPoints.FirstOrDefaultAsync(p => p.Id == id, ct)
            ?? throw new NotFoundException(
                MessageCodes.MonitoringSamplingPointNotFound,
                $"Sampling point {id} not found.",
                new Dictionary<string, string> { ["id"] = id.ToString(CultureInfo.InvariantCulture) });

        if (point.AssignedTestCodes is { Count: > 0 })
        {
            var editable = await TestCodeOwnership.GetEditableCodesAsync(_db, _scope, currentUserId, ct);
            if (editable is not null)
            {
                var existingCodes = await _db.TestDefinitions
                    .AsNoTracking()
                    .Where(t => point.AssignedTestCodes.Contains(t.Code))
                    .Select(t => t.Code)
                    .ToListAsync(ct);

                if (existingCodes.Any(c => !editable.Contains(c)))
                {
                    throw new UnauthorizedAccessException(
                        $"Cannot delete '{point.Code}' - it still has tests from another laboratory assigned.");
                }
            }
        }

        var sampleCount = await _db.Samples.CountAsync(s => s.WaterSamplingPointId == id, ct);
        var configCount = await _db.SamplingConfigurations.CountAsync(c => c.WaterSamplingPointId == id, ct);
        var locationCount = await _db.SampleLocations.CountAsync(l => l.WaterSamplingPointId == id, ct);
        if (sampleCount > 0 || locationCount > 0 || configCount > 0)
            throw new BusinessRuleException(
                MessageCodes.MonitoringSamplingPointInUse,
                $"Cannot delete '{point.Code}' - it is referenced by {sampleCount} sample(s), {locationCount} sample location(s) and {configCount} sampling configuration(s).",
                new Dictionary<string, string>
                {
                    ["code"] = point.Code,
                    ["sampleCount"] = sampleCount.ToString(CultureInfo.InvariantCulture),
                    ["locationCount"] = locationCount.ToString(CultureInfo.InvariantCulture),
                    ["configCount"] = configCount.ToString(CultureInfo.InvariantCulture)
                });

        var grant = await _gate.EnsureAllowedForLocationAsync(QualityLinkTargetType.WaterSamplingPoint, id,
            point.AssignedTestCodes ?? [], _scope, currentUserId, ct);
        if (_db.CurrentUserId is null && currentUserId > 0)
            _db.CurrentUserId = currentUserId;
        using var auditReason = AuditReasonScope.Append(_db, grant is null ? null : $"Change control {grant.Number}");
        _db.WaterSamplingPoints.Remove(point);
        await _db.SaveChangesAsync(ct);
        await _gate.RecordAppliedAsync(grant, nameof(WaterSamplingPoint), id.ToString(CultureInfo.InvariantCulture), ct);
        return new { };
    }, ct);

    public async Task<object> GetWaterDepartmentsAsync()
    {
        // Shaped projection to avoid the WaterDepartment.SamplingPoints <->
        // WaterSamplingPoint.WaterDepartment navigation cycle, same pattern
        // as GetDepartments.
        var departments = await _db.WaterDepartments
            .Select(d => new
            {
                d.Id, d.Version, d.Name,
                SamplingPoints = d.SamplingPoints.Select(p => new
                {
                    p.Id, p.Version, p.Code, p.Location, p.TestingFrequency, p.WaterDepartmentId, p.AssignedTestCodes, p.IsActive, p.FrequencyType, p.FrequencyInterval, p.SamplingWeekday, p.FrequencyAnchorMonth, p.FrequencyWeekOfMonth
                })
            })
            .ToListAsync();
        return departments;
    }

    public async Task<WaterDepartmentResponse> CreateWaterDepartmentAsync(CreateWaterDepartmentRequest request)
    {
        var dept = new WaterDepartment { Name = request.Name };
        _db.WaterDepartments.Add(dept);
        await _db.SaveChangesAsync();
        return WaterDepartmentResponse.From(dept);
    }

    public Task<WaterDepartmentResponse> UpdateWaterDepartmentAsync(int id, UpdateWaterDepartmentRequest request, CancellationToken ct = default) => UnitOfWork.RunAsync(_db, async () =>
    {
        var dept = await _db.WaterDepartments.FirstOrDefaultAsync(d => d.Id == id, ct)
            ?? throw new NotFoundException(
                MessageCodes.MonitoringWaterDepartmentNotFound,
                $"Water department {id} not found.",
                new Dictionary<string, string> { ["departmentId"] = id.ToString(CultureInfo.InvariantCulture) });
        RecordVersion.EnsureCurrent(_db, dept);
        var allLimitsAffected = request.IsActive is bool active && active != dept.IsActive;
        IReadOnlyList<ChangeControlGrant> grants = [];
        if (allLimitsAffected)
        {
            var configurations = await _db.SamplingConfigurations.AsNoTracking().Where(c => c.WaterSamplingPoint != null && c.WaterSamplingPoint.WaterDepartmentId == id && c.WaterSamplingPoint.IsActive)
                .Select(c => new { c.Id, c.TestCode }).ToListAsync(ct);
            grants = await _gate.EnsureAllowedForLocationsAsync(
                configurations.Select(c => (c.Id, c.TestCode)).ToArray(),
                QualityLinkTargetType.WaterSamplingConfiguration, _scope, _db.CurrentUserId, ct);
        }
        var grant = grants.FirstOrDefault();
        using var auditReason = AuditReasonScope.Append(_db, grant is null ? null : $"Change control {grant.Number}");

        if (request.IsActive.HasValue) dept.IsActive = request.IsActive.Value;
        dept.Name = request.Name;
        await _db.SaveChangesAsync(ct);
        foreach (var applied in grants)
            await _gate.RecordAppliedAsync(applied, nameof(WaterDepartment), id.ToString(CultureInfo.InvariantCulture), ct);
        return WaterDepartmentResponse.From(dept);
    }, ct);

    public async Task<object> DeleteWaterDepartmentAsync(int id)
    {
        var dept = await _db.WaterDepartments.FirstOrDefaultAsync(d => d.Id == id)
            ?? throw new NotFoundException(
                MessageCodes.MonitoringWaterDepartmentNotFound,
                $"Water department {id} not found.",
                new Dictionary<string, string> { ["departmentId"] = id.ToString(CultureInfo.InvariantCulture) });

        var pointCount = await _db.WaterSamplingPoints.CountAsync(p => p.WaterDepartmentId == id);
        if (pointCount > 0)
            throw new BusinessRuleException(
                MessageCodes.MonitoringWaterDepartmentInUse,
                $"Cannot delete '{dept.Name}' - it still has {pointCount} sample location(s). Delete those first.",
                new Dictionary<string, string>
                {
                    ["name"] = dept.Name,
                    ["pointCount"] = pointCount.ToString(CultureInfo.InvariantCulture)
                });

        _db.WaterDepartments.Remove(dept);
        await _db.SaveChangesAsync();
        return new { };
    }

    public async Task<List<SamplingConfigurationResponse>> GetWaterSamplingConfigurationsAsync(int pointId) =>
        (await _db.SamplingConfigurations.AsNoTracking().Where(c => c.WaterSamplingPointId == pointId).ToListAsync()).Select(SamplingConfigurationResponse.From).ToList();

    public Task<SamplingConfigurationResponse> CreateWaterSamplingConfigurationAsync(int currentUserId, CreateWaterSamplingConfigRequest request, CancellationToken ct = default) => UnitOfWork.RunAsync(_db, async () =>
    {
        LocationChemistryLimitRules.Validate(request.LimitType, request.LowerLimit, request.UpperLimit, request.ExpectedResultText);

        var grant = await _gate.EnsureAllowedForTestsAsync([request.TestCode],
            QualityLinkTargetType.WaterSamplingConfiguration, null, PlannedChangeControlTarget.Code(request.WaterSamplingPointId, request.TestCode), ct,
            ensureOwnership: token => TestCodeOwnership.EnsureCanEditAsync(_db, _scope, currentUserId, request.TestCode, "Water sampling configuration", token));
        if (_db.CurrentUserId is null && currentUserId > 0)
            _db.CurrentUserId = currentUserId;
        using var auditReason = AuditReasonScope.Append(_db, grant is null ? null : $"Change control {grant.Number}");

        var entity = new SamplingConfiguration
        {
            WaterSamplingPointId = request.WaterSamplingPointId,
            TestCode = request.TestCode,
            AlertLimit = request.AlertLimit ?? string.Empty,
            ActionLimit = request.ActionLimit ?? string.Empty,
            SpecLimit = request.SpecLimit ?? string.Empty,
            Unit = request.Unit ?? string.Empty,
            LimitType = request.LimitType,
            LowerLimit = request.LowerLimit,
            UpperLimit = request.UpperLimit,
            LowerInclusive = request.LowerInclusive,
            UpperInclusive = request.UpperInclusive,
            ExpectedResultText = request.ExpectedResultText
        };
        _db.SamplingConfigurations.Add(entity);
        await _db.SaveChangesAsync(ct);
        await _gate.RecordAppliedAsync(grant, nameof(SamplingConfiguration), entity.Id.ToString(CultureInfo.InvariantCulture), ct, createdTargetId: entity.Id);
        return SamplingConfigurationResponse.From(entity);
    }, ct);

    public Task<SamplingConfigurationResponse> UpdateWaterSamplingConfigurationAsync(int currentUserId, int id, UpdateWaterSamplingConfigRequest request, CancellationToken ct = default) => UnitOfWork.RunAsync(_db, async () =>
    {
        var entity = await _db.SamplingConfigurations.FirstOrDefaultAsync(c => c.Id == id, ct)
            ?? throw new NotFoundException(
                MessageCodes.MonitoringWaterSamplingConfigNotFound,
                $"Water sampling configuration {id} not found.",
                new Dictionary<string, string> { ["id"] = id.ToString(CultureInfo.InvariantCulture) });
        RecordVersion.EnsureCurrent(_db, entity);

        LocationChemistryLimitRules.Validate(request.LimitType, request.LowerLimit, request.UpperLimit, request.ExpectedResultText);

        var grant = await _gate.EnsureAllowedForTestsAsync([entity.TestCode, request.TestCode],
            QualityLinkTargetType.WaterSamplingConfiguration, id, null, ct,
            ensureOwnership: token => TestCodeOwnership.EnsureCanEditAsync(_db, _scope, currentUserId, new[] { entity.TestCode, request.TestCode }, "Water sampling configuration", token));
        if (_db.CurrentUserId is null && currentUserId > 0)
            _db.CurrentUserId = currentUserId;
        using var auditReason = AuditReasonScope.Append(_db, grant is null ? null : $"Change control {grant.Number}");

        entity.TestCode = request.TestCode;
        entity.AlertLimit = request.AlertLimit ?? string.Empty;
        entity.ActionLimit = request.ActionLimit ?? string.Empty;
        entity.SpecLimit = request.SpecLimit ?? string.Empty;
        entity.Unit = request.Unit ?? string.Empty;
        entity.LimitType = request.LimitType;
        entity.LowerLimit = request.LowerLimit;
        entity.UpperLimit = request.UpperLimit;
        entity.LowerInclusive = request.LowerInclusive;
        entity.UpperInclusive = request.UpperInclusive;
        entity.ExpectedResultText = request.ExpectedResultText;
        await _db.SaveChangesAsync(ct);
        await _gate.RecordAppliedAsync(grant, nameof(SamplingConfiguration), entity.Id.ToString(CultureInfo.InvariantCulture), ct);
        return SamplingConfigurationResponse.From(entity);
    }, ct);

    public Task<object> DeleteWaterSamplingConfigurationAsync(int currentUserId, int id, CancellationToken ct = default) => UnitOfWork.RunAsync<object>(_db, async () =>
    {
        var entity = await _db.SamplingConfigurations.FirstOrDefaultAsync(c => c.Id == id, ct)
            ?? throw new NotFoundException(
                MessageCodes.MonitoringWaterSamplingConfigNotFound,
                $"Water sampling configuration {id} not found.",
                new Dictionary<string, string> { ["id"] = id.ToString(CultureInfo.InvariantCulture) });


        var grant = await _gate.EnsureAllowedForTestsAsync([entity.TestCode],
            QualityLinkTargetType.WaterSamplingConfiguration, id, null, ct,
            ensureOwnership: token => TestCodeOwnership.EnsureCanEditAsync(_db, _scope, currentUserId, entity.TestCode, "Water sampling configuration", token));
        if (_db.CurrentUserId is null && currentUserId > 0)
            _db.CurrentUserId = currentUserId;
        using var auditReason = AuditReasonScope.Append(_db, grant is null ? null : $"Change control {grant.Number}");

        _db.SamplingConfigurations.Remove(entity);
        await _db.SaveChangesAsync(ct);
        await _gate.RecordAppliedAsync(grant, nameof(SamplingConfiguration), entity.Id.ToString(CultureInfo.InvariantCulture), ct);
        return new { };
    }, ct);
}
