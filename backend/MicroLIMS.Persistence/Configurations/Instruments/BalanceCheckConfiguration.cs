using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities.Instruments;

namespace MicroLIMS.Persistence.Configurations.Instruments;

public class BalanceCheckConfigConfiguration : IEntityTypeConfiguration<BalanceCheckConfig>
{
    public void Configure(EntityTypeBuilder<BalanceCheckConfig> builder)
    {
        builder.HasKey(c => c.Id);

        builder.HasOne(c => c.Equipment)
            .WithMany()
            .HasForeignKey(c => c.EquipmentId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasIndex(c => c.EquipmentId).IsUnique();
    }
}

public class BalanceCheckWeightConfiguration : IEntityTypeConfiguration<BalanceCheckWeight>
{
    public void Configure(EntityTypeBuilder<BalanceCheckWeight> builder)
    {
        builder.HasKey(w => w.Id);
        builder.Property(w => w.Nominal).HasPrecision(28, 10);
        builder.Property(w => w.Unit).IsRequired().HasMaxLength(20);
        builder.Property(w => w.LimitType).HasConversion<int>();
        builder.Property(w => w.Limit).HasPrecision(28, 10);
        builder.Property(w => w.IsActive).HasDefaultValue(true).ValueGeneratedNever();

        builder.HasOne(w => w.Config)
            .WithMany(c => c.Weights)
            .HasForeignKey(w => w.ConfigId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasIndex(w => new { w.ConfigId, w.DisplayOrder });
    }
}

public class BalanceCheckRecordConfiguration : IEntityTypeConfiguration<BalanceCheckRecord>
{
    public void Configure(EntityTypeBuilder<BalanceCheckRecord> builder)
    {
        builder.HasKey(r => r.Id);

        builder.HasOne(r => r.Equipment)
            .WithMany()
            .HasForeignKey(r => r.EquipmentId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasOne(r => r.Signature)
            .WithMany()
            .HasForeignKey(r => r.SignatureId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasIndex(r => new { r.EquipmentId, r.LabDate, r.Passed });
        builder.HasIndex(r => r.SignatureId);
    }
}

public class BalanceCheckResultConfiguration : IEntityTypeConfiguration<BalanceCheckResult>
{
    public void Configure(EntityTypeBuilder<BalanceCheckResult> builder)
    {
        builder.HasKey(r => r.Id);
        builder.Property(r => r.Value).HasPrecision(28, 10);
        builder.Property(r => r.Unit).IsRequired().HasMaxLength(20);

        builder.HasOne(r => r.Record)
            .WithMany(rec => rec.Results)
            .HasForeignKey(r => r.RecordId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasOne(r => r.Weight)
            .WithMany()
            .HasForeignKey(r => r.WeightId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.OwnsOne(r => r.Provenance, p =>
        {
            p.Property(v => v.Source).HasConversion<int>();
            p.Property(v => v.Route).HasConversion<int?>();
            p.Property(v => v.ManualReason).HasMaxLength(1000);
        });
        builder.Navigation(r => r.Provenance).IsRequired();

        builder.HasIndex(r => r.RecordId);
        builder.HasIndex(r => r.WeightId);
    }
}
