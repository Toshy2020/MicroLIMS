using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Instruments;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Instruments.ExportParsers;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Instruments;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Instruments;

/// <summary>
/// Optional seam for testing format drafts against sample payloads; E1 T2 wires the shared frame parser registry here.
/// </summary>
public interface IInstrumentFormatSampleTester
{
    FormatSampleTestResult? TryEvaluate(int index, string parserKey, JsonElement config, ReadOnlySpan<byte> sample);
}

/// <summary>
/// Manages configurable, append-only versioned instrument formats (frame and export mappings).
/// </summary>
public class InstrumentFormatService
{
    public const int MaxNameLength = 200;
    private static readonly TimeSpan RegexTimeout = TimeSpan.FromMilliseconds(100);

    public static readonly IReadOnlySet<string> AllowedParserKeys = new HashSet<string>(StringComparer.Ordinal)
    {
        "mt-sics",
        "sbi",
        "pattern",
        "csv-map",
        "xml-map"
    };

    private static readonly IReadOnlyDictionary<InstrumentFormatKind, IReadOnlySet<string>> ParsersByKind =
        new Dictionary<InstrumentFormatKind, IReadOnlySet<string>>
        {
            [InstrumentFormatKind.Frame] = new HashSet<string>(StringComparer.Ordinal) { "mt-sics", "sbi", "pattern" },
            [InstrumentFormatKind.ExportCsv] = new HashSet<string>(StringComparer.Ordinal) { "csv-map" },
            [InstrumentFormatKind.ExportXml] = new HashSet<string>(StringComparer.Ordinal) { "xml-map" }
        };

    private readonly IMicroLimsDbContext _db;
    private readonly IAuditEventService _audit;
    private readonly ILabClock _clock;
    private readonly INotificationPublisher? _notifications;
    private readonly NotificationRecipients? _recipients;
    private readonly IInstrumentFormatSampleTester? _sampleTester;
    private readonly IExportFileParserRegistry? _exportParsers;

    public InstrumentFormatService(
        IMicroLimsDbContext db,
        IAuditEventService audit,
        ILabClock? clock = null,
        INotificationPublisher? notifications = null,
        NotificationRecipients? recipients = null,
        IInstrumentFormatSampleTester? sampleTester = null,
        IExportFileParserRegistry? exportParsers = null)
    {
        _db = db;
        _audit = audit;
        _clock = clock ?? LabClock.Default;
        _notifications = notifications;
        _recipients = recipients;
        _sampleTester = sampleTester;
        _exportParsers = exportParsers;
    }

    public async Task<IReadOnlyList<InstrumentFormatSummaryDto>> ListAsync(CancellationToken ct = default)
    {
        var rows = await _db.InstrumentFormats
            .AsNoTracking()
            .OrderBy(f => f.Name)
            .Select(f => new
            {
                f.Id,
                f.Version,
                f.Name,
                f.Kind,
                f.IsActive,
                f.CreatedAtUtc,
                Latest = f.Versions
                    .OrderByDescending(v => v.VersionNo)
                    .Select(v => new { v.VersionNo, v.ParserKey })
                    .FirstOrDefault()
            })
            .ToListAsync(ct);

        return rows.Select(r => new InstrumentFormatSummaryDto(
            r.Id,
            r.Version,
            r.Name,
            r.Kind,
            r.IsActive,
            r.Latest?.VersionNo ?? 0,
            r.Latest?.ParserKey ?? string.Empty,
            r.CreatedAtUtc)).ToList();
    }

