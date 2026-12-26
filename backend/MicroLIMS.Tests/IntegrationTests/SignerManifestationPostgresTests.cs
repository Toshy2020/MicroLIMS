using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// Signatures printed on the Certificate of Analysis and shown in the working-standard drawer must be exactly the
// ones the server recorded for that section / that qualification, as snapshotted at signing (CLAUDE.md 3.3.5).
[Collection("PostgresDatabaseCollection")]
public class SignerManifestationPostgresTests(PostgresTestFixture fixture)
{
    private const string Password = "Signer-manifestation-1";
    private static readonly DateTimeOffset T0 = new(2026, 12, 1, 8, 0, 0, TimeSpan.Zero);

    private sealed record Actors(int ReviewerA, int ReviewerB, int HeadFp, int HeadMicro);

    private sealed record SectionsSeed(
        int SampleId, int FpId, int MicroId, Actors Actors,
        int FpReview1, int FpReview2, int FpApproval, int MicroReview, int MicroReject, int Unbound);

    private async Task<int> NewUserAsync(MicroLimsDbContext db, string fullName, string username, RoleType type = RoleType.Reviewer)
    {
        var role = await db.Roles.FirstOrDefaultAsync(r => r.Type == type)
            ?? db.Roles.Add(new Role { Name = TestData.Unique("sm_role"), Type = type, IsActive = true }).Entity;
        await db.SaveChangesAsync();
        var user = new User
        {
            Username = TestData.Unique(username), FullName = fullName, RoleId = role.Id,
            PasswordHash = TestPasswords.Hash(Password), IsActive = true
        };
        db.Users.Add(user);
        await db.SaveChangesAsync();
        return user.Id;
    }

    private static async Task<int> SignAsync(MicroLimsDbContext db, DateTimeOffset at, int userId, SignatureMeaning meaning, string entityType, int entityId, string? comment = null)
    {
        var signature = await new ElectronicSignatureService(db, new FixedTimeProvider(at))
            .SignAsync(userId, Password, meaning, entityType, entityId, comment, null);
        await db.SaveChangesAsync();
        return signature.Id;
    }

    private async Task<SectionsSeed> SeedTwoSectionSampleAsync()
    {
        await using var db = fixture.CreateDbContext();
        var scenario = TitrationScenario.Seed(db, new TitrationScenario.Options { ExistingUserId = fixture.SeededUserId });
        var sampleId = scenario.Order.SampleId;
        var fp = scenario.Section.Id;
        var micro = TestServiceFactory.EnsureMicroSection(db).Id;

        var actors = new Actors(
            await NewUserAsync(db, "Rita Reviewer", "sm_rev_a"),
            await NewUserAsync(db, "Basil Reviewer", "sm_rev_b"),
            await NewUserAsync(db, "Fiona Head", "sm_head_fp", RoleType.SectionHead),
            await NewUserAsync(db, "Mick Head", "sm_head_micro", RoleType.SectionHead));

        var fpReview1 = await SignAsync(db, T0, actors.ReviewerA, SignatureMeaning.Reviewed, "Sample", sampleId, "first review");
        var microReview = await SignAsync(db, T0.AddHours(1), actors.ReviewerB, SignatureMeaning.Reviewed, "Sample", sampleId);
        var fpReview2 = await SignAsync(db, T0.AddHours(2), actors.ReviewerA, SignatureMeaning.Reviewed, "Sample", sampleId, "repeat review");
        var microReject = await SignAsync(db, T0.AddHours(3), actors.HeadMicro, SignatureMeaning.Rejected, "Sample", sampleId);
        var fpApproval = await SignAsync(db, T0.AddHours(4), actors.HeadFp, SignatureMeaning.Approved, "Sample", sampleId);
        // Recorded on the sample but given for no section: it must never appear under a laboratory.
        var unbound = await SignAsync(db, T0.AddHours(5), actors.ReviewerB, SignatureMeaning.PreparationConfirmed, "Sample", sampleId);

        db.SampleSectionSignoffs.AddRange(
            new SampleSectionSignoff
            {
                SampleId = sampleId, SectionId = fp, Status = SectionSignoffStatus.Approved,
                ReviewedByUserId = actors.ReviewerA, ReviewedAt = T0.AddHours(2).UtcDateTime, ReviewSignatureId = fpReview2,
                ApprovedByUserId = actors.HeadFp, ApprovedAt = T0.AddHours(4).UtcDateTime, ApprovalDecision = ApprovalDecision.Approve,
                ApprovalSignatureId = fpApproval
            },
            new SampleSectionSignoff
            {
                SampleId = sampleId, SectionId = micro, Status = SectionSignoffStatus.Rejected,
                ReviewedByUserId = actors.ReviewerB, ReviewedAt = T0.AddHours(1).UtcDateTime, ReviewSignatureId = microReview,
                ApprovedByUserId = actors.HeadMicro, ApprovedAt = T0.AddHours(3).UtcDateTime, ApprovalDecision = ApprovalDecision.Reject,
                ApprovalSignatureId = microReject
            });
        // Every review is recorded with its section; the sign-off row only keeps the latest one.
        db.ReviewExceptionLists.AddRange(
            NewList(sampleId, fp, actors.ReviewerA, fpReview1, T0),
            NewList(sampleId, micro, actors.ReviewerB, microReview, T0.AddHours(1)),
            NewList(sampleId, fp, actors.ReviewerA, fpReview2, T0.AddHours(2)));
        await db.SaveChangesAsync();

        return new SectionsSeed(sampleId, fp, micro, actors, fpReview1, fpReview2, fpApproval, microReview, microReject, unbound);
    }

