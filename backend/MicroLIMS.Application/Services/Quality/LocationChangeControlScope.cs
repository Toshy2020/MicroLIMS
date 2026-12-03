using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.Quality;

internal static class LocationChangeControlScope
{
    internal sealed class Section
    {
        public int LocationId { get; init; }
        public int SectionId { get; init; }
    }

    internal static bool IsLocation(QualityLinkTargetType type) =>
        type is QualityLinkTargetType.WaterSamplingPoint or QualityLinkTargetType.Room;

    internal static IQueryable<Section> Sections(IMicroLimsDbContext db, QualityLinkTargetType type) =>
        type == QualityLinkTargetType.WaterSamplingPoint
            ? db.WaterSamplingPoints.AsNoTracking()
                .SelectMany(point => db.TestDefinitions.Where(test => point.AssignedTestCodes.Contains(test.Code))
                    .Select(test => new Section { LocationId = point.Id, SectionId = test.SectionId }))
                .Concat(from configuration in db.SamplingConfigurations.AsNoTracking()
                        join test in db.TestDefinitions.AsNoTracking() on configuration.TestCode equals test.Code
                        select new Section { LocationId = configuration.WaterSamplingPointId, SectionId = test.SectionId })
                .Concat(db.WaterPointLabFrequencies.AsNoTracking()
                    .Select(frequency => new Section { LocationId = frequency.WaterSamplingPointId, SectionId = frequency.SectionId }))
            : from configuration in db.RoomTestConfigurations.AsNoTracking()
              join test in db.TestDefinitions.AsNoTracking() on configuration.TestCode equals test.Code
              select new Section { LocationId = configuration.RoomId, SectionId = test.SectionId };
}
