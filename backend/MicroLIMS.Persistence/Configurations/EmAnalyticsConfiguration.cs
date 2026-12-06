using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities;

namespace MicroLIMS.Persistence.Configurations;

public class EmAnalyticsConfiguration :
    IEntityTypeConfiguration<EmGrade>, IEntityTypeConfiguration<EmGradeMapping>,
    IEntityTypeConfiguration<EmGradeMappingCompletion>, IEntityTypeConfiguration<EmArea>,
    IEntityTypeConfiguration<EmAreaDrawing>, IEntityTypeConfiguration<EmMarker>
{
    public void Configure(EntityTypeBuilder<EmGrade> builder)
    {
        builder.Property(x => x.Name).HasMaxLength(150);
        builder.HasIndex(x => x.Name).IsUnique();
        builder.Property(x => x.Version).IsRowVersion();
    }

    public void Configure(EntityTypeBuilder<EmGradeMapping> builder)
    {
        builder.HasKey(x => x.Text);
        builder.HasOne<EmGrade>().WithMany().HasForeignKey(x => x.GradeId).OnDelete(DeleteBehavior.Restrict);
    }

    public void Configure(EntityTypeBuilder<EmGradeMappingCompletion> builder)
    {
        builder.Property(x => x.Id).ValueGeneratedNever();
        builder.ToTable(table => table.HasCheckConstraint("CK_EmGradeMappingCompletions_Singleton", "\"Id\" = 1"));
    }

    public void Configure(EntityTypeBuilder<EmArea> builder)
    {
        builder.Property(x => x.Name).HasMaxLength(150);
        builder.HasOne<DocumentSection>().WithMany().HasForeignKey(x => x.SectionId).OnDelete(DeleteBehavior.Restrict);
        builder.Property(x => x.Version).IsRowVersion();
    }

    public void Configure(EntityTypeBuilder<EmAreaDrawing> builder)
    {
        builder.HasOne<EmArea>().WithMany().HasForeignKey(x => x.AreaId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<User>().WithMany().HasForeignKey(x => x.UploadedByUserId).OnDelete(DeleteBehavior.Restrict);
        builder.HasIndex(x => new { x.AreaId, x.VersionNo }).IsUnique();
        builder.Property(x => x.Sha256).HasMaxLength(64);
        builder.Property(x => x.ContentType).HasMaxLength(32);
    }

    public void Configure(EntityTypeBuilder<EmMarker> builder)
    {
        builder.HasOne<EmArea>().WithMany().HasForeignKey(x => x.AreaId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<Room>().WithMany().HasForeignKey(x => x.RoomId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<WaterSamplingPoint>().WithMany().HasForeignKey(x => x.WaterSamplingPointId).OnDelete(DeleteBehavior.Restrict);
        builder.HasIndex(x => new { x.AreaId, x.RoomId }).IsUnique();
        builder.HasIndex(x => new { x.AreaId, x.WaterSamplingPointId }).IsUnique();
        builder.Property(x => x.Version).IsRowVersion();
        builder.ToTable(table =>
        {
            table.HasCheckConstraint("CK_EmMarkers_Target", """("RoomId" IS NULL) <> ("WaterSamplingPointId" IS NULL)""");
            table.HasCheckConstraint("CK_EmMarkers_Position", "\"X\" BETWEEN 0 AND 1 AND \"Y\" BETWEEN 0 AND 1");
        });
    }
}
