using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Oos;

public sealed partial class OosInvestigationService
{
    public Task<OosManualOpeningDto> OpenExcursionForReadingsAsync(int roomId, IReadOnlyList<int> sampleLocationIds,
        string sourceRef, int? userId, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(db, async () =>
        {
            if (string.IsNullOrWhiteSpace(sourceRef) || sourceRef.Length > 500 || sampleLocationIds.Count == 0)
                throw new BusinessRuleException(MessageCodes.EmExcursionSourceInvalid,
                    "Provide an excursion source and at least one reading.");

            var ids = sampleLocationIds.Distinct().ToArray();
            var readings = await db.SampleLocations.AsNoTracking()
                .Where(l => ids.Contains(l.Id) && l.LocationType == LocationType.Room &&
                    l.RoomTestConfiguration != null && l.RoomTestConfiguration.RoomId == roomId &&
                    l.Sample != null && l.Sample.Category == SampleCategory.EnvironmentalMonitoring && l.TestOrder != null)
                .Select(l => new
                {
                    l.Id, l.SampleId, l.TestOrderId, l.Status, l.EnteredAt,
                    l.ReportedResult,
                    l.Sample!.SampledAt,
                    l.TestOrder!.SectionId
                })
                .OrderByDescending(l => l.SampledAt.HasValue)
                .ThenByDescending(l => l.SampledAt).ThenByDescending(l => l.Id)
                .ToListAsync(ct);
            if (readings.Count != ids.Length || readings.Select(r => r.SectionId).Distinct().Count() != 1)
                throw new BusinessRuleException(MessageCodes.EmExcursionReadingInvalid,
                    "Every excursion reading must belong to the requested room and laboratory.");

            var trigger = readings[0];
            if (userId is int actor)
            {
                await EnsureInvestigationPermissionAsync(actor, PermissionConstants.OosContribute, PermissionConstants.OosManage, ct);
                await EnsureScopeAsync(actor, trigger.SectionId, SectionAccess.Write, ct);
            }

            if (readings.Any(r => r.EnteredAt is null))
                throw new BusinessRuleException(MessageCodes.EmExcursionReadingUnrecorded,
                    "Record every reading before linking it to an excursion review.");

            await numbers.AcquireOosNumberLockAsync(ct);
            var excursion = await LockOpenAsync(db.OosInvestigations.Where(i => i.RoomId == roomId &&
                i.SourceRef == sourceRef && i.Status != OosInvestigationStatus.Concluded), ct);
            if (excursion is not null && excursion.SectionId != trigger.SectionId)
                throw new BusinessRuleException(MessageCodes.EmExcursionReadingInvalid,
                    "The readings are outside the laboratory of the open excursion.");

            var existing = excursion is null ? [] : await db.OosInvestigationResults.AsNoTracking()
                .Where(r => r.InvestigationId == excursion.Id && r.SampleLocationId != null && ids.Contains(r.SampleLocationId.Value))
                .Select(r => r.SampleLocationId).ToListAsync(ct);
            var additions = readings.Where(r => !existing.Contains(r.Id)).ToArray();
            if (excursion is not null && additions.Length == 0)
                return new OosManualOpeningDto(excursion.Id, excursion.Number, excursion.Version);

            var previousActor = db.CurrentUserId;
            var previousProcess = db.CurrentSystemProcessName;
            var previousAgent = db.CurrentAgentCode;
            var previousReason = db.CurrentReason;
            try
            {
                db.CurrentUserId = userId;
                db.CurrentAgentCode = null;
                db.CurrentSystemProcessName = userId is null ? nameof(OpenExcursionForReadingsAsync) : null;
                db.CurrentReason = sourceRef;
                var now = time.GetUtcNow().UtcDateTime;

                if (excursion is null)
                {
                    var sample = await db.Samples.SingleAsync(s => s.Id == trigger.SampleId, ct);
                    excursion = await CreateAsync(sample, trigger.SectionId, OosInvestigationKind.Excursion, userId, now, ct);
                    excursion.RoomId = roomId;
                    excursion.SourceRef = sourceRef;
                }
                else
                {
                    // Update the locked row so xmin binds signatures to the expanded reading set.
                    db.Entry(excursion).Property(nameof(OosInvestigation.SourceRef)).IsModified = true;
                }

                foreach (var reading in additions)
                {
                    var summary = reading.ReportedResult ?? reading.Status?.ToString() ?? sourceRef;
                    excursion.Results.Add(new OosInvestigationResult
                    {
                        SampleLocationId = reading.Id,
                        TestOrderId = reading.TestOrderId,
                        ReadingStatusAtOpening = reading.Status,
                        OutcomeAtOpening = reading.Status switch
                        {
                            ResultStatus.AlertLimitExceeded => OosOutcomeClass.AlertLimitExceeded,
                            ResultStatus.ActionLimitExceeded => OosOutcomeClass.ActionLimitExceeded,
                            ResultStatus.OutOfSpecification or ResultStatus.Detected => OosOutcomeClass.Fails,
                            ResultStatus.WithinLimits or ResultStatus.Absent or ResultStatus.NotDetected => OosOutcomeClass.Conforms,
                            _ => OosOutcomeClass.Unresolved
                        },
                        ResultSummaryAtOpening = summary.Length <= 500 ? summary : summary[..500],
                        AddedAtUtc = now
                    });
                }

                await db.SaveChangesAsync(ct);
                return new OosManualOpeningDto(excursion.Id, excursion.Number, excursion.Version);
            }
            finally
            {
                db.CurrentUserId = previousActor;
                db.CurrentSystemProcessName = previousProcess;
                db.CurrentAgentCode = previousAgent;
                db.CurrentReason = previousReason;
            }
        }, ct);
}
