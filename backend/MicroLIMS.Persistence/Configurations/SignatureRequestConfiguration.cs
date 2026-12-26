using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Domain.Entities;

namespace MicroLIMS.Persistence.Configurations;

public sealed class SignatureRequestConfiguration :
    IEntityTypeConfiguration<SignatureRequest>,
    IEntityTypeConfiguration<SignatureRequestTarget>,
    IEntityTypeConfiguration<SignatureRequestOutboxHold>
{
    public void Configure(EntityTypeBuilder<SignatureRequest> b)
    {
        b.ToTable("SignatureRequests", t =>
        {
            t.HasCheckConstraint("CK_SignatureRequests_Status", """ "Status" IN (0, 1, 2, 3, 4) """);
            t.HasCheckConstraint("CK_SignatureRequests_DecisionReason",
                """ "Status" NOT IN (1, 2, 3) OR length(btrim(COALESCE("DecisionReason", ''))) > 0 """);
            t.HasCheckConstraint("CK_SignatureRequests_SecondSignature",
                """ ("Status" = 1 AND "SecondSignatureId" IS NOT NULL) OR ("Status" <> 1 AND "SecondSignatureId" IS NULL) """);
        });

        b.HasKey(r => r.Id);
        b.Property(r => r.Kind).HasConversion<int>();
        b.Property(r => r.Status).HasConversion<int>();
        b.Property(r => r.EntityType).HasMaxLength(64).IsRequired();
        b.Property(r => r.ProposedPayloadJson).HasColumnType("jsonb").IsRequired();
        b.Property(r => r.SubjectSummary).HasMaxLength(500).IsRequired();
        b.Property(r => r.Reason).HasMaxLength(1000).IsRequired();
        b.Property(r => r.RequiredPermission).HasMaxLength(100).IsRequired();
        b.Property(r => r.DecisionReason).HasMaxLength(1000);
        b.Property(r => r.DeliveryWarning).HasMaxLength(2000);

        b.HasOne(r => r.Sample).WithMany().HasForeignKey(r => r.SampleId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne(r => r.Section).WithMany().HasForeignKey(r => r.SectionId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne(r => r.RequestedByUser).WithMany().HasForeignKey(r => r.RequestedByUserId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne(r => r.DecidedByUser).WithMany().HasForeignKey(r => r.DecidedByUserId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne(r => r.FirstSignature).WithMany().HasForeignKey(r => r.FirstSignatureId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne(r => r.SecondSignature).WithMany().HasForeignKey(r => r.SecondSignatureId).OnDelete(DeleteBehavior.Restrict);

        b.HasIndex(r => new { r.EntityType, r.EntityId, r.Kind })
            .HasDatabaseName(UniqueIndexNames.SignatureRequestWaitingTargetKind)
            .IsUnique()
            .HasFilter(""" "Status" = 0 """);

        b.HasIndex(r => new { r.SampleId, r.Status });
        b.HasIndex(r => new { r.Status, r.RequiredPermission });
    }

    public void Configure(EntityTypeBuilder<SignatureRequestTarget> b)
    {
        b.ToTable("SignatureRequestTargets");
        b.HasKey(t => new { t.SignatureRequestId, t.EntityType, t.EntityId });
        b.Property(t => t.EntityType).HasMaxLength(64).IsRequired();
        b.Property(t => t.IsWaiting).HasDefaultValue(true).ValueGeneratedNever();

        b.HasOne(t => t.SignatureRequest).WithMany(r => r.Targets)
            .HasForeignKey(t => t.SignatureRequestId).OnDelete(DeleteBehavior.Restrict);

        b.HasIndex(t => new { t.EntityType, t.EntityId })
            .HasDatabaseName(UniqueIndexNames.SignatureRequestTargetWaiting)
            .IsUnique()
            .HasFilter(""" "IsWaiting" """);
    }

    public void Configure(EntityTypeBuilder<SignatureRequestOutboxHold> b)
    {
        b.ToTable("SignatureRequestOutboxHolds");
        b.HasKey(h => new { h.SignatureRequestId, h.OutboxMessageId });
        b.Property(h => h.PriorStatus).HasConversion<int>();
        b.Property(h => h.PriorLastError).HasMaxLength(2000);
        b.Property(h => h.PriorHeldReason).HasMaxLength(1000);
        b.Property(h => h.PriorPickedUpByAgentCode).HasMaxLength(64);

        b.HasOne(h => h.SignatureRequest).WithMany(r => r.OutboxHolds)
            .HasForeignKey(h => h.SignatureRequestId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne(h => h.OutboxMessage).WithMany()
            .HasForeignKey(h => h.OutboxMessageId).OnDelete(DeleteBehavior.Restrict);

        b.HasIndex(h => h.OutboxMessageId);
    }
}
