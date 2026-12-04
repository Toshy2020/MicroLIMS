using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Stability;

namespace MicroLIMS.Persistence.Configurations;

public sealed class StabilityProtocolConfiguration :
    IEntityTypeConfiguration<StabilityProtocol>,
    IEntityTypeConfiguration<StabilityBatch>,
    IEntityTypeConfiguration<StabilityStudyCondition>,
    IEntityTypeConfiguration<StabilityTimePoint>,
    IEntityTypeConfiguration<StabilityTimePointTest>,
    IEntityTypeConfiguration<StabilityLimitSet>,
    IEntityTypeConfiguration<StabilityAmendment>
{
    public void Configure(EntityTypeBuilder<StabilityProtocol> b)
    {
        b.HasIndex(p => p.Number).IsUnique();
        b.Property(p => p.Number).HasMaxLength(32);
        b.Property(p => p.Title).HasMaxLength(200);
        b.Property(p => p.Reason).HasMaxLength(4000);
        b.Property(p => p.DiscontinuedReason).HasMaxLength(4000);
        b.HasOne<Item>().WithMany().HasForeignKey(p => p.ItemId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<DocumentSection>().WithMany().HasForeignKey(p => p.SectionId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<User>().WithMany().HasForeignKey(p => p.AuthoredByUserId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<User>().WithMany().HasForeignKey(p => p.ApprovedByUserId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<ElectronicSignature>().WithMany().HasForeignKey(p => p.AuthorSignatureId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<ElectronicSignature>().WithMany().HasForeignKey(p => p.ApprovalSignatureId).OnDelete(DeleteBehavior.Restrict);
    }

    public void Configure(EntityTypeBuilder<StabilityBatch> b)
    {
        b.Property(x => x.PackagingDescription).HasMaxLength(4000);
        b.HasOne<StabilityProtocol>().WithMany().HasForeignKey(x => x.ProtocolId).OnDelete(DeleteBehavior.Restrict);
    }

    public void Configure(EntityTypeBuilder<StabilityStudyCondition> b)
    {
        b.HasOne<StabilityProtocol>().WithMany().HasForeignKey(x => x.ProtocolId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<StorageCondition>().WithMany().HasForeignKey(x => x.StorageConditionId).OnDelete(DeleteBehavior.Restrict);
    }

    public void Configure(EntityTypeBuilder<StabilityTimePoint> b)
    {
        b.HasIndex(x => new { x.StudyConditionId, x.Months }).IsUnique();
        b.HasOne<StabilityStudyCondition>().WithMany().HasForeignKey(x => x.StudyConditionId).OnDelete(DeleteBehavior.Restrict);
        b.ToTable(t =>
        {
            t.HasCheckConstraint("CK_StabilityTimePoints_Months", """ "Months" BETWEEN 0 AND 120 """);
            t.HasCheckConstraint("CK_StabilityTimePoints_Window", """ "WindowDaysBefore" BETWEEN 0 AND 60 AND "WindowDaysAfter" BETWEEN 0 AND 60 """);
        });
    }

    public void Configure(EntityTypeBuilder<StabilityTimePointTest> b)
    {
        b.HasKey(x => new { x.TimePointId, x.TestCode });
        b.HasOne<StabilityTimePoint>().WithMany().HasForeignKey(x => x.TimePointId).OnDelete(DeleteBehavior.Restrict);
        b.Property(x => x.TestCode).HasMaxLength(100);
    }

    public void Configure(EntityTypeBuilder<StabilityLimitSet> b)
    {
        b.HasIndex(x => new { x.ProtocolId, x.Sequence }).IsUnique();
        b.HasOne<StabilityProtocol>().WithMany().HasForeignKey(x => x.ProtocolId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<StabilityAmendment>().WithMany().HasForeignKey(x => x.CreatedByAmendmentId).OnDelete(DeleteBehavior.Restrict);
    }

    public void Configure(EntityTypeBuilder<StabilityAmendment> b)
    {
        b.HasIndex(x => new { x.ProtocolId, x.Number }).IsUnique();
        b.Property(x => x.Reason).HasMaxLength(4000);
        b.HasOne<StabilityProtocol>().WithMany().HasForeignKey(x => x.ProtocolId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<User>().WithMany().HasForeignKey(x => x.AuthoredByUserId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<User>().WithMany().HasForeignKey(x => x.ApprovedByUserId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<ElectronicSignature>().WithMany().HasForeignKey(x => x.AuthorSignatureId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<ElectronicSignature>().WithMany().HasForeignKey(x => x.ApprovalSignatureId).OnDelete(DeleteBehavior.Restrict);
    }
}
