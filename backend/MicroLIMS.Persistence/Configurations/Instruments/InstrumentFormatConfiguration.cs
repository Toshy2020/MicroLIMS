using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities.Instruments;

namespace MicroLIMS.Persistence.Configurations.Instruments;

public class InstrumentFormatConfiguration : IEntityTypeConfiguration<InstrumentFormat>
{
    public void Configure(EntityTypeBuilder<InstrumentFormat> builder)
    {
        builder.HasKey(f => f.Id);
        builder.Property(f => f.Name).IsRequired().HasMaxLength(200);
        builder.Property(f => f.Kind).HasConversion<int>();
        builder.HasIndex(f => f.Name).IsUnique();
    }
}

public class InstrumentFormatVersionConfiguration : IEntityTypeConfiguration<InstrumentFormatVersion>
{
    public void Configure(EntityTypeBuilder<InstrumentFormatVersion> builder)
    {
        builder.HasKey(v => v.Id);
        builder.Property(v => v.ParserKey).IsRequired().HasMaxLength(50);
        builder.Property(v => v.ConfigJson).IsRequired().HasColumnType("jsonb");

        builder.HasOne(v => v.Format)
            .WithMany(f => f.Versions)
            .HasForeignKey(v => v.FormatId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasIndex(v => new { v.FormatId, v.VersionNo }).IsUnique();
    }
}
