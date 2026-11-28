using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities;

namespace MicroLIMS.Persistence.Configurations;

public class InstrumentAgentEquipmentConfiguration : IEntityTypeConfiguration<InstrumentAgentEquipment>
{
    public void Configure(EntityTypeBuilder<InstrumentAgentEquipment> builder)
    {
        builder.HasKey(l => l.Id);

        builder.HasOne(l => l.InstrumentAgent)
            .WithMany(a => a.EquipmentLinks)
            .HasForeignKey(l => l.InstrumentAgentId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasOne(l => l.Equipment)
            .WithMany()
            .HasForeignKey(l => l.EquipmentId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasIndex(l => new { l.InstrumentAgentId, l.EquipmentId }).IsUnique();
        builder.HasIndex(l => l.EquipmentId);
    }
}
