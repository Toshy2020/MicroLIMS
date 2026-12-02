using MicroLIMS.Application.DTOs.PublicV1;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services.PublicApi;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Persistence.DbContext;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public sealed class PublicV1QueryTests
{
    [Fact]
    public void Archives_without_frozen_attribution_are_hidden_from_customer_accounts()
    {
        var archive = new ArchivedRecord { DocumentId = "SAMPLE-1" };
        var archives = new[] { archive }.AsQueryable();
        var customer = new PublicApiPrincipal(1, 1, ServiceAccountType.Customer, 42);
        var internalAccount = new PublicApiPrincipal(2, 2, ServiceAccountType.Internal, null);

        Assert.Empty(PublicV1Query.ApplyArchiveCustomerPredicate(archives, customer));
        Assert.Same(archive, Assert.Single(PublicV1Query.ApplyArchiveCustomerPredicate(archives, internalAccount)));
    }

    [Fact]
    public void Sample_scope_and_approved_result_projection_translate_on_npgsql()
    {
        using var db = new MicroLimsDbContext(new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseNpgsql("Host=unused;Database=unused").Options);
        var scope = new PublicApiScope(db);
        var principal = new PublicApiPrincipal(1, 1, ServiceAccountType.Internal, null);
        var samples = scope.ApplySamples(db.Samples.AsNoTracking(), principal);
        var sampleSql = samples.ToQueryString();
        Assert.Contains("ServiceAccountScopes", sampleSql);
        Assert.Contains("DocumentSections", sampleSql);
        Assert.Contains("PendingTargetSectionIds", sampleSql);

        var resultSql = PublicV1Query.ProjectResults(db,
            scope.ApplySamples(db.Samples.AsNoTracking(), principal, PublicApiResource.Results),
            scope.AllowedSections(principal, PublicApiResource.Results)).ToQueryString();
        Assert.Contains("ServiceAccountScopes", resultSql);
        Assert.Contains("SampleSectionSignoffs", resultSql);
        Assert.Contains("IsInvalidated", resultSql);
    }

    [Fact]
    public void Domain_to_v1_enum_mappings_preserve_the_pinned_public_values()
    {
        AssertMapping<PublicSampleCategory, SampleCategory>(
            "FinishedProduct", "RawMaterial", "PackagingMaterial", "Water", "EnvironmentalMonitoring", "AfterCleaning", "GPT");
        AssertMapping<PublicSampleStatus, SampleStatus>(
            "Received", "InTesting", "UnderReview", "UnderApproval", "Approved", "Rejected", "RetestRequested", "Cancelled", "Voided");
        AssertMapping<PublicSampleDecision, ApprovalDecision>(
            "Approve", "Reject", "RetestRetainedSample", "NewSampleRequest", "Investigation", "OOSInvestigation");
        AssertMapping<PublicResultConformance, ResultConformance>("Conforms", "DoesNotConform", "LimitsNotConfigured", "NoResult");
    }

    private static void AssertMapping<TPublic, TDomain>(params string[] names)
        where TPublic : struct, Enum where TDomain : struct, Enum
    {
        for (var index = 0; index < names.Length; index++)
        {
            Assert.Equal(index, Convert.ToInt32(Enum.Parse<TPublic>(names[index])));
            Assert.Equal(index, Convert.ToInt32(Enum.Parse<TDomain>(names[index])));
        }
    }
}