    public async Task<InstrumentFormatDetailDto> GetAsync(int id, CancellationToken ct = default)
    {
        var dto = await _db.InstrumentFormats
            .AsNoTracking()
            .Where(f => f.Id == id)
            .Select(f => new
            {
                f.Id,
                f.Version,
                f.Name,
                f.Kind,
                f.IsActive,
                f.CreatedAtUtc,
                f.CreatedByUserId,
                Versions = f.Versions
                    .OrderByDescending(v => v.VersionNo)
                    .Select(v => new InstrumentFormatVersionDto(
                        v.Id, v.VersionNo, v.ParserKey, v.ConfigJson, v.CreatedByUserId, v.CreatedAtUtc))
                    .ToList()
            })
            .FirstOrDefaultAsync(ct);

        if (dto is null)
        {
            throw new NotFoundException(
                MessageCodes.InstrumentFormatNotFound,
                $"Instrument format {id} was not found.",
                new Dictionary<string, string> { ["formatId"] = id.ToString(CultureInfo.InvariantCulture) });
        }

        return new InstrumentFormatDetailDto(
            dto.Id,
            dto.Version,
            dto.Name,
            dto.Kind,
            dto.IsActive,
            dto.CreatedAtUtc,
            dto.CreatedByUserId,
            dto.Versions[0],
            dto.Versions);
    }

    public async Task<InstrumentFormatDetailDto> SaveAsync(
        SaveInstrumentFormatRequest request,
        int adminUserId,
        CancellationToken ct = default)
    {
        var trimmedName = (request.Name ?? string.Empty).Trim();
        if (trimmedName.Length == 0)
            throw new BusinessRuleException(MessageCodes.InstrumentFormatNameRequired, "Format name is required.");
        if (trimmedName.Length > MaxNameLength)
            throw new BusinessRuleException(
                MessageCodes.InstrumentFormatNameTooLong,
                $"Format name cannot exceed {MaxNameLength} characters.",
                new Dictionary<string, string> { ["maxLength"] = MaxNameLength.ToString(CultureInfo.InvariantCulture) });

        var parserKey = ValidateConfiguration(request.Kind, request.ParserKey, request.ConfigJson, out var normalizedJson);

        var nameExists = await _db.InstrumentFormats.AsNoTracking()
            .AnyAsync(f => f.Name.ToLower() == trimmedName.ToLower() && (!request.Id.HasValue || f.Id != request.Id.Value), ct);
        if (nameExists)
            throw new BusinessRuleException(
                MessageCodes.InstrumentFormatDuplicateName,
                $"An instrument format named '{trimmedName}' already exists.",
                new Dictionary<string, string> { ["name"] = trimmedName });

        var isUpdate = request.Id.HasValue;
        var saved = await UnitOfWork.RunAsync(_db, async () =>
        {
            var now = _clock.UtcNow.UtcDateTime;
            _db.CurrentUserId = adminUserId;

            if (!isUpdate)
            {
                var format = new InstrumentFormat
                {
                    Name = trimmedName,
                    Kind = request.Kind,
                    IsActive = request.IsActive,
                    CreatedAtUtc = now,
                    CreatedByUserId = adminUserId
                };
                format.Versions.Add(new InstrumentFormatVersion
                {
                    VersionNo = 1,
                    ParserKey = parserKey,
                    ConfigJson = normalizedJson,
                    CreatedByUserId = adminUserId,
                    CreatedAtUtc = now
                });

                _db.InstrumentFormats.Add(format);
                await _db.SaveChangesAsync(ct);

                await _audit.RecordUserEventAsync(
                    "INSTRUMENT_FORMAT_CREATED",
                    AuditActionCategory.Configuration,
                    nameof(InstrumentFormat),
                    entityId: format.Id.ToString(CultureInfo.InvariantCulture),
                    sourceContext: $"{format.Name} (v1, {parserKey})",
                    cancellationToken: ct);

                return format.Id;
            }
            else
            {
                var formatId = request.Id!.Value;
                var format = await _db.InstrumentFormats
                    .FirstOrDefaultAsync(f => f.Id == formatId, ct)
                    ?? throw new NotFoundException(
                        MessageCodes.InstrumentFormatNotFound,
                        $"Instrument format {formatId} was not found.",
                        new Dictionary<string, string> { ["formatId"] = formatId.ToString(CultureInfo.InvariantCulture) });

                RecordVersion.EnsureCurrent(_db, format);

                format.Name = trimmedName;
                format.Kind = request.Kind;
                format.IsActive = request.IsActive;

                var maxVersion = await _db.InstrumentFormatVersions
                    .Where(v => v.FormatId == formatId)
                    .Select(v => (int?)v.VersionNo)
                    .MaxAsync(ct) ?? 0;

                var nextVersion = new InstrumentFormatVersion
                {
                    FormatId = formatId,
                    VersionNo = maxVersion + 1,
                    ParserKey = parserKey,
                    ConfigJson = normalizedJson,
                    CreatedByUserId = adminUserId,
                    CreatedAtUtc = now
                };
                _db.InstrumentFormatVersions.Add(nextVersion);
                await _db.SaveChangesAsync(ct);

                await _audit.RecordUserEventAsync(
                    "INSTRUMENT_FORMAT_UPDATED",
                    AuditActionCategory.Configuration,
                    nameof(InstrumentFormat),
                    entityId: format.Id.ToString(CultureInfo.InvariantCulture),
                    sourceContext: $"{format.Name} (v{nextVersion.VersionNo}, {parserKey})",
                    cancellationToken: ct);

                return format.Id;
            }
        }, ct);

        var detail = await GetAsync(saved, ct);

        if (isUpdate && _notifications is not null)
        {
            await NotifyAffectedSectionHeadsAsync(detail, ct);
        }

        return detail;
    }

