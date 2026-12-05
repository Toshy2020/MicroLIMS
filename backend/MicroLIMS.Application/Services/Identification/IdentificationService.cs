using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Competency;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services.Identification;

public sealed class IdentificationService(IMicroLimsDbContext db, ILabClock clock, IdentificationRecording recording,
    ICompetencyGuard _competency, ISopRevisionCapture _sopCapture)
{
    public Task<AttemptDto> RecordKitAsync(int isolateId, KitIdentificationRequest request,
        int userId, CancellationToken ct = default) =>
        RecordAsync(isolateId, userId, _ =>
        {
            IdentificationRecording.RequireDetails(!string.IsNullOrWhiteSpace(request.KitName)
                && !string.IsNullOrWhiteSpace(request.KitLot) && !string.IsNullOrWhiteSpace(request.ProfileNumber)
                && !string.IsNullOrWhiteSpace(request.ReportedName));
            ValidatePercentage(request.PercentId);
            return Task.FromResult(new IdentificationAttempt
            {
                Method = IdentificationMethod.ManualKit,
                ReportedName = request.ReportedName,
                Confidence = request.PercentId,
                Kit = new KitIdentification
                {
                    KitName = request.KitName, KitLot = request.KitLot, ProfileNumber = request.ProfileNumber,
                    PercentId = request.PercentId, KitComment = request.KitComment
                }
            });
        }, ct);

    public Task<AttemptDto> RecordVitekManualAsync(int isolateId, VitekManualRequest request,
        int userId, CancellationToken ct = default) =>
        RecordAsync(isolateId, userId, _ =>
        {
            if (string.IsNullOrWhiteSpace(request.Reason))
                throw new BusinessRuleException(MessageCodes.IdentificationEntryReasonRequired,
                    "Enter a reason for typing the VITEK 2 result.");
            IdentificationRecording.RequireDetails(!string.IsNullOrWhiteSpace(request.CardType)
                && !string.IsNullOrWhiteSpace(request.ReportedName));
            ValidatePercentage(request.Probability);
            return Task.FromResult(new IdentificationAttempt
            {
                Method = IdentificationMethod.Vitek2,
                ReportedName = request.ReportedName,
                Confidence = request.Probability,
                ConfidenceText = request.ConfidenceText,
                EntryReason = request.Reason.Trim(),
                Vitek = new VitekIdentification
                {
                    CardType = request.CardType, Bionumber = request.Bionumber, Probability = request.Probability
                }
            });
        }, ct);

    public Task<AttemptDto> RecordSimpleTestsAsync(int isolateId, SimpleIdentificationRequest request,
        int userId, CancellationToken ct = default) =>
        RecordAsync(isolateId, userId, async isolate =>
        {
            if (request.Tests is not { Count: > 0 } tests)
                throw new BusinessRuleException(MessageCodes.IdentificationDetailsRequired, "Complete the required identification fields.");

            var results = new List<SimpleTestResult>(tests.Count);
            foreach (var test in tests)
            {
                if (test?.TestType is not { } type || string.IsNullOrWhiteSpace(test.Result))
                    throw new BusinessRuleException(MessageCodes.IdentificationDetailsRequired, "Complete the required identification fields.");
                results.Add(new SimpleTestResult { TestType = type, Result = test.Result, Morphology = test.Morphology });
            }

            var requested = results.Select(t => t.TestType).ToHashSet();
            if (requested.Count != results.Count)
                throw new BusinessRuleException(MessageCodes.IdentificationDuplicateSimpleTest,
                    "Record each simple test once per attempt.");

            var allowed = await AllowedSimpleTestsAsync(isolate.WorkflowStepResultId, ct);
            if (!requested.IsSubsetOf(allowed))
                throw new BusinessRuleException(MessageCodes.IdentificationSimpleTestNotAllowed,
                    "One or more simple tests are not allowed for this isolate.");

            return new IdentificationAttempt
            {
                Method = IdentificationMethod.SimpleTests,
                ReportedName = request.ReportedName,
                SimpleTests = results
            };
        }, ct);

    public async Task<IReadOnlyList<PhenotypicTestType>> GetAllowedSimpleTestsAsync(int isolateId, int userId,
        CancellationToken ct = default)
    {
        var source = await recording.ReadSourceAsync(isolateId, userId, ct);
        return await AllowedSimpleTestsAsync(source.WorkflowStepResultId, ct);
    }

    private async Task<IReadOnlyList<PhenotypicTestType>> AllowedSimpleTestsAsync(int? sourcePlateId, CancellationToken ct)
    {
        if (sourcePlateId is not int id)
            return [PhenotypicTestType.Gram, PhenotypicTestType.Catalase, PhenotypicTestType.Oxidase, PhenotypicTestType.Coagulase];

        var steps = await IdentificationRecording.LoadBiochemicalStepsAsync(db, id, ct);
        return steps.SelectMany(ConfiguredTests)
            .Where(t => t is not (PhenotypicTestType.Antibiogram or PhenotypicTestType.IdentificationKit))
            .Distinct().ToList();
    }

    private static IEnumerable<PhenotypicTestType> ConfiguredTests(IdentificationRecording.BiochemicalStep step)
    {
        if (step.Tests.Count > 0)
            return step.Tests;
        return step.LegacyTest is { } legacy ? [legacy] : [];
    }

    private static void ValidatePercentage(decimal? percentage)
    {
        if (percentage is < 0m or > 100m)
            throw new BusinessRuleException(MessageCodes.IdentificationPercentageOutOfRange,
                "Enter a percentage from 0 to 100.");
    }

    private Task<AttemptDto> RecordAsync(int isolateId, int userId,
        Func<Isolate, Task<IdentificationAttempt>> build, CancellationToken ct) =>
        UnitOfWork.RunAsync(db, async () =>
        {
            var isolate = await recording.LoadForWriteAsync(isolateId, userId, tracked: false, ct);
            IdentificationRecording.EnsureOpen(isolate);
            var attempt = await build(isolate);
            var competency = await _competency.EnsureAllowedAsync(userId, isolate.TestOrderId, ct);
            using var competencyAudit = AuditReasonScope.Append(db, competency.RecordingAuditReason);
            var order = await db.TestOrders.SingleAsync(o => o.Id == isolate.TestOrderId, ct);
            await _sopCapture.CaptureIfNeededAsync(order, ct);
            using var audit = AuditReasonScope.Append(db, attempt.EntryReason);
            attempt.IsolateId = isolateId;
            var needsEvaluation = attempt.Method != IdentificationMethod.SimpleTests;
            var mapping = needsEvaluation ? await IdentificationMasterData.CaptureEvaluationAsync(db, attempt, ct) : null;
            attempt.RecordedByUserId = userId;
            attempt.RecordedAtUtc = clock.UtcNow.UtcDateTime;
            db.Set<IdentificationAttempt>().Add(attempt);
            await db.SaveChangesAsync(ct);
            if (needsEvaluation)
            {
                IdentificationMasterData.Evaluate(attempt, mapping);
                await db.SaveChangesAsync(ct);
            }
            return AttemptDto.From(attempt);
        }, ct);
}
