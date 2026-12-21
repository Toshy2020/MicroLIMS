using System.Text.Json;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Services;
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

[Collection("PostgresDatabaseCollection")]
public class WorkingStandardReturnPostgresTests(PostgresTestFixture fixture)
{
    private const string Password = "Working-standard-preparation-1";
    private const string Reason = "Repeat the assay with fresh preparation";
    private const string ReplicateAssaysJson = "[99, 99.5, 100, 99.5, 99, 100]";
    private const string FailedReplicateAssaysJson = "[91, 94, 97, 91, 94, 97]";
    private const string FailureReasonsText = "Assay 94.0% is below 98.0%–102.0%; RSD 3.2% exceeds 2.0%";
    private static readonly DateTimeOffset Now = new(2026, 12, 18, 8, 0, 0, TimeSpan.Zero);
    private static readonly FixedTimeProvider Clock = new(Now);

    [PostgresFact]
    [Trait("Requirement", "FS-WST-006")]
    public async Task PreparerWithReviewPermission_CannotReturnOwnAssay()
    {
        var setup = await ArrangeAsync();
        await using (var act = fixture.CreateDbContext(Clock))
        {
            var refusal = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                TestServiceFactory.WorkingStandard(act).ReturnAsync(setup.QualificationId, new(Reason), setup.PreparerId));
            Assert.Equal(MessageCodes.StandardSubmitterCannotReturn, refusal.Code);
        }

        await AssertAssayUnchangedAsync(setup, setup.PreparerId);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-WST-006")]
    public Task AssayWithoutRecordedSubmitter_CannotBeReturned() =>
        AssertMissingSubmitterRefusedAsync((service, setup) =>
            service.ReturnAsync(setup.QualificationId, new(Reason), setup.CreatorId));

    [PostgresFact]
    [Trait("Requirement", "FS-WST-006")]
    public Task AssayWithoutRecordedSubmitter_CannotBeReviewed() =>
        AssertMissingSubmitterRefusedAsync((service, setup) =>
            service.ReviewAsync(setup.QualificationId, new(Password, Reason), setup.CreatorId, null));

    [PostgresFact]
    [Trait("Requirement", "FS-WST-006")]
    public Task AssayWithoutRecordedSubmitter_CannotBeRejectedAtReview() =>
        AssertMissingSubmitterRefusedAsync((service, setup) =>
            service.RejectAtReviewAsync(setup.QualificationId, new(Password, Reason), setup.CreatorId, null));

    private async Task AssertMissingSubmitterRefusedAsync(Func<WorkingStandardService, Scenario, Task> signOff)
    {
        var setup = await ArrangeAsync(recordSubmitter: false);
        await using (var act = fixture.CreateDbContext(Clock))
        {
            var refusal = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                signOff(TestServiceFactory.WorkingStandard(act), setup));
            Assert.Equal(MessageCodes.StandardSubmitterNotRecorded, refusal.Code);
        }

