using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;

namespace MicroLIMS.Agent;

public enum IngestSendOutcome
{
    Confirmed = 1,
    TransientFailure = 2,
    PermanentRejection = 3,
    KeyRevoked = 4
}

public sealed record IngestSendResult(
    IngestSendOutcome Outcome,
    bool AlreadyReceived = false,
    string? Error = null);

public interface IIngestClient
{
    bool IsKeyRevoked { get; }
    Task<IngestSendResult> SendFrameAsync(int equipmentId, byte[] frameBytes, CancellationToken ct = default);
    Task<IngestSendResult> SendExportFileAsync(OutboxItem item, CancellationToken ct = default);
    Task<IngestSendResult> SendHeartbeatAsync(CancellationToken ct = default);
}

/// <summary>
/// HTTP client for sending frames, export files, and heartbeats to the MicroLIMS backend.
/// Latches <see cref="IsKeyRevoked"/> on 401/403 so outbox data stays intact on disk.
/// </summary>
public sealed class IngestClient : IIngestClient
{
    public const string AgentKeyHeaderName = "X-Agent-Key";

    private readonly HttpClient _http;
    private readonly IAgentKeyStore _keyStore;
    private readonly TimeProvider _time;
    private int _keyRevokedFlag;

    public IngestClient(HttpClient http, IAgentKeyStore keyStore, TimeProvider? timeProvider = null)
    {
        _http = http;
        _keyStore = keyStore;
        _time = timeProvider ?? TimeProvider.System;
    }

    public bool IsKeyRevoked => Volatile.Read(ref _keyRevokedFlag) == 1;

    public async Task<IngestSendResult> SendFrameAsync(int equipmentId, byte[] frameBytes, CancellationToken ct = default)
    {
        if (IsKeyRevoked)
            return new IngestSendResult(IngestSendOutcome.KeyRevoked, Error: "Agent key is revoked.");

        var key = await _keyStore.GetKeyAsync(ct);
        if (string.IsNullOrWhiteSpace(key))
            return new IngestSendResult(IngestSendOutcome.TransientFailure, Error: "Agent key is not configured.");

        using var request = new HttpRequestMessage(HttpMethod.Post, "api/instrument-ingest/frame")
        {
            Content = JsonContent.Create(new
            {
                equipmentId,
                frameBase64 = Convert.ToBase64String(frameBytes)
            })
        };
        request.Headers.TryAddWithoutValidation(AgentKeyHeaderName, key);

        return await SendCoreAsync(request, parseAlreadyReceived: false, ct);
    }

    public async Task<IngestSendResult> SendExportFileAsync(OutboxItem item, CancellationToken ct = default)
    {
        if (IsKeyRevoked)
            return new IngestSendResult(IngestSendOutcome.KeyRevoked, Error: "Agent key is revoked.");

        var key = await _keyStore.GetKeyAsync(ct);
        if (string.IsNullOrWhiteSpace(key))
            return new IngestSendResult(IngestSendOutcome.TransientFailure, Error: "Agent key is not configured.");

        if (string.IsNullOrWhiteSpace(item.FilePath) || !File.Exists(item.FilePath))
            return new IngestSendResult(IngestSendOutcome.PermanentRejection, Error: "Archived export file is missing.");

        var fileBytes = await File.ReadAllBytesAsync(item.FilePath, ct);
        var fileName = Path.GetFileName(item.FilePath);

        using var form = new MultipartFormDataContent();
        var fileContent = new ByteArrayContent(fileBytes);
        fileContent.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
        form.Add(fileContent, "report", fileName);
        form.Add(new StringContent(item.ManifestJson ?? "[]"), "manifest");
        form.Add(new StringContent(item.SequenceName ?? "EXPORT"), "sequenceName");
        form.Add(new StringContent((item.InjectionNumber ?? 1).ToString(CultureInfo.InvariantCulture)), "injectionNumber");
        form.Add(new StringContent(item.AcquiredAtLocalText ?? _time.GetUtcNow().UtcDateTime.ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture)), "acquiredAtLocalText");
        form.Add(new StringContent(item.Sha256), "reportSha256");
        form.Add(new StringContent(_time.GetUtcNow().UtcDateTime.ToString("O", CultureInfo.InvariantCulture)), "agentClockUtc");

        using var request = new HttpRequestMessage(HttpMethod.Post, "api/instrument-ingest/receive")
        {
            Content = form
        };
        request.Headers.TryAddWithoutValidation(AgentKeyHeaderName, key);

        return await SendCoreAsync(request, parseAlreadyReceived: true, ct);
    }

    public async Task<IngestSendResult> SendHeartbeatAsync(CancellationToken ct = default)
    {
        if (IsKeyRevoked)
            return new IngestSendResult(IngestSendOutcome.KeyRevoked, Error: "Agent key is revoked.");

        var key = await _keyStore.GetKeyAsync(ct);
        if (string.IsNullOrWhiteSpace(key))
            return new IngestSendResult(IngestSendOutcome.TransientFailure, Error: "Agent key is not configured.");

        using var request = new HttpRequestMessage(HttpMethod.Post, "api/instrument-ingest/heartbeat")
        {
            Content = new StringContent("{}", System.Text.Encoding.UTF8, "application/json")
        };
        request.Headers.TryAddWithoutValidation(AgentKeyHeaderName, key);

        return await SendCoreAsync(request, parseAlreadyReceived: false, ct);
    }

    private async Task<IngestSendResult> SendCoreAsync(HttpRequestMessage request, bool parseAlreadyReceived, CancellationToken ct)
    {
        try
        {
            using var response = await _http.SendAsync(request, ct);
            if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
            {
                Volatile.Write(ref _keyRevokedFlag, 1);
                return new IngestSendResult(
                    IngestSendOutcome.KeyRevoked,
                    Error: $"Server rejected agent key ({(int)response.StatusCode}).");
            }

            if ((int)response.StatusCode >= 500 || response.StatusCode == HttpStatusCode.TooManyRequests)
            {
                return new IngestSendResult(
                    IngestSendOutcome.TransientFailure,
                    Error: $"Server returned {(int)response.StatusCode}.");
            }

            if ((int)response.StatusCode >= 400)
            {
                var body = await response.Content.ReadAsStringAsync(ct);
                return new IngestSendResult(
                    IngestSendOutcome.PermanentRejection,
                    Error: $"Server rejected payload ({(int)response.StatusCode}): {body}");
            }

            var alreadyReceived = false;
            if (parseAlreadyReceived)
            {
                var text = await response.Content.ReadAsStringAsync(ct);
                alreadyReceived = TryReadAlreadyReceived(text);
            }

            return new IngestSendResult(IngestSendOutcome.Confirmed, AlreadyReceived: alreadyReceived);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
        {
            return new IngestSendResult(IngestSendOutcome.TransientFailure, Error: ex.Message);
        }
    }

    private static bool TryReadAlreadyReceived(string json)
    {
        if (string.IsNullOrWhiteSpace(json))
            return false;

        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.TryGetProperty("data", out var data)
                && data.TryGetProperty("alreadyReceived", out var flag)
                && flag.ValueKind is JsonValueKind.True or JsonValueKind.False)
            {
                return flag.GetBoolean();
            }

            if (doc.RootElement.TryGetProperty("alreadyReceived", out var rootFlag)
                && rootFlag.ValueKind is JsonValueKind.True or JsonValueKind.False)
            {
                return rootFlag.GetBoolean();
            }
        }
        catch (JsonException)
        {
        }

        return false;
    }
}
