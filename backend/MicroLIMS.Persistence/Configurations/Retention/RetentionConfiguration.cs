using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Retention;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Persistence.Configurations.Retention;

public sealed class RetentionConfiguration :
    IEntityTypeConfiguration<StorageLocation>,
    IEntityTypeConfiguration<RetainedSample>,
    IEntityTypeConfiguration<RetainedSampleEvent>
{
    public void Configure(EntityTypeBuilder<StorageLocation> b)
    {
        b.Property(l => l.Code).HasMaxLength(64).IsRequired();
        b.HasIndex(l => l.Code).IsUnique();
        b.Property(l => l.Name).HasMaxLength(200).IsRequired();
        b.Property(l => l.StorageCondition).HasMaxLength(200);
        b.Property(l => l.Notes).HasMaxLength(1000);
        b.Property(l => l.IsActive).ValueGeneratedNever();

        b.HasOne(l => l.Parent)
            .WithMany(p => p.Children)
            .HasForeignKey(l => l.ParentId)
            .OnDelete(DeleteBehavior.Restrict);

        b.HasOne(l => l.Equipment)
            .WithMany()
            .HasForeignKey(l => l.EquipmentId)
            .OnDelete(DeleteBehavior.Restrict);

        b.HasOne(l => l.Section)
            .WithMany()
            .HasForeignKey(l => l.SectionId)
            .OnDelete(DeleteBehavior.Restrict);

        b.HasOne(l => l.CreatedBy)
            .WithMany()
            .HasForeignKey(l => l.CreatedByUserId)
            .OnDelete(DeleteBehavior.Restrict);

        b.ToTable(t =>
        {
            t.HasCheckConstraint("CK_StorageLocations_GridRows", "\"GridRows\" IS NULL OR (\"GridRows\" BETWEEN 1 AND 26)");
            t.HasCheckConstraint("CK_StorageLocations_GridColumns", "\"GridColumns\" IS NULL OR (\"GridColumns\" BETWEEN 1 AND 30)");
        });
    }

    public void Configure(EntityTypeBuilder<RetainedSample> b)
    {
        b.Property(r => r.Number).HasMaxLength(32).IsRequired();
        b.HasIndex(r => r.Number).IsUnique();
        b.HasIndex(r => r.SampleId).IsUnique();
        b.HasIndex(r => new { r.SectionId, r.Status, r.RetentionEndDate });
        b.HasOne<RetentionRule>().WithMany().HasForeignKey(r => r.RetentionRuleId).OnDelete(DeleteBehavior.Restrict);
        b.HasIndex(r => new { r.LocationId, r.Position })
            .IsUnique()
            .HasFilter($"\"Status\" <> {(int)RetainedSampleStatus.Disposed} AND \"LocationId\" IS NOT NULL AND \"Position\" IS NOT NULL");

        b.Property(r => r.InitialQuantity).HasPrecision(18, 6);
        b.Property(r => r.RemainingQuantity).HasPrecision(18, 6);
        b.Property(r => r.Unit).HasMaxLength(16).IsRequired();
        b.Property(r => r.Position).HasMaxLength(16);

        b.HasOne(r => r.Sample)
            .WithMany()
            .HasForeignKey(r => r.SampleId)
            .OnDelete(DeleteBehavior.Restrict);

        b.HasOne(r => r.Section).WithMany().HasForeignKey(r => r.SectionId).OnDelete(DeleteBehavior.Restrict);

        b.HasOne(r => r.Location)
            .WithMany()
            .HasForeignKey(r => r.LocationId)
            .OnDelete(DeleteBehavior.Restrict);

        b.HasOne(r => r.LastCheckedOutBy)
            .WithMany()
            .HasForeignKey(r => r.LastCheckedOutByUserId)
            .OnDelete(DeleteBehavior.Restrict);

        b.HasOne(r => r.CreatedBy)
            .WithMany()
            .HasForeignKey(r => r.CreatedByUserId)
            .OnDelete(DeleteBehavior.Restrict);

        b.ToTable(t =>
        {
            t.HasCheckConstraint("CK_RetainedSamples_InitialQuantity", "\"InitialQuantity\" > 0");
            t.HasCheckConstraint("CK_RetainedSamples_RemainingQuantity", "\"RemainingQuantity\" >= 0");
        });
    }

    public void Configure(EntityTypeBuilder<RetainedSampleEvent> b)
    {
        b.Property(e => e.FromPosition).HasMaxLength(16);
        b.Property(e => e.ToPosition).HasMaxLength(16);
        b.Property(e => e.QuantityDelta).HasPrecision(18, 6);
        b.HasOne<User>().WithMany().HasForeignKey(e => e.FromUserId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<User>().WithMany().HasForeignKey(e => e.ToUserId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<DocumentSection>().WithMany().HasForeignKey(e => e.ToSectionId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<RetainedSampleEvent>().WithMany().HasForeignKey(e => e.CorrectsEventId).OnDelete(DeleteBehavior.Restrict);
        b.Property(e => e.Purpose).HasMaxLength(1000);
        b.Property(e => e.Reason).HasMaxLength(1000);
        b.HasIndex(e => new { e.RetainedSampleId, e.OccurredAtUtc });
        b.HasOne<DisposalRequest>().WithMany().HasForeignKey(e => e.DisposalAuthorizationId).OnDelete(DeleteBehavior.Restrict);

        b.HasOne(e => e.RetainedSample)
            .WithMany(s => s.Events)
            .HasForeignKey(e => e.RetainedSampleId)
            .OnDelete(DeleteBehavior.Restrict);

        b.HasOne(e => e.Actor)
            .WithMany()
            .HasForeignKey(e => e.ActorUserId)
            .OnDelete(DeleteBehavior.Restrict);

        b.HasOne(e => e.FromLocation)
            .WithMany()
            .HasForeignKey(e => e.FromLocationId)
            .OnDelete(DeleteBehavior.Restrict);

        b.HasOne(e => e.ToLocation)
            .WithMany()
            .HasForeignKey(e => e.ToLocationId)
            .OnDelete(DeleteBehavior.Restrict);

        b.HasOne(e => e.OosInvestigation)
            .WithMany()
            .HasForeignKey(e => e.OosInvestigationId)
            .OnDelete(DeleteBehavior.Restrict);
    }
}
