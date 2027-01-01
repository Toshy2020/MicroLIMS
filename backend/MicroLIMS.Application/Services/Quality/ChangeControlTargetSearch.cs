using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.Quality;

internal sealed class ChangeControlTargetSearch
{
    public int Id { get; init; }
    public int? SectionId { get; init; }
    public string Code { get; init; } = string.Empty;
    public string Label { get; init; } = string.Empty;

    internal static string Route(QualityLinkTargetType type) => "/laboratory-configuration/" + (type switch
    {
        QualityLinkTargetType.WaterSamplingConfiguration or QualityLinkTargetType.WaterSamplingPoint => "water",
        QualityLinkTargetType.RoomTestConfiguration or QualityLinkTargetType.Room => "environmental-monitoring",
        QualityLinkTargetType.MachinePartConfiguration => "after-cleaning",
        QualityLinkTargetType.HplcMethod => "hplc-methods",
        QualityLinkTargetType.Equipment => "equipment",
        _ => throw new ArgumentOutOfRangeException(nameof(type))
    });

    internal static IQueryable<ChangeControlTargetSearch> Readable(
        IMicroLimsDbContext db, QualityLinkTargetType type, IReadOnlyList<int>? scope)
    {
        var query = Query(db, type);
        if (scope is null)
            return query;
        if (LocationChangeControlScope.IsLocation(type))
        {
            var sections = LocationChangeControlScope.Sections(db, type);
            return query.Where(location => !sections.Any(s => s.LocationId == location.Id && !scope.Contains(s.SectionId)));
        }
        return query.Where(x => x.SectionId.HasValue && scope.Contains(x.SectionId.Value));
    }

    internal static IQueryable<ChangeControlTargetSearch> Query(IMicroLimsDbContext db, QualityLinkTargetType type) => type switch
    {
        QualityLinkTargetType.WaterSamplingPoint => db.WaterSamplingPoints.AsNoTracking().Select(p => new ChangeControlTargetSearch
        {
            Id = p.Id, Code = p.Code, Label = p.Location
        }),
        QualityLinkTargetType.Room => db.Rooms.AsNoTracking().Select(r => new ChangeControlTargetSearch
        {
            Id = r.Id, Code = r.Name, Label = r.Department == null ? "" : r.Department.Name
        }),
        QualityLinkTargetType.WaterSamplingConfiguration => db.SamplingConfigurations.AsNoTracking().Select(c => new ChangeControlTargetSearch
        {
            Id = c.Id, Code = c.TestCode, Label = c.WaterSamplingPoint == null ? "" : c.WaterSamplingPoint.Code,
            SectionId = db.TestDefinitions.Where(t => t.Code == c.TestCode).Select(t => (int?)t.SectionId).FirstOrDefault()
        }),
        QualityLinkTargetType.RoomTestConfiguration => db.RoomTestConfigurations.AsNoTracking().Select(c => new ChangeControlTargetSearch
        {
            Id = c.Id, Code = c.TestCode, Label = (c.Room == null ? "" : c.Room.Name) + " / " + c.TestType,
            SectionId = db.TestDefinitions.Where(t => t.Code == c.TestCode).Select(t => (int?)t.SectionId).FirstOrDefault()
        }),
        QualityLinkTargetType.MachinePartConfiguration => db.MachinePartConfigurations.AsNoTracking().Select(c => new ChangeControlTargetSearch
        {
            Id = c.Id, Code = c.TestCode, Label = (c.MachinePart == null ? "" : c.MachinePart.Name) + " / " + c.TestType,
            SectionId = db.TestDefinitions.Where(t => t.Code == c.TestCode).Select(t => (int?)t.SectionId).FirstOrDefault()
        }),
        QualityLinkTargetType.HplcMethod => db.HplcMethods.AsNoTracking().Select(m => new ChangeControlTargetSearch
        {
            Id = m.Id, Code = m.Abbreviation, Label = m.Name, SectionId = m.SectionId
        }),
        QualityLinkTargetType.Equipment => db.Equipment.AsNoTracking().Select(e => new ChangeControlTargetSearch
        {
            Id = e.Id, Code = e.Code, Label = e.Name, SectionId = e.SectionId
        }),
        _ => throw new ArgumentOutOfRangeException(nameof(type))
    };
}