    public Task<IReadOnlyList<FormatSampleTestResult>> TestAsync(
        FormatTestDraft draft,
        IReadOnlyList<byte[]> samples,
        CancellationToken ct = default)
    {
        ct.ThrowIfCancellationRequested();

        if (samples is null || samples.Count == 0)
            throw new BusinessRuleException(
                MessageCodes.InstrumentFormatSampleRequired,
                "Provide at least one sample message to test the format.");

        var parserKey = ValidateConfiguration(draft.Kind, draft.ParserKey, draft.ConfigJson, out var normalizedJson);
        using var configDoc = JsonDocument.Parse(normalizedJson);
        var configRoot = configDoc.RootElement;

        var results = new List<FormatSampleTestResult>(samples.Count);
        for (var i = 0; i < samples.Count; i++)
        {
            ct.ThrowIfCancellationRequested();
            var sample = samples[i] ?? Array.Empty<byte>();
            if (_exportParsers?.Get(parserKey) is { } exportParser)
            {
                results.Add(EvaluateExportParser(i, exportParser, configRoot, sample));
                continue;
            }

            var custom = _sampleTester?.TryEvaluate(i, parserKey, configRoot, sample);
            results.Add(custom ?? EvaluateBuiltIn(i, parserKey, configRoot, sample));
        }

        return Task.FromResult<IReadOnlyList<FormatSampleTestResult>>(results);
    }

    private static FormatSampleTestResult EvaluateExportParser(
        int index,
        IExportFileParser parser,
        JsonElement config,
        byte[] sample)
    {
        var parsed = parser.Parse(sample, config);
        if (!parsed.Succeeded)
        {
            var err = parsed.Errors.Count > 0 ? string.Join("; ", parsed.Errors) : "Could not parse export sample.";
            return Fail(index, "Unreadable", err);
        }

        var first = parsed.Rows.FirstOrDefault();
        return new FormatSampleTestResult(
            index,
            true,
            "Ok",
            first?.ResultText ?? $"{parsed.Rows.Count} row(s)",
            first?.Result,
            first?.Unit,
            null,
            null);
    }

