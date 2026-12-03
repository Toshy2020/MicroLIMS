using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities.Erp;

namespace MicroLIMS.Persistence.Configurations.Erp;

public class IntegrationInboxMessageConfiguration : IEntityTypeConfiguration<IntegrationInboxMessage>
{
    public void Configure(EntityTypeBuilder<IntegrationInboxMessage> builder)
    {
        builder.HasKey(m => m.Id);
        builder.Property(m => m.Transport).HasConversion<int>();
        builder.Property(m => m.ExternalMessageId).IsRequired().HasMaxLength(200);
        builder.Property(m => m.Type).IsRequired().HasMaxLength(50);
        builder.Property(m => m.PayloadJson).IsRequired().HasColumnType("jsonb");
        builder.Property(m => m.LastProcessingAttemptAtUtc).HasColumnType("timestamp with time zone");
        builder.Property(m => m.Status).HasConversion<int>();
        builder.Property(m => m.Reason).HasMaxLength(2000);
        builder.Property(m => m.ResultEntity).HasMaxLength(100);

        builder.HasOne(m => m.Client)
            .WithMany()
            .HasForeignKey(m => m.ClientId)
            .IsRequired(false)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasIndex(m => new { m.ClientId, m.ExternalMessageId })
            .IsUnique()
            .HasFilter("\"ClientId\" IS NOT NULL");

        builder.HasIndex(m => new { m.Status, m.ReceivedAtUtc });
    }
}
