using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities.Erp;

namespace MicroLIMS.Persistence.Configurations.Erp;

public class IntegrationOutboxMessageConfiguration : IEntityTypeConfiguration<IntegrationOutboxMessage>
{
    public void Configure(EntityTypeBuilder<IntegrationOutboxMessage> builder)
    {
        builder.HasKey(m => m.Id);
        builder.Property(m => m.Channel).HasConversion<int>();
        builder.Property(m => m.OrderingKey).IsRequired().HasMaxLength(200);
        builder.Property(m => m.Type).IsRequired().HasMaxLength(50);
        builder.Property(m => m.InspectionLotNumber).HasMaxLength(100);
        builder.Property(m => m.PayloadJson).IsRequired().HasColumnType("jsonb");
        builder.Property(m => m.AttachmentStorageKey).HasMaxLength(500);
        builder.Property(m => m.AttachmentSha256).HasMaxLength(64);
        builder.Property(m => m.Status).HasConversion<int>();
        builder.Property(m => m.LastError).HasMaxLength(2000);
        builder.Property(m => m.PickedUpByAgentCode).HasMaxLength(64);
        builder.Property(m => m.HeldReason).HasMaxLength(1000);

        builder.HasOne(m => m.WebhookSubscription).WithMany().HasForeignKey(m => m.WebhookSubscriptionId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasIndex(m => m.MessageGuid).IsUnique();
        builder.HasIndex(m => new { m.Status, m.NextAttemptAtUtc });
        builder.HasIndex(m => new { m.OrderingKey, m.Id });
    }
}
