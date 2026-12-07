using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.EmAnalytics;

public sealed record EmFloraLink(int IsolateId, int SampleId);
public sealed record EmFloraGroup(string Level, string Name, int Count, IReadOnlyList<EmFloraLink> Links);
public sealed record EmFloraReport(string Note, IReadOnlyList<EmFloraGroup> Groups);
internal sealed record EmFloraReading(int IsolateId, int SampleId, int LocationId, int? OrganismId, string? Organism,
    string? Genus, string? Gram);

public sealed class EmFloraService(IMicroLimsDbContext db, IUserSectionScopeService scope, EmStateService state)
{
    public async Task<EmFloraReport> GetFloraAsync(int? roomId, int? gradeId, DateOnly from, DateOnly to, int userId,
        CancellationToken ct = default, bool forExport = false)
    {
        var (start, end) = state.Bounds(from, to);
        var sections = await scope.GetReadableSectionIdsAsync(userId, ct);
        var configs = EmReadingQueries.VisibleConfigurations(db, sections).Select(c => c.Configuration);
        if (sections != null &&
            (roomId != null && !await configs.AnyAsync(c => c.RoomId == roomId, ct) ||
             gradeId != null && !await configs.AnyAsync(c => c.Room != null && c.Room.GradeId == gradeId, ct)))
            throw EmAreaService.AccessDenied();

        var locations = EmReadingQueries.Recorded(db).Where(l =>
            (sections == null || sections.Contains(l.TestOrder!.SectionId)) &&
            (roomId == null || l.RoomTestConfiguration!.RoomId == roomId) &&
            (gradeId == null || l.RoomTestConfiguration!.Room!.GradeId == gradeId) &&
            (l.Sample!.SampledAt ?? l.Sample.ReceivedAt) >= start && (l.Sample.SampledAt ?? l.Sample.ReceivedAt) < end);
        var identities = Identities(db, locations);
        var records = await (forExport ? identities.Take(CsvExport.MaxRows + 1) : identities).ToListAsync(ct);
        if (forExport) EmTrendService.EnsureExportSize(records.Count);
        var groups = records.GroupBy(r => r.OrganismId != null ? ("Organism", r.Organism ?? string.Empty) :
                r.Genus != null ? ("Genus", r.Genus) : ("Gram", r.Gram ?? "Unspecified"))
            .OrderBy(g => g.Key.Item1).ThenBy(g => g.Key.Item2)
            .Select(g => new EmFloraGroup(g.Key.Item1, g.Key.Item2, g.Count(),
                g.OrderBy(r => r.IsolateId).Select(r => new EmFloraLink(r.IsolateId, r.SampleId)).ToArray())).ToArray();
        return new("Only identified plates appear.", groups);
    }

    internal static IQueryable<EmFloraReading> Identities(IMicroLimsDbContext db, IQueryable<Domain.Entities.SampleLocation> locations) =>
        from location in locations
        join isolate in db.Set<Isolate>().AsNoTracking() on (int?)location.Id equals isolate.SampleLocationId
        join attempt in db.Set<IdentificationAttempt>().AsNoTracking() on isolate.FinalAttemptId equals (int?)attempt.Id
        join organism in db.Organisms.AsNoTracking() on attempt.OrganismId equals (int?)organism.Id into organisms
        from organism in organisms.DefaultIfEmpty()
        where isolate.VoidedAtUtc == null && isolate.TestOrderId == location.TestOrderId
        let hasSpecies = organism != null && (attempt.AnalystChoice == null || attempt.AnalystChoice == IdentificationChoice.Accept)
        select new EmFloraReading(isolate.Id, location.SampleId, location.Id,
            hasSpecies ? (int?)organism!.Id : null, hasSpecies ? organism!.ScientificName : null,
            attempt.AnalystChoice == IdentificationChoice.GenusOnly ? attempt.ChosenGenus :
                hasSpecies ? organism!.Genus : attempt.AnalystChoice == null || attempt.AnalystChoice == IdentificationChoice.Accept ? attempt.GenusOnly : null,
            attempt.SimpleTests.Where(t => t.TestType == PhenotypicTestType.Gram).OrderBy(t => t.Id).Select(t => t.Result).FirstOrDefault());
}
