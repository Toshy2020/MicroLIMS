using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// G79: a step that is already running when someone voids the test. The void is written in an open transaction; the
// step must wait on the test's row lock, and once the void commits it must be refused.
internal static class ClosedTestRace
{
    // `act` is the context the step runs on (its connection is opened here to learn which backend to watch).
    public static async Task<BusinessRuleException> RefusedWhileVoidingAsync(
        PostgresTestFixture fixture, int orderId, MicroLimsDbContext act, Func<Task> step)
    {
        await using var holder = new NpgsqlConnection(fixture.TestConnectionString);
        await holder.OpenAsync();
        await using var tx = await holder.BeginTransactionAsync();
        await using (var cmd = new NpgsqlCommand("UPDATE \"TestOrders\" SET \"Status\" = @status WHERE \"Id\" = @id", holder, tx))
        {
            cmd.Parameters.AddWithValue("status", (int)ApprovalStatus.Voided);
            cmd.Parameters.AddWithValue("id", orderId);
            await cmd.ExecuteNonQueryAsync();
        }

        await act.Database.OpenConnectionAsync();
        var pid = ((NpgsqlConnection)act.Database.GetDbConnection()).ProcessID;
        var running = Task.Run(step);

        var deadline = DateTime.UtcNow.AddSeconds(60);
        while (!await WaitsOnALockAsync(fixture, pid))
        {
            Assert.False(running.IsCompleted, "The step finished without waiting for the void (it did not lock the test first).");
            Assert.True(DateTime.UtcNow < deadline, "The step never waited on the lock.");
            await Task.Delay(20);
        }

        await tx.CommitAsync();
        return await Assert.ThrowsAsync<BusinessRuleException>(() => running.WaitAsync(TimeSpan.FromSeconds(60)));
    }

    // G88: the same wait, with the void of the whole sample (its status and the order row) uncommitted.
    public static async Task<BusinessRuleException> RefusedWhileVoidingSampleAsync(
        PostgresTestFixture fixture, int sampleId, int orderId, MicroLimsDbContext act, Func<Task> step)
    {
        await using var holder = new NpgsqlConnection(fixture.TestConnectionString);
        await holder.OpenAsync();
        await using var tx = await holder.BeginTransactionAsync();
        await using (var cmd = new NpgsqlCommand(
            "UPDATE \"TestOrders\" SET \"Status\" = @order WHERE \"SampleId\" = @sample; UPDATE \"Samples\" SET \"Status\" = @status WHERE \"Id\" = @sample", holder, tx))
        {
            cmd.Parameters.AddWithValue("order", (int)ApprovalStatus.Voided);
            cmd.Parameters.AddWithValue("status", (int)SampleStatus.Voided);
            cmd.Parameters.AddWithValue("sample", sampleId);
            await cmd.ExecuteNonQueryAsync();
        }

        await act.Database.OpenConnectionAsync();
        var pid = ((NpgsqlConnection)act.Database.GetDbConnection()).ProcessID;
        var running = Task.Run(step);

        var deadline = DateTime.UtcNow.AddSeconds(60);
        while (!await WaitsOnALockAsync(fixture, pid))
        {
            Assert.False(running.IsCompleted, "The step finished without waiting for the void (it did not lock the test first).");
            Assert.True(DateTime.UtcNow < deadline, "The step never waited on the lock.");
            await Task.Delay(20);
        }

        await tx.CommitAsync();
        return await Assert.ThrowsAsync<BusinessRuleException>(() => running.WaitAsync(TimeSpan.FromSeconds(60)));
    }

    // The backend of the step itself, not any lock wait in the database.
    private static async Task<bool> WaitsOnALockAsync(PostgresTestFixture fixture, int pid)
    {
        await using var db = fixture.CreateDbContext();
        return await db.Database.SqlQuery<long>(
            $"SELECT count(*) AS \"Value\" FROM pg_stat_activity WHERE pid = {pid} AND wait_event_type = 'Lock'").SingleAsync() > 0;
    }
}
