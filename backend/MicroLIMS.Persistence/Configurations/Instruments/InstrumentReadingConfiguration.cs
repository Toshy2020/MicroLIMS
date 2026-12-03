using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities.Instruments;

namespace MicroLIMS.Persistence.Configurations.Instruments;

public class InstrumentReadingConfiguration : IEntityTypeConfiguration<InstrumentReading>
{
    public void Configure(EntityTypeBuilder<InstrumentReading> builder)
    {
        builder.HasKey(r => r.Id);
        builder.Property(r => r.Kind).HasConversion<int>();
        builder.Property(r => r.Route).HasConversion<int>();
        builder.Property(r => r.ParseStatus).HasConversion<int>();
        builder.Property(r => r.RawFrame).IsRequired();
        builder.Property(r => r.RawSha256).IsRequired().HasMaxLength(64);
        builder.Property(r => r.ValueText).HasMaxLength(100);
        builder.Property(r => r.Value).HasPrecision(28, 10);
        builder.Property(r => r.Unit).HasMaxLength(20);
        builder.Property(r => r.InstrumentTimeText).HasMaxLength(100);

        builder.HasOne(r => r.Equipment)
            .WithMany()
            .HasForeignKey(r => r.EquipmentId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasOne(r => r.Agent)
            .WithMany()
            .HasForeignKey(r => r.AgentId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasOne(r => r.FormatVersion)
            .WithMany()
            .HasForeignKey(r => r.FormatVersionId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasIndex(r => new { r.EquipmentId, r.ReceivedAtUtc, r.Id });
        builder.HasIndex(r => r.RawSha256);
    }
}

public class InstrumentReadingUseConfiguration : IEntityTypeConfiguration<InstrumentReadingUse>
{
    public void Configure(EntityTypeBuilder<InstrumentReadingUse> builder)
    {
        builder.HasKey(u => u.Id);
        builder.Property(u => u.TargetEntity).IsRequired().HasMaxLength(100);
        builder.Property(u => u.FieldKey).IsRequired().HasMaxLength(100);

        builder.HasOne(u => u.Reading)
            .WithOne(r => r.Use)
            .HasForeignKey<InstrumentReadingUse>(u => u.ReadingId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasIndex(u => u.ReadingId).IsUnique();
        builder.HasIndex(u => new { u.TargetEntity, u.TargetId });
    }
}
