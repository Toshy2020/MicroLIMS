using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Abstractions.Storage;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace MicroLIMS.Application.Services;

public sealed class PendingArchiveFiles(
    IServiceScopeFactory scopes, IFileStorageService storage, ILogger<PendingArchiveFiles> logger) : IAsyncDisposable, IDisposable
{
    private readonly HashSet<string> _paths = new(StringComparer.Ordinal);

    internal void Register(string path) => _paths.Add(path);

    // Several background workers dispose their scopes synchronously. Without
    // IDisposable the container throws when such a scope resolved this service.
    // Nothing is registered in the usual case, so this returns without any I/O.
    public void Dispose()
    {
        if (_paths.Count == 0)
            return;

        DisposeAsync().AsTask().GetAwaiter().GetResult();
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var path in _paths)
        {
            try
            {
                bool exists;
                // The owner has finished its transaction. Resolve a fresh context
                // so neither its transaction nor tracked entities affect the check.
                await using (var scope = scopes.CreateAsyncScope())
                {
                    var db = scope.ServiceProvider.GetRequiredService<IMicroLimsDbContext>();
                    exists = await db.ArchivedRecords.AsNoTracking().AnyAsync(r => r.StoragePath == path);
                }

                if (!exists)
                    await DeleteBestEffortAsync(storage, path, logger);
            }
            catch (Exception ex)
            {
                try
                {
                    logger.LogWarning(ex, "Could not verify archive file {StoragePath} at scope disposal. Keeping the file.", path);
                }
                catch
                {
                    // A logging provider failure must not interrupt scope disposal.
                }
            }
        }

        _paths.Clear();
    }

    internal static async Task DeleteBestEffortAsync(IFileStorageService storage, string path, ILogger logger)
    {
        if (storage is not IStorageDiagnostics diagnostics)
        {
            logger.LogWarning("The storage provider cannot delete unpersisted archive file {StoragePath}.", path);
            return;
        }

        try
        {
            await diagnostics.DeleteAsync(path);
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Failed to delete unpersisted archive file {StoragePath}.", path);
        }
    }
}
