using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.ReviewExceptions;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// Slice B of F6b: completing a review needs every current exception ticked by the reviewer, and the ticked list is
// stored (append-only) bound to the review signature. A completion is a regulated state change, so each test reads
// the persisted rows and the audit entries from a fresh DbContext, and the refusals leave nothing behind.
[Collection("PostgresDatabaseCollection")]
[Trait("URS", "URS-REV-016")]
[Trait("Requirement", "FS-REV-014")]
public class ReviewExceptionSignaturePostgresTests(PostgresTestFixture fixture)
{
    private static readonly DateTime T0 = new(2026, 12, 1, 14, 0, 0, DateTimeKind.Utc);
    private const string Password = ActionGuardScenarios.Password;

    private FixedTimeProvider Clock { get; } = new(new DateTimeOffset(T0));

    // A sample under review in section A with `count` exceptions (audit entries that carry a reason, on one order),
    // a reviewer who can sign, and the retention quantity review would otherwise ask for.
    private async Task<(ReviewExceptionScenario Scenario, int OrderId, IReadOnlyList<string> Keys)> SeedAsync(int count)
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await s.AddOrderAsync();
        for (var i = 0; i < count; i++)
            await s.AddAuditAsync(order, $"Plate recounted, reason {i}");
        await using (var arrange = fixture.CreateDbContext())
        {
            var reviewer = await arrange.Users.SingleAsync(u => u.Id == s.ReviewerId);
            reviewer.PasswordHash = TestPasswords.Hash(Password);
            var sample = await arrange.Samples.SingleAsync(x => x.Id == s.SampleId);
            sample.RetentionQuantity = 10m;
            sample.RetentionQuantityUnit = "g";
            await arrange.SaveChangesAsync();
        }
        var keys = (await ComputeAsync(s)).Select(e => e.Key).ToList();
        Assert.Equal(count, keys.Count);
        return (s, order, keys);
    }

    private async Task<IReadOnlyList<ReviewException>> ComputeAsync(ReviewExceptionScenario s)
    {
        await using var db = fixture.CreateDbContext();
        return await ReviewExceptionScenario.CreateFullService(db).ComputeAsync(s.SampleId, s.SectionId);
    }

    private async Task TickAsync(ReviewExceptionScenario s, string key, int userId, string? comment = null)
    {
        await using var db = fixture.CreateDbContext();
        await TestServiceFactory.ReviewExceptionTicks(db, Clock).SetAsync(s.SampleId, s.SectionId, key, userId, true, comment);
    }

    private Task TickAllAsync(ReviewExceptionScenario s, int userId) =>
        ReviewExceptionTestHelper.TickAllAsync(() => fixture.CreateDbContext(), s.SampleId, s.SectionId, userId, Clock);

    private async Task CompleteAsync(ReviewExceptionScenario s, int? userId = null, string password = Password, IReviewExceptionService? exceptions = null)
    {
        await using var db = fixture.CreateDbContext();
        await TestServiceFactory.SampleReview(db, Clock, exceptions)
            .CompleteReviewAsync(s.SampleId, userId ?? s.ReviewerId, password, "Reviewed", null, s.SectionId);
    }

    private async Task<int> AddSecondReviewerAsync(ReviewExceptionScenario s)
    {
        await using var db = fixture.CreateDbContext();
        var role = await db.Roles.AsNoTracking().Where(r => r.Type == RoleType.Reviewer).OrderBy(r => r.Id).FirstAsync();
        var departmentId = await db.DocumentSections.AsNoTracking().Where(x => x.Id == s.SectionId).Select(x => x.DepartmentId).SingleAsync();
        var uid = Guid.NewGuid().ToString("N")[..8];
        var user = new User { Username = $"re_rev2_{uid}", FullName = $"RE reviewer2 {uid}", PasswordHash = TestPasswords.Hash(Password), RoleId = role.Id, IsActive = true };
        db.Users.Add(user);
        await db.SaveChangesAsync();
        db.UserOrgMemberships.Add(new UserOrgMembership { UserId = user.Id, DepartmentId = departmentId, SectionId = s.SectionId });
        await db.SaveChangesAsync();
        return user.Id;
    }

    // Nothing of a completed review exists: no signature, no review event, no sign-off, no list, no records, the sample unchanged.
    private async Task AssertNothingWrittenAsync(ReviewExceptionScenario s)
    {
        await using var db = fixture.CreateDbContext();
        Assert.False(await db.ElectronicSignatures.AsNoTracking().AnyAsync(x => x.EntityType == ReviewEntityTypes.Sample && x.EntityId == s.SampleId));
        Assert.False(await db.ReviewWorkflowEvents.AsNoTracking().AnyAsync(e =>
            e.EntityType == ReviewEntityTypes.Sample && e.EntityId == s.SampleId && e.EventType == ReviewWorkflowEventType.ReviewCompleted));
        Assert.False(await db.SampleSectionSignoffs.AsNoTracking().AnyAsync(x => x.SampleId == s.SampleId && x.ReviewSignatureId != null));
        Assert.Equal(SampleStatus.UnderReview, (await db.Samples.AsNoTracking().SingleAsync(x => x.Id == s.SampleId)).Status);
        Assert.False(await db.ReviewExceptionLists.AsNoTracking().AnyAsync(l => l.SampleId == s.SampleId));
        Assert.False(await db.ReviewExceptionRecords.AsNoTracking().AnyAsync(r => r.List!.SampleId == s.SampleId));
        Assert.False(await db.AuditLogs.AsNoTracking().AnyAsync(a => a.SampleId == s.SampleId
            && (a.EntityName == nameof(ReviewExceptionList) || a.EntityName == nameof(ReviewExceptionRecord))));
    }

    private static string Sha256Hex(IEnumerable<string> keys) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(string.Join("|", keys.OrderBy(k => k, StringComparer.Ordinal)))));

    [PostgresFact]
    public async Task Completion_refused_with_unticked_exceptions()
    {
        var (s, _, keys) = await SeedAsync(2);
        await TickAsync(s, keys[0], s.ReviewerId);

        await using (var act = fixture.CreateDbContext())
        {
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() => TestServiceFactory.SampleReview(act, Clock)
                .CompleteReviewAsync(s.SampleId, s.ReviewerId, Password, "Reviewed", null, s.SectionId));
            Assert.Equal(MessageCodes.ReviewExceptionsNotSeen, error.Code);
            Assert.Equal("1", error.Parameters!["count"]);
            Assert.Equal(keys[1], error.Parameters["keys"]);
        }

        await AssertNothingWrittenAsync(s);
        await using var assertDb = fixture.CreateDbContext();
        Assert.Single(await assertDb.ReviewExceptionTicks.AsNoTracking().Where(t => t.SampleId == s.SampleId).ToListAsync());
    }

    // The check runs before the signature is attempted: with items still unseen, even a wrong password gets the
    // "not seen" refusal, and no failed signature attempt is recorded against the reviewer's signing throttle.
    [PostgresFact]
    public async Task Unticked_exceptions_refuse_before_the_password_is_checked()
    {
        var (s, _, _) = await SeedAsync(1);

        await using (var act = fixture.CreateDbContext())
        {
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() => TestServiceFactory.SampleReview(act, Clock)
                .CompleteReviewAsync(s.SampleId, s.ReviewerId, "not the password", "Reviewed", null, s.SectionId));
            Assert.Equal(MessageCodes.ReviewExceptionsNotSeen, error.Code);
        }

        await AssertNothingWrittenAsync(s);
        await using var assertDb = fixture.CreateDbContext();
        Assert.False(await assertDb.AuditLogs.AsNoTracking().AnyAsync(a =>
            a.EntityName == "ElectronicSignature" && a.Action == "SignatureFailed" && a.UserId == s.ReviewerId));
    }

    [PostgresFact]
    public async Task Completion_refused_names_every_unticked_key_when_none_is_ticked()
    {
        var (s, _, keys) = await SeedAsync(2);

        await using var act = fixture.CreateDbContext();
        var error = await Assert.ThrowsAsync<BusinessRuleException>(() => TestServiceFactory.SampleReview(act, Clock)
            .CompleteReviewAsync(s.SampleId, s.ReviewerId, Password, "Reviewed", null, s.SectionId));

        Assert.Equal("2", error.Parameters!["count"]);
        Assert.Equal(keys.OrderBy(k => k, StringComparer.Ordinal), error.Parameters["keys"].Split(',').OrderBy(k => k, StringComparer.Ordinal));
        await AssertNothingWrittenAsync(s);
    }

    [PostgresFact]
    public async Task New_exception_at_signing_refuses()
    {
        var (s, order, keys) = await SeedAsync(1);
        await TickAllAsync(s, s.ReviewerId);
        // A new fact appears after the reviewer ticked everything they had seen.
        await s.AddAuditAsync(order, "Counted again after the list was ticked");
        var newKey = (await ComputeAsync(s)).Select(e => e.Key).Single(k => !keys.Contains(k));

        await using (var act = fixture.CreateDbContext())
        {
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() => TestServiceFactory.SampleReview(act, Clock)
                .CompleteReviewAsync(s.SampleId, s.ReviewerId, Password, "Reviewed", null, s.SectionId));
            Assert.Equal(MessageCodes.ReviewExceptionsNotSeen, error.Code);
            Assert.Equal("1", error.Parameters!["count"]);
            Assert.Equal(newKey, error.Parameters["keys"]);
        }

        await AssertNothingWrittenAsync(s);
    }

    [PostgresFact]
    public async Task Another_reviewers_ticks_do_not_count()
    {
        var (s, _, keys) = await SeedAsync(2);
        var other = await AddSecondReviewerAsync(s);
        await TickAllAsync(s, other);

        await using (var act = fixture.CreateDbContext())
        {
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() => TestServiceFactory.SampleReview(act, Clock)
                .CompleteReviewAsync(s.SampleId, s.ReviewerId, Password, "Reviewed", null, s.SectionId));
            Assert.Equal(MessageCodes.ReviewExceptionsNotSeen, error.Code);
            Assert.Equal("2", error.Parameters!["count"]);
        }
        await AssertNothingWrittenAsync(s);

        // The other reviewer's own ticks do let them complete.
        await CompleteAsync(s, other);
        await using var assertDb = fixture.CreateDbContext();
        var list = await assertDb.ReviewExceptionLists.AsNoTracking().SingleAsync(l => l.SampleId == s.SampleId);
        Assert.Equal(other, list.ReviewerUserId);
        Assert.Equal(keys.Count, list.ExceptionCount);
    }

    [PostgresFact]
    public async Task Ticks_unticked_before_signing_do_not_count()
    {
        var (s, _, keys) = await SeedAsync(1);
        await TickAllAsync(s, s.ReviewerId);
        await using (var act = fixture.CreateDbContext())
            await TestServiceFactory.ReviewExceptionTicks(act, Clock).SetAsync(s.SampleId, s.SectionId, keys[0], s.ReviewerId, false, null);

        await using (var act = fixture.CreateDbContext())
        {
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() => TestServiceFactory.SampleReview(act, Clock)
                .CompleteReviewAsync(s.SampleId, s.ReviewerId, Password, "Reviewed", null, s.SectionId));
            Assert.Equal(MessageCodes.ReviewExceptionsNotSeen, error.Code);
        }
        await AssertNothingWrittenAsync(s);
    }

    [PostgresFact]
    public async Task Completion_with_all_ticked_stores_records_bound_to_the_signature()
    {
        var (s, order, keys) = await SeedAsync(2);
        await TickAsync(s, keys[0], s.ReviewerId, "Checked against the raw plate record.");
        await TickAsync(s, keys[1], s.ReviewerId, null);

        await CompleteAsync(s);

        await using var assertDb = fixture.CreateDbContext();
        var signoff = await assertDb.SampleSectionSignoffs.AsNoTracking().SingleAsync(x => x.SampleId == s.SampleId && x.SectionId == s.SectionId);
        Assert.Equal(SectionSignoffStatus.UnderApproval, signoff.Status);
        Assert.Equal(SampleStatus.UnderApproval, (await assertDb.Samples.AsNoTracking().SingleAsync(x => x.Id == s.SampleId)).Status);
        Assert.NotNull(signoff.ReviewSignatureId);

        var list = await assertDb.ReviewExceptionLists.AsNoTracking().SingleAsync(l => l.SampleId == s.SampleId);
        Assert.Equal(signoff.ReviewSignatureId, list.ReviewSignatureId);
        Assert.Equal(s.SectionId, list.SectionId);
        Assert.Equal(s.ReviewerId, list.ReviewerUserId);
        Assert.Equal(2, list.ExceptionCount);
        Assert.Equal(Sha256Hex(keys), list.ListSha256);
        Assert.Equal(T0, list.RecordedAtUtc);
        var signature = await assertDb.ElectronicSignatures.AsNoTracking().SingleAsync(x => x.Id == list.ReviewSignatureId);
        Assert.Equal(SignatureMeaning.Reviewed, signature.MeaningOfSignature);
        Assert.Equal(s.ReviewerId, signature.UserId);

        var ticks = await assertDb.ReviewExceptionTicks.AsNoTracking().Where(t => t.SampleId == s.SampleId).ToListAsync();
        var records = await assertDb.ReviewExceptionRecords.AsNoTracking().Where(r => r.ReviewExceptionListId == list.Id).ToListAsync();
        Assert.Equal(2, records.Count);
        foreach (var key in keys)
        {
            var record = records.Single(r => r.Key == key);
            var tick = ticks.Single(t => t.Key == key && t.UntickedAtUtc == null);
            Assert.Equal(tick.Id, record.ReviewExceptionTickId);
            Assert.Equal(tick.Comment, record.Comment);
            Assert.Equal(tick.TickedAtUtc, record.TickedAtUtc);
            Assert.Equal(order, record.TestOrderId);
            Assert.Equal(nameof(ReviewExceptionGroup.Values), record.Group);
            Assert.Equal(nameof(ReviewExceptionKind.ReasonedAuditEntry), record.Kind);
            Assert.Contains("Plate recounted", record.Summary);
            Assert.StartsWith("auditLog:", record.EvidenceRef);
            using var details = JsonDocument.Parse(record.DetailsJson);
            Assert.StartsWith("Plate recounted", details.RootElement.GetProperty("reason").GetString());
        }
        Assert.Equal("Checked against the raw plate record.", records.Single(r => r.Key == keys[0]).Comment);
        Assert.Null(records.Single(r => r.Key == keys[1]).Comment);

        var listAudit = await assertDb.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.EntityName == nameof(ReviewExceptionList) && a.EntityId == list.Id.ToString());
        Assert.Equal("Create", listAudit.Action);
        Assert.Equal(s.ReviewerId, listAudit.UserId);
        Assert.Contains(list.ListSha256, listAudit.NewValue);
        foreach (var record in records)
        {
            var recordAudit = await assertDb.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.EntityName == nameof(ReviewExceptionRecord) && a.EntityId == record.Id.ToString());
            Assert.Equal("Create", recordAudit.Action);
            Assert.Equal(s.ReviewerId, recordAudit.UserId);
            Assert.Contains(record.Key, recordAudit.NewValue);
        }
    }

    [PostgresFact]
    public async Task Completion_with_no_exceptions_stores_an_empty_list_header()
    {
        var (s, _, _) = await SeedAsync(0);

        await CompleteAsync(s);

        await using var assertDb = fixture.CreateDbContext();
        var signoff = await assertDb.SampleSectionSignoffs.AsNoTracking().SingleAsync(x => x.SampleId == s.SampleId && x.SectionId == s.SectionId);
        Assert.Equal(SectionSignoffStatus.UnderApproval, signoff.Status);
        var list = await assertDb.ReviewExceptionLists.AsNoTracking().SingleAsync(l => l.SampleId == s.SampleId);
        Assert.Equal(signoff.ReviewSignatureId, list.ReviewSignatureId);
        Assert.Equal(0, list.ExceptionCount);
        Assert.Equal(Sha256Hex([]), list.ListSha256);
        Assert.Equal("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", list.ListSha256);
        Assert.Equal(T0, list.RecordedAtUtc);
        Assert.Empty(await assertDb.ReviewExceptionRecords.AsNoTracking().Where(r => r.ReviewExceptionListId == list.Id).ToListAsync());
        var audit = await assertDb.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.EntityName == nameof(ReviewExceptionList) && a.EntityId == list.Id.ToString());
        Assert.Equal("Create", audit.Action);
        Assert.Equal(s.ReviewerId, audit.UserId);
    }

    [PostgresFact]
    public async Task Records_use_the_list_checked_before_signing()
    {
        var (s, _, keys) = await SeedAsync(1);
        await TickAllAsync(s, s.ReviewerId);

        RecomputingService spy;
        await using (var act = fixture.CreateDbContext())
        {
            spy = new RecomputingService(ReviewExceptionServiceCollectionExtensions.CreateDefault(
                act, new UserSectionScopeService(act), LabClock.Default));
            await TestServiceFactory.SampleReview(act, Clock, spy)
                .CompleteReviewAsync(s.SampleId, s.ReviewerId, Password, "Reviewed", null, s.SectionId);
        }

        // One computation only: a second one (after the review's own writes) would have shown one more exception.
        Assert.Equal(1, spy.Calls);
        await using var assertDb = fixture.CreateDbContext();
        var list = await assertDb.ReviewExceptionLists.AsNoTracking().SingleAsync(l => l.SampleId == s.SampleId);
        Assert.Equal(1, list.ExceptionCount);
        Assert.Equal(Sha256Hex(keys), list.ListSha256);
        var record = await assertDb.ReviewExceptionRecords.AsNoTracking().SingleAsync(r => r.ReviewExceptionListId == list.Id);
        Assert.Equal(keys[0], record.Key);
    }

    [PostgresFact]
    public async Task Wrong_password_writes_nothing()
    {
        var (s, _, keys) = await SeedAsync(2);
        await TickAllAsync(s, s.ReviewerId);
        List<ReviewExceptionTick> ticksBefore;
        await using (var before = fixture.CreateDbContext())
            ticksBefore = await before.ReviewExceptionTicks.AsNoTracking().Where(t => t.SampleId == s.SampleId).OrderBy(t => t.Id).ToListAsync();

        await Assert.ThrowsAsync<SignatureVerificationException>(() => CompleteAsync(s, password: "not the password"));

        await AssertNothingWrittenAsync(s);
        await using var assertDb = fixture.CreateDbContext();
        var ticksAfter = await assertDb.ReviewExceptionTicks.AsNoTracking().Where(t => t.SampleId == s.SampleId).OrderBy(t => t.Id).ToListAsync();
        Assert.Equal(keys.Count, ticksAfter.Count);
        Assert.Equal(ticksBefore.Select(t => t.Id), ticksAfter.Select(t => t.Id));
        Assert.All(ticksAfter, t => Assert.Null(t.UntickedAtUtc));
    }

    [PostgresFact]
    public async Task Record_tables_are_immutable()
    {
        var (s, _, _) = await SeedAsync(1);
        await TickAllAsync(s, s.ReviewerId);
        await CompleteAsync(s);
        int listId, recordId;
        await using (var read = fixture.CreateDbContext())
        {
            listId = await read.ReviewExceptionLists.AsNoTracking().Where(l => l.SampleId == s.SampleId).Select(l => l.Id).SingleAsync();
            recordId = await read.ReviewExceptionRecords.AsNoTracking().Where(r => r.ReviewExceptionListId == listId).Select(r => r.Id).SingleAsync();
        }

        foreach (var sql in new[]
        {
            $"UPDATE \"ReviewExceptionLists\" SET \"ExceptionCount\" = 0 WHERE \"Id\" = {listId}",
            $"UPDATE \"ReviewExceptionLists\" SET \"ListSha256\" = '{new string('0', 64)}' WHERE \"Id\" = {listId}",
            $"DELETE FROM \"ReviewExceptionLists\" WHERE \"Id\" = {listId}",
            "TRUNCATE \"ReviewExceptionLists\", \"ReviewExceptionRecords\"",
            $"UPDATE \"ReviewExceptionRecords\" SET \"Comment\" = 'tampered' WHERE \"Id\" = {recordId}",
            $"UPDATE \"ReviewExceptionRecords\" SET \"Summary\" = 'tampered' WHERE \"Id\" = {recordId}",
            $"DELETE FROM \"ReviewExceptionRecords\" WHERE \"Id\" = {recordId}",
            "TRUNCATE \"ReviewExceptionRecords\""
        })
        {
            await using var probe = fixture.CreateDbContext();
            await using var tx = await probe.Database.BeginTransactionAsync();
            var error = await Assert.ThrowsAsync<PostgresException>(() => probe.Database.ExecuteSqlRawAsync(sql));
            Assert.Equal(PostgresErrorCodes.RaiseException, error.SqlState);
            Assert.Contains("append-only", error.Message);
            await tx.RollbackAsync();
        }

        await using var assertDb = fixture.CreateDbContext();
        var list = await assertDb.ReviewExceptionLists.AsNoTracking().SingleAsync(l => l.Id == listId);
        Assert.Equal(1, list.ExceptionCount);
        var record = await assertDb.ReviewExceptionRecords.AsNoTracking().SingleAsync(r => r.Id == recordId);
        Assert.NotEqual("tampered", record.Summary);
        Assert.Null(record.Comment);
    }

    // The real service, except that a second computation shows one more exception, as it would if the review's own
    // writes had added a fact in between.
    private sealed class RecomputingService(IReviewExceptionService inner) : IReviewExceptionService
    {
        public int Calls { get; private set; }

        public Task<IReadOnlyList<ReviewException>> GetForReviewerAsync(int sampleId, int sectionId, int userId, CancellationToken ct = default) =>
            inner.GetForReviewerAsync(sampleId, sectionId, userId, ct);

        public async Task<IReadOnlyList<ReviewException>> ComputeAsync(int sampleId, int sectionId, CancellationToken ct = default)
        {
            var list = await inner.ComputeAsync(sampleId, sectionId, ct);
            if (++Calls == 1) return list;
            var appeared = new ReviewException(new string('a', 64), ReviewExceptionGroup.Values, ReviewExceptionKind.ReasonedAuditEntry,
                list[0].TestOrderId, list[0].TestCode, "Appeared during the review's own writes.", new Dictionary<string, string>(), null);
            return list.Append(appeared).ToList();
        }
    }
}
