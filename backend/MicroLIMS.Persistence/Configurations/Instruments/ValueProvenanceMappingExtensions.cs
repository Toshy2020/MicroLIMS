using System.Linq.Expressions;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.ValueObjects;

namespace MicroLIMS.Persistence.Configurations;

internal static class ValueProvenanceMappingExtensions
{
    public static void ConfigureValueProvenance<TEntity>(
        this EntityTypeBuilder<TEntity> builder,
        Expression<Func<TEntity, ValueProvenance?>> navigation,
        bool required = false) where TEntity : class
    {
        builder.OwnsOne(navigation, p =>
        {
            p.Property(v => v.Source).HasConversion<int>();
            p.Property(v => v.Route).HasConversion<int?>();
            p.Property(v => v.ManualReason).HasMaxLength(1000);
        });

        builder.Navigation(navigation).IsRequired(required);
    }
}
