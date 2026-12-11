using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities;

namespace MicroLIMS.Persistence.Configurations;

// Append-only (trigger trg_reviewexceptionlists_immutable): the list a review signature was signed over.
public class ReviewExceptionListConfiguration : IEntityTypeConfiguration<ReviewExceptionList>
{
    public void Configure(EntityTypeBuilder<ReviewExceptionList> builder)
    {
        builder.ToTable("ReviewExceptionLists", t =>
        {
            t.HasCheckConstraint("CK_ReviewExceptionLists_ListSha256", "\"ListSha256\" ~ '^[0-9a-f]{64}$'");
            t.HasCheckConstraint("CK_ReviewExceptionLists_ExceptionCount", "\"ExceptionCount\" >= 0");
        });

        builder.HasKey(l => l.Id);
        builder.Property(l => l.ListSha256).IsRequired().HasColumnType("character(64)");
        builder.Property(l => l.RecordedAtUtc).IsRequired();

        builder.HasOne(l => l.ReviewSignature).WithMany().HasForeignKey(l => l.ReviewSignatureId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(l => l.Sample).WithMany().HasForeignKey(l => l.SampleId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(l => l.Section).WithMany().HasForeignKey(l => l.SectionId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(l => l.ReviewerUser).WithMany().HasForeignKey(l => l.ReviewerUserId).OnDelete(DeleteBehavior.Restrict);

        // One list per review signature.
        builder.HasIndex(l => l.ReviewSignatureId).IsUnique();
        builder.HasIndex(l => new { l.SampleId, l.SectionId });
        builder.HasIndex(l => l.SectionId);
        builder.HasIndex(l => l.ReviewerUserId);
    }
}
