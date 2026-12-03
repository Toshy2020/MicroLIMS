using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Entities.PublicApi;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace MicroLIMS.Persistence.Configurations.PublicApi;

public class ServiceAccountScopeConfiguration : IEntityTypeConfiguration<ServiceAccountScope>
{
    public void Configure(EntityTypeBuilder<ServiceAccountScope> builder)
    {
        builder.HasOne(s => s.Client).WithMany(c => c.Scopes).HasForeignKey(s => s.ClientId)
            .OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<DocumentSection>().WithMany().HasForeignKey(s => s.SectionId)
            .OnDelete(DeleteBehavior.Restrict);
        builder.HasIndex(s => new { s.ClientId, s.Resource, s.SectionId }).IsUnique().AreNullsDistinct(false);
    }
}

public class ApiAccessLogEntryConfiguration : IEntityTypeConfiguration<ApiAccessLogEntry>
{
    public void Configure(EntityTypeBuilder<ApiAccessLogEntry> builder)
    {
        builder.HasOne<IntegrationClient>().WithMany().HasForeignKey(e => e.ClientId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<IntegrationClientKey>().WithMany().HasForeignKey(e => e.KeyId).OnDelete(DeleteBehavior.Restrict);
        builder.Property(e => e.KeyPrefix).HasMaxLength(32);
        builder.Property(e => e.Method).HasMaxLength(10);
        builder.Property(e => e.Path).HasMaxLength(300);
        builder.Property(e => e.QueryParamsJson).HasColumnType("jsonb");
        builder.Property(e => e.ClientIp).HasMaxLength(64);
        builder.Property(e => e.CorrelationId).HasMaxLength(64);
        builder.HasIndex(e => e.OccurredAtUtc);
        builder.HasIndex(e => new { e.ClientId, e.OccurredAtUtc });
    }
}
