using MicroLIMS.Domain.Entities;

namespace MicroLIMS.Application.Abstractions.Persistence;

public static class SpecificationQueries
{
    /// <summary>For usage and reference guards only. Includes protocol limit rows.</summary>
    public static IQueryable<Specification> AllScopes(this IQueryable<Specification> specifications) =>
        specifications;

    public static IQueryable<Specification> Routine(this IQueryable<Specification> specifications) =>
        specifications.Where(s => s.StabilityLimitSetId == null);
}
