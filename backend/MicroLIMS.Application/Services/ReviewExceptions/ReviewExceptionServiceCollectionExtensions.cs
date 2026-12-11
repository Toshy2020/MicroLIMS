using Microsoft.Extensions.DependencyInjection;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;

namespace MicroLIMS.Application.Services.ReviewExceptions;

public static class ReviewExceptionServiceCollectionExtensions
{
    // The service and its sources, listed explicitly (no assembly scanning). The sources are internal,
    // so they can only be registered from here.
    public static IServiceCollection AddReviewExceptions(this IServiceCollection services)
    {
        services.AddScoped<IReviewExceptionSource, ValuesSource>();
        services.AddScoped<IReviewExceptionSource, ResultsHistorySource>();
        services.AddScoped<IReviewExceptionSource, IncubationSource>();
        services.AddScoped<IReviewExceptionSource, MaterialsEquipmentSource>();
        services.AddScoped<IReviewExceptionService, ReviewExceptionService>();
        services.AddScoped<IReviewExceptionTickService, ReviewExceptionTickService>();
        services.AddScoped<ReviewSettingsService>();
        return services;
    }

    // The real service with every source over one DbContext, for a caller built without the container
    // (SampleReviewService's fallback). Never a stub: the same classes DI registers.
    internal static IReviewExceptionService CreateDefault(IMicroLimsDbContext db, IUserSectionScopeService scope, ILabClock clock) =>
        new ReviewExceptionService(db, scope, new IReviewExceptionSource[]
        {
            new ValuesSource(db), new ResultsHistorySource(db), new IncubationSource(db), new MaterialsEquipmentSource(db, clock)
        });
}
