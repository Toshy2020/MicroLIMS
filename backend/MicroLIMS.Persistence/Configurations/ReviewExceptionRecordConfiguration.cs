using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities;

namespace MicroLIMS.Persistence.Configurations;

// Append-only (trigger trg_reviewexceptionrecords_immutable): one signed exception with the reviewer's tick.
public class ReviewExceptionRecordConfiguration : IEntityTypeConfiguration<ReviewExceptionRecord>
{
    public void Configure(EntityTypeBuilder<ReviewExceptionRecord> builder)
    {
        builder.ToTable("ReviewExceptionRecords", t =>
            t.HasCheckConstraint("CK_ReviewExceptionRecords_Key", "\"Key\" ~ '^[0-9a-f]{64}$'"));

        builder.HasKey(r => r.Id);
        builder.Property(r => r.Key).IsRequired().HasColumnType("character(64)");
        builder.Property(r => r.Group).IsRequired().HasMaxLength(50);
        builder.Property(r => r.Kind).IsRequired().HasMaxLength(50);
        builder.Property(r => r.TestCode).IsRequired();
        builder.Property(r => r.Summary).IsRequired();
        builder.Property(r => r.DetailsJson).IsRequired();
        
        builder.Property(r => r.Comment).HasMaxLength(1000);
        builder.Property(r => r.TickedAtUtc).IsRequired();

        builder.HasOne(r => r.List).WithMany(l => l.Records).HasForeignKey(r => r.ReviewExceptionListId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(r => r.TestOrder).WithMany().HasForeignKey(r => r.TestOrderId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(r => r.Tick).WithMany().HasForeignKey(r => r.ReviewExceptionTickId).OnDelete(DeleteBehavior.Restrict);

        builder.HasIndex(r => new { r.ReviewExceptionListId, r.Key }).IsUnique();
        builder.HasIndex(r => r.TestOrderId);
        builder.HasIndex(r => r.ReviewExceptionTickId);
    }
}
