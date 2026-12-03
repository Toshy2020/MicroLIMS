using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Quality;

internal static class PlannedChangeControlTarget
{
    internal static bool IsExtendedType(QualityLinkTargetType type) => type is
        QualityLinkTargetType.WaterSamplingConfiguration or QualityLinkTargetType.RoomTestConfiguration or
        QualityLinkTargetType.MachinePartConfiguration or QualityLinkTargetType.HplcMethod;

    internal static string Code(int ownerId, params string[] parts) =>
        ownerId.ToString(CultureInfo.InvariantCulture) + ":" +
        string.Join(":", parts.Select(p => p.Trim().ToUpperInvariant()));

    internal static async Task<string> ValidateAsync(IMicroLimsDbContext db, IUserSectionScopeService scope,
        QualityLinkTargetType type, string input, int userId, CancellationToken ct)
    {
        var typedTest = type is QualityLinkTargetType.RoomTestConfiguration or QualityLinkTargetType.MachinePartConfiguration;
        var parts = input.Split(':', typedTest ? 3 : 2, StringSplitOptions.TrimEntries);
        if (parts.Length != (typedTest ? 3 : 2) || parts.Skip(1).Any(string.IsNullOrWhiteSpace) ||
            !int.TryParse(parts[0], NumberStyles.None, CultureInfo.InvariantCulture, out var ownerId) || ownerId <= 0)
            throw Invalid();

        var code = parts[^1].ToUpperInvariant();
        var testType = typedTest ? parts[1].ToUpperInvariant() : null;
        if (type == QualityLinkTargetType.RoomTestConfiguration &&
            !RoomTestTypes.All.Contains(parts[1], StringComparer.OrdinalIgnoreCase))
            throw Invalid();
        if (type == QualityLinkTargetType.HplcMethod &&
            (code.Length is < 2 or > 20 || code.Any(c => !char.IsAsciiLetterUpper(c) && !char.IsAsciiDigit(c) && c != '-')))
            throw Invalid();
        var sectionId = type == QualityLinkTargetType.HplcMethod ? ownerId :
            await db.TestDefinitions.AsNoTracking().Where(t => t.Code.ToUpper() == code)
                .Select(t => (int?)t.SectionId).FirstOrDefaultAsync(ct);
        if (sectionId is null)
            throw Invalid();

        var readable = await scope.GetReadableSectionIdsAsync(userId, ct);
        if (readable is not null && !readable.Contains(sectionId.Value))
            throw QualityRecordCore.Missing();

        var exists = type switch
        {
            QualityLinkTargetType.WaterSamplingConfiguration =>
                await db.WaterSamplingPoints.AsNoTracking().AnyAsync(p => p.Id == ownerId, ct) &&
                !await db.SamplingConfigurations.AsNoTracking().AnyAsync(c =>
                    c.WaterSamplingPointId == ownerId && c.TestCode.ToUpper() == code, ct),
            QualityLinkTargetType.RoomTestConfiguration =>
                await db.Rooms.AsNoTracking().AnyAsync(r => r.Id == ownerId, ct) &&
                !await db.RoomTestConfigurations.AsNoTracking().AnyAsync(c =>
                    c.RoomId == ownerId && c.IsActive && c.TestType.Trim().ToUpper() == testType && c.TestCode.Trim().ToUpper() == code, ct),
            QualityLinkTargetType.MachinePartConfiguration =>
                await db.MachineParts.AsNoTracking().AnyAsync(p => p.Id == ownerId, ct) &&
                !await db.MachinePartConfigurations.AsNoTracking().AnyAsync(c =>
                    c.MachinePartId == ownerId && c.TestType.ToUpper() == testType && c.TestCode.ToUpper() == code, ct),
            QualityLinkTargetType.HplcMethod =>
                await db.DocumentSections.AsNoTracking().AnyAsync(s => s.Id == ownerId, ct) &&
                !await db.HplcMethods.AsNoTracking().AnyAsync(m =>
                    m.SectionId == ownerId && m.Abbreviation.ToUpper() == code, ct),
            _ => false
        };

        if (!exists)
            throw Invalid();

        return Code(ownerId, parts[1..]);
    }

    private static BusinessRuleException Invalid() =>
        new(MessageCodes.ChangeControlInvalidPlannedCode, "Enter a valid planned record code for this affected record type.");
}
