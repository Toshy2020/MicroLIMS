using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Erp;

namespace MicroLIMS.Persistence.Configurations.Erp;

public class ExpectedSampleConfiguration :
    IEntityTypeConfiguration<ExpectedSample>,
    IEntityTypeConfiguration<ErpManualCorrectionTask>
{
    public void Configure(EntityTypeBuilder<ExpectedSample> builder)
    {
        builder.HasKey(e => e.Id);
        builder.Property(e => e.InspectionLotNumber).IsRequired().HasMaxLength(100);
        builder.Property(e => e.Origin).IsRequired().HasMaxLength(50);
        builder.Property(e => e.BatchNumber).IsRequired().HasMaxLength(100);
        builder.Property(e => e.ControlNumber).HasMaxLength(100);
        builder.Property(e => e.Plant).IsRequired().HasMaxLength(50);
        builder.Property(e => e.Quantity).HasPrecision(28, 10);
        builder.Property(e => e.Unit).HasMaxLength(30);
        builder.Property(e => e.Supplier).HasMaxLength(200);
        builder.Property(e => e.SupplierBatch).HasMaxLength(100);
        builder.Property(e => e.SectionIdsJson).IsRequired().HasColumnType("jsonb");
        builder.Property(e => e.Status).HasConversion<int>();
        builder.Property(e => e.CancelReason).HasMaxLength(500);

        builder.HasIndex(e => e.InspectionLotNumber).IsUnique();
        builder.HasIndex(e => e.ItemId);
        builder.HasIndex(e => e.Status);
        builder.HasIndex(e => e.SampleId);

        builder.HasOne(e => e.Item)
            .WithMany()
            .HasForeignKey(e => e.ItemId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasOne(e => e.Sample)
            .WithMany()
            .HasForeignKey(e => e.SampleId)
            .IsRequired(false)
            .OnDelete(DeleteBehavior.Restrict);
    }

    public void Configure(EntityTypeBuilder<ErpManualCorrectionTask> builder)
    {
        builder.HasKey(t => t.Id);
        builder.Property(t => t.InspectionLotNumber).IsRequired().HasMaxLength(100);
        builder.Property(t => t.Reason).IsRequired();
        builder.Property(t => t.ClosedComment).HasMaxLength(2000);

        builder.HasIndex(t => t.SampleId);
        builder.HasIndex(t => t.SampleId, UniqueIndexNames.ErpManualCorrectionOpenSample)
            .IsUnique()
            .HasFilter("\"ClosedAtUtc\" IS NULL");
        builder.HasIndex(t => t.InspectionLotNumber);

        builder.HasOne(t => t.Sample)
            .WithMany()
            .HasForeignKey(t => t.SampleId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasOne<User>()
            .WithMany()
            .HasForeignKey(t => t.CreatedByUserId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasOne<User>()
            .WithMany()
            .HasForeignKey(t => t.ClosedByUserId)
            .IsRequired(false)
            .OnDelete(DeleteBehavior.Restrict);
    }
}
