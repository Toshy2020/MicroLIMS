using MicroLIMS.Application.Abstractions.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities;

namespace MicroLIMS.Persistence.Configurations;

public class SampleConfiguration : IEntityTypeConfiguration<Sample>
{
    public void Configure(EntityTypeBuilder<Sample> builder)
    {
        builder.HasKey(s => s.Id);
        builder.HasIndex(s => s.ReferenceNumber).IsUnique().HasDatabaseName(UniqueIndexNames.SampleReferenceNumber);
        builder.HasIndex(s => s.BatchNumber);
        builder.HasIndex(s => s.ControlNumber);
        builder.Property(s => s.ReferenceNumber).IsRequired().HasMaxLength(20);
        builder.Property(s => s.Grade).HasMaxLength(20);
        builder.Property(s => s.RetentionQuantity).HasPrecision(18, 6);
        builder.Property(s => s.RetentionQuantityUnit).HasMaxLength(10);
        builder.Property(s => s.PendingTargetSectionIds).HasMaxLength(200);
        builder.HasOne(s => s.TestSelectionSignature).WithMany().HasForeignKey(s => s.TestSelectionSignatureId).OnDelete(DeleteBehavior.Restrict);
        builder.Property(s => s.ControlNumber).IsRequired().HasMaxLength(50);
        builder.Property(s => s.SampledBy).IsRequired().HasMaxLength(100);
        builder.Property(s => s.PreviousProductName).HasMaxLength(200);
        builder.Property(s => s.PreviousProductBatchNumber).HasMaxLength(100);
        builder.Property(s => s.CleaningTechniques).HasMaxLength(50);

        builder.HasOne(s => s.Item).WithMany().HasForeignKey(s => s.ItemId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(s => s.PreviousProductItem).WithMany().HasForeignKey(s => s.PreviousProductItemId).OnDelete(DeleteBehavior.Restrict);
        builder.HasIndex(s => s.PreviousProductItemId);
        builder.HasOne(s => s.WaterSamplingPoint).WithMany().HasForeignKey(s => s.WaterSamplingPointId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(s => s.Department).WithMany().HasForeignKey(s => s.DepartmentId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(s => s.Machine).WithMany().HasForeignKey(s => s.MachineId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(s => s.WaterDepartment).WithMany().HasForeignKey(s => s.WaterDepartmentId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(s => s.LabSection).WithMany().HasForeignKey(s => s.LabSectionId).OnDelete(DeleteBehavior.Restrict);
        builder.HasIndex(s => s.LabSectionId);
        builder.HasOne(s => s.CauseOfTesting).WithMany().HasForeignKey(s => s.CauseOfTestingId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(s => s.OriginSample).WithMany().HasForeignKey(s => s.OriginSampleId).OnDelete(DeleteBehavior.Restrict);
        builder.HasIndex(s => s.OriginSampleId);
        builder.HasIndex(s => s.StabilityPullId);
        builder.HasIndex(s => s.StabilityPullId, "IX_Samples_OriginalStabilityPull")
            .IsUnique().HasFilter(""" "OriginSampleId" IS NULL AND "StabilityPullId" IS NOT NULL """);

        // Historical samples must survive their ProductionStage being
        // deleted - SetNull (never cascade), matching the entity comment.
        builder.HasOne(s => s.ProductionStageRef).WithMany().HasForeignKey(s => s.ProductionStageId).OnDelete(DeleteBehavior.SetNull);
        builder.HasIndex(s => s.ProductionStageId);

        builder.Property(s => s.OosGroupCode).HasMaxLength(20);
        builder.HasIndex(s => s.OosGroupCode);

        builder.Property(s => s.InspectionLotNumber).HasMaxLength(100);
        builder.HasIndex(s => s.InspectionLotNumber);
        builder.HasOne(s => s.ExpectedSample)
               .WithMany()
               .HasForeignKey(s => s.ExpectedSampleId)
               .IsRequired(false)
               .OnDelete(DeleteBehavior.Restrict);
        builder.HasIndex(s => s.ExpectedSampleId);

        // Never let deleting/reassigning the reviewer, approver, or receiver
        // cascade into deleting the Sample - same reasoning as the other actor FKs.
        builder.HasOne<User>().WithMany().HasForeignKey(s => s.ReceivedByUserId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<User>().WithMany().HasForeignKey(s => s.ReviewedByUserId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<User>().WithMany().HasForeignKey(s => s.ApprovedByUserId).OnDelete(DeleteBehavior.Restrict);

        builder.HasMany(s => s.TestOrders)
               .WithOne(t => t.Sample)
               .HasForeignKey(t => t.SampleId);
    }
}
