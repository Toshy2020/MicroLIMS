using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Services.Quality;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Retention;

internal static class DisposalLinkCheck
{
    internal static async Task EnsureUnblockedAsync(IMicroLimsDbContext db, int sampleId, CancellationToken ct)
    {
        var investigation = await db.OosInvestigations.AsNoTracking()
            .Where(i => i.Kind == OosInvestigationKind.Oos && i.Status != OosInvestigationStatus.Concluded
                && (i.SampleId == sampleId || (from link in db.OosRetestPlanSamples
                    join plan in db.OosRetestPlans on link.PlanId equals plan.Id
                    where link.SampleId == sampleId && plan.InvestigationId == i.Id && plan.SignedAtUtc != null
                    select link.SampleId).Any()))
            .OrderBy(i => i.Id).Select(i => i.Number).FirstOrDefaultAsync(ct);
        if (investigation is not null)
            throw Blocked(investigation);

        var openQuality = db.QualityRecords.AsNoTracking().Where(QualityConfigService.IsOpenExpression);
        var linked = await openQuality
            .Where(r => (r.Type == QualityRecordType.Deviation || r.Type == QualityRecordType.Complaint)
                && r.Links.Any(l => l.TargetType == QualityLinkTargetType.Sample && l.TargetId == sampleId))
            .OrderBy(r => r.Id).Select(r => r.Number).FirstOrDefaultAsync(ct);
        if (linked is not null)
            throw Blocked(linked);

        var sample = await db.Samples.AsNoTracking().Where(s => s.Id == sampleId)
            .Select(s => new { s.ItemId, s.BatchNumber }).SingleAsync(ct);
        if (sample.ItemId is not int itemId || string.IsNullOrWhiteSpace(sample.BatchNumber))
            return;
        var batch = WithoutWhitespace(sample.BatchNumber);

        // Keep status and item filtering in SQL. Use ordinal comparison and .NET Unicode
        // whitespace semantics for the two free-text lot identifiers.
        var complaints = openQuality.Where(r => r.Type == QualityRecordType.Complaint
                && r.ComplaintDetail != null && r.ComplaintDetail.ItemId == itemId && r.ComplaintDetail.LotText != null)
            .OrderBy(r => r.Id)
            .Select(r => new { r.Number, Lot = r.ComplaintDetail == null ? null : r.ComplaintDetail.LotText });
        await foreach (var complaint in complaints.AsAsyncEnumerable().WithCancellation(ct))
        {
            if (complaint.Lot is string lot && string.Equals(WithoutWhitespace(lot), batch, StringComparison.OrdinalIgnoreCase))
                throw Blocked(complaint.Number);
        }
    }

    private static string WithoutWhitespace(string value) => new(value.Where(c => !char.IsWhiteSpace(c)).ToArray());

    private static BusinessRuleException Blocked(string number) =>
        new(MessageCodes.RetentionDisposalLinked, $"Open record {number} blocks disposal.",
            new Dictionary<string, string> { ["record"] = number });
}
