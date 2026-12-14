using MicroLIMS.Application.Services.MasterDataWorkbook;
using MicroLIMS.Application.Services.MasterDataWorkbook.Sheets;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Tests.UnitTests;
using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.MasterData;
using MicroLIMS.Application.Services.Quality;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

public partial class ChangeControlGatePostgresTests
{
    private static readonly QualityLinkTargetType[] LocationTargets =
    [
        QualityLinkTargetType.WaterSamplingConfiguration,
        QualityLinkTargetType.RoomTestConfiguration,
        QualityLinkTargetType.MachinePartConfiguration
    ];

    [PostgresFact]
    [Trait("Requirement", "FS-QLT-022")]
    public Task Location_limit_writes_require_the_exact_record_and_audit_actual_changes() =>
        PostgresCases.RunAsync(LocationTargets, async type =>
        {
            var clock = new MutableClock(BaseNow);
            var w = await ArrangeGateWorldAsync(clock);
            var parentId = await CreateLocationParentAsync(clock, type);
            var plannedCode = type == QualityLinkTargetType.WaterSamplingConfiguration
                ? $"{parentId}:{w.TestCode}" : $"{parentId}:{LocationTestType(type)}:{w.TestCode}";

            await using (var act = Context(clock, w.UserId))
            {
                var error = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                    CreateLimitAsync(act, clock, w, type, parentId, null));
                Assert.Equal(MessageCodes.ChangeControlGateRequired, error.Code);
            }

            var planned = await SeedChangeControlAsync(clock, w.UserId, w.SectionId,
                ChangeControlStatus.ApprovedForImplementation, type, null, plannedCode);
            int id;
            await using (var act = Context(clock, w.UserId))
                id = await CreateLimitAsync(act, clock, w, type, parentId, planned.Number);
            var createdAudit = await AssertLocationWriteAsync(clock, w, type, id, planned.LinkId, "Create", "10");

            var otherParentId = await CreateLocationParentAsync(clock, type);
            var otherPlan = type == QualityLinkTargetType.WaterSamplingConfiguration
                ? $"{otherParentId}:{w.TestCode}" : $"{otherParentId}:{LocationTestType(type)}:{w.TestCode}";
            var other = await SeedChangeControlAsync(clock, w.UserId, w.SectionId,
                ChangeControlStatus.ApprovedForImplementation, type, null, otherPlan);
            int otherId;
            await using (var act = Context(clock, w.UserId))
                otherId = await CreateLimitAsync(act, clock, w, type, otherParentId, other.Number);

            var wrong = await SeedChangeControlAsync(clock, w.UserId, w.SectionId,
                ChangeControlStatus.ApprovedForImplementation, type, otherId);
            await using (var act = Context(clock, w.UserId))
            {
                var error = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                    UpdateLimitAsync(act, clock, w, type, id, "20", wrong.Number));
                Assert.Equal(MessageCodes.ChangeControlGateRecordNotListed, error.Code);
            }
            Assert.Equal(createdAudit, await AssertLocationWriteAsync(clock, w, type, id, planned.LinkId, "Create", "10"));

            clock.UtcNow = BaseNow.AddMinutes(1);
            await using (var act = Context(clock, w.UserId))
                await UpdateLimitAsync(act, clock, w, type, id, "20", planned.Number);
            var updateAudit = await AssertLocationWriteAsync(clock, w, type, id, planned.LinkId, "Update", "20");
            Assert.NotEqual(createdAudit, updateAudit);

            var exact = await SeedChangeControlAsync(clock, w.UserId, w.SectionId,
                ChangeControlStatus.ApprovedForImplementation, type, id);
            await using (var act = Context(clock, w.UserId))
                await UpdateLimitAsync(act, clock, w, type, id, "20", exact.Number);
            await using (var check = Context(clock))
            {
                var link = await check.QualityRecordLinks.AsNoTracking().SingleAsync(l => l.Id == exact.LinkId);
                Assert.Null(link.ChangedAtUtc);
                Assert.Null(link.ChangeAuditLogId);
            }

            await using (var act = Context(clock, w.UserId))
                await UpdateLimitAsync(act, clock, w, type, id, "30", exact.Number);
            await AssertLocationWriteAsync(clock, w, type, id, exact.LinkId, "Update", "30");

