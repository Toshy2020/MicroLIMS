using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities.Reports;

namespace MicroLIMS.Persistence.Configurations;

public class ScheduledReportSnapshotConfiguration : IEntityTypeConfiguration<ScheduledReportSnapshot>
{
    public void Configure(EntityTypeBuilder<ScheduledReportSnapshot> builder)
    {
        builder.ToTable("ScheduledReportSnapshots");

        builder.HasKey(s => s.Id);
        builder.Property(s => s.ReportName).IsRequired().HasMaxLength(200);
        builder.Property(s => s.Dataset).IsRequired().HasMaxLength(100);
        builder.Property(s => s.RecipientUserIds).IsRequired();
        builder.Property(s => s.RecipientSectionIds).IsRequired();
        builder.Property(s => s.RunAtUtc).IsRequired();
        builder.Property(s => s.SpecJson).IsRequired().HasColumnType("jsonb");
        builder.Property(s => s.RowsJson).IsRequired();
        builder.Property(s => s.RowCount).IsRequired();
        builder.Property(s => s.RowsSha256).IsRequired().HasMaxLength(64);

        builder.HasOne(s => s.Report)
            .WithMany()
            .HasForeignKey(s => s.ReportId)
            .OnDelete(DeleteBehavior.SetNull);

        builder.HasOne(s => s.Schedule)
            .WithMany()
            .HasForeignKey(s => s.ScheduleId)
            .OnDelete(DeleteBehavior.SetNull);

        builder.HasOne(s => s.Owner)
            .WithMany()
            .HasForeignKey(s => s.OwnerUserId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasIndex(s => s.RunAtUtc);
        builder.HasIndex(s => s.ReportId);
        builder.HasIndex(s => s.ScheduleId);
        builder.HasIndex(s => s.OwnerUserId);
    }
}
