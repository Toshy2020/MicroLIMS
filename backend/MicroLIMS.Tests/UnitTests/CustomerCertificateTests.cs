using MicroLIMS.Application.Abstractions.Pdf;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Application.Services.SystemSettings;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.PublicApi;
using MicroLIMS.Infrastructure.Pdf;
using MicroLIMS.Infrastructure.Word;
using MicroLIMS.Persistence.DbContext;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public class CustomerCertificateTests
{
    [Theory]
    [InlineData(null, false)]
    [InlineData("false", false)]
    [InlineData("true", true)]
    public async Task Certificate_and_report_show_customer_only_when_enabled(string? configured, bool showCustomer)
    {
        var options = new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        const string name = "Contract giver";
        int sampleId;
        await using (var arrange = new MicroLimsDbContext(options))
        {
            var customer = new Customer { Code = "CONTRACT", Name = name };
            arrange.Customers.Add(customer);
            await arrange.SaveChangesAsync();
            var sample = new Sample
            {
                ReferenceNumber = "CERT-1",
                CustomerId = customer.Id,
                CauseOfTesting = new CauseOfTesting { Name = "Routine" }
            };
            arrange.Samples.Add(sample);
            await arrange.SaveChangesAsync();
            sampleId = sample.Id;
        }

        var config = new ConfigurationBuilder().AddInMemoryCollection(
            new Dictionary<string, string?> { [SystemSettingKeys.CertificatesShowCustomer] = configured }).Build();
        await using var act = new MicroLimsDbContext(options);
        var settings = new SystemSettingsReader(act, new SystemSettingsCache(), config);
        var summary = new SampleSummaryService(act, new PdfGenerator(), new WordGenerator(),
            TestServiceFactory.ReviewGate(act), new OosGate(act, new OosOpeningRule(act)), settings: settings);

        var certificate = Assert.IsType<MicroLIMS.Application.DTOs.SampleSummaryDto>(
            await summary.GetCertificateSummaryAsync(sampleId, sectionIds: null));
        var report = Assert.IsType<ReportDocument>(await summary.BuildReportDocumentAsync(sampleId));
        var identity = Assert.Single(report.Blocks.OfType<TwoColumnBlock>());
        Assert.Equal(showCustomer ? name : null, certificate.CustomerName);
        Assert.Equal(showCustomer ? name : null, certificate.Certificate.CustomerName);
        Assert.Equal(showCustomer, identity.Left.Contains(("Customer", name)));
        Assert.Equal(showCustomer, SampleSummaryService.BuildReportLines(certificate).Contains($"Customer: {name}"));
    }
}
