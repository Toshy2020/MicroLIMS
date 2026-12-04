using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Stability;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace MicroLIMS.Persistence.Configurations;

public sealed class StabilityChamberConfiguration : IEntityTypeConfiguration<ChamberConditionAssignment>,
    IEntityTypeConfiguration<StabilityUnitMove>, IEntityTypeConfiguration<StabilityDiscontinuation>
{
    public void Configure(EntityTypeBuilder<ChamberConditionAssignment> b)
    {
        b.HasIndex(x => x.EquipmentId, "IX_ChamberConditionAssignments_OpenEquipment").IsUnique().HasFilter(""" "ToUtc" IS NULL """);
        b.HasOne<Equipment>().WithMany().HasForeignKey(x => x.EquipmentId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<StorageCondition>().WithMany().HasForeignKey(x => x.StorageConditionId).OnDelete(DeleteBehavior.Restrict);
    }

    public void Configure(EntityTypeBuilder<StabilityUnitMove> b)
    {
        b.Property(x => x.Reason).HasMaxLength(4000);
        b.HasOne<StabilityPlacement>().WithMany().HasForeignKey(x => x.PlacementId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<Equipment>().WithMany().HasForeignKey(x => x.FromEquipmentId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<Equipment>().WithMany().HasForeignKey(x => x.ToEquipmentId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<User>().WithMany().HasForeignKey(x => x.MovedByUserId).OnDelete(DeleteBehavior.Restrict);
        b.ToTable(t => t.HasCheckConstraint("CK_StabilityUnitMoves_Units", """ "Units" > 0 AND "FromEquipmentId" <> "ToEquipmentId" """));
    }

    public void Configure(EntityTypeBuilder<StabilityDiscontinuation> b)
    {
        b.Property(x => x.Reason).HasMaxLength(4000);
        b.HasOne<StabilityProtocol>().WithMany().HasForeignKey(x => x.ProtocolId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<StabilityBatch>().WithMany().HasForeignKey(x => x.BatchId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<StabilityStudyCondition>().WithMany().HasForeignKey(x => x.StudyConditionId).OnDelete(DeleteBehavior.Restrict);
        b.HasOne<ElectronicSignature>().WithMany().HasForeignKey(x => x.SignatureId).OnDelete(DeleteBehavior.Restrict);
    }
}
