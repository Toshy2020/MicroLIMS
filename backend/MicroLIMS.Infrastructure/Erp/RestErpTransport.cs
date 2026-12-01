using System.Globalization;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities.Erp;

namespace MicroLIMS.Infrastructure.Erp;

/// <summary>
/// Delivers ERP outbound messages over HTTP(S) using configuration-only endpoint and credentials.
/// Credentials are read strictly from <see cref="IConfiguration"/> and redacted from all error strings and logs.
/// </summary>
public sealed class RestErpTransport : IIntegrationOutboxTransport
{
    public const int MaxErrorLength = 2000;
    private const int DefaultTimeoutSeconds = 30;
    private const int MaxResponseSnippetLength = 512;

    private static readonly Regex BearerPattern = new(
        @"\bBearer\s+[A-Za-z0-9\-._~+/]+=*",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static readonly Regex BasicPattern = new(
        @"\bBasic\s+[A-Za-z0-9+/]+=*",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private readonly HttpClient _httpClient;
    private readonly IConfiguration _configuration;
    private readonly ILogger<RestErpTransport>? _logger;

    public RestErpTransport(
        HttpClient httpClient,
        IConfiguration configuration,
        ILogger<RestErpTransport>? logger = null)
    {
        _httpClient = httpClient ?? throw new ArgumentNullException(nameof(httpClient));
        _configuration = configuration ?? throw new ArgumentNullException(nameof(configuration));
        _logger = logger;
    }

    public async Task<DeliveryResult> SendAsync(
        IntegrationOutboxMessage message,
        Stream? attachment,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(message);

        if (!TryResolveEndpoint(out var endpointUri, out var endpointError))
            return new DeliveryResult(false, ErrorMessage: endpointError);

        var (authHeader, customHeaderName, customHeaderValue, secrets, authError) = ResolveAuth();
        if (authError is not null)
            return new DeliveryResult(false, ErrorMessage: authError);

        var timeoutSeconds = Math.Max(1, _configuration.GetValue("Erp:Outbound:TimeoutSeconds", DefaultTimeoutSeconds));
        using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeoutCts.CancelAfter(TimeSpan.FromSeconds(timeoutSeconds));

        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, endpointUri);
            request.Headers.TryAddWithoutValidation("Idempotency-Key", message.MessageGuid.ToString("D", CultureInfo.InvariantCulture));
            request.Headers.TryAddWithoutValidation("X-Message-Type", message.Type);

            if (!string.IsNullOrWhiteSpace(message.AttachmentSha256))
                request.Headers.TryAddWithoutValidation("X-Attachment-Sha256", message.AttachmentSha256);

            if (authHeader is not null)
                request.Headers.Authorization = authHeader;

            if (!string.IsNullOrWhiteSpace(customHeaderName) && !string.IsNullOrWhiteSpace(customHeaderValue))
                request.Headers.TryAddWithoutValidation(customHeaderName, customHeaderValue);

            request.Content = await BuildContentAsync(message, attachment, timeoutCts.Token);

            using var response = await _httpClient.SendAsync(request, timeoutCts.Token);
            var statusCode = (int)response.StatusCode;

            if (response.IsSuccessStatusCode)
            {
                _logger?.LogInformation(
                    "Delivered ERP outbox message {MessageId} ({MessageGuid}, {MessageType}) with HTTP {StatusCode}.",
                    message.Id, message.MessageGuid, message.Type, statusCode);
                return new DeliveryResult(true, statusCode);
            }

            var snippet = await ReadBoundedSnippetAsync(response, timeoutCts.Token);
            var rawError = string.IsNullOrWhiteSpace(snippet)
                ? $"HTTP {statusCode} ({response.ReasonPhrase})"
                : $"HTTP {statusCode} ({response.ReasonPhrase}): {snippet}";
            var sanitized = SanitizeError(rawError, secrets);

            _logger?.LogWarning(
                "ERP outbox message {MessageId} ({MessageGuid}, {MessageType}) failed with HTTP {StatusCode}: {Reason}.",
                message.Id, message.MessageGuid, message.Type, statusCode, sanitized);

            return new DeliveryResult(false, statusCode, sanitized);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (OperationCanceledException)
        {
            var sanitized = $"ERP outbound HTTP request timed out after {timeoutSeconds}s.";
            _logger?.LogWarning(
                "ERP outbox message {MessageId} ({MessageGuid}, {MessageType}) timed out after {TimeoutSeconds}s.",
                message.Id, message.MessageGuid, message.Type, timeoutSeconds);
            return new DeliveryResult(false, ErrorMessage: sanitized);
        }
        catch (Exception ex)
        {
            var sanitized = SanitizeError($"{ex.GetType().Name}: {ex.Message}", secrets);
            _logger?.LogWarning(
                "ERP outbox message {MessageId} ({MessageGuid}, {MessageType}) failed with transport error: {Reason}.",
                message.Id, message.MessageGuid, message.Type, sanitized);
            return new DeliveryResult(false, ErrorMessage: sanitized);
        }
    }

    private bool TryResolveEndpoint(out Uri? uri, out string? error)
    {
        var baseUrl = _configuration["Erp:Outbound:BaseUrl"]?.Trim();
        var endpointUrl = _configuration["Erp:Outbound:EndpointUrl"]?.Trim();

        if (!string.IsNullOrWhiteSpace(endpointUrl))
        {
            if (Uri.TryCreate(endpointUrl, UriKind.Absolute, out var abs))
            {
                uri = abs;
                error = null;
                return true;
            }

            if (!string.IsNullOrWhiteSpace(baseUrl) && Uri.TryCreate(baseUrl, UriKind.Absolute, out var baseAbs))
            {
                uri = new Uri(baseAbs, endpointUrl);
                error = null;
                return true;
            }
        }
        else if (!string.IsNullOrWhiteSpace(baseUrl) && Uri.TryCreate(baseUrl, UriKind.Absolute, out var baseOnly))
        {
            uri = baseOnly;
            error = null;
            return true;
        }

        uri = null;
        error = "ERP outbound endpoint URL is not configured (Erp:Outbound:BaseUrl / Erp:Outbound:EndpointUrl).";
        return false;
    }

    private (AuthenticationHeaderValue? AuthHeader, string? CustomHeaderName, string? CustomHeaderValue, List<string> Secrets, string? Error) ResolveAuth()
    {
        var secrets = new List<string>();
        var authType = _configuration["Erp:Outbound:AuthType"]?.Trim();
        if (string.IsNullOrEmpty(authType) || string.Equals(authType, "None", StringComparison.OrdinalIgnoreCase))
            return (null, null, null, secrets, null);

        if (string.Equals(authType, "Bearer", StringComparison.OrdinalIgnoreCase))
        {
            var token = _configuration["Erp:Outbound:Token"];
            if (string.IsNullOrWhiteSpace(token))
                return (null, null, null, secrets, "ERP outbound Bearer token is not configured (Erp:Outbound:Token).");

            secrets.Add(token);
            return (new AuthenticationHeaderValue("Bearer", token), null, null, secrets, null);
        }

        if (string.Equals(authType, "Basic", StringComparison.OrdinalIgnoreCase))
        {
            var username = _configuration["Erp:Outbound:Username"] ?? string.Empty;
            var password = _configuration["Erp:Outbound:Password"] ?? string.Empty;
            if (string.IsNullOrWhiteSpace(username) || string.IsNullOrWhiteSpace(password))
                return (null, null, null, secrets, "ERP outbound Basic credentials are not configured.");

            var encoded = Convert.ToBase64String(Encoding.UTF8.GetBytes($"{username}:{password}"));
            secrets.Add(password);
            secrets.Add(encoded);
            return (new AuthenticationHeaderValue("Basic", encoded), null, null, secrets, null);
        }

        if (string.Equals(authType, "ApiKey", StringComparison.OrdinalIgnoreCase))
        {
            var headerName = _configuration["Erp:Outbound:ApiKeyHeaderName"]?.Trim();
            if (string.IsNullOrEmpty(headerName))
                headerName = "X-Api-Key";
            var apiKey = _configuration["Erp:Outbound:ApiKeyValue"];
            if (string.IsNullOrWhiteSpace(apiKey))
                return (null, null, null, secrets, "ERP outbound API key is not configured (Erp:Outbound:ApiKeyValue).");

            secrets.Add(apiKey);
            return (null, headerName, apiKey, secrets, null);
        }

        return (null, null, null, secrets, $"Unsupported ERP outbound AuthType '{authType}'.");
    }

    private async Task<HttpContent> BuildContentAsync(IntegrationOutboxMessage message, Stream? attachment, CancellationToken ct)
    {
        if (attachment is null)
        {
            var json = SerializeEnvelope(message, attachmentBase64: null, attachmentFileName: null);
            return new StringContent(json, Encoding.UTF8, "application/json");
        }

        var fileName = ResolveAttachmentFileName(message);
        var attachmentMode = _configuration["Erp:Outbound:AttachmentMode"]?.Trim();
        if (string.Equals(attachmentMode, "Base64Json", StringComparison.OrdinalIgnoreCase))
        {
            using var ms = new MemoryStream();
            await attachment.CopyToAsync(ms, ct);
            var b64 = Convert.ToBase64String(ms.ToArray());
            var json = SerializeEnvelope(message, b64, fileName);
            return new StringContent(json, Encoding.UTF8, "application/json");
        }

        var multipart = new MultipartFormDataContent();
        var payloadJson = SerializeEnvelope(message, attachmentBase64: null, attachmentFileName: fileName);
        multipart.Add(new StringContent(payloadJson, Encoding.UTF8, "application/json"), "payload");

        if (attachment.CanSeek)
            attachment.Position = 0;

        var fileContent = new StreamContent(attachment);
        var mediaType = fileName.EndsWith(".pdf", StringComparison.OrdinalIgnoreCase)
            ? "application/pdf"
            : "application/octet-stream";
        fileContent.Headers.ContentType = new MediaTypeHeaderValue(mediaType);
        if (!string.IsNullOrWhiteSpace(message.AttachmentSha256))
            fileContent.Headers.TryAddWithoutValidation("X-Attachment-Sha256", message.AttachmentSha256);

        multipart.Add(fileContent, "attachment", fileName);
        return multipart;
    }

    private static string ResolveAttachmentFileName(IntegrationOutboxMessage message)
    {
        var name = string.IsNullOrWhiteSpace(message.AttachmentStorageKey)
            ? null
            : Path.GetFileName(message.AttachmentStorageKey);
        return string.IsNullOrWhiteSpace(name) ? $"{message.MessageGuid:D}.pdf" : name;
    }

    private static string SerializeEnvelope(
        IntegrationOutboxMessage message,
        string? attachmentBase64,
        string? attachmentFileName)
    {
        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream))
        {
            writer.WriteStartObject();
            writer.WriteString("messageGuid", message.MessageGuid);
            writer.WriteString("type", message.Type);
            if (message.InspectionLotNumber is not null)
                writer.WriteString("inspectionLotNumber", message.InspectionLotNumber);
            if (message.SampleId is int sampleId)
                writer.WriteNumber("sampleId", sampleId);
            writer.WriteString("createdAtUtc", message.CreatedAtUtc);

            writer.WritePropertyName("payload");
            WritePayloadValue(writer, message.PayloadJson);

            if (attachmentFileName is not null)
                writer.WriteString("attachmentFileName", attachmentFileName);
            if (message.AttachmentSha256 is not null)
                writer.WriteString("attachmentSha256", message.AttachmentSha256);
            if (attachmentBase64 is not null)
                writer.WriteString("attachmentBase64", attachmentBase64);

            writer.WriteEndObject();
        }
        return Encoding.UTF8.GetString(stream.ToArray());
    }

    private static void WritePayloadValue(Utf8JsonWriter writer, string payloadJson)
    {
        if (string.IsNullOrWhiteSpace(payloadJson))
        {
            writer.WriteStartObject();
            writer.WriteEndObject();
            return;
        }

        try
        {
            using var doc = JsonDocument.Parse(payloadJson);
            doc.RootElement.WriteTo(writer);
        }
        catch (JsonException)
        {
            writer.WriteStringValue(payloadJson);
        }
    }

    private static async Task<string> ReadBoundedSnippetAsync(HttpResponseMessage response, CancellationToken ct)
    {
        try
        {
            var body = await response.Content.ReadAsStringAsync(ct);
            if (string.IsNullOrWhiteSpace(body))
                return string.Empty;
            var trimmed = body.Trim();
            return trimmed.Length > MaxResponseSnippetLength ? trimmed[..MaxResponseSnippetLength] : trimmed;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return string.Empty;
        }
    }

    public static string SanitizeError(string raw, IReadOnlyCollection<string> secrets)
    {
        if (string.IsNullOrEmpty(raw))
            return string.Empty;

        var sanitized = raw;
        foreach (var secret in secrets)
        {
            if (!string.IsNullOrEmpty(secret))
                sanitized = sanitized.Replace(secret, "[REDACTED]", StringComparison.Ordinal);
        }

        sanitized = BearerPattern.Replace(sanitized, "Bearer [REDACTED]");
        sanitized = BasicPattern.Replace(sanitized, "Basic [REDACTED]");

        return sanitized.Length > MaxErrorLength ? sanitized[..MaxErrorLength] : sanitized;
    }
}
