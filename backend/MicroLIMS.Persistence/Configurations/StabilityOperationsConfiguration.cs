using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Quality;
using MicroLIMS.Domain.Entities.Stability;

namespace MicroLIMS.Persistence.Configurations;

public sealed class StabilityOperationsConfiguration :
    IEntityTypeConfiguration<StabilityPlacement>, IEntityTypeConfiguration<StabilityPull>
{
    public void Configure(EntityTypeBuilder<StabilityPlacement> b)
    {
        b.HasIndex(p => new { p.BatchId, p.StudyConditionId }).IsUnique();
        b.HasOne<StabilityProtocol>().WithMany().HasForeignKey(p => p.ProtocolId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<StabilityBatch>().WithMany().HasForeignKey(p => p.BatchId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<StabilityStudyCondition>().WithMany().HasForeignKey(p => p.StudyConditionId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<Equipment>().WithMany().HasForeignKey(p => p.EquipmentId).OnDelete(DeleteBehavior.Restrict);
    }

    public void Configure(EntityTypeBuilder<StabilityPull> b)
    {
        // One original row per placement and time point; a replacement of a voided pull (G89) carries ReplacesPullId.
        b.HasIndex(p => new { p.PlacementId, p.TimePointId }).IsUnique().HasFilter("\"ReplacesPullId\" IS NULL");
        b.HasIndex(p => p.ReplacesPullId).IsUnique().HasFilter("\"ReplacesPullId\" IS NOT NULL");
        b.Property(p => p.ReplacementReason).HasMaxLength(4000);
        b.HasOne<StabilityPull>().WithMany().HasForeignKey(p => p.ReplacesPullId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<ElectronicSignature>().WithMany().HasForeignKey(p => p.ReplacementSignatureId).OnDelete(DeleteBehavior.Restrict);
        b.HasIndex(p => p.WindowEnd).HasFilter($"\"Status\" = {(int)Domain.Enums.StabilityPullStatus.Scheduled}");
        b.HasIndex(p => p.DeviationRecordId).IsUnique();
        b.Property(p => p.CalibrationJustification).HasMaxLength(4000);
        b.HasOne<StabilityPlacement>().WithMany().HasForeignKey(p => p.PlacementId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<StabilityTimePoint>().WithMany().HasForeignKey(p => p.TimePointId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<StabilityLimitSet>().WithMany().HasForeignKey(p => p.LimitSetId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<Sample>().WithMany().HasForeignKey(p => p.SampleId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<User>().WithMany().HasForeignKey(p => p.PulledByUserId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<ElectronicSignature>().WithMany().HasForeignKey(p => p.JustificationSignatureId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<Equipment>().WithMany().HasForeignKey(p => p.EquipmentId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<ElectronicSignature>().WithMany().HasForeignKey(p => p.TimeZeroSignatureId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<QualityRecord>().WithMany().HasForeignKey(p => p.DeviationRecordId).OnDelete(DeleteBehavior.Restrict);

        b.HasMany<Sample>().WithOne(s => s.StabilityPull).HasForeignKey(s => s.StabilityPullId)
            .OnDelete(DeleteBehavior.Restrict);
    }
}
