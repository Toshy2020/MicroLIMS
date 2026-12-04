using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.MasterData;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;
using HplcFixture = MicroLIMS.Tests.UnitTests.HplcMethodServiceTests;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public class StabilitySpecificationReferencePostgresTests(PostgresTestFixture fixture)
{
    [PostgresFact]
    public Task Hplc_analyte_and_impurity_removal_refuse_references_in_either_scope() =>
        PostgresCases.RunAsync(new[] { true, false }, CheckHplcReferencesAsync);

    private async Task CheckHplcReferencesAsync(bool protocolOnly)
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        int methodId, analyteId, impurityId, specId;
        uint version;
        long lastAudit;
        SaveHplcMethodRequest request;
        await using (var arrange = fixture.CreateDbContext())
        {
            var section = fixture.SeededSectionId;
            var diluent = await HplcFixture.AddSolutionAsync(arrange, section, "Diluent " + tag, SolutionType.Diluent);
            var phase = await HplcFixture.AddSolutionAsync(arrange, section, "Phase " + tag, SolutionType.MobilePhase);
            var standard = await HplcFixture.AddEntryAsync(arrange, section, "STD-" + tag);
            request = HplcFixture.Req(diluent.Id, [new("A", phase.Id, null)], [new(null, "Principal", 230m, standard.Id, 0m, 0m, 5)],
                name: "Reference guard " + tag, abbreviation: "RS-" + tag, sectionId: section) with
            {
                EffectiveDate = new DateTime(2026, 6, 1, 0, 0, 0, DateTimeKind.Utc),
                ResultMode = HplcResultMode.RelatedSubstances, ReferenceSolutionPercent = 0.1m, DisregardLimitPercent = 0.05m,
                Impurities = [new(null, "Named impurity", 0.15m, 0.7m)]
            };
            var method = await TestServiceFactory.HplcMethod(arrange).CreateAsync(request, fixture.SeededUserId);
            methodId = method.Id;
            analyteId = Assert.Single(method.Analytes).Id;
            impurityId = Assert.Single(method.Impurities).Id;
            request = request with
            {
                Reason = "Remove method component",
                Analytes = [request.Analytes[0] with { Id = analyteId }],
                Impurities = [new(impurityId, "Named impurity", 0.15m, 0.7m)]
            };
            const string parameter = "Named impurity";
            var spec = await ArrangeSpecificationAsync(arrange, "RS-" + tag, parameter, protocolOnly);
            spec.HplcMethodAnalyteId = analyteId;
            spec.HplcMethodImpurityId = impurityId;
            spec.RelatedSubstanceRow = RelatedSubstanceRow.Named;
            await arrange.SaveChangesAsync();
            specId = spec.Id;
            version = await arrange.HplcMethods.AsNoTracking().Where(m => m.Id == methodId).Select(m => m.Version).SingleAsync();
            lastAudit = await arrange.AuditLogs.AsNoTracking().MaxAsync(a => a.Id);
        }

        await using (var act = fixture.CreateDbContext())
        {
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                TestServiceFactory.HplcMethod(act).UpdateAsync(methodId,
                    request with { Analytes = [request.Analytes[0] with { Id = null }] }, fixture.SeededUserId));
            Assert.Equal(MessageCodes.HplcAnalyteUsedBySpecifications, error.Code);
        }

        await using (var act = fixture.CreateDbContext())
        {
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                TestServiceFactory.HplcMethod(act).UpdateAsync(methodId,
                    request with { Impurities = [] }, fixture.SeededUserId));
            Assert.Equal(MessageCodes.HplcImpurityUsedBySpecification, error.Code);
        }

        await using var check = fixture.CreateDbContext();
        var saved = await check.HplcMethods.AsNoTracking().Include(m => m.Analytes).Include(m => m.Impurities)
            .AsSplitQuery().SingleAsync(m => m.Id == methodId);
        Assert.Equal(version, saved.Version);
        Assert.Equal(analyteId, Assert.Single(saved.Analytes).Id);
        Assert.Equal(impurityId, Assert.Single(saved.Impurities).Id);
        var reference = await check.Specifications.AsNoTracking().SingleAsync(s => s.Id == specId);
        Assert.Equal(analyteId, reference.HplcMethodAnalyteId);
        Assert.Equal(impurityId, reference.HplcMethodImpurityId);
        Assert.Equal(protocolOnly, reference.StabilityLimitSetId.HasValue);
        Assert.False(await check.AuditLogs.AsNoTracking().AnyAsync(a => a.Id > lastAudit
            && (a.EntityName == nameof(HplcMethod) || a.EntityName == nameof(HplcMethodAnalyte) || a.EntityName == nameof(HplcMethodImpurity))));
    }

    [PostgresFact]
    public Task Icp_element_removal_rename_and_mode_switch_refuse_references_in_either_scope() =>
        PostgresCases.RunAsync(new[] { true, false }, CheckIcpReferencesAsync);

    private async Task CheckIcpReferencesAsync(bool protocolOnly)
    {
        var code = "ICP-" + Guid.NewGuid().ToString("N")[..8];
        int testId, elementId, specId;
        uint version;
        long lastAudit;
        await using (var arrange = fixture.CreateDbContext())
        {
            var element = new TestDefinitionIcpElement { Symbol = "Zn" };
            var test = new TestDefinition
            {
                Code = code, DisplayName = code, SectionId = fixture.SeededSectionId,
                WorkflowType = WorkflowType.IcpMethodAssay, EquationType = EquationType.IcpMethodAssay,
                IcpMode = IcpTestMode.Impurity, IcpElements = [element], IsActive = true
            };
            arrange.TestDefinitions.Add(test);
            await arrange.SaveChangesAsync();
            testId = test.Id;
            elementId = element.Id;
            version = test.Version;
            var spec = await ArrangeSpecificationAsync(arrange, code, "Zinc", protocolOnly);
            spec.IcpTestElementId = elementId;
            await arrange.SaveChangesAsync();
            specId = spec.Id;
            lastAudit = await arrange.AuditLogs.AsNoTracking().MaxAsync(a => a.Id);
        }

        await RefuseAsync(IcpTestMode.Impurity, new(null, "Ca", null), MessageCodes.IcpElementUsedBySpecificationsCannotRemove);
        await RefuseAsync(IcpTestMode.Impurity, new(elementId, "Ca", null), MessageCodes.IcpElementUsedBySpecificationsCannotRename);
        await RefuseAsync(IcpTestMode.Assay, new(elementId, "Zn", 1m), MessageCodes.IcpSpecificationsBlockModeChange);

        await using var check = fixture.CreateDbContext();
        var saved = await check.TestDefinitions.AsNoTracking().Include(t => t.IcpElements).SingleAsync(t => t.Id == testId);
        Assert.Equal(IcpTestMode.Impurity, saved.IcpMode);
        Assert.Equal(version, saved.Version);
        var elementAfter = Assert.Single(saved.IcpElements);
        Assert.Equal(elementId, elementAfter.Id);
        Assert.Equal("Zn", elementAfter.Symbol);
        Assert.Null(elementAfter.TargetPpm);
        var reference = await check.Specifications.AsNoTracking().SingleAsync(s => s.Id == specId);
        Assert.Equal(elementId, reference.IcpTestElementId);
        Assert.Equal(protocolOnly, reference.StabilityLimitSetId.HasValue);
        Assert.False(await check.AuditLogs.AsNoTracking().AnyAsync(a => a.Id > lastAudit
            && (a.EntityName == nameof(TestDefinition) || a.EntityName == nameof(TestDefinitionIcpElement))));

        var whereUsed = await TestServiceFactory.TestDefinitionMaster(check)
            .GetItemsForTestAsync(testId, null, 1, 25, fixture.SeededUserId);
        var use = Assert.Single(whereUsed.Items);
        Assert.Equal(reference.ItemId, use.ItemId);
        Assert.True(use.HasSpecification);
        Assert.False(use.AutoAssignedOnReceipt);

        var summary = await new MasterDataUsageService(check, new UserSectionScopeService(check))
            .GetAsync(MasterRecordType.TestDefinition, testId, fixture.SeededUserId);
        Assert.Equal(1, Assert.Single(summary.Lines, l => l.Key == "specifications").Count);

        async Task RefuseAsync(IcpTestMode mode, IcpTestElementInput input, string expectedCode)
        {
            await using var act = fixture.CreateDbContext();
            act.CurrentUserId = fixture.SeededUserId;
            var test = await act.TestDefinitions.Include(t => t.IcpElements).SingleAsync(t => t.Id == testId);
            var error = await Assert.ThrowsAsync<BusinessRuleException>(async () =>
            {
                await IcpTestDefinitionRules.ApplyAsync(act, test, true, mode, IcpSampleForm.Solid, 1m, null, [input]);
                await act.SaveChangesAsync();
            });
            Assert.Equal(expectedCode, error.Code);
        }
    }

    private async Task<Specification> ArrangeSpecificationAsync(
        MicroLIMS.Persistence.DbContext.MicroLimsDbContext db, string testCode, string parameterName, bool protocolOnly)
    {
        var item = new Item { Code = "ITEM-" + testCode, Name = "Reference guard item", Category = SampleCategory.FinishedProduct };
        db.Items.Add(item);
        await db.SaveChangesAsync();
        int? limitSetId = null;
        if (protocolOnly)
        {
            var graph = await StabilitySchemaPostgresTests.SeedProtocolAsync(db, item.Id, fixture.SeededSectionId, testCode);
            limitSetId = graph.LimitSet.Id;
        }

        var spec = new Specification
        {
            ItemId = item.Id, TestCode = testCode, ParameterName = parameterName, StabilityLimitSetId = limitSetId,
            LimitType = LimitType.NotMoreThan, UpperLimit = 5m
        };
        db.Specifications.Add(spec);
        return spec;
    }
}
