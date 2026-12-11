using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities;

namespace MicroLIMS.Persistence.Configurations;

public class ReviewSectionSettingConfiguration : IEntityTypeConfiguration<ReviewSectionSetting>
{
    public void Configure(EntityTypeBuilder<ReviewSectionSetting> builder)
    {
        builder.ToTable("ReviewSectionSettings", t =>
            t.HasCheckConstraint("CK_ReviewSectionSettings_NearExpiryDays", "\"NearExpiryDays\" IS NULL OR (\"NearExpiryDays\" >= 1 AND \"NearExpiryDays\" <= 365)"));

        builder.HasKey(s => s.Id);
        builder.Property(s => s.UpdatedAtUtc).IsRequired();

        builder.HasOne(s => s.Section)
            .WithMany()
            .HasForeignKey(s => s.SectionId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasOne(s => s.UpdatedByUser)
            .WithMany()
            .HasForeignKey(s => s.UpdatedByUserId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasIndex(s => s.SectionId).IsUnique().HasDatabaseName("IX_ReviewSectionSettings_SectionId");
        builder.HasIndex(s => s.UpdatedByUserId);
    }
}
