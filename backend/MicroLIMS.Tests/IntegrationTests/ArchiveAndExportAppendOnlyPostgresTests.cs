using MicroLIMS.Domain.Entities;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Npgsql;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public class ArchiveAndExportAppendOnlyPostgresTests(PostgresTestFixture fixture)
{
    [PostgresFact]
    public async Task ArchivedRecords_AllowsInsertAndRejectsUpdateDeleteAndTruncate()
    {
        await using var db = fixture.CreateDbContext();
        await using var tx = await db.Database.BeginTransactionAsync();
        var record = new ArchivedRecord
        {
            EntityType = "Sample",
            EntityId = 1,
            DocumentId = "ARCHIVE-TEST",
            FileName = "archive-test.pdf",
            StoragePath = "archive-test.pdf",
            ContentSha256 = new string('0', 64),
            Reason = "Signed",
            GeneratedByUserId = fixture.SeededUserId,
            GeneratedByNameSnapshot = "Test user"
        };
        db.ArchivedRecords.Add(record);
        await db.SaveChangesAsync();

        await AssertRejectedAsync(tx, "ArchivedRecords", () => db.Database.ExecuteSqlInterpolatedAsync(
            $"""UPDATE "ArchivedRecords" SET "Reason" = 'Changed' WHERE "Id" = {record.Id}"""));
        await AssertRejectedAsync(tx, "ArchivedRecords", () => db.Database.ExecuteSqlInterpolatedAsync(
            $"""DELETE FROM "ArchivedRecords" WHERE "Id" = {record.Id}"""));
        await AssertRejectedAsync(tx, "ArchivedRecords", () => db.Database.ExecuteSqlRawAsync(
            """TRUNCATE TABLE "ArchivedRecords" """));

        var persisted = await db.ArchivedRecords.AsNoTracking().SingleAsync(row => row.Id == record.Id);
        Assert.Equal("Signed", persisted.Reason);
    }

    [PostgresFact]
    public async Task DataExportLogs_AllowsInsertAndRejectsUpdateDeleteAndTruncate()
    {
        await using var db = fixture.CreateDbContext();
        await using var tx = await db.Database.BeginTransactionAsync();
        var log = new DataExportLog
        {
            UserId = fixture.SeededUserId,
            UserName = "Test user",
            FilterJson = "{}",
            RowCount = 1,
            ExportType = "ResultRecordsCsv"
        };
        db.DataExportLogs.Add(log);
        await db.SaveChangesAsync();

        await AssertRejectedAsync(tx, "DataExportLogs", () => db.Database.ExecuteSqlInterpolatedAsync(
            $"""UPDATE "DataExportLogs" SET "RowCount" = 0 WHERE "Id" = {log.Id}"""));
        await AssertRejectedAsync(tx, "DataExportLogs", () => db.Database.ExecuteSqlInterpolatedAsync(
            $"""DELETE FROM "DataExportLogs" WHERE "Id" = {log.Id}"""));
        await AssertRejectedAsync(tx, "DataExportLogs", () => db.Database.ExecuteSqlRawAsync(
            """TRUNCATE TABLE "DataExportLogs" """));

        var persisted = await db.DataExportLogs.AsNoTracking().SingleAsync(row => row.Id == log.Id);
        Assert.Equal(1, persisted.RowCount);
    }

    private static async Task AssertRejectedAsync(IDbContextTransaction tx, string table, Func<Task<int>> execute)
    {
        // Recover from the rejected statement and keep all test data in the outer transaction.
        const string savepoint = "append_only_attempt";
        await tx.CreateSavepointAsync(savepoint);
        var error = await Assert.ThrowsAsync<PostgresException>(execute);
        await tx.RollbackToSavepointAsync(savepoint);
        await tx.ReleaseSavepointAsync(savepoint);

        Assert.Equal(PostgresErrorCodes.RaiseException, error.SqlState);
        Assert.Contains($"Table {table} is append-only", error.MessageText);
    }
}