        await AssertAssayUnchangedAsync(setup, expectedSubmitterId: null);
    }

    private async Task AssertAssayUnchangedAsync(Scenario setup, int? expectedSubmitterId)
    {
        await using var verify = fixture.CreateDbContext();
        var persisted = await verify.WorkingStandardQualifications.AsNoTracking().SingleAsync(q => q.Id == setup.QualificationId);
        Assert.Equal(WorkingStandardQualificationStatus.Assayed, persisted.Status);
        Assert.Equal(setup.Version, persisted.Version);
        Assert.Equal(99.5m, persisted.MeanAssayPercent);
        Assert.Equal(0.4m, persisted.RsdPercent);
        Assert.Equal(99.5m, persisted.PotencyPercent);
        Assert.Equal(ReplicateAssaysJson, persisted.ReplicateAssaysJson);
        Assert.Null(persisted.FailureReasons);
        Assert.True(persisted.Passed);
        Assert.Equal(setup.CreatorId, persisted.CreatedByUserId);
        Assert.Equal(expectedSubmitterId, persisted.PreparedByUserId);
        Assert.Equal(Now.UtcDateTime, persisted.PreparedAt);
        Assert.Equal(setup.SignatureId, persisted.PreparedSignatureId);
        Assert.Null(persisted.ReturnReason);
        Assert.Null(persisted.ReviewedByUserId);
        Assert.Null(persisted.ReviewedAt);
        Assert.Null(persisted.ReviewedSignatureId);
        Assert.Null(persisted.RejectedByUserId);
        Assert.Null(persisted.RejectedAt);
        Assert.Null(persisted.RejectedSignatureId);
        Assert.Null(persisted.RejectReason);
        Assert.Equal(2, await Audit(verify, setup.QualificationId).CountAsync());
        await AssertPreparationSignatureAsync(verify, setup);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-WST-006")]
    public async Task CreatorWithReviewPermission_ReturnsAssaySubmittedByAnotherUserAndAuditsClearedEvidence()
    {
        var setup = await ArrangeAsync();
        await using (var act = fixture.CreateDbContext(Clock))
        {
            await TestServiceFactory.WorkingStandard(act)
                .ReturnAsync(setup.QualificationId, new WorkingStandardReturnRequest($"  {Reason}  "), setup.CreatorId);
        }

        await AssertReturnedAsync(setup, 99.5m, 0.4m, 99.5m, ReplicateAssaysJson, passed: true, failureReasons: null);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-WST-006")]
    public async Task IndependentReviewer_ReturnsFailedAssayToDraft_AndClearsFailureReasons()
    {
        var setup = await ArrangeAsync(94.0m, 3.2m, 94.0m, FailedReplicateAssaysJson, passed: false, FailureReasonsText);
        await using (var act = fixture.CreateDbContext(Clock))
        {
            await TestServiceFactory.WorkingStandard(act)
                .ReturnAsync(setup.QualificationId, new WorkingStandardReturnRequest(Reason), setup.CreatorId);
        }

        await AssertReturnedAsync(setup, 94.0m, 3.2m, 94.0m, FailedReplicateAssaysJson, passed: false, FailureReasonsText);
    }

    private async Task AssertReturnedAsync(
        Scenario setup, decimal meanAssay, decimal rsd, decimal potency,
        string replicateAssaysJson, bool passed, string? failureReasons)
    {
        await using var verify = fixture.CreateDbContext();
        var persisted = await verify.WorkingStandardQualifications.AsNoTracking().SingleAsync(q => q.Id == setup.QualificationId);
        Assert.Equal(WorkingStandardQualificationStatus.Draft, persisted.Status);
        Assert.Equal(setup.CreatorId, persisted.CreatedByUserId);
        Assert.True(persisted.Version > setup.Version);
        Assert.Equal(Reason, persisted.ReturnReason);
        Assert.Null(persisted.MeanAssayPercent);
        Assert.Null(persisted.RsdPercent);
        Assert.Null(persisted.PotencyPercent);
        Assert.Null(persisted.ReplicateAssaysJson);
        Assert.Null(persisted.FailureReasons);
        Assert.False(persisted.Passed);
        Assert.Null(persisted.PreparedByUserId);
        Assert.Null(persisted.PreparedAt);
        Assert.Null(persisted.PreparedSignatureId);
        await AssertPreparationSignatureAsync(verify, setup);

        var auditRows = await Audit(verify, setup.QualificationId).ToListAsync();
        Assert.Equal(3, auditRows.Count);
        var audit = Assert.Single(auditRows, a => a.Action == "Update" && a.UserId == setup.CreatorId);
        Assert.Equal("Update", audit.Action);
        Assert.Equal(setup.QualificationId.ToString(), audit.EntityId);
        Assert.Equal(Now.UtcDateTime, audit.Timestamp);
        using var oldValues = JsonDocument.Parse(Assert.IsType<string>(audit.PreviousValue));
        using var newValues = JsonDocument.Parse(Assert.IsType<string>(audit.NewValue));
        var old = oldValues.RootElement;
        var updated = newValues.RootElement;
        Assert.Equal((int)WorkingStandardQualificationStatus.Assayed, old.GetProperty("Status").GetInt32());
        Assert.Equal(setup.PreparerId, old.GetProperty("PreparedByUserId").GetInt32());
        Assert.Equal(Now.UtcDateTime, old.GetProperty("PreparedAt").GetDateTime());
        Assert.Equal(setup.SignatureId, old.GetProperty("PreparedSignatureId").GetInt32());
        Assert.Equal(meanAssay, old.GetProperty("MeanAssayPercent").GetDecimal());
        Assert.Equal(rsd, old.GetProperty("RsdPercent").GetDecimal());
        Assert.Equal(potency, old.GetProperty("PotencyPercent").GetDecimal());
        Assert.Equal(replicateAssaysJson, old.GetProperty("ReplicateAssaysJson").GetString());
        Assert.Equal(passed, old.GetProperty("Passed").GetBoolean());
        if (failureReasons is null)
            Assert.Equal(JsonValueKind.Null, old.GetProperty("FailureReasons").ValueKind);
        else
            Assert.Equal(failureReasons, old.GetProperty("FailureReasons").GetString());
        Assert.Equal((int)WorkingStandardQualificationStatus.Draft, updated.GetProperty("Status").GetInt32());
        Assert.Equal(Reason, updated.GetProperty("ReturnReason").GetString());
        Assert.False(updated.GetProperty("Passed").GetBoolean());
        foreach (var field in new[] { "PreparedByUserId", "PreparedAt", "PreparedSignatureId",
                     "MeanAssayPercent", "RsdPercent", "PotencyPercent", "ReplicateAssaysJson", "FailureReasons" })
            Assert.Equal(JsonValueKind.Null, updated.GetProperty(field).ValueKind);
    }

    private async Task<Scenario> ArrangeAsync(
        decimal meanAssay = 99.5m, decimal rsd = 0.4m, decimal potency = 99.5m,
        string replicateAssaysJson = ReplicateAssaysJson, bool passed = true, string? failureReasons = null,
        bool recordSubmitter = true)
    {
        await using var db = fixture.CreateDbContext(Clock);
        var role = new Role { Name = TestData.Unique("ws_review_role"), Type = RoleType.Reviewer, IsActive = true };
        var permissionId = await db.Permissions.Where(p => p.Code == PermissionConstants.SamplesReview).Select(p => p.Id).SingleAsync();
        db.RolePermissions.Add(new RolePermission { Role = role, PermissionId = permissionId });
        await db.SaveChangesAsync();

        var hash = BCrypt.Net.BCrypt.HashPassword(Password);
        var preparer = new User { Username = TestData.Unique("ws_preparer"), FullName = "Standard Preparer", RoleId = role.Id, PasswordHash = hash, IsActive = true };
        var creator = new User { Username = TestData.Unique("ws_creator"), FullName = "Standard Creator", RoleId = role.Id, PasswordHash = hash, IsActive = true };
        db.UserOrgMemberships.AddRange(
            new UserOrgMembership { User = preparer, DepartmentId = fixture.SeededDepartmentId, SectionId = fixture.SeededSectionId, CreatedAt = Now.UtcDateTime },
            new UserOrgMembership { User = creator, DepartmentId = fixture.SeededDepartmentId, SectionId = fixture.SeededSectionId, CreatedAt = Now.UtcDateTime });
        await db.SaveChangesAsync();
        var permissions = new PermissionService(db);
        Assert.True(await permissions.UserHasPermissionAsync(preparer.Id, PermissionConstants.SamplesReview));
        Assert.True(await permissions.UserHasPermissionAsync(creator.Id, PermissionConstants.SamplesReview));

        db.CurrentUserId = creator.Id;
        var entry = new MaterialMasterEntry
        {
            SectionId = fixture.SeededSectionId, Code = TestData.Unique("ws_entry"), Name = TestData.Unique("ws_material"),
            Category = MaterialMasterCategory.ReferenceStandard, BaseUnit = MaterialUnit.Gram, IsActive = true,
            CreatedByUserId = creator.Id, LastModifiedByUserId = creator.Id,
        };
        db.MaterialMasterEntries.Add(entry);
        await db.SaveChangesAsync();

        var qualification = new WorkingStandardQualification
        {
            SectionId = fixture.SeededSectionId, Code = TestData.Unique("ws_assay"),
            Kind = WorkingStandardQualificationKind.Initial, Status = WorkingStandardQualificationStatus.Draft,
            MaterialMasterEntryId = entry.Id, SourceMaterialName = entry.Name, SourceBatchNumber = TestData.Unique("ws_batch"),
            QuantityGrams = 5m, Location = "Shelf 1", CreatedByUserId = creator.Id, CreatedAt = Now.UtcDateTime,
        };
        db.WorkingStandardQualifications.Add(qualification);
        await db.SaveChangesAsync();

        db.CurrentUserId = preparer.Id;
        var signature = await new ElectronicSignatureService(db, Clock)
            .SignAsync(preparer.Id, Password, SignatureMeaning.ResultRecorded, nameof(WorkingStandardQualification), qualification.Id, null, null);
        qualification.PreparedSignature = signature;
        qualification.Status = WorkingStandardQualificationStatus.Assayed;
        qualification.PreparedByUserId = recordSubmitter ? preparer.Id : null;
        qualification.PreparedAt = Now.UtcDateTime;
        qualification.MeanAssayPercent = meanAssay;
        qualification.RsdPercent = rsd;
        qualification.PotencyPercent = potency;
        qualification.ReplicateAssaysJson = replicateAssaysJson;
        qualification.Passed = passed;
        qualification.FailureReasons = failureReasons;
        await db.SaveChangesAsync();
        var snapshot = await db.WorkingStandardQualifications.AsNoTracking().SingleAsync(q => q.Id == qualification.Id);
        return new Scenario(snapshot.Id, snapshot.Version, preparer.Id, creator.Id, signature.Id);
    }

    private static async Task AssertPreparationSignatureAsync(MicroLimsDbContext db, Scenario setup)
    {
        var signatures = await db.ElectronicSignatures.AsNoTracking()
            .Where(s => s.EntityType == nameof(WorkingStandardQualification) && s.EntityId == setup.QualificationId)
            .ToListAsync();
        var signature = Assert.Single(signatures);
        Assert.Equal(setup.SignatureId, signature.Id);
        Assert.Equal(setup.PreparerId, signature.UserId);
        Assert.Equal(SignatureMeaning.ResultRecorded, signature.MeaningOfSignature);
        Assert.Equal(Now.UtcDateTime, signature.SignedAt);
    }

    private static IQueryable<AuditLog> Audit(MicroLimsDbContext db, int id) =>
        db.AuditLogs.AsNoTracking().Where(a => a.EntityName == nameof(WorkingStandardQualification) && a.EntityId == id.ToString());

    private sealed record Scenario(int QualificationId, uint Version, int PreparerId, int CreatorId, int SignatureId);
}
