using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities;

namespace MicroLIMS.Persistence.Configurations;

public sealed class EmTrendConfiguration :
    IEntityTypeConfiguration<EmSeason>, IEntityTypeConfiguration<EmTrendRule>,
    IEntityTypeConfiguration<EmTrendRuleVersion>, IEntityTypeConfiguration<EmTrendFiring>,
    IEntityTypeConfiguration<SampleLocationTrendFlag>, IEntityTypeConfiguration<EmTrendEvaluationRequest>,
    IEntityTypeConfiguration<EmTrendNotificationDelivery>
{
    public void Configure(EntityTypeBuilder<EmTrendNotificationDelivery> builder)
    {
        builder.Property(d => d.EventType).HasMaxLength(100);
        builder.Property(d => d.DedupKey).HasMaxLength(150);
        builder.Property(d => d.LastError).HasMaxLength(500);
        builder.HasIndex(d => d.DedupKey).IsUnique();
        builder.HasIndex(d => new { d.DeliveredAtUtc, d.Attempts, d.Id });
        builder.HasOne<DocumentSection>().WithMany().HasForeignKey(d => d.SectionId).OnDelete(DeleteBehavior.Restrict);
    }

    public void Configure(EntityTypeBuilder<EmSeason> builder)
    {
        builder.Property(s => s.Version).IsRowVersion();
        builder.Property(s => s.Name).HasMaxLength(150);
        builder.HasIndex(s => new { s.SectionId, s.Name }).IsUnique();
        builder.HasOne<DocumentSection>().WithMany().HasForeignKey(s => s.SectionId).OnDelete(DeleteBehavior.Restrict);
        builder.ToTable(t => t.HasCheckConstraint("CK_EmSeasons_Months", """
            "StartMonth" BETWEEN 1 AND 12 AND "EndMonth" BETWEEN 1 AND 12
            """));
    }

    public void Configure(EntityTypeBuilder<EmTrendRule> builder)
    {
        builder.Property(r => r.Version).IsRowVersion();
        builder.Property(r => r.TestType).HasMaxLength(100);
        builder.HasOne<EmGrade>().WithMany().HasForeignKey(r => r.GradeId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<Room>().WithMany().HasForeignKey(r => r.RoomId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<DocumentSection>().WithMany().HasForeignKey(r => r.SectionId).OnDelete(DeleteBehavior.Restrict);
    }

    public void Configure(EntityTypeBuilder<EmTrendRuleVersion> builder)
    {
        builder.HasOne(v => v.Rule).WithMany().HasForeignKey(v => v.RuleId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<User>().WithMany().HasForeignKey(v => v.CreatedByUserId).OnDelete(DeleteBehavior.Restrict);
        builder.HasIndex(v => new { v.RuleId, v.VersionNo }).IsUnique();
        builder.HasIndex(v => new { v.RuleId, v.EffectiveFrom }).IsUnique();
    }

    public void Configure(EntityTypeBuilder<EmTrendFiring> builder)
    {
        builder.Property(f => f.PatternKey).HasMaxLength(64);
        builder.Property(f => f.TestType).HasMaxLength(100);
        builder.HasOne<EmTrendRuleVersion>().WithMany().HasForeignKey(f => f.RuleVersionId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<Room>().WithMany().HasForeignKey(f => f.RoomId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<OosInvestigation>().WithMany().HasForeignKey(f => f.ExcursionReviewId).OnDelete(DeleteBehavior.Restrict);
        builder.HasIndex(f => new { f.RuleVersionId, f.RoomId, f.PatternKey }).IsUnique();
    }

    public void Configure(EntityTypeBuilder<SampleLocationTrendFlag> builder)
    {
        builder.HasOne<SampleLocation>().WithMany().HasForeignKey(f => f.SampleLocationId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(f => f.Firing).WithMany().HasForeignKey(f => f.FiringId).OnDelete(DeleteBehavior.Restrict);
        builder.HasIndex(f => new { f.SampleLocationId, f.FiringId }).IsUnique();
    }

    public void Configure(EntityTypeBuilder<EmTrendEvaluationRequest> builder)
    {
        builder.Property(r => r.Version).IsRowVersion();
        builder.Property(r => r.LastError).HasMaxLength(500);
        builder.HasOne<Sample>().WithMany().HasForeignKey(r => r.SampleId).OnDelete(DeleteBehavior.Restrict);
        builder.HasIndex(r => new { r.DoneAtUtc, r.Attempts, r.Id });
    }
}
