using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services.Identification;

public sealed class IdentificationRecording(
    IMicroLimsDbContext db,
    PermissionService permissions,
    IUserSectionScopeService scope)
{
    internal async Task RequirePermissionAsync(int userId, CancellationToken ct)
    {
        if (!await permissions.UserHasPermissionAsync(userId, PermissionConstants.TestWorkflowExecute, ct))
            throw new CodedAccessDeniedException(MessageCodes.IdentificationAccessDenied,
                "You do not have permission to record identification.");
    }

    internal async Task<Isolate> LoadForWriteAsync(int id, int userId, bool tracked, CancellationToken ct, bool requireExecute = true)
    {
        if (requireExecute)
            await RequirePermissionAsync(userId, ct);
        var isolates = db.Set<Isolate>();
        var source = await isolates.AsNoTracking().Where(i => i.Id == id)
            .Select(i => new { i.TestOrderId, i.WorkflowStepResultId }).SingleOrDefaultAsync(ct)
            ?? throw new NotFoundException(MessageCodes.IdentificationIsolateNotFound, "The isolate was not found.");
        await EnsureOrderAccessAsync(scope, userId, source.TestOrderId, SectionAccess.Write, ct);
        // The order first, then the plate (the order biochemical entry and session reset use); the other way round
        // waits on them in a circle.
        await LockIsolateRowsAsync(db, source.TestOrderId, source.WorkflowStepResultId, id, ct);
        return await (tracked ? isolates.AsQueryable() : isolates.AsNoTracking()).SingleAsync(i => i.Id == id, ct);
    }

    // The locks of a write to an isolate, in their one order: the test order, its source plate, then the isolate.
    // Serializes a void with a sub-culture or attempt: re-read after this so the open-state check sees it.
    internal static async Task LockIsolateRowsAsync(IMicroLimsDbContext db, int testOrderId, int? plateId, int isolateId,
        CancellationToken ct)
    {
        await TestOrderLocks.LockOrdersAsync(db, [testOrderId], ct);
        if (plateId is int plate)
            await LockSourcePlateAsync(db, plate, ct);
        if (db.Database.IsRelational())
            await db.Database.ExecuteSqlAsync($"""SELECT "Id" FROM "Isolates" WHERE "Id" = {isolateId} FOR UPDATE""", ct);
    }

    internal sealed record IsolateSource(int TestOrderId, int? WorkflowStepResultId);

    internal async Task<IsolateSource> ReadSourceAsync(int id, int userId, CancellationToken ct)
    {
        var source = await db.Set<Isolate>().AsNoTracking().Where(i => i.Id == id)
            .Select(i => new IsolateSource(i.TestOrderId, i.WorkflowStepResultId)).SingleOrDefaultAsync(ct)
            ?? throw new NotFoundException(MessageCodes.IdentificationIsolateNotFound, "The isolate was not found.");
        await EnsureOrderAccessAsync(scope, userId, source.TestOrderId, SectionAccess.Read, ct);
        return source;
    }

    // The source row exists even before its first isolate is picked.
    internal static async Task LockSourcePlateAsync(IMicroLimsDbContext db, int plateId, CancellationToken ct)
    {
        if (db.Database.IsRelational())
            await db.Database.ExecuteSqlAsync($"""SELECT "Id" FROM "WorkflowStepResults" WHERE "Id" = {plateId} FOR NO KEY UPDATE""", ct);
    }

    internal static async Task EnsureOrderAccessAsync(IUserSectionScopeService scope, int userId, int orderId,
        SectionAccess access, CancellationToken ct)
    {
        try
        {
            await scope.EnsureTestOrderAccessAsync(userId, orderId, ct, access);
        }
        catch (UnauthorizedAccessException)
        {
            throw new CodedAccessDeniedException(MessageCodes.IdentificationSectionAccessDenied,
                "This identification record belongs to a section you cannot access.");
        }
    }

    internal sealed record BiochemicalStep(int Id, int StepOrder, string StepName, StepType StepType,
        PhenotypicTestType? LegacyTest, IReadOnlyList<PhenotypicTestType> Tests);

    internal static async Task<IReadOnlyList<BiochemicalStep>> LoadBiochemicalStepsAsync(
        IMicroLimsDbContext db, int resultId, CancellationToken ct)
    {
        var source = await (
            from result in db.WorkflowStepResults.AsNoTracking()
            join order in db.TestOrders.AsNoTracking() on result.TestOrderId equals order.Id
            join definition in db.TestDefinitions.AsNoTracking() on order.TestCode equals definition.Code
            where result.Id == resultId
            select new
            {
                result.StepName,
                result.StepType,
                DefinitionId = definition.Id,
                StepNumber = result.Incubation == null ? (int?)null : result.Incubation.StepNumber,
                IncubationMatches = result.Incubation != null && result.Incubation.TestOrderId == result.TestOrderId
                    && result.Incubation.StepName == result.StepName
            }
        ).SingleOrDefaultAsync(ct);
        if (source is null || !source.IncubationMatches || source.StepNumber is null)
            return [];

        // The same "plate has been read" rule the current-step view applies.
        if (!await db.WorkflowStepResults.AsNoTracking().Where(r => r.Id == resultId)
                .Where(WorkflowPlating.HasReading).AnyAsync(ct))
            return [];

        var steps = await db.TestWorkflowSteps.AsNoTracking()
            .Where(step => step.TestDefinitionId == source.DefinitionId)
            .Select(step => new BiochemicalStep(step.Id, step.StepOrder, step.StepName, step.StepType,
                step.PhenotypicTestType, step.PhenotypicTests.Select(test => test.PhenotypicTestType).ToList()))
            .ToListAsync(ct);
        var atRecordedPosition = steps.Where(step => step.StepOrder == source.StepNumber).ToList();
        if (atRecordedPosition.Count != 1)
            return [];

        var plating = atRecordedPosition[0];
        if (plating.StepType != source.StepType || plating.StepName != source.StepName)
            return [];

        return steps.Where(step => step.StepType == StepType.BiochemicalTest
            && WorkflowPlating.FindPrecedingStep(steps, step.StepOrder, s => s.StepOrder, s => s.StepType)?.Id == plating.Id).ToList();
    }

    internal static void EnsureOpen(Isolate isolate)
    {
        if (isolate.VoidedAtUtc.HasValue)
            throw new BusinessRuleException(MessageCodes.IdentificationIsolateVoided, "This isolate has already been voided.");
    }

    internal static void RequireDetails(bool valid)
    {
        if (!valid)
            throw new BusinessRuleException(MessageCodes.IdentificationDetailsRequired, "Complete the required identification fields.");
    }
}
