using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Services.Stability;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Stability;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Xunit;
using static MicroLIMS.Tests.IntegrationTests.StabilityWorkflowScenario;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public sealed class StabilityProtocolPostgresTests(PostgresTestFixture fixture)
{
    private readonly StabilityWorkflowScenario _scenario = new(fixture);

    [PostgresFact]
    [Trait("Requirement", "FS-STB-005")]
    public async Task Protocol_is_drafted_authored_and_independently_approved_with_signatures_and_audit()
    {
        var world = await _scenario.SeedAsync();
        var created = await _scenario.CreateAsync(world);
        var draft = await _scenario.DraftAsync(world, created, 0, 6);
        var authored = await _scenario.AuthorAsync(world, draft);
        var approved = await _scenario.ApproveAsync(world, authored);

        await using var check = fixture.CreateDbContext();
        var row = await check.StabilityProtocols.AsNoTracking().SingleAsync(p => p.Id == approved.Id);
        Assert.StartsWith("STB-2036-", row.Number);
        Assert.Equal(StabilityProtocolStatus.Approved, row.Status);
        Assert.Equal(world.Head.Id, row.AuthoredByUserId);
        Assert.Equal(world.Approver.Id, row.ApprovedByUserId);
        Assert.Equal(When.UtcDateTime, row.AuthoredAtUtc);
        Assert.Equal(When.UtcDateTime, row.ApprovedAtUtc);
        Assert.NotEqual(created.Version, draft.Version);
        Assert.NotEqual(authored.Version, row.Version);
        var signatures = await check.ElectronicSignatures.AsNoTracking().Where(s => s.EntityType == nameof(StabilityProtocol) && s.EntityId == row.Id)
            .OrderBy(s => s.Id).ToListAsync();
        Assert.Collection(signatures,
            s => AssertSignature(s, row.AuthorSignatureId, world.Head, SignatureMeaning.StabilityProtocolAuthored, draft.Version),
            s => AssertSignature(s, row.ApprovalSignatureId, world.Approver, SignatureMeaning.StabilityProtocolApproved, authored.Version));
        var createdLog = await AuditAsync(check, nameof(StabilityProtocol), row.Id, world.Head.Id, "Create");
        Assert.Contains(row.Number, createdLog.NewValue);
        var approvalLog = await AuditAsync(check, nameof(StabilityProtocol), row.Id, world.Approver.Id, "Update");
        Assert.Contains(nameof(StabilityProtocol.Status), approvalLog.PreviousValue);
        Assert.Contains(nameof(StabilityProtocol.ApprovalSignatureId), approvalLog.NewValue);
        var set = await check.StabilityLimitSets.AsNoTracking().SingleAsync(s => s.ProtocolId == row.Id);
        Assert.Equal(1, set.Sequence);
        Assert.Equal(When.UtcDateTime, set.EffectiveFromUtc);
        await AuditAsync(check, nameof(StabilityLimitSet), set.Id, world.Approver.Id, "Create");
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-005")]
    public async Task Limits_copied_at_approval_are_unaffected_by_later_specification_change()
    {
        var world = await _scenario.SeedAsync(stageSpecific: true);
        var protocol = await _scenario.ApprovedAsync(world, 0);

        await using (var act = fixture.CreateDbContext())
        {
            var master = await act.Specifications.SingleAsync(s => s.Id == world.StageSpecId);
            master.UpperLimit = 20m;
            await act.SaveChangesAsync();
        }
        await using var check = fixture.CreateDbContext();
        var set = await check.StabilityLimitSets.AsNoTracking().SingleAsync(s => s.ProtocolId == protocol.Protocol.Id);
        var row = await check.Specifications.AsNoTracking().Include(s => s.Stages).SingleAsync(s => s.StabilityLimitSetId == set.Id);
        Assert.Equal(world.TestCode, row.TestCode);
        Assert.Equal(ProductionStageRole.Stability, row.ProductionStageRole);
        Assert.Equal(5m, row.UpperLimit);
        Assert.NotEqual(world.StageSpecId, row.Id);
        var stage = Assert.Single(row.Stages);
        Assert.Equal(1, stage.StageNumber);
        Assert.Equal("First tier", stage.StageLabel);
        Assert.Equal("Copy this stage", stage.AcceptanceCriteriaText);
        await AuditAsync(check, nameof(Specification), row.Id, world.Approver.Id, "Create");
        await AuditAsync(check, nameof(SpecificationStage), stage.Id, world.Approver.Id, "Create");
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-005")]
    public async Task Author_cannot_approve_even_after_becoming_an_approver()
    {
        var world = await _scenario.SeedAsync();
        var draft = await _scenario.DraftAsync(world, await _scenario.CreateAsync(world), 0);
        var authored = await _scenario.AuthorAsync(world, draft);
        await using (var arrange = fixture.CreateDbContext())
        {
            var user = await arrange.Users.SingleAsync(u => u.Id == world.Head.Id);
            user.RoleId = world.Approver.RoleId;
            await arrange.SaveChangesAsync();
        }
        var error = await Assert.ThrowsAsync<CodedAccessDeniedException>(() => _scenario.ActAsync(authored.Version,
            s => s.Protocols.ApproveAsync(authored.Id, Password, world.Head.Id)));
        Assert.Equal(MessageCodes.StabilityIndependentApprovalRequired, error.Code);
        await AssertStillAuthoredAsync(authored);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-005")]
    public async Task Wrong_password_and_stale_version_leave_protocol_authored()
    {
        var world = await _scenario.SeedAsync();
        var draft = await _scenario.DraftAsync(world, await _scenario.CreateAsync(world), 0);
        var authored = await _scenario.AuthorAsync(world, draft);
        var wrongPassword = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(authored.Version,
            s => s.Protocols.ApproveAsync(authored.Id, "wrong password", world.Approver.Id)));
        Assert.Equal(MessageCodes.StabilitySignatureRefused, wrongPassword.Code);
        await Assert.ThrowsAnyAsync<DbUpdateConcurrencyException>(() => _scenario.ActAsync(draft.Version,
            s => s.Protocols.ApproveAsync(authored.Id, Password, world.Approver.Id)));
        await AssertStillAuthoredAsync(authored);
        await using var check = fixture.CreateDbContext();
        Assert.True(await check.AuditLogs.AsNoTracking().AnyAsync(a => a.Action == "SignatureFailed" && a.UserId == world.Approver.Id));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-005")]
    public async Task Incomplete_protocol_and_out_of_order_approval_are_refused()
    {
        var world = await _scenario.SeedAsync();
        var draft = await _scenario.CreateAsync(world);
        var error = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.AuthorAsync(world, draft));
        Assert.Equal(MessageCodes.StabilityInvalid, error.Code);
        var outOfOrder = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ApproveAsync(world, draft));
        Assert.Equal(MessageCodes.StabilityTransitionRefused, outOfOrder.Code);
        await using var check = fixture.CreateDbContext();
        Assert.Equal(StabilityProtocolStatus.Draft, await check.StabilityProtocols.AsNoTracking()
            .Where(p => p.Id == draft.Id).Select(p => p.Status).SingleAsync());
        Assert.False(await check.ElectronicSignatures.AsNoTracking().AnyAsync(s => s.EntityType == nameof(StabilityProtocol) && s.EntityId == draft.Id));
        Assert.False(await check.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == nameof(StabilityProtocol) && a.EntityId == draft.Id.ToString() && a.Action == "Update"));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-005")]
    public async Task Approval_requires_approver_permission_and_section_membership()
    {
        var world = await _scenario.SeedAsync();
        var draft = await _scenario.DraftAsync(world, await _scenario.CreateAsync(world), 0);
        var authored = await _scenario.AuthorAsync(world, draft);
        var outsider = await new ActionGuardScenarios(fixture).OutsiderAsync(RoleType.RdManager, [PermissionConstants.StabilityApprove]);
        foreach (var actor in new[] { world.Head.Id, outsider.Id })
        {
            var error = await Assert.ThrowsAsync<CodedAccessDeniedException>(() => _scenario.ActAsync(authored.Version,
                s => s.Protocols.ApproveAsync(authored.Id, Password, actor)));
            Assert.Equal(MessageCodes.StabilityAccessDenied, error.Code);
        }
        await AssertStillAuthoredAsync(authored);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-005")]
    public async Task Return_for_changes_restores_draft_and_audits_comment()
    {
        var world = await _scenario.SeedAsync();
        var draft = await _scenario.DraftAsync(world, await _scenario.CreateAsync(world), 0);
        var authored = await _scenario.AuthorAsync(world, draft);
        await _scenario.ActAsync(authored.Version, s => s.Protocols.ReturnAsync(authored.Id, "Review packaging", world.Approver.Id));
        await using var check = fixture.CreateDbContext();
        var row = await check.StabilityProtocols.AsNoTracking().SingleAsync(p => p.Id == authored.Id);
        Assert.Equal(StabilityProtocolStatus.Draft, row.Status);
        Assert.Null(row.AuthorSignatureId);
        Assert.Null(row.AuthoredByUserId);
        Assert.Null(row.AuthoredAtUtc);
        Assert.NotEqual(authored.Version, row.Version);
        Assert.True(await check.ElectronicSignatures.AsNoTracking().AnyAsync(s => s.Id == authored.AuthorSignatureId));
        var audit = await AuditAsync(check, nameof(StabilityProtocol), row.Id, world.Approver.Id, "Update");
        Assert.Equal("Review packaging", audit.Reason);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-005")]
    public async Task Approved_amendment_creates_new_limit_set_and_applies_only_under_transaction_local_setting()
    {
        var world = await _scenario.SeedAsync();
        var protocol = await _scenario.ApprovedAsync(world, 0, 6);
        await _scenario.AssignAsync(world, world.Chamber);
        var placement = await _scenario.PlaceAsync(world, protocol, 6);
        var point = protocol.TimePoints.Single(p => p.Months == 6);
        int originalId;
        await using (var read = fixture.CreateDbContext())
            originalId = await (from spec in read.Specifications.AsNoTracking()
                                join set in read.StabilityLimitSets.AsNoTracking() on spec.StabilityLimitSetId equals set.Id
                                where set.ProtocolId == protocol.Protocol.Id
                                select spec.Id).SingleAsync();

        var authored = await _scenario.AuthorChangeAsync(world, protocol, new(RemoveFutureTimePoints: [point.Id],
            Limits: [new(originalId, new UpdateSpecificationRequest(world.TestCode, Unit: "mg", ParameterName: "Value",
                LimitType: LimitType.NotMoreThan, UpperLimit: 4m))]));
        var applied = await _scenario.ActAsync(authored.Version, s => s.Amendments.ApproveAmendmentAsync(authored.Id, Password, world.Approver.Id));

        await using (var direct = fixture.CreateDbContext())
        {
            var error = await Assert.ThrowsAsync<PostgresException>(() => direct.Database.ExecuteSqlAsync(
                $"""UPDATE "StabilityTimePoints" SET "UnitsRequired" = 99 WHERE "Id" = {point.Id}"""));
            Assert.Equal("55000", error.SqlState);
        }
        await using var check = fixture.CreateDbContext();
        var saved = await check.StabilityAmendments.AsNoTracking().SingleAsync(a => a.Id == applied.Id);
        Assert.Equal(StabilityAmendmentStatus.Approved, saved.Status);
        Assert.Equal(world.Head.Id, saved.AuthoredByUserId);
        Assert.Equal(world.Approver.Id, saved.ApprovedByUserId);
        Assert.Equal(When.UtcDateTime, saved.ApprovedAtUtc);
        Assert.NotEqual(authored.Version, saved.Version);
        var sign = await check.ElectronicSignatures.AsNoTracking().SingleAsync(s => s.Id == saved.ApprovalSignatureId);
        AssertSignature(sign, saved.ApprovalSignatureId, world.Approver, SignatureMeaning.StabilityAmendmentApproved, authored.Version);
        var retiredPoint = await check.StabilityTimePoints.AsNoTracking().SingleAsync(p => p.Id == point.Id);
        Assert.True(retiredPoint.IsRemoved);
        Assert.Equal(point.UnitsRequired, retiredPoint.UnitsRequired);
        var pull = await check.StabilityPulls.AsNoTracking().SingleAsync(p => p.PlacementId == placement.Id && p.TimePointId == point.Id);
        Assert.Equal(StabilityPullStatus.Cancelled, pull.Status);
        var sets = await check.StabilityLimitSets.AsNoTracking().Where(s => s.ProtocolId == protocol.Protocol.Id).OrderBy(s => s.Sequence).ToListAsync();
        Assert.Equal(new[] { 1, 2 }, sets.Select(s => s.Sequence));
        Assert.Equal(applied.Id, sets[1].CreatedByAmendmentId);
        Assert.Equal(10m, await check.Specifications.AsNoTracking().Where(s => s.Id == originalId).Select(s => s.UpperLimit).SingleAsync());
        Assert.Equal(4m, await check.Specifications.AsNoTracking().Where(s => s.StabilityLimitSetId == sets[1].Id).Select(s => s.UpperLimit).SingleAsync());
        Assert.Equal(saved.Reason, (await AuditAsync(check, nameof(StabilityTimePoint), point.Id, world.Approver.Id, "Update")).Reason);
        await AuditAsync(check, nameof(StabilityAmendment), saved.Id, world.Approver.Id, "Update");
        await AuditAsync(check, nameof(StabilityPull), pull.Id, world.Approver.Id, "Update");
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-005")]
    public async Task Removing_a_pulled_time_point_is_refused()
    {
        var world = await _scenario.SeedAsync();
        var protocol = await _scenario.ApprovedAsync(world, 0);
        await _scenario.AssignAsync(world, world.Chamber);
        var placement = await _scenario.PlaceAsync(world, protocol, 3);
        var pull = Assert.Single(await _scenario.PullsAsync(placement.Id));
        await _scenario.ActAsync(pull.Version, s => s.Pulls.PullAsync(pull.Id, new(world.Chamber.Id, 2), world.Analyst.Id));

        var amendment = await _scenario.ActAsync(null, s => s.Amendments.CreateAmendmentAsync(protocol.Protocol.Id, new("Remove time point"), world.Head.Id));
        var error = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(amendment.Version,
            s => s.Amendments.SaveAmendmentAsync(amendment.Id, new(RemoveFutureTimePoints: [pull.TimePointId]), world.Head.Id)));
        Assert.Equal(MessageCodes.StabilityTransitionRefused, error.Code);
        await using var check = fixture.CreateDbContext();
        Assert.False(await check.StabilityTimePoints.AsNoTracking().Where(p => p.Id == pull.TimePointId).Select(p => p.IsRemoved).SingleAsync());
        Assert.Equal(amendment.Version, await check.StabilityAmendments.AsNoTracking().Where(a => a.Id == amendment.Id).Select(a => a.Version).SingleAsync());
        Assert.False(await check.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == nameof(StabilityAmendment)
            && a.EntityId == amendment.Id.ToString() && a.Action == "Update"));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-005")]
    public async Task Discontinuation_cancels_open_pulls_only_and_preserves_the_signed_scope()
    {
        var world = await _scenario.SeedAsync();
        var protocol = await _scenario.ApprovedAsync(world, 0, 6);
        await _scenario.AssignAsync(world, world.Chamber);
        var placement = await _scenario.PlaceAsync(world, protocol, 6);
        var pulls = await _scenario.PullsAsync(placement.Id);
        var done = await _scenario.ActAsync(pulls[0].Version, s => s.Pulls.PullAsync(pulls[0].Id, new(world.Chamber.Id, 2), world.Analyst.Id));
        var stop = await _scenario.ActAsync(protocol.Protocol.Version, s => s.Protocols.DiscontinueAsync(protocol.Protocol.Id,
            new(placement.BatchId, null, "Batch withdrawn", Password), world.Approver.Id));

        await using var check = fixture.CreateDbContext();
        var states = await _scenario.PullsAsync(placement.Id);
        Assert.Equal(StabilityPullStatus.Pulled, states[0].Status);
        Assert.Equal(done.Version, states[0].Version);
        Assert.Equal(StabilityPullStatus.Cancelled, states[1].Status);
        Assert.NotEqual(pulls[1].Version, states[1].Version);
        var saved = await check.StabilityDiscontinuations.AsNoTracking().SingleAsync(s => s.Id == stop.Id);
        Assert.Equal(placement.BatchId, saved.BatchId);
        Assert.Null(saved.StudyConditionId);
        Assert.Equal(When.UtcDateTime, saved.StoppedAtUtc);
        var signature = await check.ElectronicSignatures.AsNoTracking().SingleAsync(s => s.Id == saved.SignatureId);
        AssertSignature(signature, saved.SignatureId, world.Approver, SignatureMeaning.StabilityDiscontinued, protocol.Protocol.Version);
        Assert.Contains("Batch withdrawn", signature.Comment);
        await AuditAsync(check, nameof(StabilityDiscontinuation), saved.Id, world.Approver.Id, "Create");
        Assert.Equal("Batch withdrawn", (await AuditAsync(check, nameof(StabilityPull), states[1].Id, world.Approver.Id, "Update")).Reason);
    }


    [PostgresFact]
    [Trait("Requirement", "FS-STB-005")]
    public async Task Author_with_approval_permission_cannot_return_or_discontinue_own_protocol()
    {
        var world = await _scenario.SeedAsync();
        var draft = await _scenario.DraftAsync(world, await _scenario.CreateAsync(world), 0);
        var authored = await _scenario.AuthorAsync(world, draft);
        await GiveAuthorApprovalRoleAsync(world);
        var denied = await Assert.ThrowsAsync<CodedAccessDeniedException>(() => _scenario.ActAsync(authored.Version,
            s => s.Protocols.ReturnAsync(authored.Id, "Return", world.Head.Id)));
        Assert.Equal(MessageCodes.StabilityIndependentApprovalRequired, denied.Code);
        await AssertStillAuthoredAsync(authored);

        var approved = await _scenario.ApproveAsync(world, authored);
        denied = await Assert.ThrowsAsync<CodedAccessDeniedException>(() => _scenario.ActAsync(approved.Version,
            s => s.Protocols.DiscontinueAsync(approved.Id, new(null, null, "Withdraw", Password), world.Head.Id)));
        Assert.Equal(MessageCodes.StabilityIndependentApprovalRequired, denied.Code);
        await AssertProtocolUnchangedAsync(approved);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-005")]
    public async Task Protocol_author_and_discontinuation_refuse_wrong_password_and_stale_discontinuation_version()
    {
        var world = await _scenario.SeedAsync();
        var draft = await _scenario.DraftAsync(world, await _scenario.CreateAsync(world), 0);
        await AssertPasswordRefusedAsync(() => _scenario.ActAsync(draft.Version,
            s => s.Protocols.AuthorAsync(draft.Id, "wrong", world.Head.Id)));
        await AssertProtocolUnchangedAsync(draft);

        var authored = await _scenario.AuthorAsync(world, draft);
        var approved = await _scenario.ApproveAsync(world, authored);
        await AssertPasswordRefusedAsync(() => _scenario.ActAsync(approved.Version,
            s => s.Protocols.DiscontinueAsync(approved.Id, new(null, null, "Withdraw", "wrong"), world.Approver.Id)));
        await Assert.ThrowsAnyAsync<DbUpdateConcurrencyException>(() => _scenario.ActAsync(authored.Version,
            s => s.Protocols.DiscontinueAsync(approved.Id, new(null, null, "Withdraw", Password), world.Approver.Id)));
        await AssertProtocolUnchangedAsync(approved);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-005")]
    public async Task Amendment_signing_refuses_wrong_password_stale_approval_and_self_approval_or_return()
    {
        var world = await _scenario.SeedAsync();
        var protocol = await _scenario.ApprovedAsync(world, 0);
        var draft = await _scenario.ActAsync(null,
            s => s.Amendments.CreateAmendmentAsync(protocol.Protocol.Id, new("Add a new month"), world.Head.Id));
        var saved = await _scenario.ActAsync(draft.Version, s => s.Amendments.SaveAmendmentAsync(draft.Id,
            new(AddTimePoints: [new(protocol.Conditions[0].Id, _scenario.Point(world, 2))]), world.Head.Id));

        await AssertPasswordRefusedAsync(() => _scenario.ActAsync(saved.Version,
            s => s.Amendments.AuthorAmendmentAsync(saved.Id, "wrong", world.Head.Id)));
        await AssertAmendmentUnchangedAsync(saved);
        var authored = await _scenario.ActAsync(saved.Version,
            s => s.Amendments.AuthorAmendmentAsync(saved.Id, Password, world.Head.Id));

        await AssertPasswordRefusedAsync(() => _scenario.ActAsync(authored.Version,
            s => s.Amendments.ApproveAmendmentAsync(authored.Id, "wrong", world.Approver.Id)));
        await Assert.ThrowsAnyAsync<DbUpdateConcurrencyException>(() => _scenario.ActAsync(saved.Version,
            s => s.Amendments.ApproveAmendmentAsync(authored.Id, Password, world.Approver.Id)));
        await GiveAuthorApprovalRoleAsync(world);
        foreach (var command in new Func<StabilityTestServices, Task<StabilityAmendmentResponse>>[]
        {
            s => s.Amendments.ApproveAmendmentAsync(authored.Id, Password, world.Head.Id),
            s => s.Amendments.ReturnAmendmentAsync(authored.Id, "Return", world.Head.Id)
        })
        {
            var denied = await Assert.ThrowsAsync<CodedAccessDeniedException>(() => _scenario.ActAsync(authored.Version, command));
            Assert.Equal(MessageCodes.StabilityIndependentApprovalRequired, denied.Code);
        }
        await AssertAmendmentUnchangedAsync(authored);
        await AssertProtocolUnchangedAsync(protocol.Protocol);
        await using var check = fixture.CreateDbContext();
        Assert.Single(await check.StabilityTimePoints.AsNoTracking()
            .Where(p => p.StudyConditionId == protocol.Conditions[0].Id).ToListAsync());

        const string comment = "Clarify the time point";
        await _scenario.ActAsync(authored.Version, s => s.Amendments.ReturnAmendmentAsync(authored.Id, comment, world.Approver.Id));
        await using var verify = fixture.CreateDbContext();
        var returned = await verify.StabilityAmendments.AsNoTracking().SingleAsync(a => a.Id == authored.Id);
        Assert.Equal(StabilityAmendmentStatus.Draft, returned.Status);
        Assert.NotEqual(authored.Version, returned.Version);
        Assert.Null(returned.AuthoredByUserId);
        Assert.Null(returned.AuthoredAtUtc);
        Assert.Null(returned.AuthorSignatureId);
        await AssertNoExtraSignaturesAsync(verify, nameof(StabilityAmendment), returned.Id, authored.AuthorSignatureId);
        Assert.Equal(comment, (await AuditAsync(verify, nameof(StabilityAmendment), returned.Id, world.Approver.Id, "Update")).Reason);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-005")]
    public async Task Amendment_validates_the_whole_resulting_set_for_conflicts_and_basis_replacement()
    {
        var world = await _scenario.SeedAsync();
        await using (var arrange = fixture.CreateDbContext())
        {
            var definition = await arrange.TestDefinitions.SingleAsync(t => t.Code == world.TestCode);
            definition.WorkflowType = WorkflowType.Titration;
            var moisture = await arrange.TestDefinitions.SingleAsync(t => t.Code == world.ExtraCode);
            moisture.MoistureRole = MoistureRole.LossOnDrying;
            var waterCode = world.ExtraCode + "-W";
            arrange.TestDefinitions.Add(new TestDefinition
            {
                Code = waterCode, DisplayName = waterCode, SectionId = world.Section.Id,
                MoistureRole = MoistureRole.Water, IsActive = true
            });
            arrange.SampleTests.Add(new SampleTest { ItemId = world.Item.Id, TestCode = waterCode, DisplayName = waterCode });
            var first = await arrange.Specifications.SingleAsync(r => r.Id == world.RoutineSpecId);
            first.ResultBasis = ResultBasis.PercentDriedBasis;
            arrange.Specifications.Add(new Specification
            {
                ItemId = world.Item.Id, TestCode = world.TestCode, ParameterName = "Second result",
                LimitType = LimitType.NotMoreThan, UpperLimit = 10m, ResultBasis = ResultBasis.PercentDriedBasis
            });
            await arrange.SaveChangesAsync();
        }
        var protocol = await _scenario.ApprovedAsync(world, 0);
        var specs = protocol.Limits.Select(l => l.Specification).ToArray();
        Assert.Equal(2, specs.Length);
        var draft = await _scenario.ActAsync(null,
            s => s.Amendments.CreateAmendmentAsync(protocol.Protocol.Id, new("Replace both result bases"), world.Head.Id));

        ChangeStabilityLimit EditRow(int index, ResultBasis basis, ProductionStageRole? stage = null) =>
            new(specs[index].Id, new UpdateSpecificationRequest(world.TestCode, ParameterName: specs[index].ParameterName,
                LimitType: LimitType.NotMoreThan, UpperLimit: 8m, ResultBasis: basis, ProductionStageRole: stage));

        var conflict = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(draft.Version,
            s => s.Amendments.SaveAmendmentAsync(draft.Id,
                new(Limits: [EditRow(0, ResultBasis.PercentAnhydrousBasis), EditRow(1, ResultBasis.PercentDriedBasis)]), world.Head.Id)));
        Assert.Equal(MessageCodes.SpecificationTitrationBothMoistureBasesConflict, conflict.Code);
        var duplicateEdit = new ChangeStabilityLimit(null, new UpdateSpecificationRequest(world.TestCode,
            ParameterName: "New parameter", LimitType: LimitType.NotMoreThan, UpperLimit: 8m, ResultBasis: ResultBasis.PercentDriedBasis));
        var duplicate = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(draft.Version,
            s => s.Amendments.SaveAmendmentAsync(draft.Id, new(Limits: [duplicateEdit, duplicateEdit]), world.Head.Id)));
        Assert.Equal(MessageCodes.SpecificationDuplicateParameterAllStages, duplicate.Code);
        var mixed = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(draft.Version,
            s => s.Amendments.SaveAmendmentAsync(draft.Id, new(Limits: [EditRow(0, ResultBasis.PercentDriedBasis, ProductionStageRole.Stability)]), world.Head.Id)));
        Assert.Equal(MessageCodes.StabilityMixedLimitStages, mixed.Code);
        await AssertAmendmentUnchangedAsync(draft);

        var changed = await _scenario.ActAsync(draft.Version, s => s.Amendments.SaveAmendmentAsync(draft.Id,
            new(Limits: [EditRow(0, ResultBasis.PercentAnhydrousBasis), EditRow(1, ResultBasis.PercentAnhydrousBasis)]), world.Head.Id));
        var authored = await _scenario.ActAsync(changed.Version, s => s.Amendments.AuthorAmendmentAsync(changed.Id, Password, world.Head.Id));
        await _scenario.ActAsync(authored.Version, s => s.Amendments.ApproveAmendmentAsync(authored.Id, Password, world.Approver.Id));

        await using var check = fixture.CreateDbContext();
        var next = await check.StabilityLimitSets.AsNoTracking().SingleAsync(l => l.ProtocolId == protocol.Protocol.Id && l.Sequence == 2);
        var rows = await check.Specifications.AsNoTracking().Where(s => s.StabilityLimitSetId == next.Id).ToListAsync();
        Assert.Equal(2, rows.Count);
        Assert.All(rows, row => Assert.Equal(ResultBasis.PercentAnhydrousBasis, row.ResultBasis));
        await AuditAsync(check, nameof(StabilityLimitSet), next.Id, world.Approver.Id, "Create");
    }

    private async Task GiveAuthorApprovalRoleAsync(World world)
    {
        await using var arrange = fixture.CreateDbContext();
        var actor = await arrange.Users.SingleAsync(u => u.Id == world.Head.Id);
        actor.RoleId = world.Approver.RoleId;
        await arrange.SaveChangesAsync();
    }

    private static async Task AssertPasswordRefusedAsync(Func<Task> action)
    {
        var refusal = await Assert.ThrowsAsync<BusinessRuleException>(action);
        Assert.Equal(MessageCodes.StabilitySignatureRefused, refusal.Code);
    }

    private async Task AssertProtocolUnchangedAsync(StabilityProtocolResponse before)
    {
        await using var check = fixture.CreateDbContext();
        var row = await check.StabilityProtocols.AsNoTracking().SingleAsync(p => p.Id == before.Id);
        Assert.Equal(before.Version, row.Version);
        Assert.Equal(before.Status, row.Status);
        Assert.Equal(before.AuthorSignatureId, row.AuthorSignatureId);
        Assert.Equal(before.ApprovalSignatureId, row.ApprovalSignatureId);
        Assert.False(await check.StabilityDiscontinuations.AsNoTracking().AnyAsync(s => s.ProtocolId == row.Id));
        await AssertNoExtraSignaturesAsync(check, nameof(StabilityProtocol), row.Id, before.AuthorSignatureId, before.ApprovalSignatureId);
    }

    private async Task AssertAmendmentUnchangedAsync(StabilityAmendmentResponse before)
    {
        await using var check = fixture.CreateDbContext();
        var row = await check.StabilityAmendments.AsNoTracking().SingleAsync(a => a.Id == before.Id);
        Assert.Equal(before.Version, row.Version);
        Assert.Equal(before.Status, row.Status);
        Assert.Equal(before.AuthorSignatureId, row.AuthorSignatureId);
        Assert.Null(row.ApprovalSignatureId);
        Assert.False(await check.StabilityLimitSets.AsNoTracking().AnyAsync(s => s.CreatedByAmendmentId == row.Id));
        await AssertNoExtraSignaturesAsync(check, nameof(StabilityAmendment), row.Id, before.AuthorSignatureId, before.ApprovalSignatureId);
    }

    private static async Task AssertNoExtraSignaturesAsync(MicroLimsDbContext check, string entity, int record, params int?[] expected)
    {
        var signed = await check.ElectronicSignatures.AsNoTracking().Where(s => s.EntityType == entity && s.EntityId == record)
            .OrderBy(s => s.Id).Select(s => (int?)s.Id).ToListAsync();
        Assert.Equal(expected.Where(id => id.HasValue), signed);
    }

    private async Task AssertStillAuthoredAsync(StabilityProtocolResponse authored)
    {
        await using var check = fixture.CreateDbContext();
        var saved = await check.StabilityProtocols.AsNoTracking().SingleAsync(p => p.Id == authored.Id);
        Assert.Equal(StabilityProtocolStatus.Authored, saved.Status);
        Assert.Equal(authored.Version, saved.Version);
        Assert.Null(saved.ApprovalSignatureId);
        Assert.False(await check.StabilityLimitSets.AsNoTracking().AnyAsync(s => s.ProtocolId == saved.Id));
        Assert.False(await check.ElectronicSignatures.AsNoTracking().AnyAsync(s =>
            s.EntityType == nameof(StabilityProtocol) && s.EntityId == saved.Id && s.MeaningOfSignature == SignatureMeaning.StabilityProtocolApproved));
    }

    private static void AssertSignature(ElectronicSignature signature, int? id, User actor, SignatureMeaning meaning, uint version)
    {
        Assert.Equal(id, signature.Id);
        Assert.Equal(actor.Id, signature.UserId);
        Assert.Equal(actor.FullName, signature.UserFullNameSnapshot);
        Assert.Equal(When.UtcDateTime, signature.SignedAt);
        Assert.Equal(meaning, signature.MeaningOfSignature);
        Assert.Contains($"(v{version})", signature.Comment);
    }
}
