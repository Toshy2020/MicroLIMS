using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.MasterData;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Domain.Entities.Quality;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Npgsql;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// The after-cleaning group of a physicochemical test (TestDefinition.CleaningGroup): chosen by the
// Section Head, kept with an audit row, and used by receipt and preparation. Arrange, Act and Assert
// use separate contexts and the assertions read with AsNoTracking.
[Collection("PostgresDatabaseCollection")]
public class CleaningGroupPostgresTests
{
    private readonly PostgresTestFixture _fixture;

    public CleaningGroupPostgresTests(PostgresTestFixture fixture) => _fixture = fixture;

    private sealed record Lab(string Tag, int UserId, int SectionId, int ItemId, int MachineId, int CauseId);

    private async Task<Lab> ArrangeLabAsync()
    {
        var tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
        await using var db = _fixture.CreateDbContext();
        var dept = await db.DocumentDepartments.SingleAsync(d => d.Code == "QC");
        var section = await db.DocumentSections.FirstOrDefaultAsync(s => s.Code == PhyschemAreas.SectionCode);
        if (section is null)
        {
            section = new DocumentSection { Name = $"Physicochemical Laboratory {tag}", Code = PhyschemAreas.SectionCode, DepartmentId = dept.Id, IsActive = true };
            db.DocumentSections.Add(section);
            await db.SaveChangesAsync();
        }
        var role = await db.Roles.FirstAsync(r => r.Type == RoleType.SectionHead);
        var user = new User { FullName = $"Head {tag}", Username = $"head_{tag}", PasswordHash = "hashed_dummy", RoleId = role.Id, IsActive = true };
        db.Users.Add(user);
        var item = new Item { Name = $"Tablets {tag}", Code = $"FP-{tag}", Category = SampleCategory.FinishedProduct, IsActive = true };
        db.Items.Add(item);
        var machine = new Machine { Name = $"Granulator {tag}", IsActive = true };
        db.Machines.Add(machine);
        var cause = new CauseOfTesting { Name = $"Routine {tag}" };
        db.CausesOfTesting.Add(cause);
        await db.SaveChangesAsync();
        db.UserOrgMemberships.Add(new UserOrgMembership { UserId = user.Id, DepartmentId = dept.Id, SectionId = section.Id, PhyschemArea = PhyschemArea.FinishedProduct });
        await db.SaveChangesAsync();
        return new Lab(tag, user.Id, section.Id, item.Id, machine.Id, cause.Id);
    }

    private static CreateTestDefinitionRequest Qualitative(Lab lab, string code, CleaningGroup? group) =>
        new(code, "Test " + code, SectionId: lab.SectionId, WorkflowType: WorkflowType.Qualitative,
            EquationType: EquationType.Qualitative, PhyschemArea: PhyschemArea.FinishedProduct) { CleaningGroup = group };

    private static CreateTestDefinitionRequest Uv(Lab lab, string code, CleaningGroup? group) =>
        new(code, "Test " + code, SectionId: lab.SectionId, WorkflowType: WorkflowType.UvSpectrophotometry,
            EquationType: EquationType.UvSpectrophotometry, ReplicateCount: 1, PhyschemArea: PhyschemArea.FinishedProduct,
            UvCalculationMode: UvCalculationMode.SpecificAbsorbanceValue, UvTotalVolumeMl: 100m) { CleaningGroup = group };

    private async Task<int> CreateAsync(Lab lab, CreateTestDefinitionRequest request)
    {
        await using var db = _fixture.CreateDbContext();
        db.CurrentUserId = lab.UserId;
        return (await TestServiceFactory.TestDefinitionMaster(db).CreateTestDefinitionAsync(lab.UserId, request)).Id;
    }

    private async Task UpdateAsync(Lab lab, int id, string code, CleaningGroup? group, WorkflowType? workflow = null, EquationType? equation = null)
    {
        await using var db = _fixture.CreateDbContext();
        db.CurrentUserId = lab.UserId;
        await TestServiceFactory.TestDefinitionMaster(db).UpdateTestDefinitionAsync(lab.UserId, id,
            new UpdateTestDefinitionRequest(code, "Test " + code, WorkflowType: workflow, EquationType: equation) { CleaningGroup = group, ChangeReason = "Moved between after-cleaning groups" });
    }

