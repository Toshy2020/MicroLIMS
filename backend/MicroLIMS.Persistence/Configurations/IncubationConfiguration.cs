using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities;

namespace MicroLIMS.Persistence.Configurations;

public class IncubationConfiguration : IEntityTypeConfiguration<Incubation>
{
    public const string OpenPerOrderStepIndex = "IX_Incubations_OpenPerOrderStep";

    public void Configure(EntityTypeBuilder<Incubation> builder)
    {
        builder.HasKey(i => i.Id);

        builder.HasOne(i => i.Media)
            .WithMany()
            .HasForeignKey(i => i.MediaId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasOne(i => i.IncubatorEquipment)
            .WithMany()
            .HasForeignKey(i => i.IncubatorEquipmentId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasOne(i => i.ParentIncubation)
            .WithMany()
            .HasForeignKey(i => i.ParentIncubationId)
            .OnDelete(DeleteBehavior.Restrict);

        // Matches the C# property initializer (= 1) - without this, the
        // migration's ALTER TABLE ADD COLUMN backfills existing rows with
        // the CLR-type default (0) instead, breaking the "StageNumber 1 =
        // a normal, non-transfer window" invariant for historical data.
        builder.Property(i => i.StageNumber).HasDefaultValue(1);

        // G45: a step of a test order has at most one open incubation. The start paths lock the test order and check
        // first (TestOrderLocks); this is the backstop for any path that does not. Rows without a test order (media
        // evaluations) and completed rows are outside it; stage 2 closes stage 1 in the same save that adds it.
        // Kept as its own index: the filtered one above does not serve lookups of an order's completed incubations.
        builder.HasIndex(i => i.TestOrderId);

        builder.HasIndex(i => new { i.TestOrderId, i.StepName })
            .IsUnique()
            .HasFilter("\"TestOrderId\" IS NOT NULL AND \"CompletedAt\" IS NULL")
            .HasDatabaseName(OpenPerOrderStepIndex);

    }
}
