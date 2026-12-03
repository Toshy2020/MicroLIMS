using System.Globalization;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Helpers;

/// <summary>
/// Exact base-10 mass unit conversion (g, mg, µg/ug) with zero rounding; refuses any other unit mismatch.
/// </summary>
public static class InstrumentUnitConverter
{
    public static bool TryGetMassExponent(string? unit, out int exponent)
    {
        exponent = 0;
        if (string.IsNullOrWhiteSpace(unit))
            return false;

        var trimmed = unit.Trim();
        if (string.Equals(trimmed, "g", StringComparison.OrdinalIgnoreCase))
        {
            exponent = 0;
            return true;
        }

        if (string.Equals(trimmed, "mg", StringComparison.OrdinalIgnoreCase))
        {
            exponent = -3;
            return true;
        }

        if (string.Equals(trimmed, "ug", StringComparison.OrdinalIgnoreCase)
            || string.Equals(trimmed, "\u00B5g", StringComparison.OrdinalIgnoreCase)  // micro sign µg
            || string.Equals(trimmed, "\u03BCg", StringComparison.OrdinalIgnoreCase)) // Greek mu μg
        {
            exponent = -6;
            return true;
        }

        return false;
    }

    public static bool IsSupportedMassUnit(string? unit) => TryGetMassExponent(unit, out _);

    public static decimal ConvertExact(decimal value, string? sourceUnit, string targetUnit)
    {
        var normalizedTarget = (targetUnit ?? string.Empty).Trim();
        var normalizedSource = (sourceUnit ?? string.Empty).Trim();

        if (string.IsNullOrEmpty(normalizedSource))
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentUnitNotConvertible,
                $"Cannot convert unit '(missing)' to '{normalizedTarget}'.",
                new Dictionary<string, string>
                {
                    ["sourceUnit"] = "(missing)",
                    ["targetUnit"] = normalizedTarget
                });
        }

        if (TryGetMassExponent(normalizedSource, out var sourceExp)
            && TryGetMassExponent(normalizedTarget, out var targetExp))
        {
            var delta = sourceExp - targetExp;
            try
            {
                return delta switch
                {
                    0 => value,
                    3 => value * 1_000m,
                    6 => value * 1_000_000m,
                    -3 => value / 1_000m,
                    -6 => value / 1_000_000m,
                    _ => throw new BusinessRuleException(
                        MessageCodes.InstrumentUnitNotConvertible,
                        $"Cannot convert unit '{normalizedSource}' to '{normalizedTarget}'.",
                        new Dictionary<string, string>
                        {
                            ["sourceUnit"] = normalizedSource,
                            ["targetUnit"] = normalizedTarget
                        })
                };
            }
            catch (OverflowException)
            {
                throw new BusinessRuleException(
                    MessageCodes.InstrumentUnitNotConvertible,
                    $"Cannot convert unit '{normalizedSource}' to '{normalizedTarget}'.",
                    new Dictionary<string, string>
                    {
                        ["sourceUnit"] = normalizedSource,
                        ["targetUnit"] = normalizedTarget
                    });
            }
        }

        if (string.Equals(normalizedSource, normalizedTarget, StringComparison.OrdinalIgnoreCase))
            return value;

        throw new BusinessRuleException(
            MessageCodes.InstrumentUnitNotConvertible,
            $"Cannot convert unit '{normalizedSource}' to '{normalizedTarget}'.",
            new Dictionary<string, string>
            {
                ["sourceUnit"] = normalizedSource,
                ["targetUnit"] = normalizedTarget
            });
    }

    public static string FormatQuantity(decimal value, string unit)
    {
        var formatted = value.ToString("0.############################", CultureInfo.InvariantCulture);
        return string.IsNullOrWhiteSpace(unit) ? formatted : $"{formatted} {unit.Trim()}";
    }
}