    private async Task<CleaningGroup?> StoredGroupAsync(int id)
    {
        await using var db = _fixture.CreateDbContext();
        return (await db.TestDefinitions.AsNoTracking().SingleAsync(t => t.Id == id)).CleaningGroup;
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MDM-025")]
    public async Task NewTest_NeedsAChoice_AndTheChoiceAndItsChangeAreAudited()
    {
        var lab = await ArrangeLabAsync();
        var code = "PH-" + lab.Tag;

        var missing = await Assert.ThrowsAsync<BusinessRuleException>(() => CreateAsync(lab, Qualitative(lab, code, null)));
        Assert.Equal(MessageCodes.TestDefinitionCleaningGroupRequired, missing.Code);
        await using (var assertDb = _fixture.CreateDbContext())
            Assert.False(await assertDb.TestDefinitions.AsNoTracking().AnyAsync(t => t.Code == code));

        var id = await CreateAsync(lab, Qualitative(lab, code, CleaningGroup.UvScan));
        await UpdateAsync(lab, id, code, CleaningGroup.OtherTest);
        await UpdateAsync(lab, id, code, group: null); // an update that does not mention it keeps it

        Assert.Equal(CleaningGroup.OtherTest, await StoredGroupAsync(id));
        await using (var assertDb = _fixture.CreateDbContext())
        {
            var audits = await assertDb.AuditLogs.AsNoTracking()
                .Where(a => a.EntityName == nameof(TestDefinition) && a.EntityId == id.ToString()).ToListAsync();
            var created = audits.Single(a => a.Action == "Create");
            Assert.Equal(lab.UserId, created.UserId);
            Assert.Contains("\"CleaningGroup\":0", created.NewValue);
            var changed = audits.Single(a => a.Action == "Update" && a.PreviousValue!.Contains("\"CleaningGroup\":0"));
            Assert.Equal(lab.UserId, changed.UserId);
            Assert.Contains("\"CleaningGroup\":1", changed.NewValue);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MDM-025")]
    public async Task UvSpectrophotometry_IsAlwaysAUvScan_AndAnHplcStyleChangeNeedsNoGroup()
    {
        var lab = await ArrangeLabAsync();
        var code = "UVS-" + lab.Tag;

        var locked = await Assert.ThrowsAsync<BusinessRuleException>(() => CreateAsync(lab, Uv(lab, code, CleaningGroup.OtherTest)));
        Assert.Equal(MessageCodes.TestDefinitionCleaningGroupUvLocked, locked.Code);

        var id = await CreateAsync(lab, Uv(lab, code, null));
        Assert.Equal(CleaningGroup.UvScan, await StoredGroupAsync(id));

        var onUpdate = await Assert.ThrowsAsync<BusinessRuleException>(() => UpdateAsync(lab, id, code, CleaningGroup.OtherTest));
        Assert.Equal(MessageCodes.TestDefinitionCleaningGroupUvLocked, onUpdate.Code);
        Assert.Equal(CleaningGroup.UvScan, await StoredGroupAsync(id));
    }

    // ---- receipt and preparation -------------------------------------------------------

    private async Task<int> AddConfigAsync(int partId, string testCode, LimitType limitType, string? expected, decimal? upper = null)
    {
        await using var db = _fixture.CreateDbContext();
        var config = new MachinePartConfiguration
        {
            MachinePartId = partId, TestType = "Rinse", TestCode = testCode, LimitType = limitType,
            ExpectedResultText = expected, SpecLimit = expected ?? "NMT " + upper, UpperLimit = upper
        };
        db.MachinePartConfigurations.Add(config);
        await db.SaveChangesAsync();
        return config.Id;
    }

    private async Task<int> AddPartAsync(Lab lab, string name)
    {
        await using var db = _fixture.CreateDbContext();
        var part = new MachinePart { MachineId = lab.MachineId, Name = name };
        db.MachineParts.Add(part);
        await db.SaveChangesAsync();
        return part.Id;
    }

    private static AfterCleaningWorkflowEngine Engine(MicroLimsDbContext db) =>
        new(db, new ReferenceNumberGenerator(db), new UserSectionScopeService(db));

    private async Task<Sample> ReceiveAsync(Lab lab, params string[] techniques)
    {
        await using var db = _fixture.CreateDbContext();
        db.CurrentUserId = lab.UserId;
        return await Engine(db).ReceiveAsync(new AfterCleaningReceiveRequest(
            MachineId: lab.MachineId, CauseOfTestingId: lab.CauseId, SampledBy: "Tester", ControlNumber: "AC-" + lab.Tag,
            ReceivedByUserId: lab.UserId, PreviousProductBatchNumber: "B-1", LabSectionId: lab.SectionId,
            PreviousProductItemId: lab.ItemId, Techniques: techniques.ToList()));
    }

    private async Task PrepareAsync(Lab lab, int sampleId, params int[] configIds)
    {
        await using var db = _fixture.CreateDbContext();
        db.CurrentUserId = lab.UserId;
        await Engine(db).PrepareAsync(sampleId, configIds.ToList(), lab.UserId);
    }

    private async Task<(SamplePreparationStatus Status, string[] Tests)> StoredPreparationAsync(int sampleId)
    {
        await using var db = _fixture.CreateDbContext();
        var sample = await db.Samples.AsNoTracking().SingleAsync(s => s.Id == sampleId);
        var tests = await db.TestOrders.AsNoTracking().Where(o => o.SampleId == sampleId).Select(o => o.TestCode).OrderBy(c => c).ToArrayAsync();
        return (sample.PreparationStatus, tests);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ACL-003")]
    public async Task Preparation_GatesByTheGroupTickedAtReceipt()
    {
        var lab = await ArrangeLabAsync();
        var uvCode = "UV-" + lab.Tag;
        var phCode = "PH-" + lab.Tag;
        await CreateAsync(lab, Qualitative(lab, uvCode, CleaningGroup.UvScan));
        await CreateAsync(lab, Qualitative(lab, phCode, CleaningGroup.OtherTest));
        var part = await AddPartAsync(lab, "Bowl");
        var uvConfig = await AddConfigAsync(part, uvCode, LimitType.Qualitative, "No peaks");
        var phConfig = await AddConfigAsync(part, phCode, LimitType.NotMoreThan, null, 7m);

        var uvOnly = await ReceiveAsync(lab, "UV");
        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => PrepareAsync(lab, uvOnly.Id, phConfig));
        Assert.Equal(MessageCodes.MonitoringPartTestTechniqueNotChosen, refused.Code);
        Assert.Equal("Other", refused.Parameters!["technique"]);
        Assert.Equal(SamplePreparationStatus.NeedsPreparation, (await StoredPreparationAsync(uvOnly.Id)).Status);

        var otherOnly = await ReceiveAsync(lab, "Other");
        Assert.Equal("Other", otherOnly.CleaningTechniques);
        refused = await Assert.ThrowsAsync<BusinessRuleException>(() => PrepareAsync(lab, otherOnly.Id, uvConfig));
        Assert.Equal("UV", refused.Parameters!["technique"]);

        await PrepareAsync(lab, otherOnly.Id, phConfig);
        var stored = await StoredPreparationAsync(otherOnly.Id);
        Assert.Equal(SamplePreparationStatus.Ready, stored.Status);
        Assert.Equal(new[] { phCode }, stored.Tests);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ACL-003")]
    public async Task OtherTestWithTheOldUvLimit_HoldsItsPartUntilCorrected_AndPreparedOrdersStayUntouched()
    {
        var lab = await ArrangeLabAsync();
        var movedCode = "CON-" + lab.Tag;
        var uvCode = "UV-" + lab.Tag;
        var movedId = await CreateAsync(lab, Qualitative(lab, movedCode, CleaningGroup.UvScan));
        await CreateAsync(lab, Qualitative(lab, uvCode, CleaningGroup.UvScan));
        var part = await AddPartAsync(lab, "Chute " + lab.Tag);
        var movedConfig = await AddConfigAsync(part, movedCode, LimitType.Qualitative, "No peaks");
        var uvConfig = await AddConfigAsync(part, uvCode, LimitType.Qualitative, "No peaks");
        var otherPart = await AddPartAsync(lab, "Blade " + lab.Tag);
        var otherPartConfig = await AddConfigAsync(otherPart, uvCode, LimitType.Qualitative, "No peaks");

        // Prepared while the test was still a UV scan.
        var earlier = await ReceiveAsync(lab, "UV");
        await PrepareAsync(lab, earlier.Id, movedConfig, uvConfig);
        List<(int, string, ApprovalStatus, WorkflowStep)> before;
        await using (var db = _fixture.CreateDbContext())
            before = (await db.TestOrders.AsNoTracking().Where(o => o.SampleId == earlier.Id).OrderBy(o => o.Id).ToListAsync())
                .Select(o => (o.Id, o.TestCode, o.Status, o.CurrentStep)).ToList();

        await UpdateAsync(lab, movedId, movedCode, CleaningGroup.OtherTest);

        var sample = await ReceiveAsync(lab, "UV", "Other");
        // The test itself, and a sibling submitted without it, are both refused: nothing is dropped.
        foreach (var configs in new[] { new[] { movedConfig, uvConfig }, new[] { uvConfig } })
        {
            var held = await Assert.ThrowsAsync<BusinessRuleException>(() => PrepareAsync(lab, sample.Id, configs));
            Assert.Equal(MessageCodes.MonitoringPartTestLimitExpectsUvResult, held.Code);
            Assert.Equal(movedCode, held.Parameters!["testCode"]);
            Assert.Equal("Chute " + lab.Tag, held.Parameters!["part"]);
        }
        var stored = await StoredPreparationAsync(sample.Id);
        Assert.Equal(SamplePreparationStatus.NeedsPreparation, stored.Status);
        Assert.Empty(stored.Tests);

        // Another part is not held, and a sample that did not tick Other tests can still take the UV test.
        var second = await ReceiveAsync(lab, "UV", "Other");
        await PrepareAsync(lab, second.Id, otherPartConfig);
        var uvOnly = await ReceiveAsync(lab, "UV");
        await PrepareAsync(lab, uvOnly.Id, uvConfig);

        // The limit page is told which row to correct.
        await using (var db = _fixture.CreateDbContext())
        {
            var rows = await new AfterCleaningMasterDataService(db, new UserSectionScopeService(db)).GetMachinePartConfigurationsAsync(part);
            Assert.True(rows.Single(r => r.Id == movedConfig).NeedsLimitCheck);
            Assert.False(rows.Single(r => r.Id == uvConfig).NeedsLimitCheck);
        }

        await using (var db = _fixture.CreateDbContext())
        {
            var config = await db.MachinePartConfigurations.SingleAsync(c => c.Id == movedConfig);
            config.LimitType = LimitType.NotMoreThan;
            config.UpperLimit = 5m;
            config.ExpectedResultText = null;
            config.SpecLimit = "NMT 5";
            await db.SaveChangesAsync();
        }
        await PrepareAsync(lab, sample.Id, movedConfig, uvConfig);
        stored = await StoredPreparationAsync(sample.Id);
        Assert.Equal(SamplePreparationStatus.Ready, stored.Status);
        Assert.Equal(new[] { movedCode, uvCode }.OrderBy(c => c), stored.Tests);

        await using (var db = _fixture.CreateDbContext())
        {
            var after = (await db.TestOrders.AsNoTracking().Where(o => o.SampleId == earlier.Id).OrderBy(o => o.Id).ToListAsync())
                .Select(o => (o.Id, o.TestCode, o.Status, o.CurrentStep)).ToList();
            Assert.Equal(before, after);
        }
    }

    // ---- tests that need no group, and what a screen is told ---------------------------

    [PostgresFact]
    [Trait("Requirement", "FS-MDM-025")]
    public async Task HplcIcpAndMicrobiologyTests_NeedNoGroup_AndTheAnswerSaysSo()
    {
        var lab = await ArrangeLabAsync();
        int microId;
        await using (var db = _fixture.CreateDbContext())
        {
            var micro = await db.DocumentSections.SingleAsync(s => s.Code == LaboratoryCodes.Microbiology);
            microId = micro.Id;
            db.UserOrgMemberships.Add(new UserOrgMembership { UserId = lab.UserId, DepartmentId = micro.DepartmentId, SectionId = micro.Id });
            await db.SaveChangesAsync();
        }

        async Task<TestDefinitionResponse> Create(CreateTestDefinitionRequest request)
        {
            await using var db = _fixture.CreateDbContext();
            db.CurrentUserId = lab.UserId;
            return await TestServiceFactory.TestDefinitionMaster(db).CreateTestDefinitionAsync(lab.UserId, request);
        }

        int methodId;
        await using (var db = _fixture.CreateDbContext())
        {
            var method = new HplcMethod
            {
                SectionId = lab.SectionId, Abbreviation = "HM" + lab.Tag, Name = $"Cleaning method {lab.Tag}", EffectiveDate = DateTime.UtcNow,
                DiluentSolution = new SolutionMaster
                {
                    SectionId = lab.SectionId, Type = SolutionType.Diluent, Name = $"Diluent {lab.Tag}",
                    CreatedByUserId = lab.UserId, LastModifiedByUserId = lab.UserId, CreatedAt = DateTime.UtcNow, LastModifiedAt = DateTime.UtcNow,
                },
            };
            db.HplcMethods.Add(method);
            await db.SaveChangesAsync();
            methodId = method.Id;
        }

        var hplc = await Create(new("HP-" + lab.Tag, "HPLC " + lab.Tag, SectionId: lab.SectionId, WorkflowType: WorkflowType.HplcMethodAssay,
            EquationType: EquationType.HplcMethodAssay, PhyschemArea: PhyschemArea.FinishedProduct, RequiresSystemSuitability: true, MethodAbbreviation: "HP" + lab.Tag, HplcMethodId: methodId));
        var icp = await Create(new CreateTestDefinitionRequest("IC-" + lab.Tag, "ICP " + lab.Tag, SectionId: lab.SectionId,
            WorkflowType: WorkflowType.IcpMethodAssay, EquationType: EquationType.IcpMethodAssay, MethodAbbreviation: "IC" + lab.Tag,
            PhyschemArea: PhyschemArea.FinishedProduct)
        {
            IcpMode = IcpTestMode.Assay, IcpSampleForm = IcpSampleForm.Solid, IcpTheoreticalAmount = 0.5m,
            IcpElements = [new IcpTestElementInput(null, "Zn", 10m)]
        });
        var micro2 = await Create(new("MB-" + lab.Tag, "Micro " + lab.Tag, SectionId: microId, WorkflowType: WorkflowType.Observation));
        var rawOnly = await Create(Qualitative(lab, "RM-" + lab.Tag, CleaningGroup.OtherTest) with { PhyschemArea = PhyschemArea.RawPackaging });

        Assert.Equal("HPLC", hplc.CleaningTechnique);
        Assert.Equal("ICP", icp.CleaningTechnique);
        Assert.Null(micro2.CleaningTechnique);
        Assert.True(micro2.InAfterCleaningArea);
        // No group is stored for a raw and packaging test, even when one is sent.
        Assert.False(rawOnly.InAfterCleaningArea);
        foreach (var id in new[] { hplc.Id, icp.Id, micro2.Id, rawOnly.Id })
            Assert.Null(await StoredGroupAsync(id));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MDM-025")]
    public async Task RawAndPackagingTest_IsAskedForTheGroup_OnlyWhenItsAreaGainsFinishedProduct()
    {
        var lab = await ArrangeLabAsync();
        var code = "RP-" + lab.Tag;
        var id = await CreateAsync(lab, Qualitative(lab, code, null) with { PhyschemArea = PhyschemArea.RawPackaging });
        Assert.Null(await StoredGroupAsync(id));

        async Task Change(PhyschemArea area, CleaningGroup? group)
        {
            await using var db = _fixture.CreateDbContext();
            db.CurrentUserId = lab.UserId;
            await TestServiceFactory.TestDefinitionMaster(db).UpdateTestDefinitionAsync(lab.UserId, id,
                new UpdateTestDefinitionRequest(code, "Test " + code, PhyschemArea: area) { CleaningGroup = group, ChangeReason = "Area of use changed" });
        }
        async Task<(PhyschemArea? Area, CleaningGroup? Group)> Stored()
        {
            await using var db = _fixture.CreateDbContext();
            var test = await db.TestDefinitions.AsNoTracking().SingleAsync(t => t.Id == id);
            return (test.PhyschemArea, test.CleaningGroup);
        }

        var missing = await Assert.ThrowsAsync<BusinessRuleException>(() => Change(PhyschemArea.Both, null));
        Assert.Equal(MessageCodes.TestDefinitionCleaningGroupRequired, missing.Code);
        Assert.Equal((PhyschemArea.RawPackaging, (CleaningGroup?)null), await Stored());

        await Change(PhyschemArea.Both, CleaningGroup.OtherTest);
        Assert.Equal((PhyschemArea.Both, CleaningGroup.OtherTest), await Stored());

        await Change(PhyschemArea.RawPackaging, CleaningGroup.UvScan); // narrowed: the stored group stays, the sent one is ignored
        Assert.Equal((PhyschemArea.RawPackaging, CleaningGroup.OtherTest), await Stored());

        await using var assertDb = _fixture.CreateDbContext();
        Assert.Contains(await assertDb.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == nameof(TestDefinition) && a.EntityId == id.ToString() && a.Action == "Update")
            .Select(a => a.NewValue).ToListAsync(), v => v!.Contains("\"CleaningGroup\":1"));
    }

    // ---- the gates of a change ----------------------------------------------------------

    [PostgresFact]
    [Trait("Requirement", "FS-MDM-025")]
    public async Task ChangingTheGroup_NeedsAReason_AFreshVersion_AndChangeControlWhereItIsOn()
    {
        var lab = await ArrangeLabAsync();
        var code = "PH-" + lab.Tag;
        var id = await CreateAsync(lab, Qualitative(lab, code, CleaningGroup.UvScan));
        var part = await AddPartAsync(lab, "Sieve " + lab.Tag);
        var config = await AddConfigAsync(part, code, LimitType.Qualitative, "No peaks");
        var sample = await ReceiveAsync(lab, "UV");
        await PrepareAsync(lab, sample.Id, config); // open work: a reason is now required

        async Task Change(uint? expectedVersion, string? reason)
        {
            await using var db = _fixture.CreateDbContext();
            db.CurrentUserId = lab.UserId;
            db.ExpectedVersion = expectedVersion;
            await TestServiceFactory.TestDefinitionMaster(db).UpdateTestDefinitionAsync(lab.UserId, id,
                new UpdateTestDefinitionRequest(code, "Test " + code) { CleaningGroup = CleaningGroup.OtherTest, ChangeReason = reason });
        }

        uint version;
        await using (var db = _fixture.CreateDbContext())
            version = (await db.TestDefinitions.AsNoTracking().SingleAsync(t => t.Id == id)).Version;

        await Assert.ThrowsAsync<FieldValidationException>(() => Change(version, null));
        await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => Change(version - 1, "Moved between after-cleaning groups"));

        int settingId;
        await using (var db = _fixture.CreateDbContext())
        {
            var setting = new QualitySectionSetting { SectionId = lab.SectionId, ChangeControlRequired = true };
            db.QualitySectionSettings.Add(setting);
            await db.SaveChangesAsync();
            settingId = setting.Id;
        }
        try
        {
            var gated = await Assert.ThrowsAsync<BusinessRuleException>(() => Change(version, "Moved between after-cleaning groups"));
            Assert.Equal(MessageCodes.ChangeControlGateRequired, gated.Code);
        }
        finally
        {
            // The section is shared with the other tests of this class.
            await using var db = _fixture.CreateDbContext();
            db.QualitySectionSettings.Remove(await db.QualitySectionSettings.SingleAsync(s => s.Id == settingId));
            await db.SaveChangesAsync();
        }

        Assert.Equal(CleaningGroup.UvScan, await StoredGroupAsync(id));
        await Change(version, "Moved between after-cleaning groups");
        Assert.Equal(CleaningGroup.OtherTest, await StoredGroupAsync(id));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ACL-001")]
    public async Task WorkspaceAnswers_CarryTheTicks_ThePreparationWindowNeeds()
    {
        var lab = await ArrangeLabAsync();
        var sample = await ReceiveAsync(lab, "Other", "UV");

        await using var db = _fixture.CreateDbContext();
        var workspace = new TestingWorkspaceService(db, new UserSectionScopeService(db));
        var one = await workspace.GetSampleAsync(sample.Id, lab.UserId);
        var page = await workspace.GetActiveSamplesAsync(new TestingWorkspaceFilterDto { Search = sample.ReferenceNumber }, lab.UserId);

        Assert.Equal(new[] { "UV", "Other" }, one!.CleaningTechniques);
        Assert.Equal(new[] { "UV", "Other" }, page.Items.Single(s => s.SampleId == sample.Id).CleaningTechniques);
    }

    // ---- switched-off limits, and retests ----------------------------------------------

    [PostgresFact]
    [Trait("Requirement", "FS-ACL-003")]
    public async Task ASwitchedOffLimit_IsNeverMarkedForChecking_AndHoldsNothing()
    {
        var lab = await ArrangeLabAsync();
        var phCode = "PH-" + lab.Tag;
        var uvCode = "UV-" + lab.Tag;
        await CreateAsync(lab, Qualitative(lab, phCode, CleaningGroup.OtherTest));
        await CreateAsync(lab, Qualitative(lab, uvCode, CleaningGroup.UvScan));
        var part = await AddPartAsync(lab, "Hopper " + lab.Tag);
        var offConfig = await AddConfigAsync(part, phCode, LimitType.Qualitative, "No peaks");
        var uvConfig = await AddConfigAsync(part, uvCode, LimitType.Qualitative, "No peaks");
        await using (var db = _fixture.CreateDbContext())
        {
            (await db.MachinePartConfigurations.SingleAsync(c => c.Id == offConfig)).IsActive = false;
            await db.SaveChangesAsync();
        }

        await using (var db = _fixture.CreateDbContext())
        {
            var rows = await new AfterCleaningMasterDataService(db, new UserSectionScopeService(db)).GetMachinePartConfigurationsAsync(part);
            Assert.False(rows.Single(r => r.Id == offConfig).NeedsLimitCheck);
        }
        var sample = await ReceiveAsync(lab, "UV", "Other");
        await PrepareAsync(lab, sample.Id, uvConfig);
        Assert.Equal(new[] { uvCode }, (await StoredPreparationAsync(sample.Id)).Tests);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ACL-003")]
    public async Task Retest_KeepsTheTicks_AndIsNotHeldByTheOldUvLimit()
    {
        var lab = await ArrangeLabAsync();
        var movedCode = "CON-" + lab.Tag;
        var otherCode = "PH-" + lab.Tag;
        var movedId = await CreateAsync(lab, Qualitative(lab, movedCode, CleaningGroup.UvScan));
        await CreateAsync(lab, Qualitative(lab, otherCode, CleaningGroup.OtherTest));
        var part = await AddPartAsync(lab, "Chute " + lab.Tag);
        var movedConfig = await AddConfigAsync(part, movedCode, LimitType.Qualitative, "No peaks");
        var otherConfig = await AddConfigAsync(part, otherCode, LimitType.Qualitative, "Clear");
        var origin = await ReceiveAsync(lab, "UV", "Other");
        await PrepareAsync(lab, origin.Id, movedConfig, otherConfig);
        await UpdateAsync(lab, movedId, movedCode, CleaningGroup.OtherTest);

        int retestId;
        await using (var db = _fixture.CreateDbContext())
        {
            db.CurrentUserId = lab.UserId;
            var sample = await db.Samples.Include(s => s.TestOrders).SingleAsync(s => s.Id == origin.Id);
            var failed = sample.TestOrders.Single(o => o.TestCode == movedCode);
            (await db.SampleLocations.SingleAsync(l => l.TestOrderId == failed.Id)).Status = ResultStatus.OutOfSpecification;
            var cause = await db.CausesOfTesting.FirstAsync();
            var factory = new RetestSampleFactory(db, new ReferenceNumberGenerator(db), TimeProvider.System);
            await using var transaction = await db.Database.BeginTransactionAsync();
            var retest = await factory.AddRetestSampleAsync(sample, [failed], _ => lab.UserId, "OOS-" + lab.Tag, cause.Id, lab.UserId);
            await db.SaveChangesAsync();
            await transaction.CommitAsync();
            retestId = retest.Id;
        }

        await using (var db = _fixture.CreateDbContext())
        {
            var retest = await db.Samples.AsNoTracking().SingleAsync(s => s.Id == retestId);
            Assert.Equal("UV,Other", retest.CleaningTechniques);
            Assert.Equal(SamplePreparationStatus.Ready, retest.PreparationStatus);
            var location = await db.SampleLocations.AsNoTracking().Include(l => l.TestOrder).SingleAsync(l => l.SampleId == retestId);
            Assert.Equal(movedConfig, location.MachinePartConfigurationId);
            Assert.Equal(movedCode, location.TestOrder!.TestCode);
        }
    }

    // ---- migration ---------------------------------------------------------------------

    [PostgresFact]
    [Trait("Requirement", "FS-MDM-025")]
    public async Task Migration_StoresUvScanOnExistingPhyschemTests_Only()
    {
        const string before = "20261228185909_AddSignedEquipmentStatusChange";
        await ScratchPostgresDatabase.RunAsync(async cs =>
        {
            await using var db = ScratchPostgresDatabase.NewContext(cs);
            var migrator = db.GetService<IMigrator>();
            await migrator.MigrateAsync(before);

            await using var c = new NpgsqlConnection(cs);
            await c.OpenAsync();
            var dept = await Scalar(c, "SELECT \"Id\" FROM \"DocumentDepartments\" WHERE \"Code\" = 'QC'");
            var fp = await Scalar(c, "SELECT COALESCE(MAX(\"Id\"), 0) FROM \"DocumentSections\" WHERE \"Code\" = 'FP'");
            if (fp == 0)
            {
                await using var add = new MicroLimsDbContext(new DbContextOptionsBuilder<MicroLimsDbContext>().UseNpgsql(cs).Options);
                var section = new DocumentSection { Name = $"Physicochemical Laboratory {dept}", Code = PhyschemAreas.SectionCode, DepartmentId = (int)dept, IsActive = true };
                add.DocumentSections.Add(section);
                await add.SaveChangesAsync();
                fp = section.Id;
            }
            var micro = await Scalar(c, "SELECT \"Id\" FROM \"DocumentSections\" WHERE \"Code\" = 'MICRO'");

            await InsertTest(c, "OLD-QUAL", fp, WorkflowType.Qualitative);
            await InsertTest(c, "OLD-HPLC", fp, WorkflowType.HplcMethodAssay);
            await InsertTest(c, "OLD-ICP", fp, WorkflowType.IcpMethodAssay);
            await InsertTest(c, "OLD-MICRO", micro, WorkflowType.Observation);

            await migrator.MigrateAsync();

            Assert.Equal(0L, await Group(c, "OLD-QUAL"));
            Assert.Null(await Group(c, "OLD-HPLC"));
            Assert.Null(await Group(c, "OLD-ICP"));
            Assert.Null(await Group(c, "OLD-MICRO"));

            // Down removes the column and keeps the tests; up again fills it as before.
            await migrator.MigrateAsync(before);
            Assert.Equal(0L, await Scalar(c, "SELECT COUNT(*) FROM information_schema.columns WHERE table_name = 'TestDefinitions' AND column_name = 'CleaningGroup'"));
            Assert.Equal(4L, await Scalar(c, "SELECT COUNT(*) FROM \"TestDefinitions\" WHERE \"Code\" LIKE 'OLD-%'"));
            await migrator.MigrateAsync();
            Assert.Equal(0L, await Group(c, "OLD-QUAL"));
        });
    }

    private static async Task<long> Scalar(NpgsqlConnection c, string sql)
    {
        await using var cmd = new NpgsqlCommand(sql, c);
        return Convert.ToInt64(await cmd.ExecuteScalarAsync());
    }

    private static async Task<long?> Group(NpgsqlConnection c, string code)
    {
        await using var cmd = new NpgsqlCommand($"SELECT \"CleaningGroup\" FROM \"TestDefinitions\" WHERE \"Code\" = '{code}'", c);
        var value = await cmd.ExecuteScalarAsync();
        return value is null or DBNull ? null : Convert.ToInt64(value);
    }

    // Every NOT NULL column without a default gets a type-based filler.
    private static async Task InsertTest(NpgsqlConnection c, string code, long sectionId, WorkflowType workflow)
    {
        var values = new Dictionary<string, object> { ["Code"] = code, ["SectionId"] = (int)sectionId, ["WorkflowType"] = (int)workflow };
        await using (var q = new NpgsqlCommand(
            "SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'TestDefinitions' AND is_nullable = 'NO' " +
            "AND column_default IS NULL AND is_identity = 'NO'", c))
        await using (var r = await q.ExecuteReaderAsync())
            while (await r.ReadAsync())
            {
                var column = r.GetString(0);
                if (values.ContainsKey(column)) continue;
                values[column] = r.GetString(1) switch
                {
                    "integer" or "bigint" or "smallint" => 0,
                    "numeric" => 0m,
                    "boolean" => false,
                    "timestamp with time zone" => DateTime.UtcNow,
                    _ => "x"
                };
            }
        var columns = string.Join(",", values.Keys.Select(k => $"\"{k}\""));
        var parameters = string.Join(",", values.Keys.Select((_, i) => $"@p{i}"));
        await using var cmd = new NpgsqlCommand($"INSERT INTO \"TestDefinitions\" ({columns}) VALUES ({parameters})", c);
        var n = 0;
        foreach (var value in values.Values) cmd.Parameters.AddWithValue($"p{n++}", value);
        await cmd.ExecuteNonQueryAsync();
    }
}
