using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public sealed class StabilityReadPostgresTests(PostgresTestFixture fixture)
{
    [PostgresFact]
    [Trait("Requirement", "FS-STB-010")]
    public async Task Register_scopes_filters_and_clamps_the_page()
    {
        var scenario = new StabilityWorkflowScenario(fixture);
        var world = await scenario.SeedAsync();
        var study = await scenario.ApprovedAsync(world, 0);
        await scenario.AssignAsync(world, world.Chamber);
        await scenario.PlaceAsync(world, study, 3);
        var other = await scenario.SeedAsync();
        var otherStudy = await scenario.CreateAsync(other);
        var seed = new ActionGuardScenarios(fixture);
        var qa = await seed.UserAsync(RoleType.Qa, [PermissionConstants.StabilityView], other.Section);
        var manager = await seed.UserAsync(RoleType.RdManager, [PermissionConstants.StabilityView], other.Section);
        var all = await seed.UserAsync(RoleType.Reviewer, [PermissionConstants.StabilityView, PermissionConstants.SectionsViewAll], other.Section);

        var outside = await scenario.ActAsync(null, s => s.Protocols.ListAsync(null, world.Item.Code, 1, 25, other.Head.Id));
        Assert.Empty(outside.Items);
        foreach (var actor in new[] { world.Head.Id, qa.Id, manager.Id, all.Id })
        {
            var filtered = await scenario.ActAsync(null, s => s.Protocols.ListAsync(StabilityProtocolStatus.Approved,
                world.Item.Name.ToUpperInvariant(), int.MaxValue, 1000, actor));
            var row = Assert.Single(filtered.Items);
            Assert.Equal(100, filtered.PageSize);
            Assert.Equal(1, filtered.Page);
            Assert.Equal(study.Protocol.Id, row.Id);
            Assert.Equal(world.Section.Id, row.SectionId);
            Assert.Equal(world.Item.Name, row.ItemName);
            Assert.Equal(1, row.BatchesCount);
            Assert.Equal("25-60", Assert.Single(row.Conditions));
            Assert.Equal(1, row.OpenPulls);
            Assert.Equal(0, row.MissedPulls);
            Assert.Equal(StabilityWorkflowScenario.Today, row.NextDuePullDate);
        }

        var differentStatus = await scenario.ActAsync(null, s => s.Protocols.ListAsync(StabilityProtocolStatus.Draft,
            study.Protocol.Number, -1, 0, all.Id));
        Assert.Empty(differentStatus.Items);
        Assert.Equal(1, differentStatus.PageSize);
        var number = await scenario.ActAsync(null, s => s.Protocols.ListAsync(StabilityProtocolStatus.Draft,
            otherStudy.Number, 1, 1, world.Head.Id));
        Assert.Empty(number.Items);
    }
}
