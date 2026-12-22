using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities;

namespace MicroLIMS.Persistence.Configurations;

public class IncubationLocationConfiguration : IEntityTypeConfiguration<IncubationLocation>
{
    public void Configure(EntityTypeBuilder<IncubationLocation> builder)
    {
        builder.HasKey(l => l.Id);

        // A location is covered by an incubation once.
        builder.HasIndex(l => new { l.IncubationId, l.SampleLocationId }).IsUnique();
        builder.HasIndex(l => l.SampleLocationId);

        builder.HasOne(l => l.Incubation)
            .WithMany(i => i.CoveredLocations)
            .HasForeignKey(l => l.IncubationId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasOne(l => l.SampleLocation)
            .WithMany()
            .HasForeignKey(l => l.SampleLocationId)
            .OnDelete(DeleteBehavior.Restrict);
    }
}
