using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using MicroLIMS.Domain.Entities.Erp;

namespace MicroLIMS.Persistence.Configurations.Erp;

public class ErpMappingConfiguration :
    IEntityTypeConfiguration<ErpPlantMapping>,
    IEntityTypeConfiguration<ErpCategoryMapping>,
    IEntityTypeConfiguration<ErpDecisionMapping>,
    IEntityTypeConfiguration<ErpCharacteristicMapping>
{
    public void Configure(EntityTypeBuilder<ErpPlantMapping> builder)
    {
        builder.HasKey(m => m.Id);
        builder.Property(m => m.Plant).IsRequired().HasMaxLength(50);

        builder.HasOne(m => m.Section)
            .WithMany()
            .HasForeignKey(m => m.SectionId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasIndex(m => new { m.Plant, m.SectionId }).IsUnique();
    }

    public void Configure(EntityTypeBuilder<ErpCategoryMapping> builder)
    {
        builder.HasKey(m => m.Id);
        builder.Property(m => m.SapCategory).IsRequired().HasMaxLength(50);
        builder.Property(m => m.SampleCategory).HasConversion<int>();

        builder.HasIndex(m => m.SapCategory).IsUnique();
    }

    public void Configure(EntityTypeBuilder<ErpDecisionMapping> builder)
    {
        builder.HasKey(m => m.Id);
        builder.Property(m => m.Decision).IsRequired().HasMaxLength(50);
        builder.Property(m => m.SapCode).IsRequired().HasMaxLength(50);

        builder.HasIndex(m => m.Decision).IsUnique();
    }

    public void Configure(EntityTypeBuilder<ErpCharacteristicMapping> builder)
    {
        builder.HasKey(m => m.Id);
        builder.Property(m => m.TestCode).IsRequired().HasMaxLength(50);
        builder.Property(m => m.ParameterName).HasMaxLength(200);
        builder.Property(m => m.Characteristic).IsRequired().HasMaxLength(100);

        // Two partial unique indexes so null ParameterName behaves as one distinct slot per TestCode.
        builder.HasIndex(m => m.TestCode)
            .IsUnique()
            .HasFilter("\"ParameterName\" IS NULL")
            .HasDatabaseName("IX_ErpCharacteristicMappings_TestCode_NullParam");

        builder.HasIndex(m => new { m.TestCode, m.ParameterName })
            .IsUnique()
            .HasFilter("\"ParameterName\" IS NOT NULL")
            .HasDatabaseName("IX_ErpCharacteristicMappings_TestCode_ParameterName");
    }
}