    private static ReviewExceptionList NewList(int sampleId, int sectionId, int reviewerId, int signatureId, DateTimeOffset at) => new()
    {
        SampleId = sampleId, SectionId = sectionId, ReviewerUserId = reviewerId, ReviewSignatureId = signatureId,
        ExceptionCount = 0, ListSha256 = new string('a', 64), RecordedAtUtc = at.UtcDateTime
    };

    private async Task<SampleSummaryDto> SummaryAsync(int sampleId, IReadOnlyCollection<int>? sectionIds = null)
    {
        await using var act = fixture.CreateDbContext();
        var summary = await TestServiceFactory.SampleSummary(act).GetSummaryAsync(sampleId, sectionIds);
        return Assert.IsType<SampleSummaryDto>(summary);
    }

    private static string[] Meanings(IEnumerable<SignatureDto> signatures) =>
        signatures.Select(s => $"{s.PrintedName}|{s.Meaning}|{s.SignedAt:O}").ToArray();

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-010")]
    public async Task SectionSignatures_AreExactlyTheOnesBoundToThatSection_InSigningOrder_IncludingARepeatedReview()
    {
        var seed = await SeedTwoSectionSampleAsync();

        var summary = await SummaryAsync(seed.SampleId);

        var fp = Assert.Single(summary.Sections, s => s.SectionId == seed.FpId);
        var micro = Assert.Single(summary.Sections, s => s.SectionId == seed.MicroId);
        Assert.Equal(
            [
                $"Rita Reviewer|Reviewed|{T0.UtcDateTime:O}",
                $"Rita Reviewer|Reviewed|{T0.AddHours(2).UtcDateTime:O}",
                $"Fiona Head|Approved|{T0.AddHours(4).UtcDateTime:O}"
            ],
            Meanings(fp.Signatures));
        Assert.Equal(
            [
                $"Basil Reviewer|Reviewed|{T0.AddHours(1).UtcDateTime:O}",
                $"Mick Head|Rejected|{T0.AddHours(3).UtcDateTime:O}"
            ],
            Meanings(micro.Signatures));
        Assert.Equal("I approve the release of this record for its intended use.", fp.Signatures[^1].MeaningText);
        Assert.Equal("I have reviewed the test data and confirm it is complete and accurate.", fp.Signatures[0].MeaningText);
        Assert.Equal("I reject this record; it does not conform to specification.", micro.Signatures[^1].MeaningText);
        Assert.All(fp.Signatures.Concat(micro.Signatures), s => Assert.NotEqual("PreparationConfirmed", s.Meaning));
        // The sample-level trail still carries every signature, including the one given for no section.
        Assert.Equal(6, summary.Signatures.Count);
        Assert.Contains(summary.Signatures, s => s.Meaning == "PreparationConfirmed");
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-010")]
    public async Task SectionSignatures_CarrySnapshotNameUsernameAndRole_EvenAfterTheUserIsRenamed()
    {
        var seed = await SeedTwoSectionSampleAsync();
        string recordedRole;
        await using (var rename = fixture.CreateDbContext())
        {
            var user = await rename.Users.Include(u => u.Role).SingleAsync(u => u.Id == seed.Actors.HeadFp);
            recordedRole = user.Role!.Name;
            user.FullName = "Renamed Person";
            user.Username = TestData.Unique("renamed");
            // The user moves to a differently named role after signing.
            var newRole = rename.Roles.Add(new Role { Name = TestData.Unique("sm_renamed_role"), Type = RoleType.SectionHead, IsActive = true }).Entity;
            await rename.SaveChangesAsync();
            user.RoleId = newRole.Id;
            await rename.SaveChangesAsync();
        }

        var summary = await SummaryAsync(seed.SampleId);

        var approval = Assert.Single(summary.Sections.Single(s => s.SectionId == seed.FpId).Signatures, s => s.Meaning == "Approved");
        Assert.Equal("Fiona Head", approval.PrintedName);
        Assert.StartsWith("sm_head_fp", approval.Username);
        Assert.NotEqual("Renamed Person", approval.PrintedName);
        Assert.False(string.IsNullOrWhiteSpace(recordedRole));
        Assert.Equal(recordedRole, approval.Role);
        Assert.DoesNotContain("sm_renamed_role", approval.Role);
        await using var verify = fixture.CreateDbContext();
        var stored = await verify.ElectronicSignatures.AsNoTracking().SingleAsync(s => s.Id == seed.FpApproval);
        Assert.Equal("Fiona Head", stored.UserFullNameSnapshot);
        Assert.Equal(approval.Username, stored.UsernameSnapshot);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-010")]
    public async Task SectionSignatures_AreWithheld_ForASectionTheCallerCannotView()
    {
        var seed = await SeedTwoSectionSampleAsync();

        var summary = await SummaryAsync(seed.SampleId, [seed.FpId]);

        var fp = Assert.Single(summary.Sections, s => s.SectionId == seed.FpId);
        var micro = Assert.Single(summary.Sections, s => s.SectionId == seed.MicroId);
        Assert.True(fp.CanView);
        Assert.Equal(3, fp.Signatures.Count);
        Assert.False(micro.CanView);
        Assert.Empty(micro.Signatures);
        Assert.Null(micro.ApprovedByName);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-010")]
    public async Task ClosureSignature_IsBoundToTheClosedSectionOnly()
    {
        var seed = await SeedTwoSectionSampleAsync();
        int closeId;
        await using (var arrange = fixture.CreateDbContext())
        {
            closeId = await SignAsync(arrange, T0.AddHours(6), seed.Actors.HeadMicro, SignatureMeaning.TestingClosed, "Sample", seed.SampleId, "Another laboratory rejected");
            var micro = await arrange.SampleSectionSignoffs.SingleAsync(s => s.SampleId == seed.SampleId && s.SectionId == seed.MicroId);
            micro.Status = SectionSignoffStatus.Cancelled;
            micro.ClosedByUserId = seed.Actors.HeadMicro;
            micro.ClosedAt = T0.AddHours(6).UtcDateTime;
            micro.CloseReason = "Another laboratory rejected";
            micro.CloseSignatureId = closeId;
            await arrange.SaveChangesAsync();
        }

        var summary = await SummaryAsync(seed.SampleId);

        var micro2 = summary.Sections.Single(s => s.SectionId == seed.MicroId);
        var closure = Assert.Single(micro2.Signatures, s => s.Meaning == "TestingClosed");
        Assert.Equal("I close this laboratory's testing on this sample; it will not be resumed.", closure.MeaningText);
        Assert.DoesNotContain(summary.Sections.Single(s => s.SectionId == seed.FpId).Signatures, s => s.Meaning == "TestingClosed");
    }

    // ---- Working standard qualification ----

    private sealed record WsSeed(int QualificationId, int OtherQualificationId, int PreparerId, int ReviewerId, int OutsiderId,
        int PreparedSignatureId, int ReviewedSignatureId);

    private async Task<WsSeed> SeedQualificationsAsync()
    {
        await using var db = fixture.CreateDbContext();
        var roleId = (await db.Roles.FirstOrDefaultAsync(r => r.Type == RoleType.Reviewer))?.Id
            ?? db.Roles.Add(new Role { Name = TestData.Unique("ws_sm_role"), Type = RoleType.Reviewer, IsActive = true }).Entity.Id;
        await db.SaveChangesAsync();
        var preparerId = await NewUserAsync(db, "Pat Preparer", "ws_sm_prep");
        var reviewerId = await NewUserAsync(db, "Rex Reviewer", "ws_sm_rev");
        var outsiderId = await NewUserAsync(db, "Olive Outsider", "ws_sm_out");
        db.UserOrgMemberships.AddRange(
            new UserOrgMembership { UserId = preparerId, DepartmentId = fixture.SeededDepartmentId, SectionId = fixture.SeededSectionId, CreatedAt = T0.UtcDateTime },
            new UserOrgMembership { UserId = reviewerId, DepartmentId = fixture.SeededDepartmentId, SectionId = fixture.SeededSectionId, CreatedAt = T0.UtcDateTime });
        var entry = new MaterialMasterEntry
        {
            SectionId = fixture.SeededSectionId, Code = TestData.Unique("ws_sm_entry"), Name = TestData.Unique("ws_sm_mat"),
            Category = MaterialMasterCategory.ReferenceStandard, BaseUnit = MaterialUnit.Gram, IsActive = true,
            CreatedByUserId = preparerId, LastModifiedByUserId = preparerId
        };
        db.MaterialMasterEntries.Add(entry);
        await db.SaveChangesAsync();

        WorkingStandardQualification New() => new()
        {
            SectionId = fixture.SeededSectionId, Code = TestData.Unique("ws_sm_q"), Kind = WorkingStandardQualificationKind.Initial,
            Status = WorkingStandardQualificationStatus.Reviewed, MaterialMasterEntryId = entry.Id, SourceMaterialName = entry.Name,
            SourceBatchNumber = TestData.Unique("ws_sm_b"), QuantityGrams = 5m, Location = "Shelf", CreatedByUserId = preparerId,
            CreatedAt = T0.UtcDateTime, PreparedByUserId = preparerId, PreparedAt = T0.UtcDateTime,
            ReviewedByUserId = reviewerId, ReviewedAt = T0.AddHours(2).UtcDateTime, Passed = true
        };
        var qualification = New();
        var other = New();
        db.WorkingStandardQualifications.AddRange(qualification, other);
        await db.SaveChangesAsync();

        var prepared = await SignAsync(db, T0, preparerId, SignatureMeaning.ResultRecorded, nameof(WorkingStandardQualification), qualification.Id);
        var reviewed = await SignAsync(db, T0.AddHours(2), reviewerId, SignatureMeaning.Reviewed, nameof(WorkingStandardQualification), qualification.Id, "checked");
        var otherSignature = await SignAsync(db, T0.AddHours(1), preparerId, SignatureMeaning.ResultRecorded, nameof(WorkingStandardQualification), other.Id);

        qualification.PreparedSignatureId = prepared;
        qualification.ReviewedSignatureId = reviewed;
        other.PreparedSignatureId = otherSignature;
        await db.SaveChangesAsync();
        return new WsSeed(qualification.Id, other.Id, preparerId, reviewerId, outsiderId, prepared, reviewed);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-WST-006")]
    public async Task QualificationSignatures_AreExactlyThoseBoundToTheRecord_InSigningOrder_WithRecordedNames()
    {
        var seed = await SeedQualificationsAsync();
        await using (var rename = fixture.CreateDbContext())
        {
            var user = await rename.Users.SingleAsync(u => u.Id == seed.ReviewerId);
            user.FullName = "Rex Renamed";
            await rename.SaveChangesAsync();
        }

        WorkingStandardQualificationDtoView dto;
        await using (var act = fixture.CreateDbContext())
        {
            var result = await TestServiceFactory.WorkingStandard(act).GetAsync(seed.QualificationId, seed.ReviewerId);
            dto = new(result.Signatures, result.ReviewedByUserName);
        }

        Assert.Equal(
            [
                $"Pat Preparer|ResultRecorded|{T0.UtcDateTime:O}",
                $"Rex Reviewer|Reviewed|{T0.AddHours(2).UtcDateTime:O}"
            ],
            Meanings(dto.Signatures));
        // The workflow field resolves the current name; the signature keeps what was recorded.
        Assert.Equal("Rex Renamed", dto.ReviewedByUserName);
        Assert.Equal("checked", dto.Signatures[1].Comment);
        Assert.StartsWith("ws_sm_rev", dto.Signatures[1].Username);
        Assert.Equal(["I confirm that these results are complete and accurate, and I record them.", "I have reviewed the test data and confirm it is complete and accurate."],
            dto.Signatures.Select(s => s.MeaningText).ToArray());
    }

    private sealed record WorkingStandardQualificationDtoView(List<SignatureDto> Signatures, string? ReviewedByUserName);

    [PostgresFact]
    [Trait("Requirement", "FS-WST-006")]
    public async Task QualificationSignatures_ExcludeAnotherRecordsSignatures()
    {
        var seed = await SeedQualificationsAsync();

        await using var act = fixture.CreateDbContext();
        var other = await TestServiceFactory.WorkingStandard(act).GetAsync(seed.OtherQualificationId, seed.ReviewerId);

        var only = Assert.Single(other.Signatures);
        Assert.Equal("Pat Preparer", only.PrintedName);
        Assert.Equal("ResultRecorded", only.Meaning);
        Assert.DoesNotContain(other.Signatures, s => s.Meaning == "Reviewed");
    }

    [PostgresFact]
    [Trait("Requirement", "FS-WST-006")]
    public async Task QualificationSignatures_ExcludeASignatureOfAnotherRecordOrEntityType_EvenWhenALinkPointsAtIt()
    {
        var seed = await SeedQualificationsAsync();
        await using (var arrange = fixture.CreateDbContext())
        {
            // (a1) another qualification's signature, (a2) a signature of another entity type that shares this record's numeric id.
            var otherRecordSignature = await arrange.ElectronicSignatures.AsNoTracking()
                .Where(s => s.EntityType == nameof(WorkingStandardQualification) && s.EntityId == seed.OtherQualificationId)
                .Select(s => s.Id).SingleAsync();
            // Not "Sample": the qualification id can later be a real sample id in the shared test database.
            var otherTypeSignature = await SignAsync(arrange, T0.AddHours(3), seed.ReviewerId, SignatureMeaning.Approved, "OtherRecordType", seed.QualificationId);
            var q = await arrange.WorkingStandardQualifications.SingleAsync(x => x.Id == seed.QualificationId);
            q.ApprovedSignatureId = otherRecordSignature;
            q.RejectedSignatureId = otherTypeSignature;
            await arrange.SaveChangesAsync();
        }

        await using var act = fixture.CreateDbContext();
        var dto = await TestServiceFactory.WorkingStandard(act).GetAsync(seed.QualificationId, seed.ReviewerId);

        Assert.Equal(
            [
                $"Pat Preparer|ResultRecorded|{T0.UtcDateTime:O}",
                $"Rex Reviewer|Reviewed|{T0.AddHours(2).UtcDateTime:O}"
            ],
            Meanings(dto.Signatures));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-WST-006")]
    public async Task QualificationSignatures_ExcludeAReturnedOrUnboundSignatureOnTheSameRecord()
    {
        var seed = await SeedQualificationsAsync();
        await using (var arrange = fixture.CreateDbContext())
        {
            // Signed on this very qualification (for example before it was returned) but no longer linked to it.
            await SignAsync(arrange, T0.AddHours(1), seed.ReviewerId, SignatureMeaning.Reviewed,
                nameof(WorkingStandardQualification), seed.QualificationId, "returned for rework");
        }

        await using var act = fixture.CreateDbContext();
        var dto = await TestServiceFactory.WorkingStandard(act).GetAsync(seed.QualificationId, seed.ReviewerId);

        Assert.Equal(
            [
                $"Pat Preparer|ResultRecorded|{T0.UtcDateTime:O}",
                $"Rex Reviewer|Reviewed|{T0.AddHours(2).UtcDateTime:O}"
            ],
            Meanings(dto.Signatures));
        Assert.DoesNotContain(dto.Signatures, s => s.Comment == "returned for rework");
    }

    [PostgresFact]
    [Trait("Requirement", "FS-WST-006")]
    public async Task QualificationSignatures_AreRefused_ToAUserOutsideTheSection()
    {
        var seed = await SeedQualificationsAsync();

        await using var act = fixture.CreateDbContext();
        await Assert.ThrowsAsync<NotFoundException>(() =>
            TestServiceFactory.WorkingStandard(act).GetAsync(seed.QualificationId, seed.OutsiderId));
    }
}
