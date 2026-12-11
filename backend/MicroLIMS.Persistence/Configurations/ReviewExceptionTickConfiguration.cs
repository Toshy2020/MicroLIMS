using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities;

namespace MicroLIMS.Persistence.Configurations;

public class ReviewExceptionTickConfiguration : IEntityTypeConfiguration<ReviewExceptionTick>
{
    public void Configure(EntityTypeBuilder<ReviewExceptionTick> builder)
    {
        builder.ToTable("ReviewExceptionTicks", t =>
            t.HasCheckConstraint("CK_ReviewExceptionTicks_Key", "\"Key\" ~ '^[0-9a-f]{64}$'"));

        builder.HasKey(t => t.Id);
        builder.Property(t => t.Key).IsRequired().HasColumnType("character(64)");
        builder.Property(t => t.Comment).HasMaxLength(1000);
        builder.Property(t => t.TickedAtUtc).IsRequired();

        builder.HasOne(t => t.Sample).WithMany().HasForeignKey(t => t.SampleId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(t => t.Section).WithMany().HasForeignKey(t => t.SectionId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(t => t.ReviewerUser).WithMany().HasForeignKey(t => t.ReviewerUserId).OnDelete(DeleteBehavior.Restrict);

        // One active tick per reviewer and key; unticked rows stay and do not count.
        builder.HasIndex(t => new { t.SampleId, t.SectionId, t.Key, t.ReviewerUserId })
            .IsUnique()
            .HasFilter("\"UntickedAtUtc\" IS NULL")
            .HasDatabaseName("IX_ReviewExceptionTicks_ActiveTick");
        builder.HasIndex(t => t.SectionId);
        builder.HasIndex(t => t.ReviewerUserId);
    }
}
