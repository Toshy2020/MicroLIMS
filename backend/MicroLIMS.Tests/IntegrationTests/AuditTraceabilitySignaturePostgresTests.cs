using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public class AuditTraceabilitySignaturePostgresTests(PostgresTestFixture fixture)
{
    private const string Password = "Trace-sig-password-1";

    [PostgresFact]
    public async Task SampleChain_SignatureNodes_ShowSignerTitle_VocabularySentence_Role_AndOptionalReason()
    {
        int sampleId;
        int sigNoCommentId;
        int sigWithCommentId;
        string signerName = $"Trace Signer {TestData.Unique("TS")}";
        string roleName = $"Trace Role {TestData.Unique("TR")}";
        string commentText = "Verified all raw plates and incubation windows";
        var at = new DateTimeOffset(2026, 12, 2, 10, 30, 0, TimeSpan.Zero);

        await using (var arrange = fixture.CreateDbContext())
        {
            var scenario = TitrationScenario.Seed(arrange, new TitrationScenario.Options { ExistingUserId = fixture.SeededUserId });
            sampleId = scenario.Order.SampleId;

            var role = new Role { Name = roleName, Type = RoleType.Reviewer, IsActive = true };
            arrange.Roles.Add(role);
            await arrange.SaveChangesAsync();

            var user = new User
            {
                Username = TestData.Unique("ts_user"),
                FullName = signerName,
                RoleId = role.Id,
                PasswordHash = TestPasswords.Hash(Password),
                IsActive = true
            };
            arrange.Users.Add(user);
            await arrange.SaveChangesAsync();

            var sigService = new ElectronicSignatureService(arrange, new FixedTimeProvider(at));
            var s1 = await sigService.SignAsync(user.Id, Password, SignatureMeaning.Reviewed, "Sample", sampleId, null, null);
            var s2 = await sigService.SignAsync(user.Id, Password, SignatureMeaning.Approved, "Sample", sampleId, commentText, null);
            await arrange.SaveChangesAsync();
            sigNoCommentId = s1.Id;
            sigWithCommentId = s2.Id;
        }

        await using var act = fixture.CreateDbContext();
        var result = await new AuditTraceabilityService(act).GetTraceabilityForEntityAsync(nameof(Sample), sampleId.ToString());

        Assert.NotNull(result);
        var noCommentNode = Assert.Single(result.Nodes, n => n.NodeType == "ElectronicSignature" && n.EntityId == sigNoCommentId);
        Assert.Equal($"Signed by {signerName}", noCommentNode.Title);
        Assert.Equal($"{ReportVocabulary.SignatureMeaning("Reviewed", "Sample")} Role: {roleName}", noCommentNode.Description);
        Assert.DoesNotContain("Reason:", noCommentNode.Description);

        var withCommentNode = Assert.Single(result.Nodes, n => n.NodeType == "ElectronicSignature" && n.EntityId == sigWithCommentId);
        Assert.Equal($"Signed by {signerName}", withCommentNode.Title);
        Assert.Equal($"{ReportVocabulary.SignatureMeaning("Approved", "Sample")} Role: {roleName} Reason: {commentText}", withCommentNode.Description);
    }
}
