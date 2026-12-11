using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities.Reports;

namespace MicroLIMS.Persistence.Configurations;

public class ReportScheduleConfiguration : IEntityTypeConfiguration<ReportSchedule>
{
    public void Configure(EntityTypeBuilder<ReportSchedule> builder)
    {
        builder.ToTable("ReportSchedules", t =>
            t.HasCheckConstraint("CK_ReportSchedules_DayOfMonth", "\"DayOfMonth\" IS NULL OR (\"DayOfMonth\" BETWEEN 1 AND 28)"));

        builder.HasKey(s => s.Id);
        builder.Property(s => s.Frequency).IsRequired();
        builder.Property(s => s.LocalTime).IsRequired();
        builder.Property(s => s.IsActive).IsRequired();
        builder.Property(s => s.ConsecutiveFailures).IsRequired();
        builder.Property(s => s.NextRunAtUtc).IsRequired();
        builder.Property(s => s.CreatedAtUtc).IsRequired();
        builder.Property(s => s.UpdatedAtUtc).IsRequired();

        builder.HasOne(s => s.Report)
            .WithMany(r => r.Schedules)
            .HasForeignKey(s => s.ReportId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasIndex(s => s.ReportId);
        builder.HasIndex(s => new { s.IsActive, s.NextRunAtUtc });
    }
}

public class ReportScheduleRecipientConfiguration : IEntityTypeConfiguration<ReportScheduleRecipient>
{
    public void Configure(EntityTypeBuilder<ReportScheduleRecipient> builder)
    {
        builder.ToTable("ReportScheduleRecipients", t =>
            t.HasCheckConstraint("CK_ReportScheduleRecipients_OneTarget", "(\"UserId\" IS NOT NULL) <> (\"SectionId\" IS NOT NULL)"));

        builder.HasKey(r => r.Id);

        builder.HasOne(r => r.Schedule)
            .WithMany(s => s.Recipients)
            .HasForeignKey(r => r.ScheduleId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasOne(r => r.User)
            .WithMany()
            .HasForeignKey(r => r.UserId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasOne(r => r.Section)
            .WithMany()
            .HasForeignKey(r => r.SectionId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasIndex(r => new { r.ScheduleId, r.UserId })
            .IsUnique()
            .HasFilter("\"UserId\" IS NOT NULL")
            .HasDatabaseName("IX_ReportScheduleRecipients_ScheduleId_UserId");

        builder.HasIndex(r => new { r.ScheduleId, r.SectionId })
            .IsUnique()
            .HasFilter("\"SectionId\" IS NOT NULL")
            .HasDatabaseName("IX_ReportScheduleRecipients_ScheduleId_SectionId");

        builder.HasIndex(r => r.UserId);
        builder.HasIndex(r => r.SectionId);
    }
}
