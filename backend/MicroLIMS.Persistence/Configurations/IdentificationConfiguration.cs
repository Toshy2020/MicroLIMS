using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Identification;

namespace MicroLIMS.Persistence.Configurations;

public sealed class IdentificationConfiguration :
    IEntityTypeConfiguration<Isolate>, IEntityTypeConfiguration<IdentificationAttempt>,
    IEntityTypeConfiguration<KitIdentification>, IEntityTypeConfiguration<VitekIdentification>,
    IEntityTypeConfiguration<OrganismNameMapping>, IEntityTypeConfiguration<IdentificationThreshold>,
    IEntityTypeConfiguration<SimpleTestResult>
{
    public void Configure(EntityTypeBuilder<OrganismNameMapping> builder)
    {
        builder.ToTable("OrganismNameMappings", t =>
        {
            t.HasCheckConstraint("CK_OrganismNameMappings_Identity", """num_nonnulls("OrganismId", "GenusOnly") = 1""");
            t.HasCheckConstraint("CK_OrganismNameMappings_Method", "\"Method\" IN (0, 1)");
        });
        builder.HasIndex(m => new { m.Method, m.NameKey }).IsUnique();
        builder.HasOne<Organism>().WithMany().HasForeignKey(m => m.OrganismId).OnDelete(DeleteBehavior.Restrict);
    }

    public void Configure(EntityTypeBuilder<IdentificationThreshold> builder)
    {
        builder.ToTable("IdentificationThresholds", t =>
        {
            t.HasCheckConstraint("CK_IdentificationThresholds_Method", """("Method" = 0 OR ("Method" = 1 AND "CardType" IS NULL))""");
            t.HasCheckConstraint("CK_IdentificationThresholds_Range", "\"MinConfidence\" BETWEEN 0 AND 100");
        });
        builder.HasIndex(t => new { t.Method, t.CardType }).IsUnique().AreNullsDistinct(false);
    }

    public void Configure(EntityTypeBuilder<Isolate> builder)
    {
        builder.Property(i => i.Id).ValueGeneratedOnAdd().UseIdentityByDefaultColumn();
        builder.ToTable("Isolates", table => table.HasCheckConstraint("CK_Isolates_ExactlyOneSource",
            """num_nonnulls("WorkflowStepResultId", "SampleLocationId") = 1"""));
        builder.HasIndex(i => i.Number).IsUnique();
        builder.HasOne<TestOrder>().WithMany().HasForeignKey(i => i.TestOrderId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<Isolate>().WithMany().HasForeignKey(i => i.ParentIsolateId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<User>().WithMany().HasForeignKey(i => i.PickedByUserId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<User>().WithMany().HasForeignKey(i => i.VoidedByUserId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<IdentificationAttempt>().WithMany()
            .HasForeignKey(i => new { i.FinalAttemptId, IsolateId = i.Id })
            .HasPrincipalKey(a => new { a.Id, a.IsolateId }).OnDelete(DeleteBehavior.Restrict);
    }

    // PostgreSQL enforces provenance through the composite foreign keys. The
    // in-memory model has no relational constraints on legacy source records.
    internal static void ConfigureSourceKeys(EntityTypeBuilder<Isolate> builder)
    {
        builder.HasOne<WorkflowStepResult>().WithMany()
            .HasForeignKey(i => new { i.WorkflowStepResultId, i.TestOrderId })
            .HasPrincipalKey(s => new { s.Id, s.TestOrderId }).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<SampleLocation>().WithMany()
            .HasForeignKey(i => new { i.SampleLocationId, i.TestOrderId })
            .HasPrincipalKey(s => new { s.Id, s.TestOrderId }).OnDelete(DeleteBehavior.Restrict);
    }

    public void Configure(EntityTypeBuilder<IdentificationAttempt> builder)
    {
        builder.ToTable("IdentificationAttempts", table =>
        {
            table.HasCheckConstraint("CK_IdentificationAttempts_ConfidenceRange", "\"Confidence\" BETWEEN 0 AND 100");
            table.HasCheckConstraint("CK_IdentificationAttempts_ChoiceAttribution",
                "\"AnalystChoice\" IS NULL OR (\"ChosenByUserId\" IS NOT NULL AND \"ChoiceReason\" ~ '[^[:space:]]' AND \"ChoiceReason\" IS NOT NULL AND (\"AnalystChoice\" <> 3 OR (\"ChosenGenus\" IS NOT NULL AND \"ChosenGenus\" ~ '[^[:space:]]')))");
        });
        builder.HasOne<Isolate>().WithMany().HasForeignKey(a => a.IsolateId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<Organism>().WithMany().HasForeignKey(a => a.OrganismId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<User>().WithMany().HasForeignKey(a => a.RecordedByUserId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<User>().WithMany().HasForeignKey(a => a.ChosenByUserId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<User>().WithMany().HasForeignKey(a => a.ConfirmedByUserId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<InstrumentIngestVersion>().WithMany().HasForeignKey(a => a.IngestVersionId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(a => a.Kit).WithOne().HasForeignKey<KitIdentification>(d => d.IdentificationAttemptId).OnDelete(DeleteBehavior.Restrict);
        builder.HasOne(a => a.Vitek).WithOne().HasForeignKey<VitekIdentification>(d => d.IdentificationAttemptId).OnDelete(DeleteBehavior.Restrict);
        builder.HasMany(a => a.SimpleTests).WithOne().HasForeignKey(d => d.IdentificationAttemptId).OnDelete(DeleteBehavior.Restrict);
    }

    public void Configure(EntityTypeBuilder<KitIdentification> builder) => builder.ToTable("KitIdentifications", table => table.HasCheckConstraint("CK_KitIdentifications_PercentIdRange",
            "\"PercentId\" BETWEEN 0 AND 100"));

    public void Configure(EntityTypeBuilder<VitekIdentification> builder) => builder.ToTable("VitekIdentifications", table => table.HasCheckConstraint("CK_VitekIdentifications_ProbabilityRange",
            "\"Probability\" BETWEEN 0 AND 100"));

    public void Configure(EntityTypeBuilder<SimpleTestResult> builder)
    {
        builder.ToTable("SimpleTestResults");
        builder.HasIndex(d => new { d.IdentificationAttemptId, d.TestType }).IsUnique();
    }
}
