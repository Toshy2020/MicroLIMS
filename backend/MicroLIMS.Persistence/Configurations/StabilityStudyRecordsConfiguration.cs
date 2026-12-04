using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Quality;
using MicroLIMS.Domain.Entities.Stability;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace MicroLIMS.Persistence.Configurations;

public sealed class StabilityStudyRecordsConfiguration :
    IEntityTypeConfiguration<ChamberExcursion>, IEntityTypeConfiguration<StabilitySectionSetting>,
    IEntityTypeConfiguration<StabilityReport>, IEntityTypeConfiguration<StabilityReportAttachment>
{
    public void Configure(EntityTypeBuilder<ChamberExcursion> b)
    {
        b.HasIndex(x => new { x.EquipmentId, x.FromUtc });
        b.HasIndex(x => x.DeviationRecordId).IsUnique();
        b.Property(x => x.Description).HasMaxLength(4000);
        b.HasOne<Equipment>().WithMany().HasForeignKey(x => x.EquipmentId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<User>().WithMany().HasForeignKey(x => x.RecordedByUserId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<QualityRecord>().WithMany().HasForeignKey(x => x.DeviationRecordId).OnDelete(DeleteBehavior.Restrict);
    }

    public void Configure(EntityTypeBuilder<StabilitySectionSetting> b)
    {
        b.HasKey(x => x.SectionId);
        b.Property(x => x.SectionId).ValueGeneratedNever();
        b.HasOne<DocumentSection>().WithMany().HasForeignKey(x => x.SectionId).OnDelete(DeleteBehavior.Restrict);
        b.ToTable(t => t.HasCheckConstraint("CK_StabilitySectionSettings_Lead",
            """ "StabilityReminderLeadWorkingDays" >= 0 """));
    }

    public void Configure(EntityTypeBuilder<StabilityReport> b)
    {
        b.HasIndex(x => x.ProtocolId).IsUnique();
        b.Property(x => x.Conclusion).HasMaxLength(4000);
        b.Property(x => x.SnapshotJson).HasColumnType("jsonb");
        b.HasOne<StabilityProtocol>().WithMany().HasForeignKey(x => x.ProtocolId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<User>().WithMany().HasForeignKey(x => x.ConclusionByUserId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<User>().WithMany().HasForeignKey(x => x.ApprovedByUserId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<ElectronicSignature>().WithMany().HasForeignKey(x => x.ConclusionSignatureId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<ElectronicSignature>().WithMany().HasForeignKey(x => x.ApprovalSignatureId).OnDelete(DeleteBehavior.Restrict);
        b.ToTable(t => t.HasCheckConstraint("CK_StabilityReports_Issued",
            """ "IssuedAtUtc" IS NULL OR ("ConclusionByUserId" IS NOT NULL AND "ConclusionSignatureId" IS NOT NULL AND "ApprovedByUserId" IS NOT NULL AND "ApprovalSignatureId" IS NOT NULL AND "SnapshotJson" IS NOT NULL AND "ConclusionByUserId" <> "ApprovedByUserId") """));
    }

    public void Configure(EntityTypeBuilder<StabilityReportAttachment> b)
    {
        b.Property(x => x.OriginalFileName).HasMaxLength(255);
        b.Property(x => x.ContentType).HasMaxLength(128);
        b.Property(x => x.ContentSha256).HasMaxLength(64);
        b.Property(x => x.StorageKey).HasMaxLength(512);
        b.HasOne<StabilityReport>().WithMany().HasForeignKey(x => x.ReportId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<User>().WithMany().HasForeignKey(x => x.UploadedByUserId).OnDelete(DeleteBehavior.Restrict);
    }
}
