using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public class SampleReviewApprovalMeaningPostgresTests(PostgresTestFixture fixture)
{
    [PostgresFact]
    [Trait("Requirement", "FS-REV-001")]
    [Trait("Requirement", "FS-REV-004")]
    public async Task Review_then_approval_persist_the_statements_served_before_each_signature()
    {
        var seed = new ActionGuardScenarios(fixture);
        var section = await seed.SectionAsync();
        var reviewer = await seed.ReviewerAsync(section);
        var head = await seed.HeadAsync(section);
        var sampleId = (await seed.UnderReviewAsync(section)).Sample.Id;

        async Task<SampleSummaryDto> LoadAsync()
        {
            await using var read = fixture.CreateDbContext();
            return Assert.IsType<SampleSummaryDto>(await TestServiceFactory.SampleSummary(read).GetSummaryAsync(sampleId, [section.Id]));
        }

        var beforeReview = await LoadAsync();
        await using (var act = fixture.CreateDbContext())
        {
            act.CurrentUserId = reviewer.Id;
            await Assert.ThrowsAsync<SignatureVerificationException>(() => TestServiceFactory.SampleReview(act)
                .CompleteReviewAsync(sampleId, reviewer.Id, "wrong password", null, null, section.Id));
        }
        await using (var verify = fixture.CreateDbContext())
            Assert.False(await verify.ElectronicSignatures.AsNoTracking().AnyAsync(x => x.EntityType == "Sample" && x.EntityId == sampleId));

        await using (var act = fixture.CreateDbContext())
        {
            act.CurrentUserId = reviewer.Id;
            await TestServiceFactory.SampleReview(act).CompleteReviewAsync(sampleId, reviewer.Id, ActionGuardScenarios.Password, null, null, section.Id);
        }
        await VerifyAsync(beforeReview.ReviewSignature, beforeReview.Version, reviewer.Id, SampleStatus.UnderReview, SampleStatus.UnderApproval);

        var beforeApproval = await LoadAsync();
        await using (var act = fixture.CreateDbContext())
        {
            act.CurrentUserId = head.Id;
            await TestServiceFactory.SampleApproval(act).DecideAsync(sampleId, head.Id, ActionGuardScenarios.Password,
                ApprovalDecision.Approve, null, null, sectionId: section.Id);
        }
        await VerifyAsync(beforeApproval.DecisionSignatures["Approve"], beforeApproval.Version, head.Id, SampleStatus.UnderApproval, SampleStatus.Approved);

        async Task VerifyAsync(SampleSignatureMeaning served, uint previousVersion, int userId, SampleStatus previous, SampleStatus current)
        {
            await using var verify = fixture.CreateDbContext();
            var signature = await verify.ElectronicSignatures.AsNoTracking().SingleAsync(x =>
                x.EntityType == "Sample" && x.EntityId == sampleId && x.UserId == userId);
            Assert.Equal(served.Meaning, signature.MeaningOfSignature.ToString());
            Assert.Equal(served.MeaningText, ReportVocabulary.SignatureMeaning(signature.MeaningOfSignature.ToString()));
            var sample = await verify.Samples.AsNoTracking().SingleAsync(x => x.Id == sampleId);
            Assert.Equal(current, sample.Status);
            Assert.Equal(userId, current == SampleStatus.Approved ? sample.ApprovedByUserId : sample.ReviewedByUserId);
            Assert.NotEqual(previousVersion, sample.Version);
            var signoff = await verify.SampleSectionSignoffs.AsNoTracking().SingleAsync(x => x.SampleId == sampleId && x.SectionId == section.Id);
            var approved = current == SampleStatus.Approved;
            Assert.Equal(signature.Id, approved ? signoff.ApprovalSignatureId : signoff.ReviewSignatureId);
            Assert.Equal(approved ? SectionSignoffStatus.Approved : SectionSignoffStatus.UnderApproval, signoff.Status);
            Assert.Equal(userId, approved ? signoff.ApprovedByUserId : signoff.ReviewedByUserId);
            var signedAt = Assert.IsType<DateTime>(approved ? signoff.ApprovedAt : signoff.ReviewedAt);
            Assert.Equal(signedAt, approved ? sample.ApprovedAt : sample.ReviewedAt);
            Assert.Equal(DateTimeKind.Utc, signedAt.Kind);
            Assert.Equal(DateTimeKind.Utc, signature.SignedAt.Kind);
            var audit = await verify.AuditLogs.AsNoTracking().SingleAsync(a => a.EntityName == nameof(Sample)
                && a.EntityId == sampleId.ToString() && a.Action == "Update" && a.UserId == userId);
            using var before = JsonDocument.Parse(Assert.IsType<string>(audit.PreviousValue));
            using var after = JsonDocument.Parse(Assert.IsType<string>(audit.NewValue));
            Assert.Equal((int)previous, before.RootElement.GetProperty(nameof(Sample.Status)).GetInt32());
            Assert.Equal((int)current, after.RootElement.GetProperty(nameof(Sample.Status)).GetInt32());
        }
    }
}
