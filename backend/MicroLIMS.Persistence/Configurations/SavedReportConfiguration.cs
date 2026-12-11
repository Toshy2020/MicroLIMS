using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities.Reports;

namespace MicroLIMS.Persistence.Configurations;

public class SavedReportConfiguration : IEntityTypeConfiguration<SavedReport>
{
    public void Configure(EntityTypeBuilder<SavedReport> builder)
    {
        builder.ToTable("SavedReports");

        builder.HasKey(r => r.Id);
        builder.Property(r => r.Name).IsRequired().HasMaxLength(200);
        builder.Property(r => r.Dataset).IsRequired().HasMaxLength(100);
        builder.Property(r => r.SpecJson).IsRequired().HasColumnType("jsonb");
        builder.Property(r => r.CreatedAtUtc).IsRequired();
        builder.Property(r => r.UpdatedAtUtc).IsRequired();

        builder.HasOne(r => r.Owner)
            .WithMany()
            .HasForeignKey(r => r.OwnerUserId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasIndex(r => new { r.OwnerUserId, r.Name })
            .IsUnique()
            .HasDatabaseName("IX_SavedReports_OwnerUserId_Name");
    }
}

public class ReportShareConfiguration : IEntityTypeConfiguration<ReportShare>
{
    public void Configure(EntityTypeBuilder<ReportShare> builder)
    {
        builder.ToTable("ReportShares");

        builder.HasKey(s => s.Id);

        builder.HasOne(s => s.Report)
            .WithMany(r => r.Shares)
            .HasForeignKey(s => s.ReportId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasOne(s => s.Section)
            .WithMany()
            .HasForeignKey(s => s.SectionId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasIndex(s => new { s.ReportId, s.SectionId })
            .IsUnique()
            .HasFilter("\"SectionId\" IS NOT NULL")
            .HasDatabaseName("IX_ReportShares_ReportId_SectionId");

        builder.HasIndex(s => s.ReportId)
            .IsUnique()
            .HasFilter("\"SectionId\" IS NULL")
            .HasDatabaseName("IX_ReportShares_ReportId_Everyone");

        builder.HasIndex(s => s.SectionId);
    }
}
