using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities.Erp;

namespace MicroLIMS.Persistence.Configurations.Erp;

public class IntegrationClientConfiguration : IEntityTypeConfiguration<IntegrationClient>
{
    public void Configure(EntityTypeBuilder<IntegrationClient> builder)
    {
        builder.HasKey(c => c.Id);
        builder.Property(c => c.Code).IsRequired().HasMaxLength(50);
        builder.Property(c => c.Name).IsRequired().HasMaxLength(200);
        builder.Property(c => c.Kind).HasConversion<int>();
        builder.Property(c => c.AccountType).HasConversion<int>();
        builder.Property(c => c.Owner).HasMaxLength(200);
        builder.Property(c => c.Purpose).HasMaxLength(500);
        builder.Property(c => c.Contact).HasMaxLength(200);
        builder.Property(c => c.RevokeReason).HasMaxLength(500);

        builder.HasIndex(c => c.Code).IsUnique();
    }
}

public class IntegrationClientKeyConfiguration : IEntityTypeConfiguration<IntegrationClientKey>
{
    public void Configure(EntityTypeBuilder<IntegrationClientKey> builder)
    {
        builder.HasKey(k => k.Id);
        builder.Property(k => k.KeyHash).IsRequired().HasMaxLength(64);
        builder.Property(k => k.KeyPrefix).IsRequired().HasMaxLength(32);
        builder.Property(k => k.RevokeReason).HasMaxLength(500);

        builder.HasOne(k => k.Client)
            .WithMany(c => c.Keys)
            .HasForeignKey(k => k.ClientId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasIndex(k => k.KeyHash).IsUnique();
        builder.HasIndex(k => k.ClientId);
    }
}
