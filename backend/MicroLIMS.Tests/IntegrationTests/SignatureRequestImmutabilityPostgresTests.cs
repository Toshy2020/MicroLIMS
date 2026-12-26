using Microsoft.EntityFrameworkCore;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Tests.Fixtures;
using Npgsql;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
[Trait("Requirement", "FS-SIG-006")]
public sealed class SignatureRequestImmutabilityPostgresTests(PostgresTestFixture fixture)
{
    private static readonly DateTime Now = new(2026, 12, 26, 10, 0, 0, DateTimeKind.Utc);
    private readonly ActionGuardScenarios _scenarios = new(fixture);

    [PostgresFact]
    public async Task Hold_table_has_no_secret_or_payload_columns()
    {
        await using var db = fixture.CreateDbContext();
        var conn = db.Database.GetDbConnection();
        await conn.OpenAsync();
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            SELECT column_name FROM information_schema.columns
            WHERE table_schema = current_schema() AND table_name = 'SignatureRequestOutboxHolds'
            """;
        var columns = new List<string>();
        await using var reader = await cmd.ExecuteReaderAsync();
        while (await reader.ReadAsync())
            columns.Add(reader.GetString(0));

        Assert.NotEmpty(columns);
        Assert.DoesNotContain(columns, c =>
            c.Contains("Payload", StringComparison.OrdinalIgnoreCase)
            || c.Contains("Password", StringComparison.OrdinalIgnoreCase)
            || c.Contains("Secret", StringComparison.OrdinalIgnoreCase)
            || c.Contains("Token", StringComparison.OrdinalIgnoreCase)
            || c.Contains("Key", StringComparison.OrdinalIgnoreCase));
    }

    [PostgresFact]
    public async Task Submitted_columns_are_immutable_and_first_signature_sets_once_while_waiting()
    {
        var section = await _scenarios.SectionAsync();
        var requester = await _scenarios.UserAsync(RoleType.SectionHead, [PermissionConstants.SamplesCorrect], section);
        var qa = await _scenarios.UserAsync(RoleType.Qa, [PermissionConstants.ErpApproveCorrection], section);
        var sample = (await _scenarios.InTestingAsync(section)).Sample;
        int requestId;
        int firstSigId;
        int secondSigId;

        await using (var arrange = fixture.CreateDbContext())
        {
            var req = new SignatureRequest
            {
                Kind = SignatureRequestKind.SampleVoid,
                Status = SignatureRequestStatus.Waiting,
                EntityType = nameof(Sample),
                EntityId = sample.Id,
                SampleId = sample.Id,
                ExpectedVersion = 1,
                ProposedPayloadJson = """{"old":"InTesting","new":"Voided"}""",
                SubjectSummary = sample.ReferenceNumber,
                Reason = "Initial reason",
                RequiredPermission = PermissionConstants.ErpApproveCorrection,
                RequestedByUserId = requester.Id,
                RequestedAtUtc = Now
            };
            arrange.SignatureRequests.Add(req);
            await arrange.SaveChangesAsync();
            requestId = req.Id;

            var s1 = new ElectronicSignature
            {
                UserId = requester.Id,
                UserFullNameSnapshot = requester.FullName,
                UsernameSnapshot = requester.Username,
                RoleSnapshot = "SectionHead",
                MeaningOfSignature = SignatureMeaning.SampleVoided,
                EntityType = nameof(SignatureRequest),
                EntityId = requestId,
                SignedAt = Now
            };
            var s2 = new ElectronicSignature
            {
                UserId = qa.Id,
                UserFullNameSnapshot = qa.FullName,
                UsernameSnapshot = qa.Username,
                RoleSnapshot = "Qa",
                MeaningOfSignature = SignatureMeaning.ErpCorrectionApproved,
                EntityType = nameof(SignatureRequest),
                EntityId = requestId,
                SignedAt = Now.AddMinutes(1)
            };
            arrange.ElectronicSignatures.AddRange(s1, s2);
            await arrange.SaveChangesAsync();
            firstSigId = s1.Id;
            secondSigId = s2.Id;
        }

        // Allowed once: FirstSignatureId NULL -> value while Waiting (Decision D).
        await using (var link = fixture.CreateDbContext())
        {
            var updated = await link.Database.ExecuteSqlInterpolatedAsync(
                $"""UPDATE "SignatureRequests" SET "FirstSignatureId" = {firstSigId} WHERE "Id" = {requestId}""");
            Assert.Equal(1, updated);
        }

        // Refused: second update to FirstSignatureId while Waiting.
        await using (var db = fixture.CreateDbContext())
        {
            var ex = await Assert.ThrowsAsync<PostgresException>(() =>
                db.Database.ExecuteSqlInterpolatedAsync(
                    $"""UPDATE "SignatureRequests" SET "FirstSignatureId" = {secondSigId} WHERE "Id" = {requestId}"""));
            Assert.Contains("FirstSignatureId", ex.MessageText);
        }

        // Refused: mutating Reason or ProposedPayloadJson while Waiting.
        await using (var db = fixture.CreateDbContext())
        {
            await Assert.ThrowsAsync<PostgresException>(() =>
                db.Database.ExecuteSqlInterpolatedAsync(
                    $"""UPDATE "SignatureRequests" SET "Reason" = 'tampered' WHERE "Id" = {requestId}"""));
            var tamperedJson = """{"tampered":true}""";
            await Assert.ThrowsAsync<PostgresException>(() =>
                db.Database.ExecuteSqlInterpolatedAsync(
                    $"""UPDATE "SignatureRequests" SET "ProposedPayloadJson" = {tamperedJson}::jsonb WHERE "Id" = {requestId}"""));
        }

        // Refused: DELETE and TRUNCATE.
        await using (var db = fixture.CreateDbContext())
        {
            await Assert.ThrowsAsync<PostgresException>(() =>
                db.Database.ExecuteSqlInterpolatedAsync(
                    $"""DELETE FROM "SignatureRequests" WHERE "Id" = {requestId}"""));
            await Assert.ThrowsAsync<PostgresException>(() =>
                db.Database.ExecuteSqlRawAsync("""TRUNCATE TABLE "SignatureRequests" CASCADE"""));
        }

        // Refused: Signed without DecisionReason (CK_SignatureRequests_DecisionReason, Decision H).
        await using (var db = fixture.CreateDbContext())
        {
            await Assert.ThrowsAsync<PostgresException>(() =>
                db.Database.ExecuteSqlInterpolatedAsync(
                    $"""UPDATE "SignatureRequests" SET "Status" = 1, "DecidedByUserId" = {qa.Id}, "DecidedAtUtc" = {Now.AddMinutes(2)}, "DecisionReason" = '   ', "SecondSignatureId" = {secondSigId} WHERE "Id" = {requestId}"""));
        }

        // Allowed: single transition Waiting -> Signed with reason & second signature.
        await using (var finalize = fixture.CreateDbContext())
        {
            var updated = await finalize.Database.ExecuteSqlInterpolatedAsync(
                $"""UPDATE "SignatureRequests" SET "Status" = 1, "DecidedByUserId" = {qa.Id}, "DecidedAtUtc" = {Now.AddMinutes(2)}, "DecisionReason" = 'QA verified', "SecondSignatureId" = {secondSigId} WHERE "Id" = {requestId}""");
            Assert.Equal(1, updated);
        }

        // Refused: any update after finalized.
        await using (var db = fixture.CreateDbContext())
        {
            await Assert.ThrowsAsync<PostgresException>(() =>
                db.Database.ExecuteSqlInterpolatedAsync(
                    $"""UPDATE "SignatureRequests" SET "DecisionReason" = 'changed' WHERE "Id" = {requestId}"""));
            await Assert.ThrowsAsync<PostgresException>(() =>
                db.Database.ExecuteSqlInterpolatedAsync(
                    $"""UPDATE "SignatureRequests" SET "Status" = 2 WHERE "Id" = {requestId}"""));
        }
    }

    [PostgresFact]
    public async Task Target_and_outbox_hold_tables_enforce_append_only_and_unique_waiting()
    {
        var section = await _scenarios.SectionAsync();
        var requester = await _scenarios.UserAsync(RoleType.SectionHead, [PermissionConstants.SamplesCorrect], section);
        var sample = (await _scenarios.InTestingAsync(section)).Sample;
        var entityId = Random.Shared.Next(100_000, 900_000);
        int req1Id;
        int req2Id;
        long msgId;

        await using (var arrange = fixture.CreateDbContext())
        {
            var msg = new IntegrationOutboxMessage
            {
                Channel = IntegrationOutboxChannel.Erp,
                OrderingKey = TestData.Unique("LOT"),
                Type = "UsageDecision",
                SampleId = sample.Id,
                PayloadJson = "{}",
                MessageGuid = Guid.NewGuid(),
                Status = IntegrationOutboxStatus.Sending,
                CreatedAtUtc = Now,
                NextAttemptAtUtc = Now
            };
            arrange.IntegrationOutboxMessages.Add(msg);
            var r1 = new SignatureRequest
            {
                Kind = SignatureRequestKind.MonitoringDeviationClose,
                Status = SignatureRequestStatus.Waiting,
                EntityType = nameof(MonitoringDeviation),
                EntityId = entityId,
                ExpectedVersion = 1,
                ProposedPayloadJson = "{}",
                SubjectSummary = "MD-1",
                Reason = "Closing",
                RequiredPermission = PermissionConstants.MonitoringPlanApprove,
                RequestedByUserId = requester.Id,
                RequestedAtUtc = Now
            };
            var r2 = new SignatureRequest
            {
                Kind = SignatureRequestKind.MonitoringDeviationClose,
                Status = SignatureRequestStatus.Waiting,
                EntityType = nameof(MonitoringDeviation),
                EntityId = entityId + 1,
                ExpectedVersion = 1,
                ProposedPayloadJson = "{}",
                SubjectSummary = "MD-2",
                Reason = "Closing 2",
                RequiredPermission = PermissionConstants.MonitoringPlanApprove,
                RequestedByUserId = requester.Id,
                RequestedAtUtc = Now
            };
            arrange.SignatureRequests.AddRange(r1, r2);
            await arrange.SaveChangesAsync();
            req1Id = r1.Id;
            req2Id = r2.Id;
            msgId = msg.Id;

            arrange.SignatureRequestTargets.Add(new SignatureRequestTarget
            {
                SignatureRequestId = req1Id,
                EntityType = nameof(MonitoringDeviation),
                EntityId = entityId,
                ExpectedVersion = 1,
                IsWaiting = true
            });
            arrange.SignatureRequestOutboxHolds.Add(new SignatureRequestOutboxHold
            {
                SignatureRequestId = req1Id,
                OutboxMessageId = msgId,
                PriorStatus = IntegrationOutboxStatus.Sending,
                PriorNextAttemptAtUtc = Now,
                WasSendingAtHold = true
            });
            await arrange.SaveChangesAsync();
        }

        // Partial unique index blocks duplicate waiting target across two requests.
        await using (var dup = fixture.CreateDbContext())
        {
            dup.SignatureRequestTargets.Add(new SignatureRequestTarget
            {
                SignatureRequestId = req2Id,
                EntityType = nameof(MonitoringDeviation),
                EntityId = entityId,
                ExpectedVersion = 1,
                IsWaiting = true
            });
            var ex = await Assert.ThrowsAsync<DbUpdateException>(() => dup.SaveChangesAsync());
            var pg = Assert.IsType<PostgresException>(ex.InnerException);
            Assert.Equal(PostgresErrorCodes.UniqueViolation, pg.SqlState);
        }

        // Trigger refuses setting RestoredAtUtc on a WasSendingAtHold row (Decision A).
        await using (var db = fixture.CreateDbContext())
        {
            await Assert.ThrowsAsync<PostgresException>(() =>
                db.Database.ExecuteSqlInterpolatedAsync(
                    $"""UPDATE "SignatureRequestOutboxHolds" SET "RestoredAtUtc" = {Now.AddMinutes(5)} WHERE "SignatureRequestId" = {req1Id} AND "OutboxMessageId" = {msgId}"""));
            await Assert.ThrowsAsync<PostgresException>(() =>
                db.Database.ExecuteSqlInterpolatedAsync(
                    $"""DELETE FROM "SignatureRequestOutboxHolds" WHERE "SignatureRequestId" = {req1Id}"""));
            await Assert.ThrowsAsync<PostgresException>(() =>
                db.Database.ExecuteSqlRawAsync("""TRUNCATE TABLE "SignatureRequestOutboxHolds" CASCADE"""));
            await Assert.ThrowsAsync<PostgresException>(() =>
                db.Database.ExecuteSqlInterpolatedAsync(
                    $"""DELETE FROM "SignatureRequestTargets" WHERE "SignatureRequestId" = {req1Id}"""));
            await Assert.ThrowsAsync<PostgresException>(() =>
                db.Database.ExecuteSqlRawAsync("""TRUNCATE TABLE "SignatureRequestTargets" CASCADE"""));
        }

        // Allowed: IsWaiting true -> false once; second flip back refused.
        await using (var db = fixture.CreateDbContext())
        {
            Assert.Equal(1, await db.Database.ExecuteSqlInterpolatedAsync(
                $"""UPDATE "SignatureRequestTargets" SET "IsWaiting" = false WHERE "SignatureRequestId" = {req1Id} AND "EntityId" = {entityId}"""));
            await Assert.ThrowsAsync<PostgresException>(() =>
                db.Database.ExecuteSqlInterpolatedAsync(
                    $"""UPDATE "SignatureRequestTargets" SET "IsWaiting" = true WHERE "SignatureRequestId" = {req1Id} AND "EntityId" = {entityId}"""));
        }
    }
}
