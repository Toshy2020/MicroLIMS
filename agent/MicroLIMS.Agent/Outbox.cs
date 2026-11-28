using System.Globalization;
using System.Security.Cryptography;
using Microsoft.Data.Sqlite;

namespace MicroLIMS.Agent;

public enum OutboxItemKind
{
    Frame = 1,
    ExportFile = 2
}

public enum OutboxItemStatus
{
    Pending = 1,
    Sent = 2,
    Confirmed = 3,
    Rejected = 4
}

public sealed record OutboxItem(
    long Id,
    OutboxItemKind Kind,
    int EquipmentId,
    byte[]? PayloadBytes,
    string? FilePath,
    string? ManifestJson,
    string? SequenceName,
    int? InjectionNumber,
    string? AcquiredAtLocalText,
    string Sha256,
    OutboxItemStatus Status,
    int AttemptCount,
    DateTime CreatedAtUtc,
    DateTime? LastAttemptAtUtc,
    string? LastError);

/// <summary>
/// SQLite-backed durable outbox for raw instrument frames and export file uploads.
/// </summary>
public sealed class Outbox
{
    private readonly string _connectionString;
    private readonly TimeProvider _time;
    private readonly SemaphoreSlim _gate = new(1, 1);
    private bool _initialized;

    public Outbox(string databasePath, TimeProvider? timeProvider = null)
    {
        if (string.IsNullOrWhiteSpace(databasePath))
            throw new ArgumentException("Outbox database path is required.", nameof(databasePath));

        var fullPath = Path.GetFullPath(databasePath);
        var dir = Path.GetDirectoryName(fullPath);
        if (!string.IsNullOrEmpty(dir))
            Directory.CreateDirectory(dir);

        // Pooling=False ensures file handles are released immediately on dispose across restarts.
        _connectionString = new SqliteConnectionStringBuilder
        {
            DataSource = fullPath,
            Pooling = false
        }.ToString();
        _time = timeProvider ?? TimeProvider.System;
    }