    private async Task NotifyAffectedSectionHeadsAsync(InstrumentFormatDetailDto format, CancellationToken ct)
    {
        var sectionIds = await _db.Equipment
            .AsNoTracking()
            .Where(e => e.InstrumentFormatId == format.Id)
            .Select(e => e.SectionId)
            .Distinct()
            .ToListAsync(ct);

        if (sectionIds.Count == 0)
            return;

        var publishedAny = false;
        foreach (var sectionId in sectionIds)
        {
            var headIds = _recipients is not null
                ? await _recipients.RoleInSectionAsync(RoleType.SectionHead, sectionId, ct)
                : await ResolveSectionHeadIdsAsync(sectionId, ct);

            if (headIds.Count == 0)
                continue;

            await _notifications!.PublishAsync(new NotificationRequest(
                Type: "InstrumentFormatUpdated",
                UserIds: headIds,
                Message: $"Instrument format '{format.Name}' was updated to version {format.LatestVersion.VersionNo}.",
                TargetType: "instrument-format",
                TargetId: format.Id,
                SectionId: sectionId,
                DedupeKey: null), ct);
            publishedAny = true;
        }

        if (publishedAny)
            await _db.SaveChangesAsync(ct);
    }

    private async Task<IReadOnlyCollection<int>> ResolveSectionHeadIdsAsync(int sectionId, CancellationToken ct)
    {
        var section = await _db.DocumentSections.AsNoTracking()
            .Where(s => s.Id == sectionId && s.IsActive)
            .Select(s => new { s.Id, s.DepartmentId, DepartmentActive = s.Department.IsActive })
            .FirstOrDefaultAsync(ct);

        if (section is null)
            return Array.Empty<int>();

        return await _db.Users.AsNoTracking()
            .Where(u => u.IsActive
                && u.Role != null
                && u.Role.IsActive
                && u.Role.Type == RoleType.SectionHead
                && _db.UserOrgMemberships.Any(m =>
                    m.UserId == u.Id
                    && (m.SectionId == section.Id
                        || (m.SectionId == null && m.DepartmentId == section.DepartmentId && section.DepartmentActive))))
            .Select(u => u.Id)
            .Distinct()
            .ToListAsync(ct);
    }

