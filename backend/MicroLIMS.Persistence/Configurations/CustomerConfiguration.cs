using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Entities.PublicApi;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace MicroLIMS.Persistence.Configurations;

public sealed class CustomerConfiguration :
    IEntityTypeConfiguration<Customer>,
    IEntityTypeConfiguration<Sample>,
    IEntityTypeConfiguration<ExpectedSample>,
    IEntityTypeConfiguration<IntegrationClient>
{
    public void Configure(EntityTypeBuilder<Customer> builder)
    {
        builder.Property(c => c.Code).HasMaxLength(50).IsRequired();
        builder.Property(c => c.Name).HasMaxLength(200).IsRequired();
        builder.HasIndex(c => c.Code).IsUnique();
        builder.ToTable(table => table.HasCheckConstraint("CK_Customers_Code_Uppercase", """ "Code" = upper("Code") """));
    }

    public void Configure(EntityTypeBuilder<Sample> builder) =>
        builder.HasOne<Customer>().WithMany().HasForeignKey(s => s.CustomerId).OnDelete(DeleteBehavior.Restrict);

    public void Configure(EntityTypeBuilder<ExpectedSample> builder) =>
        builder.HasOne<Customer>().WithMany().HasForeignKey(s => s.CustomerId).OnDelete(DeleteBehavior.Restrict);

    public void Configure(EntityTypeBuilder<IntegrationClient> builder) =>
        builder.HasOne<Customer>().WithMany().HasForeignKey(c => c.CustomerId).OnDelete(DeleteBehavior.Restrict);
}
