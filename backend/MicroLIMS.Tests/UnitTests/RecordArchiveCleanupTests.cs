using MicroLIMS.Application.Abstractions.Pdf;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Infrastructure.Pdf;
using MicroLIMS.Persistence.DbContext;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public class RecordArchiveCleanupTests
{
    [Fact]
    public async Task ScopeDisposal_DeletesPdfWhenLookupFindsNoRow()
    {
        var storage = new ArchiveStorage();
        var path = await storage.SaveAsync("archives/unique/test.pdf", [1, 2, 3]);
        var options = new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton<IFileStorageService>(storage);
        services.AddScoped<IMicroLimsDbContext>(_ => new MicroLimsDbContext(options));
        services.AddScoped<PendingArchiveFiles>();
        await using var provider = services.BuildServiceProvider();

        await using (var scope = provider.CreateAsyncScope())
        {
            scope.ServiceProvider.GetRequiredService<PendingArchiveFiles>().Register(path);
            Assert.True(storage.Files.ContainsKey(path));
        }

        Assert.Empty(storage.Files);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task SyncScopeDisposal_DisposesArchiveServicesWithoutThrowing(bool registerPath)
    {
        var storage = new ArchiveStorage();
        var path = registerPath ? await storage.SaveAsync("archives/unique/sync.pdf", [1, 2, 3]) : null;
        var options = new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        var contextCount = 0;
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton<IFileStorageService>(storage);
        services.AddSingleton<IPdfGenerator, PdfGenerator>();
        services.AddScoped<IMicroLimsDbContext>(_ =>
        {
            contextCount++;
            return new MicroLimsDbContext(options);
        });
        services.AddScoped<PendingArchiveFiles>();
        services.AddScoped<RecordArchiveService>();
        await using var provider = services.BuildServiceProvider();

        using (var scope = provider.CreateScope())
        {
            _ = scope.ServiceProvider.GetRequiredService<RecordArchiveService>();
            var pending = scope.ServiceProvider.GetRequiredService<PendingArchiveFiles>();
            if (path is not null)
            {
                pending.Register(path);
                Assert.True(storage.Files.ContainsKey(path));
            }
        }

        Assert.Equal(registerPath ? 2 : 1, contextCount);
        Assert.Empty(storage.Files);
    }

    [Theory]
    [InlineData(false, true)]
    [InlineData(true, true)]
    [InlineData(false, false)]
    public async Task FailedOwnSave_ReturnsNullAndCleansUpWhenSupported(bool failDelete, bool supportsDelete)
    {
        var saveError = new DbUpdateException("Simulated archive save failure");
        var deleteError = failDelete ? new IOException("Simulated storage delete failure") : null;
        InMemoryFileStorageService storage = supportsDelete ? new ArchiveStorage(deleteError) : new InMemoryFileStorageService();
        var logger = new ArchiveLogger();
        await using var db = new ArchiveDb(storage, saveError);
        var service = new RecordArchiveService(db, new PdfGenerator(), storage, logger);

        var archived = await service.ArchiveAsync(
            "Sample", 12, new ReportDocument { DocumentId = "S-12" }, "Approved", 7);

        Assert.Null(archived);
        var attempted = Assert.IsType<ArchivedRecord>(db.AttemptedRecord);
        Assert.Empty(db.ChangeTracker.Entries<ArchivedRecord>());
        Assert.Contains(saveError, logger.Errors);
        if (!supportsDelete)
        {
            Assert.True(storage.Files.ContainsKey(attempted.StoragePath));
            Assert.Equal(1, logger.Warnings);
            Assert.Single(logger.Errors);
        }
        else if (deleteError is null)
        {
            Assert.Empty(storage.Files);
            Assert.Single(logger.Errors);
        }
        else
        {
            Assert.True(storage.Files.ContainsKey(attempted.StoragePath));
            Assert.Contains(deleteError, logger.Errors);
        }
    }

    [Fact]
    public async Task SuccessfulSave_KeepsStoredPdf()
    {
        var storage = new ArchiveStorage();
        var logger = new ArchiveLogger();
        await using var db = new ArchiveDb(storage);
        var service = new RecordArchiveService(db, new PdfGenerator(), storage, logger);

        var archived = await service.ArchiveAsync(
            "Sample", 12, new ReportDocument { DocumentId = "S-12" }, "Approved", 7);

        Assert.NotNull(archived);
        Assert.Same(archived, db.AttemptedRecord);
        Assert.Equal(archived.StoragePath, Assert.Single(storage.Files).Key);
        Assert.Empty(logger.Errors);
    }

    // InMemory supplies the user-name projection. The save boundary is simulated
    // so these tests exercise compensation without claiming relational behavior.
    private sealed class ArchiveDb(InMemoryFileStorageService storage, Exception? saveError = null)
        : MicroLimsDbContext(new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options)
    {
        public ArchivedRecord? AttemptedRecord { get; private set; }

        public override Task<int> SaveChangesAsync(CancellationToken cancellationToken = default)
        {
            var pending = Assert.Single(ChangeTracker.Entries<ArchivedRecord>());
            Assert.Equal(EntityState.Added, pending.State);
            Assert.True(storage.Files.ContainsKey(pending.Entity.StoragePath));
            AttemptedRecord = pending.Entity;
            return saveError is null ? Task.FromResult(1) : Task.FromException<int>(saveError);
        }
    }

    private sealed class ArchiveStorage(Exception? deleteError = null)
        : InMemoryFileStorageService, IStorageDiagnostics
    {
        public StorageDescription Describe() => new("InMemory", "Test", null, null);

        public Task DeleteAsync(string key)
        {
            if (deleteError is not null)
                return Task.FromException(deleteError);

            Files.Remove(key);
            return Task.CompletedTask;
        }
    }

    private sealed class ArchiveLogger : ILogger<RecordArchiveService>
    {
        public List<Exception> Errors { get; } = [];
        public int Warnings { get; private set; }

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state,
            Exception? exception, Func<TState, Exception?, string> formatter)
        {
            if (logLevel == LogLevel.Error && exception is not null)
                Errors.Add(exception);
            if (logLevel == LogLevel.Warning)
                Warnings++;
        }
    }
}