    public async Task InitializeAsync(CancellationToken ct = default)
    {
        await _gate.WaitAsync(ct);
        try
        {
            await EnsureInitializedCoreAsync(ct);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<long?> EnqueueFrameAsync(int equipmentId, byte[] frameBytes, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(frameBytes);
        if (frameBytes.Length == 0)
            return null;

        var sha256 = Convert.ToHexString(SHA256.HashData(frameBytes)).ToLowerInvariant();
        return await EnqueueCoreAsync(
            OutboxItemKind.Frame,
            equipmentId,
            frameBytes,
            filePath: null,
            manifestJson: null,
            sequenceName: null,
            injectionNumber: null,
            acquiredAtLocalText: null,
            sha256,
            ct);
    }

    public Task<long?> EnqueueExportFileAsync(
        int equipmentId,
        string filePath,
        string manifestJson,
        string sequenceName,
        int injectionNumber,
        string acquiredAtLocalText,
        string sha256,
        CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(filePath))
            throw new ArgumentException("File path is required.", nameof(filePath));
        if (string.IsNullOrWhiteSpace(sha256))
            throw new ArgumentException("SHA-256 is required.", nameof(sha256));

        return EnqueueCoreAsync(
            OutboxItemKind.ExportFile,
            equipmentId,
            payloadBytes: null,
            filePath,
            manifestJson,
            sequenceName,
            injectionNumber,
            acquiredAtLocalText,
            sha256.Trim().ToLowerInvariant(),
            ct);
    }

    private async Task<long?> EnqueueCoreAsync(
        OutboxItemKind kind,
        int equipmentId,
        byte[]? payloadBytes,
        string? filePath,
        string? manifestJson,
        string? sequenceName,
        int? injectionNumber,
        string? acquiredAtLocalText,
        string sha256,
        CancellationToken ct)
    {
        await _gate.WaitAsync(ct);
        try
        {
            await EnsureInitializedCoreAsync(ct);
            await using var conn = new SqliteConnection(_connectionString);
            await conn.OpenAsync(ct);

            // Idempotent enqueue: ignore duplicate active/confirmed items with identical (Kind, EquipmentId, Sha256).
            await using (var existsCmd = conn.CreateCommand())
            {
                existsCmd.CommandText = """
                    SELECT Id FROM OutboxItems
                    WHERE Kind = $kind AND EquipmentId = $eq AND Sha256 = $sha AND Status IN (1, 2, 3)
                    LIMIT 1;
                    """;
                existsCmd.Parameters.AddWithValue("$kind", (int)kind);
                existsCmd.Parameters.AddWithValue("$eq", equipmentId);
                existsCmd.Parameters.AddWithValue("$sha", sha256);
                var existing = await existsCmd.ExecuteScalarAsync(ct);
                if (existing is not null && existing != DBNull.Value)
                    return null;
            }

            var nowText = _time.GetUtcNow().UtcDateTime.ToString("O", CultureInfo.InvariantCulture);
            await using var insertCmd = conn.CreateCommand();
            insertCmd.CommandText = """
                INSERT INTO OutboxItems
                (Kind, EquipmentId, PayloadBytes, FilePath, ManifestJson, SequenceName, InjectionNumber, AcquiredAtLocalText, Sha256, Status, AttemptCount, CreatedAtUtc)
                VALUES
                ($kind, $eq, $payload, $path, $manifest, $seq, $inj, $acq, $sha, $status, 0, $created);
                SELECT last_insert_rowid();
                """;
            insertCmd.Parameters.AddWithValue("$kind", (int)kind);
            insertCmd.Parameters.AddWithValue("$eq", equipmentId);
            insertCmd.Parameters.AddWithValue("$payload", (object?)payloadBytes ?? DBNull.Value);
            insertCmd.Parameters.AddWithValue("$path", (object?)filePath ?? DBNull.Value);
            insertCmd.Parameters.AddWithValue("$manifest", (object?)manifestJson ?? DBNull.Value);
            insertCmd.Parameters.AddWithValue("$seq", (object?)sequenceName ?? DBNull.Value);
            insertCmd.Parameters.AddWithValue("$inj", (object?)injectionNumber ?? DBNull.Value);
            insertCmd.Parameters.AddWithValue("$acq", (object?)acquiredAtLocalText ?? DBNull.Value);
            insertCmd.Parameters.AddWithValue("$sha", sha256);
            insertCmd.Parameters.AddWithValue("$status", (int)OutboxItemStatus.Pending);
            insertCmd.Parameters.AddWithValue("$created", nowText);

            var idObj = await insertCmd.ExecuteScalarAsync(ct);
            return Convert.ToInt64(idObj, CultureInfo.InvariantCulture);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<IReadOnlyList<OutboxItem>> GetPendingOrSentAsync(int limit = 50, CancellationToken ct = default)
    {
        await _gate.WaitAsync(ct);
        try
        {
            await EnsureInitializedCoreAsync(ct);
            await using var conn = new SqliteConnection(_connectionString);
            await conn.OpenAsync(ct);

            await using var cmd = conn.CreateCommand();
            cmd.CommandText = """
                SELECT Id, Kind, EquipmentId, PayloadBytes, FilePath, ManifestJson, SequenceName, InjectionNumber, AcquiredAtLocalText, Sha256, Status, AttemptCount, CreatedAtUtc, LastAttemptAtUtc, LastError
                FROM OutboxItems
                WHERE Status IN (1, 2)
                ORDER BY Id ASC
                LIMIT $limit;
                """;
            cmd.Parameters.AddWithValue("$limit", Math.Clamp(limit, 1, 500));
            return await ReadItemsAsync(cmd, ct);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<IReadOnlyList<OutboxItem>> GetAllAsync(CancellationToken ct = default)
    {
        await _gate.WaitAsync(ct);
        try
        {
            await EnsureInitializedCoreAsync(ct);
            await using var conn = new SqliteConnection(_connectionString);
            await conn.OpenAsync(ct);

            await using var cmd = conn.CreateCommand();
            cmd.CommandText = """
                SELECT Id, Kind, EquipmentId, PayloadBytes, FilePath, ManifestJson, SequenceName, InjectionNumber, AcquiredAtLocalText, Sha256, Status, AttemptCount, CreatedAtUtc, LastAttemptAtUtc, LastError
                FROM OutboxItems
                ORDER BY Id ASC;
                """;
            return await ReadItemsAsync(cmd, ct);
        }
        finally
        {
            _gate.Release();
        }
    }

    public Task MarkSentAsync(long id, CancellationToken ct = default) =>
        UpdateStatusCoreAsync(id, OutboxItemStatus.Sent, incrementAttempt: true, lastError: null, ct);

    public Task MarkConfirmedAsync(long id, CancellationToken ct = default) =>
        UpdateStatusCoreAsync(id, OutboxItemStatus.Confirmed, incrementAttempt: false, lastError: null, ct);

    public Task MarkFailedAttemptAsync(long id, string error, CancellationToken ct = default) =>
        UpdateStatusCoreAsync(id, OutboxItemStatus.Pending, incrementAttempt: false, lastError: error, ct);

    public Task MarkRejectedAsync(long id, string error, CancellationToken ct = default) =>
        UpdateStatusCoreAsync(id, OutboxItemStatus.Rejected, incrementAttempt: false, lastError: error, ct);

    private async Task UpdateStatusCoreAsync(
        long id,
        OutboxItemStatus status,
        bool incrementAttempt,
        string? lastError,
        CancellationToken ct)
    {
        await _gate.WaitAsync(ct);
        try
        {
            await EnsureInitializedCoreAsync(ct);
            await using var conn = new SqliteConnection(_connectionString);
            await conn.OpenAsync(ct);

            var nowText = _time.GetUtcNow().UtcDateTime.ToString("O", CultureInfo.InvariantCulture);
            await using var cmd = conn.CreateCommand();
            cmd.CommandText = incrementAttempt
                ? """
                  UPDATE OutboxItems
                  SET Status = $status,
                      AttemptCount = AttemptCount + 1,
                      LastAttemptAtUtc = $now,
                      LastError = $err
                  WHERE Id = $id;
                  """
                : """
                  UPDATE OutboxItems
                  SET Status = $status,
                      LastAttemptAtUtc = $now,
                      LastError = $err
                  WHERE Id = $id;
                  """;
            cmd.Parameters.AddWithValue("$id", id);
            cmd.Parameters.AddWithValue("$status", (int)status);
            cmd.Parameters.AddWithValue("$now", nowText);
            cmd.Parameters.AddWithValue("$err", (object?)TruncateError(lastError) ?? DBNull.Value);
            await cmd.ExecuteNonQueryAsync(ct);
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task EnsureInitializedCoreAsync(CancellationToken ct)
    {
        if (_initialized)
            return;

        await using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync(ct);
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            CREATE TABLE IF NOT EXISTS OutboxItems (
                Id INTEGER PRIMARY KEY AUTOINCREMENT,
                Kind INTEGER NOT NULL,
                EquipmentId INTEGER NOT NULL,
                PayloadBytes BLOB NULL,
                FilePath TEXT NULL,
                ManifestJson TEXT NULL,
                SequenceName TEXT NULL,
                InjectionNumber INTEGER NULL,
                AcquiredAtLocalText TEXT NULL,
                Sha256 TEXT NOT NULL,
                Status INTEGER NOT NULL,
                AttemptCount INTEGER NOT NULL DEFAULT 0,
                CreatedAtUtc TEXT NOT NULL,
                LastAttemptAtUtc TEXT NULL,
                LastError TEXT NULL
            );
            CREATE INDEX IF NOT EXISTS IX_OutboxItems_Status_Id ON OutboxItems (Status, Id);
            CREATE UNIQUE INDEX IF NOT EXISTS IX_OutboxItems_Idempotent
                ON OutboxItems (Kind, EquipmentId, Sha256)
                WHERE Status IN (1, 2, 3);
            """;
        await cmd.ExecuteNonQueryAsync(ct);
        _initialized = true;
    }

    private static async Task<List<OutboxItem>> ReadItemsAsync(SqliteCommand cmd, CancellationToken ct)
    {
        var items = new List<OutboxItem>();
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            items.Add(new OutboxItem(
                Id: reader.GetInt64(0),
                Kind: (OutboxItemKind)reader.GetInt32(1),
                EquipmentId: reader.GetInt32(2),
                PayloadBytes: reader.IsDBNull(3) ? null : (byte[])reader[3],
                FilePath: reader.IsDBNull(4) ? null : reader.GetString(4),
                ManifestJson: reader.IsDBNull(5) ? null : reader.GetString(5),
                SequenceName: reader.IsDBNull(6) ? null : reader.GetString(6),
                InjectionNumber: reader.IsDBNull(7) ? null : reader.GetInt32(7),
                AcquiredAtLocalText: reader.IsDBNull(8) ? null : reader.GetString(8),
                Sha256: reader.GetString(9),
                Status: (OutboxItemStatus)reader.GetInt32(10),
                AttemptCount: reader.GetInt32(11),
                CreatedAtUtc: DateTime.Parse(reader.GetString(12), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind),
                LastAttemptAtUtc: reader.IsDBNull(13) ? null : DateTime.Parse(reader.GetString(13), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind),
                LastError: reader.IsDBNull(14) ? null : reader.GetString(14)));
        }

        return items;
    }

    private static string? TruncateError(string? error) =>
        error is { Length: > 1000 } ? error[..1000] : error;
}
