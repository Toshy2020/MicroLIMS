using Microsoft.Extensions.DependencyInjection;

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
        return services;
    }
}
