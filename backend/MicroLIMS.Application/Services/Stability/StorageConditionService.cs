using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Domain.Entities.Stability;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Stability;

public sealed record SaveStorageConditionRequest(
    string Code, string Name, decimal TemperatureC, decimal TemperatureToleranceC,
    decimal? RelativeHumidityPct, decimal? RelativeHumidityTolerancePct);

public sealed record StorageConditionResponse(
    int Id, string Code, string Name, decimal TemperatureC, decimal TemperatureToleranceC,
    decimal? RelativeHumidityPct, decimal? RelativeHumidityTolerancePct, bool IsActive, uint Version);

public sealed class StorageConditionService(IMicroLimsDbContext db, PermissionService permissions)
{
    public async Task<List<StorageConditionResponse>> ListAsync(int userId, CancellationToken cancellationToken = default)
    {
        await EnsurePermissionAsync(userId, PermissionConstants.StabilityView, cancellationToken);
        return await db.StorageConditions.AsNoTracking().OrderBy(c => c.Code)
            .Select(c => new StorageConditionResponse(c.Id, c.Code, c.Name, c.TemperatureC, c.TemperatureToleranceC,
                c.RelativeHumidityPct, c.RelativeHumidityTolerancePct, c.IsActive, c.Version))
            .ToListAsync(cancellationToken);
    }

    public Task<StorageConditionResponse> CreateAsync(int userId, SaveStorageConditionRequest request, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(db, async () =>
        {
            await EnsurePermissionAsync(userId, PermissionConstants.StabilityApprove, cancellationToken);
            var condition = new StorageCondition();
            Apply(condition, request);
            db.StorageConditions.Add(condition);
            await SaveAsync(userId, cancellationToken);
            return ToResponse(condition);
        }, cancellationToken);

    public Task<StorageConditionResponse> UpdateAsync(int userId, int id, SaveStorageConditionRequest request, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(db, async () =>
        {
            var condition = await LoadForWriteAsync(userId, id, cancellationToken);
            await EnsureUnusedAsync(id, cancellationToken);

            Apply(condition, request);
            await SaveAsync(userId, cancellationToken);
            return ToResponse(condition);
        }, cancellationToken);

    public Task<StorageConditionResponse> SetActiveAsync(int userId, int id, bool isActive, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(db, async () =>
        {
            var condition = await LoadForWriteAsync(userId, id, cancellationToken);
            if (isActive && !condition.IsActive)
                await EnsureUnusedAsync(id, cancellationToken);

            condition.IsActive = isActive;
            await SaveAsync(userId, cancellationToken);
            return ToResponse(condition);
        }, cancellationToken);

    private async Task EnsureUnusedAsync(int id, CancellationToken ct)
    {
        var used = await (from studyCondition in db.StabilityStudyConditions.AsNoTracking()
                          join protocol in db.StabilityProtocols.AsNoTracking() on studyCondition.ProtocolId equals protocol.Id
                          where studyCondition.StorageConditionId == id && protocol.Status >= StabilityProtocolStatus.Approved
                          select studyCondition.Id).AnyAsync(ct);
        if (used)
            throw new BusinessRuleException(MessageCodes.StabilityConditionInUse,
                "This condition is used by a study; deactivate it instead.");
    }

    private static StorageConditionResponse ToResponse(StorageCondition condition) =>
        new(condition.Id, condition.Code, condition.Name, condition.TemperatureC, condition.TemperatureToleranceC,
            condition.RelativeHumidityPct, condition.RelativeHumidityTolerancePct, condition.IsActive, condition.Version);

    private async Task EnsurePermissionAsync(int userId, string permission, CancellationToken ct)
    {
        if (!await permissions.UserHasPermissionAsync(userId, permission, ct))
            throw new CodedAccessDeniedException(MessageCodes.StabilityAccessDenied, "You do not have access to this stability operation.");
    }

    private async Task<StorageCondition> LoadForWriteAsync(int userId, int id, CancellationToken ct)
    {
        await EnsurePermissionAsync(userId, PermissionConstants.StabilityApprove, ct);
        var condition = await db.StorageConditions.AsTracking().SingleOrDefaultAsync(c => c.Id == id, ct)
            ?? throw new NotFoundException(MessageCodes.StabilityConditionNotFound, "The storage condition could not be found.");
        RecordVersion.EnsureCurrent(db, condition);
        return condition;
    }

    private static void Apply(StorageCondition condition, SaveStorageConditionRequest request)
    {
        var code = request.Code?.Trim();
        var name = request.Name?.Trim();
        if (string.IsNullOrEmpty(code) || code.Length > 32 || string.IsNullOrEmpty(name) || name.Length > 200 ||
            request.TemperatureToleranceC < 0 || request.RelativeHumidityPct is < 0 or > 100 ||
            request.RelativeHumidityTolerancePct is < 0 or > 100 ||
            request.RelativeHumidityPct.HasValue != request.RelativeHumidityTolerancePct.HasValue)
            throw new BusinessRuleException(MessageCodes.StabilityConditionInvalid, "Provide a valid storage condition code, name, and tolerances.");

        condition.Code = code;
        condition.Name = name;
        condition.TemperatureC = request.TemperatureC;
        condition.TemperatureToleranceC = request.TemperatureToleranceC;
        condition.RelativeHumidityPct = request.RelativeHumidityPct;
        condition.RelativeHumidityTolerancePct = request.RelativeHumidityTolerancePct;
    }

    private async Task SaveAsync(int userId, CancellationToken ct)
    {
        db.CurrentUserId ??= userId;
        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException ex) when (ex.InnerException is DbException { SqlState: "23505" })
        {
            throw new BusinessRuleException(MessageCodes.StabilityConditionDuplicateCode, "A storage condition with this code already exists.");
        }
    }
}