    private static string ValidateConfiguration(
        InstrumentFormatKind kind,
        string? rawParserKey,
        string? rawConfigJson,
        out string normalizedJson)
    {
        if (!Enum.IsDefined(kind))
            throw new BusinessRuleException(MessageCodes.InstrumentFormatKindInvalid, "Select a valid instrument format kind.");

        var parserKey = (rawParserKey ?? string.Empty).Trim().ToLowerInvariant();
        if (!AllowedParserKeys.Contains(parserKey))
            throw new BusinessRuleException(
                MessageCodes.InstrumentFormatParserKeyInvalid,
                $"Parser key '{rawParserKey}' is not supported.",
                new Dictionary<string, string> { ["parserKey"] = rawParserKey ?? string.Empty });

        if (!ParsersByKind[kind].Contains(parserKey))
            throw new BusinessRuleException(
                MessageCodes.InstrumentFormatParserKindMismatch,
                $"Parser '{parserKey}' cannot be used with format kind {kind}.",
                new Dictionary<string, string>
                {
                    ["parserKey"] = parserKey,
                    ["kind"] = kind.ToString()
                });

        var configText = string.IsNullOrWhiteSpace(rawConfigJson) ? "{}" : rawConfigJson.Trim();
        JsonDocument doc;
        try
        {
            doc = JsonDocument.Parse(configText);
        }
        catch (JsonException)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentFormatConfigInvalidJson,
                "Format configuration must be valid JSON.");
        }

        using (doc)
        {
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
                throw new BusinessRuleException(
                    MessageCodes.InstrumentFormatConfigInvalidJson,
                    "Format configuration must be valid JSON.");

            if (parserKey == "pattern")
            {
                if (!doc.RootElement.TryGetProperty("regex", out var regexProp)
                    || regexProp.ValueKind != JsonValueKind.String
                    || string.IsNullOrWhiteSpace(regexProp.GetString()))
                {
                    throw new BusinessRuleException(
                        MessageCodes.InstrumentFormatRegexRequired,
                        "Pattern format configuration requires a non-empty 'regex' property.");
                }

                var pattern = regexProp.GetString()!;
                try
                {
                    _ = new Regex(pattern, RegexOptions.None, RegexTimeout);
                }
                catch (ArgumentException ex)
                {
                    throw new BusinessRuleException(
                        MessageCodes.InstrumentFormatRegexInvalid,
                        $"Invalid regular expression: {ex.Message}",
                        new Dictionary<string, string> { ["error"] = ex.Message });
                }
            }

            normalizedJson = doc.RootElement.GetRawText();
        }

        return parserKey;
    }

    private static FormatSampleTestResult EvaluateBuiltIn(
        int index, string parserKey, JsonElement config, ReadOnlySpan<byte> sample)
    {
        if (sample.Length == 0)
            return Fail(index, "Unreadable", "Sample payload is empty.");

        var text = Encoding.UTF8.GetString(sample).Trim('\r', '\n');
        return parserKey switch
        {
            "pattern" => EvaluatePattern(index, config, text),
            "mt-sics" => EvaluateMtSics(index, text),
            "sbi" => EvaluateSbi(index, text),
            "csv-map" => EvaluateCsv(index, config, text),
            "xml-map" => EvaluateXml(index, text),
            _ => Fail(index, "Unreadable", $"Unsupported parser '{parserKey}'.")
        };
    }

    private static FormatSampleTestResult EvaluatePattern(int index, JsonElement config, string text)
    {
        var pattern = config.GetProperty("regex").GetString()!;
        var decimalComma = config.TryGetProperty("decimalComma", out var dcProp) && dcProp.ValueKind == JsonValueKind.True;
        var stableGroup = config.TryGetProperty("stableGroup", out var sgProp) && sgProp.ValueKind == JsonValueKind.String ? sgProp.GetString() : null;
        var stableValue = config.TryGetProperty("stableValue", out var svProp) && svProp.ValueKind == JsonValueKind.String ? svProp.GetString() : null;

        Match match;
        try
        {
            var regex = new Regex(pattern, RegexOptions.None, RegexTimeout);
            match = regex.Match(text);
        }
        catch (RegexMatchTimeoutException)
        {
            return Fail(index, "Unreadable", "Regular expression evaluation timed out.");
        }

        if (!match.Success)
            return Fail(index, "Unreadable", "Sample did not match the configured pattern.");

        var valueText = match.Groups["value"].Success ? match.Groups["value"].Value.Trim() : null;
        decimal? parsedValue = null;
        if (!string.IsNullOrEmpty(valueText))
        {
            if (!TryParseNumber(valueText, decimalComma, out var num))
                return Fail(index, "Unreadable", $"Could not parse numeric value '{valueText}'.");
            parsedValue = num;
        }

        var unit = match.Groups["unit"].Success ? match.Groups["unit"].Value.Trim() : null;
        bool? stable = null;
        if (!string.IsNullOrWhiteSpace(stableGroup))
        {
            var captured = match.Groups[stableGroup].Success ? match.Groups[stableGroup].Value.Trim() : string.Empty;
            stable = stableValue is null
                ? !string.IsNullOrEmpty(captured)
                : string.Equals(captured, stableValue, StringComparison.OrdinalIgnoreCase);
        }

        var status = stable == false ? "Unstable" : "Ok";
        return new FormatSampleTestResult(index, status == "Ok", status, valueText, parsedValue, string.IsNullOrEmpty(unit) ? null : unit, stable, null);
    }

    private static FormatSampleTestResult EvaluateMtSics(int index, string text)
    {
        var tokens = text.Trim().Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
        if (tokens.Length == 0)
            return Fail(index, "Unreadable", "Empty MT-SICS frame.");

        if (tokens[0] is "ES" or "ET" or "EL")
            return Fail(index, "DeviceError", $"Instrument reported error '{tokens[0]}'.");

        if (tokens.Length >= 2 && tokens[0] == "S")
        {
            switch (tokens[1])
            {
                case "I":
                    return Fail(index, "Unstable", "Instrument is busy (S I).");
                case "+":
                    return Fail(index, "Overload", "Instrument is in overload range (S +).");
                case "-":
                    return Fail(index, "Underload", "Instrument is in underload range (S -).");
                case "S" or "D" when tokens.Length >= 3:
                    var stable = tokens[1] == "S";
                    var valueText = tokens[2];
                    if (!TryParseNumber(valueText, decimalComma: false, out var val))
                        return Fail(index, "Unreadable", $"Could not parse MT-SICS value '{valueText}'.");
                    var unit = tokens.Length >= 4 ? tokens[3] : null;
                    return new FormatSampleTestResult(index, stable, stable ? "Ok" : "Unstable", valueText, val, unit, stable, stable ? null : "Reading is unstable (S D).");
            }
        }

        return Fail(index, "Unreadable", "Unrecognized MT-SICS frame.");
    }

    private static FormatSampleTestResult EvaluateSbi(int index, string text)
    {
        var trimmed = text.Trim();
        var match = Regex.Match(trimmed, @"^(?:[A-Za-z0-9_-]+\s+)?(?<value>[+-]?\s*\d+(?:\.\d+)?)(?:\s+(?<unit>[A-Za-zµ%]+))?$", RegexOptions.None, RegexTimeout);
        if (!match.Success)
            return Fail(index, "Unreadable", "Unrecognized SBI frame.");

        var rawVal = Regex.Replace(match.Groups["value"].Value, @"\s+", string.Empty);
        if (!TryParseNumber(rawVal, decimalComma: false, out var val))
            return Fail(index, "Unreadable", $"Could not parse SBI value '{rawVal}'.");

        var unit = match.Groups["unit"].Success ? match.Groups["unit"].Value : null;
        var stable = !string.IsNullOrEmpty(unit);
        return new FormatSampleTestResult(index, stable, stable ? "Ok" : "Unstable", rawVal, val, unit, stable, stable ? null : "SBI reading has no unit (unstable).");
    }

    private static FormatSampleTestResult EvaluateCsv(int index, JsonElement config, string text)
    {
        var lines = text.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        if (lines.Length == 0)
            return Fail(index, "Unreadable", "CSV sample is empty.");

        var delimiter = config.TryGetProperty("delimiter", out var delProp) && delProp.ValueKind == JsonValueKind.String && !string.IsNullOrEmpty(delProp.GetString())
            ? delProp.GetString()!
            : ",";

        var cols = lines[0].Split(delimiter);
        if (cols.Length < 2)
            return Fail(index, "Unreadable", $"Expected delimiter '{delimiter}' in CSV sample.");

        return new FormatSampleTestResult(index, true, "Ok", lines[0], null, null, null, null);
    }

    private static FormatSampleTestResult EvaluateXml(int index, string text)
    {
        try
        {
            using var sr = new StringReader(text);
            using var xr = XmlReader.Create(sr, new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null });
            var doc = XDocument.Load(xr);
            return new FormatSampleTestResult(index, true, "Ok", doc.Root?.Name.LocalName, null, null, null, null);
        }
        catch (XmlException ex)
        {
            return Fail(index, "Unreadable", $"Invalid XML: {ex.Message}");
        }
    }

    private static bool TryParseNumber(string text, bool decimalComma, out decimal value)
    {
        if (!decimalComma && text.Contains(','))
        {
            value = 0m;
            return false;
        }

        var normalized = decimalComma ? text.Replace(',', '.') : text;
        return decimal.TryParse(normalized, NumberStyles.Float, CultureInfo.InvariantCulture, out value);
    }

    private static FormatSampleTestResult Fail(int index, string status, string error) =>
        new(index, false, status, null, null, null, null, error);
}
