using System.Globalization;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.MasterData;

// Id is null for a new element; an existing one is kept by Id so item specifications stay linked.
public record IcpTestElementInput(int? Id, string Symbol, decimal? TargetPpm, decimal? CleaningLimitPpm = null);

// What an ICP test defines in the Test Master: reporting mode, the sample basis for the assay formula and
// the elements (with target ppm in assay mode). Validates the effective values and applies them to the entity.
public static class IcpTestDefinitionRules
{
    public static async Task ApplyAsync(
        IMicroLimsDbContext db, TestDefinition entity, bool isIcpTest, IcpTestMode? mode, IcpSampleForm? form,
        decimal? theoreticalAmount, decimal? specificGravity, List<IcpTestElementInput>? elements, bool dryRun = false)
    {
        if (!isIcpTest)
        {
            if (mode.HasValue || form.HasValue || theoreticalAmount.HasValue || specificGravity.HasValue || elements is { Count: > 0 })
                throw new BusinessRuleException(
                    MessageCodes.IcpSettingsOnlyForIcpTests,
                    "ICP settings are only allowed for ICP method assay tests.");
            entity.IcpMode = null; entity.IcpSampleForm = null; entity.IcpTheoreticalAmount = null; entity.IcpSpecificGravity = null;
            return;
        }

        var effectiveMode = mode ?? entity.IcpMode
            ?? throw new BusinessRuleException(
                MessageCodes.IcpTestTypeRequired,
                "The ICP test type (assay or impurity) is required.");

        if (entity.Id != 0 && entity.IcpMode.HasValue && effectiveMode != entity.IcpMode
            && await db.Specifications.AllScopes().AnyAsync(s => s.TestCode == entity.Code && s.IcpTestElementId != null))
            throw new BusinessRuleException(
                MessageCodes.IcpSpecificationsBlockModeChange,
                "This test has specifications; remove them before changing between assay and impurity.");

        IcpSampleForm? effectiveForm = null;
        decimal? effectiveAmount = null, effectiveGravity = null;
        if (effectiveMode == IcpTestMode.Assay)
        {
            effectiveForm = form ?? entity.IcpSampleForm
                ?? throw new BusinessRuleException(
                    MessageCodes.IcpSampleFormRequired,
                    "Choose whether the sample is a solid or a liquid.");
            effectiveAmount = theoreticalAmount ?? entity.IcpTheoreticalAmount;
            if (effectiveAmount is not > 0m)
            {
                if (effectiveForm == IcpSampleForm.Solid)
                    throw new BusinessRuleException(
                        MessageCodes.IcpTheoreticalWeightPositive,
                        "The theoretical weight (g) must be greater than zero.");
                throw new BusinessRuleException(
                    MessageCodes.IcpTheoreticalVolumePositive,
                    "The theoretical volume (mL) must be greater than zero.");
            }
            if (effectiveForm == IcpSampleForm.Liquid)
            {
                effectiveGravity = specificGravity ?? entity.IcpSpecificGravity;
                if (effectiveGravity is not > 0m)
                    throw new BusinessRuleException(
                        MessageCodes.IcpSpecificGravityPositive,
                        "The specific gravity must be greater than zero for a liquid sample.");
            }
        }

        entity.IcpMode = effectiveMode;
        entity.IcpSampleForm = effectiveForm;
        entity.IcpTheoreticalAmount = effectiveAmount;
        entity.IcpSpecificGravity = effectiveGravity;

        var inputs = elements ?? entity.IcpElements.OrderBy(e => e.DisplayOrder)
            .Select(e => new IcpTestElementInput(e.Id, e.Symbol, e.TargetPpm, e.CleaningLimitPpm)).ToList();
        if (inputs.Count == 0)
            throw new BusinessRuleException(
                MessageCodes.IcpAtLeastOneElementRequired,
                "At least one element is required.");

        var symbols = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var seenIds = new HashSet<int>();
        var normalized = new List<(IcpTestElementInput Input, string Symbol)>();
        foreach (var input in inputs)
        {
            var symbol = NormalizeSymbol(input.Symbol);
            if (!symbols.Add(symbol))
                throw new BusinessRuleException(
                    MessageCodes.IcpCalibrationDuplicateElement,
                    $"Element \"{symbol}\" is listed more than once.",
                    new Dictionary<string, string> { ["symbol"] = symbol });
            if (effectiveMode == IcpTestMode.Assay)
            {
                if (input.TargetPpm is not > 0m)
                    throw new BusinessRuleException(
                        MessageCodes.IcpElementTargetPpmPositive,
                        $"{symbol}: the target concentration (ppm) must be greater than zero.",
                        new Dictionary<string, string> { ["symbol"] = symbol });
            }
            else if (input.TargetPpm.HasValue)
                throw new BusinessRuleException(
                    MessageCodes.IcpImpurityTestNoTarget,
                    $"{symbol}: impurity tests are judged against the item specification; no target is used.",
                    new Dictionary<string, string> { ["symbol"] = symbol });

            if (input.CleaningLimitPpm is < 0m)
                throw new BusinessRuleException(
                    MessageCodes.IcpElementCleaningLimitNonNegative,
                    $"{symbol}: cleaning limit (ppm) cannot be negative.",
                    new Dictionary<string, string> { ["symbol"] = symbol });

            if (input.Id.HasValue)
            {
                if (entity.IcpElements.All(e => e.Id != input.Id.Value))
                    throw new BusinessRuleException(
                        MessageCodes.IcpElementNotInTest,
                        $"Element {input.Id.Value} does not belong to this test.",
                        new Dictionary<string, string> { ["elementId"] = input.Id.Value.ToString(CultureInfo.InvariantCulture) });
                if (!seenIds.Add(input.Id.Value))
                    throw new BusinessRuleException(
                        MessageCodes.IcpDuplicateElementId,
                        $"Element {input.Id.Value} is listed more than once.",
                        new Dictionary<string, string> { ["elementId"] = input.Id.Value.ToString(CultureInfo.InvariantCulture) });
            }
            normalized.Add((input, symbol));
        }

        foreach (var dropped in entity.IcpElements.Where(e => !seenIds.Contains(e.Id)).ToList())
        {
            if (await db.Specifications.AllScopes().AnyAsync(s => s.IcpTestElementId == dropped.Id))
                throw new BusinessRuleException(
                    MessageCodes.IcpElementUsedBySpecificationsCannotRemove,
                    $"Element \"{dropped.Symbol}\" is used by specifications; it can't be removed.",
                    new Dictionary<string, string> { ["symbol"] = dropped.Symbol });
            entity.IcpElements.Remove(dropped);
            if (!dryRun && entity.Id != 0) db.TestDefinitionIcpElements.Remove(dropped);
        }

        for (var i = 0; i < normalized.Count; i++)
        {
            var (input, symbol) = normalized[i];
            if (input.Id.HasValue)
            {
                var kept = entity.IcpElements.First(e => e.Id == input.Id.Value);
                if (!string.Equals(kept.Symbol, symbol, StringComparison.Ordinal)
                    && await db.Specifications.AllScopes().AnyAsync(s => s.IcpTestElementId == kept.Id))
                    throw new BusinessRuleException(
                        MessageCodes.IcpElementUsedBySpecificationsCannotRename,
                        $"Element \"{kept.Symbol}\" is used by specifications; its symbol can't be changed.",
                        new Dictionary<string, string> { ["symbol"] = kept.Symbol });
                kept.Symbol = symbol; kept.TargetPpm = input.TargetPpm; kept.CleaningLimitPpm = input.CleaningLimitPpm; kept.DisplayOrder = i;
            }
            else
                entity.IcpElements.Add(new TestDefinitionIcpElement { Symbol = symbol, TargetPpm = input.TargetPpm, CleaningLimitPpm = input.CleaningLimitPpm, DisplayOrder = i });
        }
    }

    // "zn" / " ZN " -> "Zn"
    public static string NormalizeSymbol(string? raw)
    {
        var s = (raw ?? string.Empty).Trim();
        if (s.Length is < 1 or > 3 || !s.All(char.IsLetter))
            throw new BusinessRuleException(
                MessageCodes.IcpElementSymbolInvalid,
                "Element symbol must be 1-3 letters.");
        return char.ToUpperInvariant(s[0]) + s[1..].ToLowerInvariant();
    }
}
