using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Retention;

namespace MicroLIMS.Persistence.Configurations.Retention;

public sealed class RetentionDisposalConfiguration :
    IEntityTypeConfiguration<RetentionRule>,
    IEntityTypeConfiguration<DisposalRequest>,
    IEntityTypeConfiguration<DisposalRequestItem>
{
    public void Configure(EntityTypeBuilder<RetentionRule> b)
    {
        b.HasOne<DocumentSection>().WithMany().HasForeignKey(r => r.SectionId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<Item>().WithMany().HasForeignKey(r => r.ItemId).OnDelete(DeleteBehavior.Restrict);
        b.HasIndex(r => new { r.SectionId, r.Category }).IsUnique()
            .HasFilter(""" "IsActive" AND "ItemId" IS NULL """);
        b.HasIndex(r => new { r.SectionId, r.Category, r.ItemId }).IsUnique()
            .HasFilter(""" "IsActive" AND "ItemId" IS NOT NULL """);
        b.ToTable(t => t.HasCheckConstraint("CK_RetentionRules_Months", """ "Months" BETWEEN 1 AND 600 """));
    }

    public void Configure(EntityTypeBuilder<DisposalRequest> b)
    {
        b.Property(r => r.Number).HasMaxLength(32).IsRequired();
        b.HasIndex(r => r.Number).IsUnique();
        b.HasOne<DocumentSection>().WithMany().HasForeignKey(r => r.SectionId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<User>().WithMany().HasForeignKey(r => r.CreatedByUserId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<User>().WithMany().HasForeignKey(r => r.RequestedByUserId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<User>().WithMany().HasForeignKey(r => r.ApprovedByUserId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne(r => r.RequestSignature).WithOne().HasForeignKey<DisposalRequest>(r => r.RequestSignatureId)
            .OnDelete(DeleteBehavior.Restrict);
        b.HasOne(r => r.ApprovalSignature).WithOne().HasForeignKey<DisposalRequest>(r => r.ApprovalSignatureId)
            .OnDelete(DeleteBehavior.Restrict);
    }

    public void Configure(EntityTypeBuilder<DisposalRequestItem> b)
    {
        b.HasKey(i => new { i.RequestId, i.RetainedSampleId });
        b.HasOne<DisposalRequest>().WithMany(r => r.Items).HasForeignKey(i => i.RequestId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne(i => i.RetainedSample).WithMany().HasForeignKey(i => i.RetainedSampleId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<User>().WithMany().HasForeignKey(i => i.AddedByUserId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<User>().WithMany().HasForeignKey(i => i.DisposedByUserId).OnDelete(DeleteBehavior.Restrict);
        b.Property(i => i.RemovedReason).HasMaxLength(1000);
        b.Property(i => i.Method).HasMaxLength(1000);
    }
}
