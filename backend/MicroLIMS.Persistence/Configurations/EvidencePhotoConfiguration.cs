using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities;

namespace MicroLIMS.Persistence.Configurations;

public class EvidencePhotoConfiguration : IEntityTypeConfiguration<EvidencePhoto>
{
    public void Configure(EntityTypeBuilder<EvidencePhoto> builder)
    {
        builder.ToTable("EvidencePhotos", table =>
        {
            table.HasCheckConstraint(
                "CK_EvidencePhotos_AddedLaterCoherence",
                """(NOT "AddedLater" AND "AddedLaterReason" IS NULL) OR ("AddedLater" AND "AddedLaterReason" IS NOT NULL)""");

            table.HasCheckConstraint(
                "CK_EvidencePhotos_ContextCoherence",
                """(("MediaEvaluationChallengeId" IS NOT NULL AND "MediaEvaluationId" IS NOT NULL AND "TestOrderId" IS NULL) OR ("MediaEvaluationChallengeId" IS NULL AND "TestOrderId" IS NOT NULL AND "MediaEvaluationId" IS NULL))""");

            table.HasCheckConstraint(
                "CK_EvidencePhotos_ExactlyOneTarget",
                """(("CountTestReadingId" IS NOT NULL)::int + ("WorkflowStepResultId" IS NOT NULL)::int + ("SampleLocationId" IS NOT NULL)::int + ("MediaEvaluationChallengeId" IS NOT NULL)::int + ("PendingTargetKey" IS NOT NULL)::int) = 1""");

            table.HasCheckConstraint(
                "CK_EvidencePhotos_VoidCoherence",
                """("VoidedAtUtc" IS NULL AND "VoidedByUserId" IS NULL AND "VoidReason" IS NULL) OR ("VoidedAtUtc" IS NOT NULL AND "VoidedByUserId" IS NOT NULL AND "VoidReason" IS NOT NULL)""");
        });

        builder.HasKey(e => e.Id);
        builder.Property(e => e.PendingTargetKey).HasMaxLength(200);
        builder.Property(e => e.StepName).HasMaxLength(150);
        builder.Property(e => e.Caption).HasMaxLength(200);
        builder.Property(e => e.OriginalStorageKey).IsRequired().HasMaxLength(500);
        builder.Property(e => e.DisplayStorageKey).IsRequired().HasMaxLength(500);
        builder.Property(e => e.ThumbStorageKey).IsRequired().HasMaxLength(500);
        builder.Property(e => e.Sha256).IsRequired().HasMaxLength(64);
        builder.Property(e => e.ContentType).IsRequired().HasMaxLength(100);
        builder.Property(e => e.DeviceCapturedAtText).HasMaxLength(100);
        builder.Property(e => e.AddedLaterReason).HasMaxLength(1000);
        builder.Property(e => e.VoidReason).HasMaxLength(1000);

        builder.HasOne(e => e.TestOrder).WithMany().HasForeignKey(e => e.TestOrderId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(e => e.MediaEvaluation).WithMany().HasForeignKey(e => e.MediaEvaluationId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(e => e.CountTestReading).WithMany().HasForeignKey(e => e.CountTestReadingId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(e => e.WorkflowStepResult).WithMany().HasForeignKey(e => e.WorkflowStepResultId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(e => e.SampleLocation).WithMany().HasForeignKey(e => e.SampleLocationId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(e => e.MediaEvaluationChallenge).WithMany().HasForeignKey(e => e.MediaEvaluationChallengeId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(e => e.UploadedByUser).WithMany().HasForeignKey(e => e.UploadedByUserId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(e => e.VoidedByUser).WithMany().HasForeignKey(e => e.VoidedByUserId).OnDelete(DeleteBehavior.Restrict);

        builder.HasIndex(e => e.TestOrderId);
        builder.HasIndex(e => e.MediaEvaluationId);
        builder.HasIndex(e => e.SampleLocationId);
        builder.HasIndex(e => e.UploadedByUserId);
        builder.HasIndex(e => e.VoidedByUserId);

        builder.HasIndex(e => new { e.CountTestReadingId, e.Sha256 })
            .IsUnique()
            .HasFilter("\"CountTestReadingId\" IS NOT NULL AND \"VoidedAtUtc\" IS NULL");

        builder.HasIndex(e => new { e.WorkflowStepResultId, e.Sha256 })
            .IsUnique()
            .HasFilter("\"WorkflowStepResultId\" IS NOT NULL AND \"VoidedAtUtc\" IS NULL");

        builder.HasIndex(e => new { e.MediaEvaluationChallengeId, e.Sha256 })
            .IsUnique()
            .HasFilter("\"MediaEvaluationChallengeId\" IS NOT NULL AND \"VoidedAtUtc\" IS NULL");

        builder.HasIndex(e => new { e.PendingTargetKey, e.Sha256 })
            .IsUnique()
            .HasFilter("\"PendingTargetKey\" IS NOT NULL AND \"VoidedAtUtc\" IS NULL");
    }
}
