using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Services;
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
    private const string ItemDeleteReason = "Remove an unused test item";

    [PostgresFact]
    [Trait("Requirement", "FS-MDM-003")]
    public async Task Deleting_unused_item_audits_every_removed_row()
    {
        var clock = new MutableClock(BaseNow);
        var (item, attribute, actor, _, _) = await ArrangeItemDeleteAsync(clock, gateOn: false);

        await using (var act = Context(clock, actor))
            await new ItemService(act, gate: ExtensionGate(act, clock, null))
                .DeleteAsync(item.Id, ItemDeleteReason, actor);

        await using var check = Context(clock);
        await AssertItemDeleteOutcomeAsync(check, item, attribute, actor, ItemDeleteReason);
    }

    [PostgresFact]
    public async Task Gated_item_delete_audit_rows_carry_change_control_number()
    {
        var clock = new MutableClock(BaseNow);
        var (item, _, actor, sectionId, _) = await ArrangeItemDeleteAsync(clock, gateOn: true);
        var (_, number, linkId) = await SeedChangeControlAsync(clock, actor, sectionId,
            ChangeControlStatus.ApprovedForImplementation, QualityLinkTargetType.Item, item.Id);

        await using (var act = Context(clock, actor))
            await new ItemService(act, gate: ExtensionGate(act, clock, number))
                .DeleteAsync(item.Id, ItemDeleteReason, actor);

        await using var check = Context(clock);
        var itemAuditId = await AssertItemDeleteOutcomeAsync(
            check, item, null, actor, $"{ItemDeleteReason} Change control {number}");
        var link = await check.QualityRecordLinks.AsNoTracking().SingleAsync(l => l.Id == linkId);
        Assert.Equal(itemAuditId, link.ChangeAuditLogId);
        Assert.Equal(BaseNow, link.ChangedAtUtc);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MDM-003")]
    public async Task Item_with_sample_refused_and_nothing_audited()
    {
        var clock = new MutableClock(BaseNow);
        var (item, attribute, actor, _, sampleId) = await ArrangeItemDeleteAsync(clock, gateOn: false, withSample: true);

        await using (var act = Context(clock, actor))
        {
            var service = new ItemService(act, gate: ExtensionGate(act, clock, null));
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                service.DeleteAsync(item.Id, ItemDeleteReason, actor));
            Assert.Equal(MessageCodes.ItemCannotDeleteUsed, error.Code);
        }

        await using var check = Context(clock);
        await AssertItemDeleteOutcomeAsync(check, item, attribute, actor, expectedReason: null);
        Assert.True(await check.Samples.AsNoTracking().AnyAsync(s => s.Id == sampleId && s.ItemId == item.Id));
    }

    private async Task<(Item Item, SupplierStatedAttribute? Attribute, int Actor, int Section, int? SampleId)>
        ArrangeItemDeleteAsync(MutableClock clock, bool gateOn, bool withSample = false)
    {
        await using var arrange = Context(clock);
        var (actor, section) = await CreateSectionHeadAsync(arrange);
        arrange.CurrentUserId = actor;
        arrange.QualitySectionSettings.Add(new() { SectionId = section, ChangeControlRequired = gateOn });

        var suffix = Guid.NewGuid().ToString("N")[..10];
        var item = new Item { Code = $"DEL-{suffix}", Name = "Item delete audit", Category = SampleCategory.RawMaterial };
        for (var index = 1; index <= 2; index++)
        {
            var code = $"DEL-{suffix}-{index}";
            arrange.TestDefinitions.Add(new TestDefinition
            {
                Code = code, DisplayName = $"Delete audit test {index}", SectionId = section,
                WorkflowType = WorkflowType.Observation, IsActive = true
            });
            item.AssignedTests.Add(new SampleTest { TestCode = code });
            if (!gateOn)
            {
                item.Specifications.Add(new Specification
                {
                    TestCode = code, ParameterName = $"Audit parameter {index}",
                    LimitType = LimitType.Qualitative, SpecLimit = "Clear", ExpectedResultText = "Clear"
                });
            }
        }

        arrange.Items.Add(item);
        SupplierStatedAttribute? attribute = null;
        if (!gateOn)
        {
            item.Specifications[0].Stages.Add(new SpecificationStage
            {
                StageNumber = 1, StageLabel = "S1", AcceptanceCriteriaText = "Clear at stage one"
            });
            attribute = new SupplierStatedAttribute { Item = item, Name = "Supplier colour", StatedValue = "Clear" };
            arrange.SupplierStatedAttributes.Add(attribute);
        }

        Sample? sample = null;
        if (withSample)
        {
            sample = new Sample
            {
                Item = item, Category = item.Category, ReferenceNumber = $"DEL-{suffix}", ControlNumber = suffix,
                CauseOfTesting = new CauseOfTesting { Name = $"Routine-{suffix}" }, ReceivedByUserId = actor,
                ReceivedAt = clock.GetUtcNow().UtcDateTime
            };
            arrange.Samples.Add(sample);
        }

        await arrange.SaveChangesAsync();
        return (item, attribute, actor, section, sample?.Id);
    }

    private static async Task<int?> AssertItemDeleteOutcomeAsync(
        MicroLimsDbContext check, Item item, SupplierStatedAttribute? attribute, int actor, string? expectedReason)
    {
        var itemAuditId = await AssertDeleteOutcomeAsync<Item>(check, item.Id, nameof(Item.Code), item.Code, actor, expectedReason);
        foreach (var assignment in item.AssignedTests)
            await AssertDeleteOutcomeAsync<SampleTest>(check, assignment.Id, nameof(SampleTest.TestCode), assignment.TestCode, actor, expectedReason);
        foreach (var spec in item.Specifications)
        {
            await AssertDeleteOutcomeAsync<Specification>(check, spec.Id, nameof(Specification.TestCode), spec.TestCode, actor, expectedReason);
            foreach (var stage in spec.Stages)
                await AssertDeleteOutcomeAsync<SpecificationStage>(check, stage.Id, nameof(SpecificationStage.StageLabel), stage.StageLabel, actor, expectedReason);
        }

        if (attribute is not null)
            await AssertDeleteOutcomeAsync<SupplierStatedAttribute>(check, attribute.Id, nameof(SupplierStatedAttribute.Name), attribute.Name, actor, expectedReason);
        return itemAuditId;
    }

    private static async Task<int?> AssertDeleteOutcomeAsync<TEntity>(
        MicroLimsDbContext check, int id, string field, string value, int actor, string? expectedReason)
        where TEntity : class
    {
        var exists = await check.Set<TEntity>().AsNoTracking().AnyAsync(e => EF.Property<int>(e, "Id") == id);
        Assert.Equal(expectedReason is null, exists);

        var entityName = typeof(TEntity).Name;
        var entityId = id.ToString(CultureInfo.InvariantCulture);
        var audits = await check.AuditLogs.AsNoTracking()
            .Where(a => a.Action == "Delete" && a.EntityName == entityName && a.EntityId == entityId)
            .ToListAsync();
        if (expectedReason is null)
        {
            Assert.Empty(audits);
            return null;
        }

        var audit = Assert.Single(audits);
        Assert.Equal(actor, audit.UserId);
        Assert.Equal(expectedReason, audit.Reason);
        Assert.Null(audit.NewValue);
        Assert.NotNull(audit.PreviousValue);
        using var oldValues = JsonDocument.Parse(audit.PreviousValue);
        Assert.Equal(value, oldValues.RootElement.GetProperty(field).GetString());
        return audit.Id;
    }
}
