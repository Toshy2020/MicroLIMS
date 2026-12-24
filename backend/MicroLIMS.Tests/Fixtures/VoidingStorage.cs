using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Domain.Enums;
using Npgsql;

namespace MicroLIMS.Tests.Fixtures;

// G88: storage that runs the void's lock protocol (exclusive per-sample advisory lock, then the status change) from another
// connection while an upload sits between its two saves, and waits until the void is stopped by the upload or has finished.
// An upload whose two saves are one transaction makes the void wait; two separate transactions let the void commit between.
internal sealed class VoidingStorage(PostgresTestFixture fixture, int sampleId, IFileStorageService inner) : IFileStorageService
{
    public Task<bool> VoidFinished { get; private set; } = Task.FromResult(false);

    public async Task<string> SaveAsync(string fileName, byte[] content)
    {
        var started = new TaskCompletionSource<int>();
        VoidFinished = Task.Run(async () =>
        {
            await using var connection = new NpgsqlConnection(fixture.TestConnectionString);
            await connection.OpenAsync();
            started.SetResult(connection.ProcessID);
            await using var tx = await connection.BeginTransactionAsync();
            await using (var lockCommand = new NpgsqlCommand(
                $"SELECT pg_advisory_xact_lock({MicroLIMS.Application.Helpers.AdvisoryLockKeys.SampleVoidClass}, {sampleId})", connection, tx))
                await lockCommand.ExecuteNonQueryAsync();
            await using (var update = new NpgsqlCommand(
                $"UPDATE \"Samples\" SET \"Status\" = {(int)SampleStatus.Voided} WHERE \"Id\" = {sampleId}", connection, tx))
                await update.ExecuteNonQueryAsync();
            await tx.CommitAsync();
            return true;
        });
        var pid = await started.Task;
        var deadline = DateTime.UtcNow.AddSeconds(30);
        while (!VoidFinished.IsCompleted && DateTime.UtcNow < deadline)
        {
            await using var probe = fixture.CreateDbContext();
            if (await probe.Database.SqlQuery<long>($"SELECT count(*) AS \"Value\" FROM pg_stat_activity WHERE pid = {pid} AND wait_event_type = 'Lock'").SingleAsync() > 0)
                break;
            await Task.Delay(20);
        }
        return await inner.SaveAsync(fileName, content);
    }

    public Task<byte[]> ReadAsync(string path) => inner.ReadAsync(path);
}
