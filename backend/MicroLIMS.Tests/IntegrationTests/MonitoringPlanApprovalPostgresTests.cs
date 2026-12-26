using System.Text.Json;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Monitoring;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

public class MonitoringPlanApprovalPostgresTests : IAsyncLifetime
{
    private const string Password = "Independent-plan-approval-1";
    private const string Reason = "Reviewed the annual monitoring schedule";
    private static readonly DateTimeOffset Now = new(2080, 12, 1, 8, 0, 0, TimeSpan.Zero);
    private static readonly FixedTimeProvider Clock = new(Now);

    // Plan generation reads global master data and plan years are unique, so each test needs an isolated database.
    private readonly PostgresTestFixture _fixture = new();
    public Task InitializeAsync() => _fixture.InitializeAsync();
    public Task DisposeAsync() => _fixture.DisposeAsync();

    [PostgresFact]
    [Trait("Requirement", "FS-MON-005")]
    public async Task IndependentApprover_PersistsSignedRevisionAndAudit()
    {
        var draft = await ArrangeAsync(2080);
        await using (var act = _fixture.CreateDbContext(Clock))
        {
            // The HTTP audit middleware supplies this actor in production.
            act.CurrentUserId = draft.ApproverId;
            act.ExpectedVersion = draft.Version;
            await Service(act).ApproveAsync(draft.RevisionId, new(Password, Reason), draft.ApproverId, null);
        }

        await using var verify = _fixture.CreateDbContext();
        var revision = await Revisions(verify, draft).SingleAsync();
        Assert.Equal(PlanRevisionStatus.Approved, revision.Status);
        Assert.Equal(draft.GeneratorId, revision.GeneratedByUserId);
        Assert.Equal(Reason, revision.Reason);
        Assert.Equal(Now.UtcDateTime, revision.ApprovedAt);
        Assert.Equal(DateTimeKind.Utc, revision.ApprovedAt?.Kind);
        Assert.True(revision.Version > draft.Version);

        var signature = Assert.Single(await Signatures(verify, draft).ToListAsync());
        Assert.Equal(signature.Id, revision.ApprovalSignatureId);
        Assert.Equal(draft.ApproverId, signature.UserId);
        Assert.Equal(SignatureMeaning.MonitoringPlanApproved, signature.MeaningOfSignature);
        Assert.Equal(Now.UtcDateTime, signature.SignedAt);
        Assert.Equal(Reason, signature.Comment);

        var audit = Assert.Single(await RevisionAudit(verify, draft).Where(a => a.Action == "Update").ToListAsync());
        Assert.Equal(revision.Id.ToString(), audit.EntityId);
        Assert.Equal(draft.ApproverId, audit.UserId);
        Assert.Equal(Now.UtcDateTime, audit.Timestamp);
        using var oldValues = JsonDocument.Parse(Assert.IsType<string>(audit.PreviousValue));
        using var newValues = JsonDocument.Parse(Assert.IsType<string>(audit.NewValue));
        Assert.Equal((int)PlanRevisionStatus.Draft, oldValues.RootElement.GetProperty("Status").GetInt32());
        Assert.Equal(JsonValueKind.Null, oldValues.RootElement.GetProperty("ApprovalSignatureId").ValueKind);
        Assert.Equal((int)PlanRevisionStatus.Approved, newValues.RootElement.GetProperty("Status").GetInt32());
        Assert.Equal(signature.Id, newValues.RootElement.GetProperty("ApprovalSignatureId").GetInt32());
        Assert.Equal(Now.UtcDateTime, newValues.RootElement.GetProperty("ApprovedAt").GetDateTime());
        Assert.Equal(Reason, newValues.RootElement.GetProperty("Reason").GetString());
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MON-005")]
    public async Task GeneratorWithApprovalPermission_CannotApproveOwnRevision()
    {
        var draft = await ArrangeAsync(2081);
        await using (var act = _fixture.CreateDbContext(Clock))
        {
            act.CurrentUserId = draft.GeneratorId;
            act.ExpectedVersion = draft.Version;
            var refusal = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                Service(act).ApproveAsync(draft.RevisionId, new(Password, Reason), draft.GeneratorId, null));
            Assert.Equal(MessageCodes.MonitoringPlanApprovalRequiresDifferentUser, refusal.Code);
        }

        await AssertUnchangedAsync(draft);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MON-005")]
    public async Task RegeneratorCannotApproveButOriginalGeneratorCan()
    {
        var original = await ArrangeAsync(2084);
        await using (var regenerate = _fixture.CreateDbContext(Clock))
        {
            regenerate.CurrentUserId = original.ApproverId;
            var draft = await Service(regenerate)
                .GenerateDraftAsync(original.Year, original.ApproverId, new DateOnly(2084, 12, 21));
            Assert.Equal(original.RevisionId, draft.Revision.Id);
        }

        Draft regenerated;
        await using (var verify = _fixture.CreateDbContext())
        {
            var revision = await Revisions(verify, original).SingleAsync();
            Assert.Equal(PlanRevisionStatus.Draft, revision.Status);
            Assert.Equal(original.ApproverId, revision.GeneratedByUserId);
            Assert.Equal(new DateOnly(2084, 12, 21), revision.EffectiveFrom);
            Assert.Equal(Now.UtcDateTime, revision.GeneratedAt);
            Assert.True(revision.Version > original.Version);
            regenerated = new Draft(revision.Id, revision.Year, revision.Version, original.ApproverId, original.GeneratorId);
        }

        await using (var refuse = _fixture.CreateDbContext(Clock))
        {
            refuse.CurrentUserId = regenerated.GeneratorId;
            refuse.ExpectedVersion = regenerated.Version;
            var refusal = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                Service(refuse).ApproveAsync(regenerated.RevisionId, new(Password, Reason), regenerated.GeneratorId, null));
            Assert.Equal(MessageCodes.MonitoringPlanApprovalRequiresDifferentUser, refusal.Code);
        }

        await AssertUnchangedAsync(regenerated, effectiveDay: 21, expectedAuditCount: 2);

        await using (var approve = _fixture.CreateDbContext(Clock))
        {
            approve.CurrentUserId = regenerated.ApproverId;
            approve.ExpectedVersion = regenerated.Version;
            await Service(approve).ApproveAsync(regenerated.RevisionId, new(Password, Reason), regenerated.ApproverId, null);
        }

        await using var verifyApproved = _fixture.CreateDbContext();
        var approved = await Revisions(verifyApproved, regenerated).SingleAsync();
        Assert.Equal(PlanRevisionStatus.Approved, approved.Status);
        Assert.Equal(regenerated.GeneratorId, approved.GeneratedByUserId);
        Assert.Equal(Reason, approved.Reason);
        Assert.Equal(Now.UtcDateTime, approved.ApprovedAt);
        Assert.True(approved.Version > regenerated.Version);
        var signature = Assert.Single(await Signatures(verifyApproved, regenerated).ToListAsync());
        Assert.Equal(signature.Id, approved.ApprovalSignatureId);
        Assert.Equal(original.GeneratorId, signature.UserId);
        Assert.Equal(SignatureMeaning.MonitoringPlanApproved, signature.MeaningOfSignature);
        Assert.Equal(Now.UtcDateTime, signature.SignedAt);
        var audit = Assert.Single(await RevisionAudit(verifyApproved, regenerated)
            .Where(a => a.Action == "Update" && a.UserId == original.GeneratorId).ToListAsync());
        Assert.Equal(approved.Id.ToString(), audit.EntityId);
        Assert.Equal(Now.UtcDateTime, audit.Timestamp);
        using var oldValues = JsonDocument.Parse(Assert.IsType<string>(audit.PreviousValue));
        using var newValues = JsonDocument.Parse(Assert.IsType<string>(audit.NewValue));
        Assert.Equal((int)PlanRevisionStatus.Draft, oldValues.RootElement.GetProperty("Status").GetInt32());
        Assert.Equal((int)PlanRevisionStatus.Approved, newValues.RootElement.GetProperty("Status").GetInt32());
        Assert.Equal(signature.Id, newValues.RootElement.GetProperty("ApprovalSignatureId").GetInt32());
        Assert.Equal(Reason, newValues.RootElement.GetProperty("Reason").GetString());
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MON-005")]
    public async Task IndependentApprover_WithStaleVersion_CannotApprove()
    {
        var draft = await ArrangeAsync(2082);
        await using (var act = _fixture.CreateDbContext(Clock))
        {
            act.CurrentUserId = draft.ApproverId;
            act.ExpectedVersion = draft.Version - 1;
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                Service(act).ApproveAsync(draft.RevisionId, new(Password, Reason), draft.ApproverId, null));
        }

        await AssertUnchangedAsync(draft);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MON-005")]
    public async Task IndependentApprover_WithWrongPassword_CannotApprove()
    {
        var draft = await ArrangeAsync(2083);
        await using (var act = _fixture.CreateDbContext(Clock))
        {
            act.CurrentUserId = draft.ApproverId;
            act.ExpectedVersion = draft.Version;
            await Assert.ThrowsAsync<SignatureVerificationException>(() =>
                Service(act).ApproveAsync(draft.RevisionId, new("wrong-password", Reason), draft.ApproverId, null));
        }

        await AssertUnchangedAsync(draft, expectedFailedSignatureAttempts: 1);
    }

    private async Task<Draft> ArrangeAsync(int year)
    {
        await using var db = _fixture.CreateDbContext(Clock);
        var roleId = await db.Users.Where(u => u.Id == _fixture.SeededControllerUserId).Select(u => u.RoleId).SingleAsync();
        var hash = TestPasswords.Hash(Password);
        var generator = new User { Username = TestData.Unique("plan_generator"), FullName = "Plan Generator", RoleId = roleId, PasswordHash = hash, IsActive = true };
        var approver = new User { Username = TestData.Unique("plan_approver"), FullName = "Plan Approver", RoleId = roleId, PasswordHash = hash, IsActive = true };
        var room = new Room
        {
            Name = TestData.Unique("plan_room"), Department = new Department { Name = TestData.Unique("plan_department") },
            GradeClassification = "A", FrequencyType = FrequencyType.Daily,
        };
        db.AddRange(generator, approver, room);
        await db.SaveChangesAsync();
        db.RoomTestConfigurations.Add(new RoomTestConfiguration { RoomId = room.Id, TestType = "PassiveAirSample", TestCode = "TAMC" });
        await db.SaveChangesAsync();

        var permissions = new PermissionService(db);
        Assert.True(await permissions.UserHasPermissionAsync(generator.Id, PermissionConstants.MonitoringPlanManage));
        Assert.True(await permissions.UserHasPermissionAsync(generator.Id, PermissionConstants.MonitoringPlanApprove));
        Assert.True(await permissions.UserHasPermissionAsync(approver.Id, PermissionConstants.MonitoringPlanManage));
        Assert.True(await permissions.UserHasPermissionAsync(approver.Id, PermissionConstants.MonitoringPlanApprove));
        db.CurrentUserId = generator.Id;
        var plan = await Service(db).GenerateDraftAsync(year, generator.Id, new DateOnly(year, 12, 20));
        var revision = await db.MonitoringPlanRevisions.AsNoTracking().SingleAsync(r => r.Id == plan.Revision.Id);
        return new Draft(revision.Id, year, revision.Version, generator.Id, approver.Id);
    }

    private async Task AssertUnchangedAsync(
        Draft draft, int expectedFailedSignatureAttempts = 0, int effectiveDay = 20, int expectedAuditCount = 1)
    {
        await using var verify = _fixture.CreateDbContext();
        var revision = await Revisions(verify, draft).SingleAsync();
        Assert.Equal(PlanRevisionStatus.Draft, revision.Status);
        Assert.Equal(draft.Version, revision.Version);
        Assert.Equal(draft.Year, revision.Year);
        Assert.Equal(1, revision.RevisionNumber);
        Assert.Equal(new DateOnly(draft.Year, 12, effectiveDay), revision.EffectiveFrom);
        Assert.Equal(draft.GeneratorId, revision.GeneratedByUserId);
        Assert.Equal(Now.UtcDateTime, revision.GeneratedAt);
        Assert.Null(revision.ApprovedAt);
        Assert.Null(revision.ApprovalSignatureId);
        Assert.Null(revision.Reason);
        Assert.Equal(0, await Signatures(verify, draft).CountAsync());
        var audits = await RevisionAudit(verify, draft).ToListAsync();
        Assert.Equal(expectedAuditCount, audits.Count);
        Assert.Single(audits, a => a.Action == "Create");

        var signatureAuditId = $"{nameof(MonitoringPlanRevision)}:{revision.Id}";
        var signatureAudit = await verify.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == nameof(ElectronicSignature) && a.EntityId == signatureAuditId).ToListAsync();
        Assert.Equal(expectedFailedSignatureAttempts, signatureAudit.Count);
        Assert.All(signatureAudit, a =>
        {
            Assert.Equal("SignatureFailed", a.Action);
            Assert.Equal(draft.ApproverId, a.UserId);
        });
    }

    private static MonitoringPlanService Service(MicroLimsDbContext db) =>
        new(db, new LabClock(Clock, LabClock.ResolveTimeZone("Africa/Cairo")),
            new ElectronicSignatureService(db, Clock), new UserSectionScopeService(db), TestServiceFactory.SignatureRequests(db, Clock));

    private static IQueryable<MonitoringPlanRevision> Revisions(MicroLimsDbContext db, Draft draft) =>
        db.MonitoringPlanRevisions.AsNoTracking().Where(r => r.Id == draft.RevisionId);

    private static IQueryable<ElectronicSignature> Signatures(MicroLimsDbContext db, Draft draft) =>
        db.ElectronicSignatures.AsNoTracking().Where(s => s.EntityType == nameof(MonitoringPlanRevision) && s.EntityId == draft.RevisionId);

    private static IQueryable<AuditLog> RevisionAudit(MicroLimsDbContext db, Draft draft) =>
        db.AuditLogs.AsNoTracking().Where(a => a.EntityName == nameof(MonitoringPlanRevision) && a.EntityId == draft.RevisionId.ToString());

    private sealed record Draft(int RevisionId, int Year, uint Version, int GeneratorId, int ApproverId);
}
