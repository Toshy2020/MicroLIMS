using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities;

namespace MicroLIMS.Persistence.Configurations;

public class IncubationMediumConfiguration : IEntityTypeConfiguration<IncubationMedium>
{
    public void Configure(EntityTypeBuilder<IncubationMedium> builder)
    {
        builder.HasKey(m => m.Id);

        // One medium per index of an incubation.
        builder.HasIndex(m => new { m.IncubationId, m.MediumIndex }).IsUnique();

        builder.HasOne(m => m.Incubation)
            .WithMany(i => i.ConfirmatoryMedia)
            .HasForeignKey(m => m.IncubationId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasOne(m => m.Material)
            .WithMany()
            .HasForeignKey(m => m.MaterialId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasOne(m => m.Media)
            .WithMany()
            .HasForeignKey(m => m.MediaId)
            .OnDelete(DeleteBehavior.Restrict);
    }
}
