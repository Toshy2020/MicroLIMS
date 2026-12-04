using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities.Stability;

namespace MicroLIMS.Persistence.Configurations;

public sealed class StorageConditionConfiguration : IEntityTypeConfiguration<StorageCondition>
{
    public void Configure(EntityTypeBuilder<StorageCondition> builder)
    {
        builder.HasIndex(c => c.Code).IsUnique();
        builder.Property(c => c.Code).HasMaxLength(32);
        builder.Property(c => c.Name).HasMaxLength(200);
    }
}
