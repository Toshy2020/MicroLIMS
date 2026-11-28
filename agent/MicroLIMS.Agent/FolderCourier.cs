using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace MicroLIMS.Agent;

/// <summary>
/// Watches configured export folders, waits until files are stable and exclusively readable,
/// archives a hash-verified copy (never deleting source files), and enqueues uploads into <see cref="Outbox"/>.
/// </summary>
public sealed class FolderCourier : BackgroundService
{
    private sealed record FileObservation(long Length, DateTime LastWriteUtc, DateTimeOffset FirstStableAt);

    private readonly FolderWatchSettings _settings;
    private readonly Outbox _outbox;
    private readonly TimeProvider _time;
    private readonly ILogger<FolderCourier> _logger;
    private readonly Dictionary<string, FileObservation> _observations = new(StringComparer.OrdinalIgnoreCase);

    public FolderCourier(
        FolderWatchSettings settings,
        Outbox outbox,
        TimeProvider timeProvider,
        ILogger<FolderCourier> logger)
    {
        _settings = settings;
        _outbox = outbox;
        _time = timeProvider;
        _logger = logger;
    }

    public async Task<int> ScanOnceAsync(CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(_settings.WatchPath) || !Directory.Exists(_settings.WatchPath))
            return 0;

        Directory.CreateDirectory(_settings.ArchivePath);

        var now = _time.GetUtcNow();
        var stabilityDelay = TimeSpan.FromMilliseconds(Math.Max(0, _settings.StabilityDelayMs));
        var files = Directory.EnumerateFiles(_settings.WatchPath, "*", SearchOption.TopDirectoryOnly)
            .OrderBy(p => p, StringComparer.OrdinalIgnoreCase)
            .ToList();

        var seen = new HashSet<string>(files, StringComparer.OrdinalIgnoreCase);
        foreach (var staleKey in _observations.Keys.Where(k => !seen.Contains(k)).ToList())
            _observations.Remove(staleKey);

        var queued = 0;
        foreach (var filePath in files)
        {
            ct.ThrowIfCancellationRequested();

            FileInfo info;
            try
            {
                info = new FileInfo(filePath);
                if (!info.Exists || info.Length == 0)
                    continue;
            }
            catch (IOException)
            {
                continue;
            }

            var length = info.Length;
            var writeUtc = info.LastWriteTimeUtc;

            if (!_observations.TryGetValue(filePath, out var prior)
                || prior.Length != length
                || prior.LastWriteUtc != writeUtc)
            {
                _observations[filePath] = new FileObservation(length, writeUtc, now);
                continue;
            }

            if (now - prior.FirstStableAt < stabilityDelay)
                continue;

            byte[] content;
            try
            {
                await using var fs = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.None);
                content = new byte[fs.Length];
                var totalRead = 0;
                while (totalRead < content.Length)
                {
                    var read = await fs.ReadAsync(content.AsMemory(totalRead, content.Length - totalRead), ct);
                    if (read == 0)
                        break;
                    totalRead += read;
                }
                if (totalRead != content.Length || content.Length == 0)
                    continue;
            }
            catch (IOException)
            {
                // Still locked/written by the instrument software: reset observation and wait.
                _observations[filePath] = new FileObservation(length, writeUtc, now);
                continue;
            }

            var sha256 = Convert.ToHexString(SHA256.HashData(content)).ToLowerInvariant();
            var fileName = Path.GetFileName(filePath);
            var archivePath = ArchiveCopy(fileName, content, sha256);
            var manifestJson = JsonSerializer.Serialize(new[]
            {
                new { path = fileName, sha256, bytes = content.LongLength }
            });

            var sequenceName = ResolveSequenceName(fileName, _settings.SequencePattern);
            var acquiredAtLocalText = info.LastWriteTime.ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture);

            var enqueuedId = await _outbox.EnqueueExportFileAsync(
                _settings.EquipmentId,
                archivePath,
                manifestJson,
                sequenceName,
                injectionNumber: 1,
                acquiredAtLocalText,
                sha256,
                ct);

            if (enqueuedId is not null)
            {
                queued++;
                _logger.LogInformation(
                    "Archived and queued export file {FileName} (SHA-256 {Sha256}) for equipment {EquipmentId}.",
                    fileName,
                    sha256,
                    _settings.EquipmentId);
            }
        }

        return queued;
    }

    private string ArchiveCopy(string fileName, byte[] content, string sha256)
    {
        var archiveFileName = $"{sha256}_{fileName}";
        var destination = Path.Combine(_settings.ArchivePath, archiveFileName);

        if (File.Exists(destination))
        {
            var existingHash = Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(destination))).ToLowerInvariant();
            if (!string.Equals(existingHash, sha256, StringComparison.Ordinal))
                throw new IOException($"Archive file '{destination}' already exists with different content.");
            return destination;
        }

        File.WriteAllBytes(destination, content);
        var verifyHash = Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(destination))).ToLowerInvariant();
        if (!string.Equals(verifyHash, sha256, StringComparison.Ordinal))
            throw new IOException($"Archive verification failed for '{destination}'.");

        return destination;
    }

    private static string ResolveSequenceName(string fileName, string? pattern)
    {
        var stem = Path.GetFileNameWithoutExtension(fileName);
        if (!string.IsNullOrWhiteSpace(pattern))
        {
            var match = Regex.Match(stem, pattern, RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(100));
            if (match.Success)
            {
                var captured = match.Groups.Count > 1 ? match.Groups[1].Value : match.Value;
                if (!string.IsNullOrWhiteSpace(captured))
                    stem = captured;
            }
        }

        var trimmed = string.IsNullOrWhiteSpace(stem) ? "EXPORT" : stem.Trim();
        return trimmed.Length > 200 ? trimmed[..200] : trimmed;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var pollDelay = TimeSpan.FromMilliseconds(Math.Max(100, _settings.PollIntervalMs));
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await ScanOnceAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Folder courier scan failed for {WatchPath}.", _settings.WatchPath);
            }

            try
            {
                await Task.Delay(pollDelay, _time, stoppingToken);
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }
    }
}
