using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities;

namespace MicroLIMS.Persistence.Configurations;

public class MediaEvaluationPhotoSettingConfiguration : IEntityTypeConfiguration<MediaEvaluationPhotoSetting>
{
    public void Configure(EntityTypeBuilder<MediaEvaluationPhotoSetting> builder)
    {
        builder.ToTable("MediaEvaluationPhotoSettings");
        builder.HasKey(s => s.Id);
        builder.HasIndex(s => new { s.SectionId, s.EvaluationType }).IsUnique();
        builder.HasOne(s => s.Section).WithMany().HasForeignKey(s => s.SectionId).OnDelete(DeleteBehavior.Restrict);
    }
}
