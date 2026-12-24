using System.Data.Common;
using System.Text.Json;
using MicroLIMS.Application.Abstractions.Pdf;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Infrastructure.Pdf;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public sealed class RecordArchiveTransactionPostgresTests(PostgresTestFixture fixture)
{
    [PostgresFact]
    public Task OuterRollback_DeletesPdfAndRollsBackArchive() =>
        VerifyArchiveAsync(TransactionEnd.Rollback);

    [PostgresFact]
    public Task OuterCommit_KeepsPdfAndArchive() =>
        VerifyArchiveAsync(TransactionEnd.Commit);

    [PostgresFact]
    public Task OuterDisposeWithoutCommit_DeletesPdfAndRollsBackArchive() =>
        VerifyArchiveAsync(TransactionEnd.Dispose);

    [PostgresFact]
    public Task ScopeDisposal_KeepsPdfWhenVerificationQueryFails() =>
        VerifyArchiveAsync(TransactionEnd.Rollback, failVerification: true);

    private async Task VerifyArchiveAsync(TransactionEnd end, bool failVerification = false)
    {
        var documentId = $"Archive-{Guid.NewGuid():N}";
        var storage = new ArchiveStorage();
        int userId;
        await using (var arrangeDb = fixture.CreateDbContext())
        {
            userId = await arrangeDb.Users.AsNoTracking()
                .Where(u => u.Id == fixture.SeededUserId).Select(u => u.Id).SingleAsync();
        }

        var verification = new FailVerificationQuery();
        var services = new ServiceCollection();
        services.AddLogging();
        var contextCount = 0;
        services.AddScoped<IMicroLimsDbContext>(_ =>
        {
            contextCount++;
            return fixture.CreateDbContext(verification);
        });
        services.AddSingleton<IFileStorageService>(storage);
        services.AddSingleton<IPdfGenerator, PdfGenerator>();
        services.AddScoped<PendingArchiveFiles>();
        services.AddScoped<RecordArchiveService>();
        await using var provider = services.BuildServiceProvider();

        ArchivedRecord archived;
        var committed = end == TransactionEnd.Commit;
        await using (var scope = provider.CreateAsyncScope())
        {
            var actDb = scope.ServiceProvider.GetRequiredService<IMicroLimsDbContext>();
            var archive = scope.ServiceProvider.GetRequiredService<RecordArchiveService>();
            actDb.CurrentUserId = userId;
            await using (var transaction = await actDb.Database.BeginTransactionAsync())
            {
                var result = await archive.ArchiveAsync(
                    "Sample", 2_000_000_012, /* no such sample: a small id can be a voided one in the shared database (G88) */ new ReportDocument { DocumentId = documentId }, "Approved", userId);
                archived = Assert.IsType<ArchivedRecord>(result);
                Assert.True(storage.Files.ContainsKey(archived.StoragePath));
                Assert.True(await actDb.ArchivedRecords.AsNoTracking().AnyAsync(a => a.Id == archived.Id));

                switch (end)
                {
                    case TransactionEnd.Commit:
                        await transaction.CommitAsync();
                        break;
                    case TransactionEnd.Rollback:
                        await transaction.RollbackAsync();
                        break;
                }
            }

            Assert.True(storage.Files.ContainsKey(archived.StoragePath));
            verification.Enabled = failVerification;
        }

        Assert.Equal(2, contextCount);
        Assert.Equal(failVerification, verification.Attempted);
        Assert.Equal(committed || failVerification, storage.Files.ContainsKey(archived.StoragePath));

        await using var assertDb = fixture.CreateDbContext();
        var row = await assertDb.ArchivedRecords.AsNoTracking().SingleOrDefaultAsync(a => a.Id == archived.Id);
        var audit = await assertDb.AuditLogs.AsNoTracking()
            .SingleOrDefaultAsync(a => a.EntityName == nameof(ArchivedRecord) && a.EntityId == archived.Id.ToString());
        if (committed)
        {
            Assert.NotNull(row);
            Assert.Equal(documentId, row.DocumentId);
            Assert.Equal(archived.StoragePath, row.StoragePath);
            Assert.Equal(userId, row.GeneratedByUserId);
            Assert.Equal(archived.GeneratedAt.Ticks / 10, row.GeneratedAt.Ticks / 10);
            Assert.Equal(archived.ContentSha256, row.ContentSha256);
            Assert.Equal(archived.StoragePath, Assert.Single(storage.Files).Key);
            Assert.NotNull(audit);
            Assert.Equal(userId, audit.UserId);
            Assert.Equal("Create", audit.Action);
            Assert.Null(audit.PreviousValue);
            using var values = JsonDocument.Parse(Assert.IsType<string>(audit.NewValue));
            Assert.Equal(archived.StoragePath, values.RootElement.GetProperty(nameof(ArchivedRecord.StoragePath)).GetString());
        }
        else
        {
            Assert.Null(row);
            Assert.Null(audit);
            if (!failVerification)
                Assert.Empty(storage.Files);
        }
    }

    private enum TransactionEnd { Commit, Rollback, Dispose }

    private sealed class ArchiveStorage : InMemoryFileStorageService, IStorageDiagnostics
    {
        public StorageDescription Describe() => new("InMemory", "Test", null, null);

        public Task DeleteAsync(string key)
        {
            Files.Remove(key);
            return Task.CompletedTask;
        }
    }

    private sealed class FailVerificationQuery : DbCommandInterceptor
    {
        public bool Enabled { get; set; }
        public bool Attempted { get; private set; }

        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(
            DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result,
            CancellationToken cancellationToken = default)
        {
            if (!Enabled)
                return ValueTask.FromResult(result);

            Attempted = true;
            throw new InvalidOperationException("Simulated archive verification query failure.");
        }
    }
}