            await using (var act = Context(clock, w.UserId))
            {
                var refusal = await Assert.ThrowsAsync<BusinessRuleException>(() => DeleteLimitAsync(act, clock, w, type, id, wrong.Number));
                Assert.Equal(MessageCodes.ChangeControlGateRecordNotListed, refusal.Code);
            }
            clock.UtcNow = BaseNow.AddMinutes(2);
            await using (var act = Context(clock, w.UserId))
                await DeleteLimitAsync(act, clock, w, type, id, exact.Number);
            await using (var check = Context(clock))
            {
                var exists = type switch
                {
                    QualityLinkTargetType.WaterSamplingConfiguration => await check.SamplingConfigurations.AsNoTracking().AnyAsync(c => c.Id == id),
                    QualityLinkTargetType.RoomTestConfiguration => await check.RoomTestConfigurations.AsNoTracking().AnyAsync(c => c.Id == id),
                    _ => await check.MachinePartConfigurations.AsNoTracking().AnyAsync(c => c.Id == id)
                };
                Assert.False(exists);
                var link = await check.QualityRecordLinks.AsNoTracking().SingleAsync(l => l.Id == exact.LinkId);
                Assert.Equal(clock.UtcNow, link.ChangedAtUtc);
                var audit = await check.AuditLogs.AsNoTracking().SingleAsync(a => a.Id == link.ChangeAuditLogId);
                Assert.Equal("Delete", audit.Action);
                Assert.Equal(w.UserId, audit.UserId);
                Assert.Equal(LimitEntityName(type), audit.EntityName);
                Assert.Equal(id.ToString(CultureInfo.InvariantCulture), audit.EntityId);
                Assert.Contains("30", audit.PreviousValue);
                Assert.Null(audit.NewValue);
            }
        });

    [PostgresFact]
    public Task Location_limits_can_be_created_when_their_gate_is_off() =>
        PostgresCases.RunAsync(LocationTargets, async type =>
        {
            var clock = new MutableClock(BaseNow);
            var w = await ArrangeGateWorldAsync(clock, gateOn: false);
            var parentId = await CreateLocationParentAsync(clock, type);
            int id;
            await using (var act = Context(clock, w.UserId))
                id = await CreateLimitAsync(act, clock, w, type, parentId, "CC-IGNORED");
            await using var check = Context(clock);
            Assert.Equal("10", await ReadLimitAsync(check, type, id));
            var entityId = id.ToString(CultureInfo.InvariantCulture);
            var audit = await check.AuditLogs.AsNoTracking().SingleAsync(a => a.EntityId == entityId
                && a.EntityName == LimitEntityName(type) && a.Action == "Create");
            Assert.Equal(w.UserId, audit.UserId);
            Assert.Null(audit.Reason);
            Assert.Contains("10", audit.NewValue);
        });

    [PostgresFact]
    public async Task Unmapped_room_limit_code_has_a_coded_refusal()
    {
        var clock = new MutableClock(BaseNow);
        var w = await ArrangeGateWorldAsync(clock);
        var roomId = await CreateLocationParentAsync(clock, QualityLinkTargetType.RoomTestConfiguration);
        await using (var act = Context(clock, w.UserId))
        {
            var service = new EnvironmentalMonitoringMasterDataService(act, gate: ExtensionGate(act, clock, null));
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                service.CreateRoomTestConfigurationAsync(new(roomId, RoomTestTypes.PassiveAirSample, w.NewTestCode, "10", "20", "30", "CFU")));
            Assert.Equal(MessageCodes.ChangeControlGateTestCodeUnmapped, ex.Code);
        }
        await using var check = Context(clock);
        Assert.False(await check.RoomTestConfigurations.AsNoTracking().AnyAsync(c => c.RoomId == roomId));
    }

    [PostgresFact]
    public async Task Item_name_edit_is_ungated_but_removing_an_assignment_needs_approval_and_marks_the_item()
    {
        var clock = new MutableClock(BaseNow);
        var w = await ArrangeGateWorldAsync(clock);
        string code;
        await using (var arrange = Context(clock))
            code = await arrange.Items.AsNoTracking().Where(i => i.Id == w.ItemId).Select(i => i.Code).SingleAsync();
        var rename = new ItemSaveRequest("Renamed item", code, SampleCategory.FinishedProduct, null, [new(w.TestCode, "Display")]);

        await using (var act = Context(clock, w.UserId))
        {
            var service = new ItemService(act, gate: ExtensionGate(act, clock, null));
            await service.UpdateAsync(w.ItemId, rename, currentUserId: w.UserId);
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                service.UpdateAsync(w.ItemId, rename with { AssignedTests = [] }, currentUserId: w.UserId));
            Assert.Equal(MessageCodes.ChangeControlGateRequired, ex.Code);
        }

        int assignmentId;
        await using (var check = Context(clock))
        {
            var item = await check.Items.AsNoTracking().Include(i => i.AssignedTests).SingleAsync(i => i.Id == w.ItemId);
            Assert.Equal("Renamed item", item.Name);
            Assert.Equal(w.TestCode, Assert.Single(item.AssignedTests).TestCode);
            assignmentId = item.AssignedTests.Single().Id;
        }

        var exact = await SeedChangeControlAsync(clock, w.UserId, w.SectionId,
            ChangeControlStatus.ApprovedForImplementation, QualityLinkTargetType.Item, w.ItemId);
        await using (var act = Context(clock, w.UserId))
        {
            var service = new ItemService(act, gate: ExtensionGate(act, clock, exact.Number));
            await service.UpdateAsync(w.ItemId, rename with { AssignedTests = [] }, currentUserId: w.UserId);
        }

        await using (var check = Context(clock))
        {
            Assert.False(await check.SampleTests.AsNoTracking().AnyAsync(t => t.Id == assignmentId));
            var link = await check.QualityRecordLinks.AsNoTracking().SingleAsync(l => l.Id == exact.LinkId);
            Assert.Equal(BaseNow, link.ChangedAtUtc);
            var audit = await check.AuditLogs.AsNoTracking().SingleAsync(a => a.Id == link.ChangeAuditLogId);
            Assert.Equal(nameof(SampleTest), audit.EntityName);
            Assert.Equal(assignmentId.ToString(CultureInfo.InvariantCulture), audit.EntityId);
            Assert.Equal(w.UserId, audit.UserId);
            Assert.Equal("Delete", audit.Action);
            Assert.Equal($"Change control {exact.Number}", audit.Reason);
            Assert.Contains(w.TestCode, audit.PreviousValue);
            Assert.Null(audit.NewValue);
        }
    }

    [PostgresFact]
    public async Task Planned_item_creation_availability_and_deletion_link_to_their_audits()
    {
        var clock = new MutableClock(BaseNow);
        var w = await ArrangeGateWorldAsync(clock);
        var request = new ItemSaveRequest("New gated item", "ITEM-" + w.NewTestCode, SampleCategory.FinishedProduct, null,
            [new(w.TestCode, "Assigned test")]);
        await using (var act = Context(clock, w.UserId))
        {
            var refusal = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                new ItemService(act, gate: ExtensionGate(act, clock, null)).CreateAsync(request, w.UserId));
            Assert.Equal(MessageCodes.ChangeControlGateRequired, refusal.Code);
        }

        var planned = await SeedChangeControlAsync(clock, w.UserId, w.SectionId, ChangeControlStatus.ApprovedForImplementation,
            QualityLinkTargetType.Item, null, request.Code);
        int id;
        await using (var act = Context(clock, w.UserId))
            id = (await new ItemService(act, gate: ExtensionGate(act, clock, planned.Number)).CreateAsync(request, w.UserId)).Id;

        await using (var check = Context(clock))
        {
            var stored = await check.Items.AsNoTracking().Include(i => i.AssignedTests).SingleAsync(i => i.Id == id);
            Assert.Equal(request.Code, stored.Code);
            Assert.Equal(w.TestCode, Assert.Single(stored.AssignedTests).TestCode);
            await VerifyItemAuditAsync(check, planned.LinkId, id, w.UserId, clock.UtcNow, "Create", null);
        }

        await using (var act = Context(clock, w.UserId))
        {
            var service = new ItemService(act, gate: ExtensionGate(act, clock, null));
            var refusal = await Assert.ThrowsAsync<BusinessRuleException>(() => service.SetActiveAsync(id, false, "Freeze test item", w.UserId));
            Assert.Equal(MessageCodes.ChangeControlGateRequired, refusal.Code);
        }

        var exact = await SeedChangeControlAsync(clock, w.UserId, w.SectionId, ChangeControlStatus.ApprovedForImplementation,
            QualityLinkTargetType.Item, id);
        await using (var act = Context(clock, w.UserId))
            await new ItemService(act, gate: ExtensionGate(act, clock, exact.Number)).SetActiveAsync(id, true, "Keep item active", w.UserId);
        await using (var check = Context(clock))
        {
            var link = await check.QualityRecordLinks.AsNoTracking().SingleAsync(l => l.Id == exact.LinkId);
            Assert.Null(link.ChangedAtUtc);
            Assert.Null(link.ChangeAuditLogId);
        }

        var wrong = await SeedChangeControlAsync(clock, w.UserId, w.SectionId, ChangeControlStatus.ApprovedForImplementation,
            QualityLinkTargetType.Item, w.ItemId);
        await using (var act = Context(clock, w.UserId))
        {
            var service = new ItemService(act, gate: ExtensionGate(act, clock, wrong.Number));
            var refusal = await Assert.ThrowsAsync<BusinessRuleException>(() => service.SetActiveAsync(id, false, "Freeze test item", w.UserId));
            Assert.Equal(MessageCodes.ChangeControlGateRecordNotListed, refusal.Code);
        }

        clock.UtcNow = BaseNow.AddMinutes(1);
        await using (var act = Context(clock, w.UserId))
            await new ItemService(act, gate: ExtensionGate(act, clock, planned.Number)).SetActiveAsync(id, false, "Freeze test item", w.UserId);
        await using (var check = Context(clock))
        {
            Assert.False(await check.Items.AsNoTracking().Where(i => i.Id == id).Select(i => i.IsActive).SingleAsync());
            await VerifyItemAuditAsync(check, planned.LinkId, id, w.UserId, clock.UtcNow, "Update", false);
        }

        await using (var act = Context(clock, w.UserId))
        {
            var service = new ItemService(act, gate: ExtensionGate(act, clock, null));
            var refusal = await Assert.ThrowsAsync<BusinessRuleException>(() => service.DeleteAsync(id, "Delete unused test item", w.UserId));
            Assert.Equal(MessageCodes.ChangeControlGateRequired, refusal.Code);
        }

        clock.UtcNow = BaseNow.AddMinutes(2);
        await using (var act = Context(clock, w.UserId))
            await new ItemService(act, gate: ExtensionGate(act, clock, planned.Number)).DeleteAsync(id, "Delete unused test item", w.UserId);
        await using (var check = Context(clock))
        {
            Assert.False(await check.Items.AsNoTracking().AnyAsync(i => i.Id == id));
            Assert.False(await check.SampleTests.AsNoTracking().AnyAsync(t => t.ItemId == id));
            await VerifyItemAuditAsync(check, planned.LinkId, id, w.UserId, clock.UtcNow, "Delete", null);
        }
    }

    private static async Task VerifyItemAuditAsync(MicroLimsDbContext db, int linkId, int id, int actor,
        DateTime changedAt, string action, bool? isActive)
    {
        var link = await db.QualityRecordLinks.AsNoTracking().SingleAsync(l => l.Id == linkId);
        Assert.Equal(id, link.TargetId);
        Assert.Equal(changedAt, link.ChangedAtUtc);
        var audit = await db.AuditLogs.AsNoTracking().SingleAsync(a => a.Id == link.ChangeAuditLogId);
        Assert.Equal(nameof(Item), audit.EntityName);
        Assert.Equal(id.ToString(CultureInfo.InvariantCulture), audit.EntityId);
        Assert.Equal(actor, audit.UserId);
        Assert.Equal(action, audit.Action);
        Assert.Contains("Change control ", audit.Reason);
        if (action == "Create")
            Assert.Null(audit.PreviousValue);
        if (isActive is bool active)
        {
            var previous = System.Text.Json.Nodes.JsonNode.Parse(audit.PreviousValue ?? "{}");
            var next = System.Text.Json.Nodes.JsonNode.Parse(audit.NewValue ?? "{}");
            Assert.Equal(!active, previous?["IsActive"]?.GetValue<bool>());
            Assert.Equal(active, next?["IsActive"]?.GetValue<bool>());
        }
        if (action == "Delete")
        {
            Assert.NotNull(audit.PreviousValue);
            Assert.Null(audit.NewValue);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-QLT-022")]
    public Task Deactivating_a_location_requires_its_own_link_and_marks_the_parent_audit() =>
        PostgresCases.RunAsync(LocationTargets.Take(2), async type =>
        {
            var clock = new MutableClock(BaseNow);
            var w = await ArrangeGateWorldAsync(clock);
            var parent = await CreateLocationParentAsync(clock, type);
            int configId;
            await using (var arrange = Context(clock))
            {
                if (type == QualityLinkTargetType.WaterSamplingConfiguration)
                {
                    var config = new SamplingConfiguration { WaterSamplingPointId = parent, TestCode = w.TestCode };
                    arrange.SamplingConfigurations.Add(config);
                    await arrange.SaveChangesAsync();
                    configId = config.Id;
                }
                else
                {
                    var config = new RoomTestConfiguration { RoomId = parent, TestCode = w.TestCode, TestType = LocationTestType(type) };
                    arrange.RoomTestConfigurations.Add(config);
                    await arrange.SaveChangesAsync();
                    configId = config.Id;
                }
            }

            var locationType = type == QualityLinkTargetType.WaterSamplingConfiguration
                ? QualityLinkTargetType.WaterSamplingPoint : QualityLinkTargetType.Room;
            var refusal = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                SetLocationActiveAsync(clock, w, locationType, parent, false, null));
            Assert.Equal(MessageCodes.ChangeControlGateRequired, refusal.Code);
            var limitCc = await SeedChangeControlAsync(clock, w.UserId, w.SectionId, ChangeControlStatus.ApprovedForImplementation, type, configId);
            var wrongTarget = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                SetLocationActiveAsync(clock, w, locationType, parent, false, limitCc.Number));
            Assert.Equal(MessageCodes.ChangeControlGateRecordNotListed, wrongTarget.Code);
            var cc = await SeedChangeControlAsync(clock, w.UserId, w.SectionId, ChangeControlStatus.ApprovedForImplementation, locationType, parent);
            await SetLocationActiveAsync(clock, w, locationType, parent, false, cc.Number);

            await using var check = Context(clock);
            var isWater = type == QualityLinkTargetType.WaterSamplingConfiguration;
            Assert.False(isWater
                ? await check.WaterSamplingPoints.AsNoTracking().Where(p => p.Id == parent).Select(p => p.IsActive).SingleAsync()
                : await check.Rooms.AsNoTracking().Where(r => r.Id == parent).Select(r => r.IsActive).SingleAsync());
            var link = await check.QualityRecordLinks.AsNoTracking().SingleAsync(l => l.Id == cc.LinkId);
            Assert.Equal(BaseNow, link.ChangedAtUtc);
            var audit = await check.AuditLogs.AsNoTracking().SingleAsync(a => a.Id == link.ChangeAuditLogId);
            Assert.Equal(isWater ? nameof(WaterSamplingPoint) : nameof(Room), audit.EntityName);
            Assert.Equal(parent.ToString(CultureInfo.InvariantCulture), audit.EntityId);
            Assert.Equal(w.UserId, audit.UserId);
            Assert.Equal("Update", audit.Action);
            Assert.Contains("\"IsActive\":true", audit.PreviousValue);
            Assert.Contains("\"IsActive\":false", audit.NewValue);
        });

    [PostgresFact]
    [Trait("Requirement", "FS-QLT-022")]
    public Task Empty_location_availability_and_deletion_require_a_site_wide_change_control() =>
        PostgresCases.RunAsync(new[] { QualityLinkTargetType.WaterSamplingPoint, QualityLinkTargetType.Room }, async type =>
        {
            var clock = new MutableClock(BaseNow);
            var w = await ArrangeGateWorldAsync(clock);
            var isWater = type == QualityLinkTargetType.WaterSamplingPoint;
            var parent = await CreateLocationParentAsync(clock,
                isWater ? QualityLinkTargetType.WaterSamplingConfiguration : QualityLinkTargetType.RoomTestConfiguration);
            var laboratory = await SeedChangeControlAsync(clock, w.UserId, w.SectionId,
                ChangeControlStatus.ApprovedForImplementation, type, parent);
            var site = await SeedChangeControlAsync(clock, w.UserId, null,
                ChangeControlStatus.ApprovedForImplementation, type, parent);

            var missing = await Assert.ThrowsAsync<BusinessRuleException>(() => SetLocationActiveAsync(clock, w, type, parent, false, null));
            Assert.Equal(MessageCodes.ChangeControlGateRequired, missing.Code);
            var wrongScope = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                SetLocationActiveAsync(clock, w, type, parent, false, laboratory.Number));
            Assert.Equal(MessageCodes.ChangeControlGateWrongLaboratory, wrongScope.Code);
            await SetLocationActiveAsync(clock, w, type, parent, false, site.Number);
            await AssertWriteAsync("Update", true, false);

            clock.UtcNow = BaseNow.AddMinutes(1);
            await SetLocationActiveAsync(clock, w, type, parent, true, site.Number);
            await AssertWriteAsync("Update", false, true);

            clock.UtcNow = BaseNow.AddMinutes(2);
            async Task DeleteAsync(string? number)
            {
                await using var act = Context(clock, w.UserId);
                var gate = ExtensionGate(act, clock, number);
                if (isWater)
                    await new WaterMasterDataService(act, new UserSectionScopeService(act), gate: gate).DeleteWaterSamplingPointAsync(w.UserId, parent);
                else
                    await new EnvironmentalMonitoringMasterDataService(act, gate: gate).DeleteRoomAsync(parent);
            }

            var missingOnDelete = await Assert.ThrowsAsync<BusinessRuleException>(() => DeleteAsync(null));
            Assert.Equal(MessageCodes.ChangeControlGateRequired, missingOnDelete.Code);
            await DeleteAsync(site.Number);
            await AssertWriteAsync("Delete", true, null);

            async Task AssertWriteAsync(string action, bool previousActive, bool? newActive)
            {
                await using var check = Context(clock);
                var values = isWater
                    ? await check.WaterSamplingPoints.AsNoTracking().Where(p => p.Id == parent).Select(p => p.IsActive).ToListAsync()
                    : await check.Rooms.AsNoTracking().Where(r => r.Id == parent).Select(r => r.IsActive).ToListAsync();
                if (newActive is bool active)
                    Assert.Equal(active, Assert.Single(values));
                else
                    Assert.Empty(values);
                var link = await check.QualityRecordLinks.AsNoTracking().SingleAsync(l => l.Id == site.LinkId);
                Assert.Equal(clock.UtcNow, link.ChangedAtUtc);
                var audit = await check.AuditLogs.AsNoTracking().SingleAsync(a => a.Id == link.ChangeAuditLogId);
                Assert.Equal(type.ToString(), audit.EntityName);
                Assert.Equal(parent.ToString(CultureInfo.InvariantCulture), audit.EntityId);
                Assert.Equal(w.UserId, audit.UserId);
                Assert.Equal(action, audit.Action);
                var before = System.Text.Json.Nodes.JsonNode.Parse(audit.PreviousValue ?? "{}");
                var after = System.Text.Json.Nodes.JsonNode.Parse(audit.NewValue ?? "null");
                Assert.Equal(previousActive, before?["IsActive"]?.GetValue<bool>());
                Assert.Equal(newActive, after?["IsActive"]?.GetValue<bool>());
            }
        });

    private async Task SetLocationActiveAsync(MutableClock clock, GateWorld w,
        QualityLinkTargetType type, int id, bool active, string? number)
    {
        await using var act = Context(clock, w.UserId);
        var gate = ExtensionGate(act, clock, number);
        if (type == QualityLinkTargetType.WaterSamplingPoint)
        {
            var point = await act.WaterSamplingPoints.AsNoTracking().SingleAsync(p => p.Id == id);
            await new WaterMasterDataService(act, new UserSectionScopeService(act), gate: gate)
                .UpdateWaterSamplingPointAsync(w.UserId, id,
                    new(point.Code, point.Location, point.TestingFrequency, point.AssignedTestCodes, point.WaterDepartmentId, active));
        }
        else
        {
            var room = await act.Rooms.AsNoTracking().SingleAsync(r => r.Id == id);
            await new EnvironmentalMonitoringMasterDataService(act, gate: gate)
                .UpdateRoomAsync(id, new(room.Name, room.DepartmentId, room.GradeClassification, active));
        }
    }

    [PostgresFact]
    public async Task One_site_wide_change_control_covers_item_assignments_across_laboratories()
    {
        var clock = new MutableClock(BaseNow);
        var w = await ArrangeGateWorldAsync(clock);
        string itemCode;
        await using (var arrange = Context(clock))
        {
            itemCode = await arrange.Items.AsNoTracking().Where(i => i.Id == w.ItemId).Select(i => i.Code).SingleAsync();
            var deptId = await arrange.DocumentSections.AsNoTracking().Where(s => s.Id == w.OtherSectionId)
                .Select(s => s.DepartmentId).SingleAsync();
            arrange.UserOrgMemberships.Add(new UserOrgMembership { UserId = w.UserId, DepartmentId = deptId, SectionId = w.OtherSectionId });
            arrange.TestDefinitions.Add(new TestDefinition { Code = w.NewTestCode, DisplayName = "Other laboratory test",
                SectionId = w.OtherSectionId, WorkflowType = WorkflowType.Observation, EquationType = EquationType.None });
            await arrange.SaveChangesAsync();
        }

        var update = new ItemSaveRequest("Gate Item", itemCode, SampleCategory.FinishedProduct, null, [new(w.NewTestCode, "Other test")]);
        var local = await SeedChangeControlAsync(clock, w.UserId, w.SectionId, ChangeControlStatus.ApprovedForImplementation,
            QualityLinkTargetType.Item, w.ItemId);
        await using (var act = Context(clock, w.UserId))
        {
            var service = new ItemService(act, gate: ExtensionGate(act, clock, local.Number));
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => service.UpdateAsync(w.ItemId, update, currentUserId: w.UserId));
            Assert.Equal(MessageCodes.ChangeControlGateWrongLaboratory, ex.Code);
        }

        var site = await SeedChangeControlAsync(clock, w.UserId, null, ChangeControlStatus.ApprovedForImplementation,
            QualityLinkTargetType.Item, w.ItemId);
        await using (var act = Context(clock, w.UserId))
            await new ItemService(act, gate: ExtensionGate(act, clock, site.Number)).UpdateAsync(w.ItemId, update, currentUserId: w.UserId);

        await using var check = Context(clock);
        var assignment = await check.SampleTests.AsNoTracking().SingleAsync(t => t.ItemId == w.ItemId);
        Assert.Equal(w.NewTestCode, assignment.TestCode);
        var link = await check.QualityRecordLinks.AsNoTracking().SingleAsync(l => l.Id == site.LinkId);
        Assert.Equal(BaseNow, link.ChangedAtUtc);
        var audit = await check.AuditLogs.AsNoTracking().SingleAsync(a => a.Id == link.ChangeAuditLogId);
        Assert.Equal(w.UserId, audit.UserId);
        Assert.Equal(nameof(SampleTest), audit.EntityName);
        Assert.Equal($"Change control {site.Number}", audit.Reason);
        Assert.True(await check.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == nameof(SampleTest) &&
            a.EntityId == assignment.Id.ToString() && a.Action == "Create" && a.NewValue != null && a.NewValue.Contains(w.NewTestCode)));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-QLT-022")]
    public Task Hplc_and_gc_child_only_updates_use_the_method_link_and_record_the_child_audit() =>
        PostgresCases.RunAsync(Enum.GetValues<HplcTechnique>(), async technique =>
        {
            var clock = new MutableClock(BaseNow);
            var w = await ArrangeGateWorldAsync(clock);
            SaveHplcMethodRequest request;
            await using (var arrange = Context(clock, w.UserId))
            {
                var diluent = new SolutionMaster { SectionId = w.SectionId, Name = "Gate diluent", Type = SolutionType.Diluent,
                    CreatedByUserId = w.UserId, LastModifiedByUserId = w.UserId, CreatedAt = BaseNow, LastModifiedAt = BaseNow };
                var phase = new SolutionMaster { SectionId = w.SectionId, Name = "Gate phase", Type = SolutionType.MobilePhase,
                    CreatedByUserId = w.UserId, LastModifiedByUserId = w.UserId, CreatedAt = BaseNow, LastModifiedAt = BaseNow };
                var standard = new MaterialMasterEntry { SectionId = w.SectionId, Code = w.NewTestCode, Name = "Gate standard",
                    Category = MaterialMasterCategory.ReferenceStandard, BaseUnit = MaterialUnit.Gram, CreatedByUserId = w.UserId,
                    LastModifiedByUserId = w.UserId, CreatedAt = BaseNow, LastModifiedAt = BaseNow };
                arrange.AddRange(diluent, phase, standard);
                await arrange.SaveChangesAsync();
                request = HplcMethodServiceTests.Req(diluent.Id, [new("A", phase.Id, null)],
                    [HplcMethodServiceTests.AnalyteInput(standard.Id)], sectionId: w.SectionId, reason: "Change the assay criterion")
                    with { EffectiveDate = BaseNow };
                if (technique == HplcTechnique.Gc)
                {
                    request = request with
                    {
                        Technique = HplcTechnique.Gc, DetectorType = HplcDetectorType.Fid, ColumnDesignation = "G43",
                        FilmThicknessUm = 3m, CarrierGas = CarrierGas.Helium, SplitRatio = 5m, InletTemperatureC = 140m,
                        DetectorTemperatureC = 250m, MobilePhases = [], ParticleSizeUm = null, ColumnTemperatureC = null,
                        OvenSteps = [new(null, 40m, 20m), new(10m, 240m, 20m)],
                        Analytes = [request.Analytes[0] with { WavelengthNm = null }]
                    };
                }
            }

            var approved = await SeedChangeControlAsync(clock, w.UserId, w.SectionId, ChangeControlStatus.ApprovedForImplementation,
                QualityLinkTargetType.HplcMethod, null, $"{w.SectionId}:{request.Abbreviation}");
            int methodId;
            int analyteId;
            await using (var act = Context(clock, w.UserId))
            {
                var service = HplcService(act, clock, approved.Number);
                var created = await service.CreateAsync(request, w.UserId);
                methodId = created.Id;
                analyteId = Assert.Single(created.Analytes).Id;
            }
            var edit = request with { Analytes = [request.Analytes[0] with { Id = analyteId, SstMaxRsdPercent = 2m }] };
            await using (var act = Context(clock, w.UserId))
            {
                var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => HplcService(act, clock, null).UpdateAsync(methodId, edit, w.UserId));
                Assert.Equal(MessageCodes.ChangeControlGateRequired, ex.Code);
            }
            await using (var act = Context(clock, w.UserId))
                await HplcService(act, clock, approved.Number).UpdateAsync(methodId, edit, w.UserId);

            await using (var check = Context(clock))
            {
                var analyte = await check.HplcMethodAnalytes.AsNoTracking().SingleAsync(x => x.Id == analyteId);
                Assert.Equal(2m, analyte.SstMaxRsdPercent);
                var link = await check.QualityRecordLinks.AsNoTracking().SingleAsync(l => l.Id == approved.LinkId);
                Assert.Equal(methodId, link.TargetId);
                Assert.Equal(BaseNow, link.ChangedAtUtc);
                var audit = await check.AuditLogs.AsNoTracking().SingleAsync(a => a.Id == link.ChangeAuditLogId);
                Assert.Equal(nameof(HplcMethodAnalyte), audit.EntityName);
                Assert.Equal(analyteId.ToString(CultureInfo.InvariantCulture), audit.EntityId);
                Assert.Equal("Update", audit.Action);
                Assert.Equal(w.UserId, audit.UserId);
                Assert.Contains("\"SstMaxRsdPercent\":2", audit.NewValue);
                Assert.Contains("\"SstMaxRsdPercent\":null", audit.PreviousValue);
            }

            var wrong = await SeedChangeControlAsync(clock, w.UserId, w.SectionId, ChangeControlStatus.ApprovedForImplementation,
                QualityLinkTargetType.HplcMethod, null, $"{w.SectionId}:OTHER");
            await using (var act = Context(clock, w.UserId))
            {
                var refusal = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                    HplcService(act, clock, wrong.Number).SetActiveAsync(methodId, false, "Retire test method", w.UserId));
                Assert.Equal(MessageCodes.ChangeControlGateRecordNotListed, refusal.Code);
            }

            var exact = await SeedChangeControlAsync(clock, w.UserId, w.SectionId, ChangeControlStatus.ApprovedForImplementation,
                QualityLinkTargetType.HplcMethod, methodId);
            await using (var act = Context(clock, w.UserId))
                await HplcService(act, clock, exact.Number).UpdateAsync(methodId, edit, w.UserId);
            await using (var check = Context(clock))
            {
                var unmarked = await check.QualityRecordLinks.AsNoTracking().SingleAsync(l => l.Id == exact.LinkId);
                Assert.Null(unmarked.ChangedAtUtc);
                Assert.Null(unmarked.ChangeAuditLogId);
            }

            clock.UtcNow = BaseNow.AddMinutes(1);
            await using (var act = Context(clock, w.UserId))
                await HplcService(act, clock, exact.Number).SetActiveAsync(methodId, false, "Retire test method", w.UserId);
            await using (var check = Context(clock))
            {
                Assert.False(await check.HplcMethods.AsNoTracking().Where(m => m.Id == methodId).Select(m => m.IsActive).SingleAsync());
                var link = await check.QualityRecordLinks.AsNoTracking().SingleAsync(l => l.Id == exact.LinkId);
                Assert.Equal(clock.UtcNow, link.ChangedAtUtc);
                var audit = await check.AuditLogs.AsNoTracking().SingleAsync(a => a.Id == link.ChangeAuditLogId);
                Assert.Equal(nameof(HplcMethod), audit.EntityName);
                Assert.Equal(methodId.ToString(CultureInfo.InvariantCulture), audit.EntityId);
                Assert.Equal("Update", audit.Action);
                Assert.Equal(w.UserId, audit.UserId);
                Assert.Contains("\"IsActive\":true", audit.PreviousValue);
                Assert.Contains("\"IsActive\":false", audit.NewValue);
            }

            await using (var arrange = Context(clock))
            {
                var setting = await arrange.QualitySectionSettings.SingleAsync(x => x.SectionId == w.SectionId);
                setting.ChangeControlRequired = false;
                await arrange.SaveChangesAsync();
            }
            clock.UtcNow = BaseNow.AddMinutes(2);
            await using (var act = Context(clock, w.UserId))
                await HplcService(act, clock, null).SetActiveAsync(methodId, true, "Reinstate test method", w.UserId);
            await using (var check = Context(clock))
            {
                Assert.True(await check.HplcMethods.AsNoTracking().Where(m => m.Id == methodId).Select(m => m.IsActive).SingleAsync());
                var link = await check.QualityRecordLinks.AsNoTracking().SingleAsync(l => l.Id == exact.LinkId);
                Assert.Equal(BaseNow.AddMinutes(1), link.ChangedAtUtc);
                var entityId = methodId.ToString(CultureInfo.InvariantCulture);
                var audit = await check.AuditLogs.AsNoTracking().SingleAsync(log => log.EntityName == nameof(HplcMethod) &&
                    log.EntityId == entityId && log.Action == "Update" && log.Timestamp == clock.UtcNow);
                Assert.Equal(w.UserId, audit.UserId);
                Assert.Contains("\"IsActive\":false", audit.PreviousValue);
                Assert.Contains("\"IsActive\":true", audit.NewValue);
            }
        });

    [PostgresFact]
    [Trait("Requirement", "FS-QLT-022")]
    public async Task Icp_element_only_update_marks_the_test_definition_link()
    {
        var clock = new MutableClock(BaseNow);
        var w = await ArrangeGateWorldAsync(clock);
        int elementId;
        await using (var arrange = Context(clock))
        {
            var test = await arrange.TestDefinitions.SingleAsync(t => t.Id == w.TestDefId);
            test.WorkflowType = WorkflowType.IcpMethodAssay;
            test.EquationType = EquationType.IcpMethodAssay;
            test.MethodAbbreviation = test.Code;
            test.IcpMode = IcpTestMode.Assay;
            test.IcpSampleForm = IcpSampleForm.Solid;
            test.IcpTheoreticalAmount = 0.5m;
            var element = new TestDefinitionIcpElement { Symbol = "Zn", TargetPpm = 10m, DisplayOrder = 1 };
            test.IcpElements.Add(element);
            await arrange.SaveChangesAsync();
            elementId = element.Id;
        }
        var cc = await SeedChangeControlAsync(clock, w.UserId, w.SectionId, ChangeControlStatus.ApprovedForImplementation,
            QualityLinkTargetType.TestDefinition, w.TestDefId);
        await using (var act = Context(clock, w.UserId))
        {
            var service = new TestDefinitionMasterDataService(act, new UserSectionScopeService(act),
                new AuditEventService(act, fixture.CreateSequenceHelper(act), clock), changeControlGate: ExtensionGate(act, clock, cc.Number));
            await service.UpdateTestDefinitionAsync(w.UserId, w.TestDefId, new(w.TestCode, "Gate Test")
            {
                IcpElements = [new(elementId, "Zn", 12.5m)]
            });
        }
        await using var check = Context(clock);
        var elementAfter = await check.TestDefinitionIcpElements.AsNoTracking().SingleAsync(e => e.Id == elementId);
        Assert.Equal(12.5m, elementAfter.TargetPpm);
        var link = await check.QualityRecordLinks.AsNoTracking().SingleAsync(l => l.Id == cc.LinkId);
        Assert.Equal(BaseNow, link.ChangedAtUtc);
        var audit = await check.AuditLogs.AsNoTracking().SingleAsync(a => a.Id == link.ChangeAuditLogId);
        Assert.Equal(nameof(TestDefinitionIcpElement), audit.EntityName);
        Assert.Equal(elementId.ToString(CultureInfo.InvariantCulture), audit.EntityId);
        Assert.Equal(w.UserId, audit.UserId);
        Assert.Equal("Update", audit.Action);
        Assert.Contains("\"TargetPpm\":10", audit.PreviousValue);
        Assert.Contains("\"TargetPpm\":12.5", audit.NewValue);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-QLT-022")]
    public async Task Workbook_rehearsal_reports_the_gated_row_and_load_refuses_it()
    {
        var clock = new MutableClock(BaseNow);
        var w = await ArrangeGateWorldAsync(clock);
        string itemCode;
        await using (var arrange = Context(clock))
            itemCode = await arrange.Items.AsNoTracking().Where(x => x.Id == w.ItemId).Select(x => x.Code).SingleAsync();
        const string parameter = "Workbook gate extension";
        var bytes = MasterDataWorkbookPostgresIntegrationTests.Workbook((SpecificationsSheet.SheetName,
            [new Dictionary<string, string>
            {
                ["ItemCode"] = itemCode, ["TestCode"] = w.TestCode, ["ParameterName"] = parameter,
                ["LimitType"] = nameof(LimitType.Qualitative), ["ExpectedResultText"] = "Pass"
            }]));
        var helpers = new MasterDataWorkbookPostgresIntegrationTests(fixture);
        WorkbookReport validation;
        await using (var act = Context(clock, w.UserId))
            validation = await helpers.Service(act, gate: ExtensionGate(act, clock, null)).ValidateAsync(bytes, w.UserId);

        MasterDataImportResult import;
        await using (var act = Context(clock, w.UserId))
            import = await helpers.Service(act, gate: ExtensionGate(act, clock, null))
                .ImportAsync(bytes, "extension.xlsx", w.UserId, "Gate-test-pw", null, null);
        Assert.False(import.Committed);
        foreach (var report in new[] { validation, import.Report })
        {
            var finding = Assert.Single(report.Errors);
            Assert.Equal(2, finding.Row);
            Assert.Equal(SpecificationsSheet.SheetName, finding.Sheet);
            Assert.Equal(MessageCodes.ChangeControlGateRequired, finding.Code);
        }

        await using var check = Context(clock);
        Assert.False(await check.Specifications.AsNoTracking().AnyAsync(s => s.ItemId == w.ItemId && s.ParameterName == parameter));
        Assert.False(await check.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == nameof(Specification)
            && a.NewValue != null && a.NewValue.Contains(parameter)));
    }

    [PostgresFact]
    public Task Unchanged_item_and_method_links_each_require_closure_justification() =>
        PostgresCases.RunAsync(new[] { QualityLinkTargetType.Item, QualityLinkTargetType.HplcMethod }, async type =>
        {
            var clock = new MutableClock(BaseNow);
            var w = await ArrangeGateWorldAsync(clock);
            var cc = await SeedChangeControlAsync(clock, w.UserId, w.SectionId, ChangeControlStatus.ApprovedForImplementation,
                type, type == QualityLinkTargetType.Item ? w.ItemId : null,
                type == QualityLinkTargetType.HplcMethod ? $"{w.SectionId}:FUTURE" : null);
            uint version;
            await using (var arrange = Context(clock))
                version = await arrange.QualityRecords.AsNoTracking().Where(r => r.Id == cc.RecordId).Select(r => r.Version).SingleAsync();

            await using (var act = Context(clock, w.QaUserId))
            {
                var permissions = new PermissionService(act);
                var scope = new UserSectionScopeService(act);
                var signatures = new ElectronicSignatureService(act, clock);
                var core = new QualityRecordCore(act, permissions, scope, new ReferenceNumberGenerator(act, clock), signatures, clock);
                var config = new QualityConfigService(act, core, permissions, scope, clock, signatures);
                var service = new ChangeControlService(act, core, permissions, scope, new LabClock(clock, TimeZoneInfo.Utc),
                    new QualityDueDateService(act), config);
                var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                    service.CloseAsync(cc.RecordId, new("Implementation review", null, QaPassword), version, w.QaUserId));
                Assert.Equal(MessageCodes.ChangeControlUnchangedJustificationRequired, ex.Code);
            }

            await using var check = Context(clock);
            var detail = await check.ChangeControlDetails.AsNoTracking().SingleAsync(d => d.RecordId == cc.RecordId);
            Assert.Equal(ChangeControlStatus.ApprovedForImplementation, detail.Status);
            Assert.Null(detail.UnchangedJustification);
            Assert.False(await check.QualityRecordSteps.AsNoTracking().AnyAsync(s => s.RecordId == cc.RecordId));
        });

    private HplcMethodService HplcService(MicroLimsDbContext db, MutableClock clock, string? number) =>
        new(db, new UserSectionScopeService(db), new AuditEventService(db, fixture.CreateSequenceHelper(db), clock),
            clock, ExtensionGate(db, clock, number));

    private static ChangeControlGate ExtensionGate(MicroLimsDbContext db, MutableClock clock, string? number) =>
        new(db, new ChangeControlContext { Number = number }, clock);

    private async Task<int> CreateLocationParentAsync(MutableClock clock, QualityLinkTargetType type)
    {
        await using var db = Context(clock);
        var name = Guid.NewGuid().ToString("N")[..8];
        switch (type)
        {
            case QualityLinkTargetType.WaterSamplingConfiguration:
                var point = new WaterSamplingPoint { Code = name, Location = name };
                db.WaterSamplingPoints.Add(point);
                await db.SaveChangesAsync();
                return point.Id;
            case QualityLinkTargetType.RoomTestConfiguration:
                var room = new Room { Name = name, Department = new Department { Name = name } };
                db.Rooms.Add(room);
                await db.SaveChangesAsync();
                return room.Id;
            case QualityLinkTargetType.MachinePartConfiguration:
                var part = new MachinePart { Name = name, Machine = new Machine { Name = name } };
                db.MachineParts.Add(part);
                await db.SaveChangesAsync();
                return part.Id;
            default:
                throw new ArgumentOutOfRangeException(nameof(type));
        }
    }

    private static string LocationTestType(QualityLinkTargetType type) =>
        type == QualityLinkTargetType.RoomTestConfiguration ? RoomTestTypes.PassiveAirSample : "Swab";

    private static async Task<int> CreateLimitAsync(MicroLimsDbContext db, MutableClock clock, GateWorld w,
        QualityLinkTargetType type, int parentId, string? number)
    {
        var gate = ExtensionGate(db, clock, number);
        var scope = new UserSectionScopeService(db);
        return type switch
        {
            QualityLinkTargetType.WaterSamplingConfiguration =>
                (await new WaterMasterDataService(db, scope, gate: gate)
                    .CreateWaterSamplingConfigurationAsync(w.UserId, new(parentId, w.TestCode, "10"))).Id,
            QualityLinkTargetType.RoomTestConfiguration =>
                (await new EnvironmentalMonitoringMasterDataService(db, gate: gate, scope: scope)
                    .CreateRoomTestConfigurationAsync(new(parentId, LocationTestType(type), w.TestCode, "10", "20", "30", "CFU"))).Id,
            QualityLinkTargetType.MachinePartConfiguration =>
                (await new AfterCleaningMasterDataService(db, scope, gate)
                    .CreateMachinePartConfigurationAsync(w.UserId, new(parentId, LocationTestType(type), w.TestCode, "10"))).Id,
            _ => throw new ArgumentOutOfRangeException(nameof(type))
        };
    }

    private static Task UpdateLimitAsync(MicroLimsDbContext db, MutableClock clock, GateWorld w,
        QualityLinkTargetType type, int id, string alert, string? number)
    {
        var gate = ExtensionGate(db, clock, number);
        var scope = new UserSectionScopeService(db);
        return type switch
        {
            QualityLinkTargetType.WaterSamplingConfiguration =>
                new WaterMasterDataService(db, scope, gate: gate).UpdateWaterSamplingConfigurationAsync(w.UserId, id, new(w.TestCode, alert)),
            QualityLinkTargetType.RoomTestConfiguration =>
                new EnvironmentalMonitoringMasterDataService(db, gate: gate, scope: scope)
                    .UpdateRoomTestConfigurationAsync(id, new(LocationTestType(type), w.TestCode, alert, "20", "30", "CFU")),
            QualityLinkTargetType.MachinePartConfiguration =>
                new AfterCleaningMasterDataService(db, scope, gate)
                    .UpdateMachinePartConfigurationAsync(w.UserId, id, new(LocationTestType(type), w.TestCode, alert)),
            _ => throw new ArgumentOutOfRangeException(nameof(type))
        };
    }

    private static Task DeleteLimitAsync(MicroLimsDbContext db, MutableClock clock, GateWorld w,
        QualityLinkTargetType type, int id, string number)
    {
        var gate = ExtensionGate(db, clock, number);
        var scope = new UserSectionScopeService(db);
        return type switch
        {
            QualityLinkTargetType.WaterSamplingConfiguration =>
                new WaterMasterDataService(db, scope, gate: gate).DeleteWaterSamplingConfigurationAsync(w.UserId, id),
            QualityLinkTargetType.RoomTestConfiguration =>
                new EnvironmentalMonitoringMasterDataService(db, gate: gate, scope: scope).DeleteRoomTestConfigurationAsync(id),
            QualityLinkTargetType.MachinePartConfiguration =>
                new AfterCleaningMasterDataService(db, scope, gate).DeleteMachinePartConfigurationAsync(w.UserId, id),
            _ => throw new ArgumentOutOfRangeException(nameof(type))
        };
    }

    private static string LimitEntityName(QualityLinkTargetType type) => type == QualityLinkTargetType.WaterSamplingConfiguration
        ? nameof(SamplingConfiguration) : type.ToString();

    private static Task<string> ReadLimitAsync(MicroLimsDbContext db, QualityLinkTargetType type, int id) => type switch
    {
        QualityLinkTargetType.WaterSamplingConfiguration =>
            db.SamplingConfigurations.AsNoTracking().Where(x => x.Id == id).Select(x => x.AlertLimit).SingleAsync(),
        QualityLinkTargetType.RoomTestConfiguration =>
            db.RoomTestConfigurations.AsNoTracking().Where(x => x.Id == id).Select(x => x.AlertLimit).SingleAsync(),
        QualityLinkTargetType.MachinePartConfiguration =>
            db.MachinePartConfigurations.AsNoTracking().Where(x => x.Id == id).Select(x => x.AlertLimit).SingleAsync(),
        _ => throw new ArgumentOutOfRangeException(nameof(type))
    };

    private async Task<int> AssertLocationWriteAsync(MutableClock clock, GateWorld w, QualityLinkTargetType type,
        int id, int linkId, string action, string alert)
    {
        await using var db = Context(clock);
        Assert.Equal(alert, await ReadLimitAsync(db, type, id));
        var link = await db.QualityRecordLinks.AsNoTracking().SingleAsync(l => l.Id == linkId);
        Assert.Equal(id, link.TargetId);
        Assert.Equal(clock.UtcNow, link.ChangedAtUtc);
        var audit = await db.AuditLogs.AsNoTracking().SingleAsync(a => a.Id == link.ChangeAuditLogId);
        Assert.Equal(w.UserId, audit.UserId);
        Assert.Equal(action, audit.Action);
        Assert.Equal(LimitEntityName(type), audit.EntityName);
        Assert.Equal(id.ToString(CultureInfo.InvariantCulture), audit.EntityId);
        Assert.StartsWith("Change control ", audit.Reason);
        Assert.Equal(alert, System.Text.Json.Nodes.JsonNode.Parse(audit.NewValue ?? "{}")?["AlertLimit"]?.GetValue<string>());
        if (action == "Update")
            Assert.NotEqual(audit.PreviousValue, audit.NewValue);
        else
            Assert.Null(audit.PreviousValue);
        return audit.Id;
    }
}
