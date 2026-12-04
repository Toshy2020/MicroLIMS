using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services;

public static class SpecificationEvaluator
{
    internal static (decimal Lower, decimal Upper) TargetBounds(decimal target, decimal tolerance, ToleranceMode? mode)
    {
        var absolute = mode == ToleranceMode.Percent ? target * tolerance / 100m : tolerance;
        return (target - absolute, target + absolute);
    }

    public static ResultStatus Evaluate(Specification spec, decimal value)
    {
        ArgumentNullException.ThrowIfNull(spec);

        switch (spec.LimitType)
        {
            case LimitType.Range:
            {
                if (!spec.LowerLimit.HasValue && !spec.UpperLimit.HasValue)
                    return ResultStatus.LimitsNotConfigured;

                if (spec.LowerLimit.HasValue)
                {
                    bool outOfLower = spec.LowerInclusive ? value < spec.LowerLimit.Value : value <= spec.LowerLimit.Value;
                    if (outOfLower)
                        return ResultStatus.OutOfSpecification;
                }

                if (spec.UpperLimit.HasValue)
                {
                    bool outOfUpper = spec.UpperInclusive ? value > spec.UpperLimit.Value : value >= spec.UpperLimit.Value;
                    if (outOfUpper)
                        return ResultStatus.OutOfSpecification;
                }

                return ResultStatus.WithinLimits;
            }

            case LimitType.NotMoreThan:
            {
                if (!spec.UpperLimit.HasValue)
                    return ResultStatus.LimitsNotConfigured;

                bool outOfUpper = spec.UpperInclusive ? value > spec.UpperLimit.Value : value >= spec.UpperLimit.Value;
                return outOfUpper ? ResultStatus.OutOfSpecification : ResultStatus.WithinLimits;
            }

            case LimitType.NotLessThan:
            {
                if (!spec.LowerLimit.HasValue)
                    return ResultStatus.LimitsNotConfigured;

                bool outOfLower = spec.LowerInclusive ? value < spec.LowerLimit.Value : value <= spec.LowerLimit.Value;
                return outOfLower ? ResultStatus.OutOfSpecification : ResultStatus.WithinLimits;
            }

            case LimitType.TargetWithTolerance:
            {
                if (!spec.Target.HasValue || !spec.Tolerance.HasValue)
                    return ResultStatus.LimitsNotConfigured;

                var (min, max) = TargetBounds(spec.Target.Value, spec.Tolerance.Value, spec.ToleranceMode);

                if (value < min || value > max)
                    return ResultStatus.OutOfSpecification;

                return ResultStatus.WithinLimits;
            }

            case LimitType.CountTiered:
                return SpecLimitParser.CompareAgainstLimits(value, spec.AlertLimit, spec.ActionLimit, spec.SpecLimit);

            case LimitType.Qualitative:
            case LimitType.PresenceAbsence:
            case LimitType.MultiStage:
            case LimitType.DissolutionQ:
            case LimitType.DisintegrationTime:
            case LimitType.WeightVariation:
                throw new BusinessRuleException(
                    MessageCodes.SpecificationLimitTypeNotNumeric,
                    $"Specification limit type '{spec.LimitType}' is not numeric and cannot be evaluated against a numeric value.",
                    new Dictionary<string, string> { ["limitType"] = spec.LimitType.ToString() });

            default:
                throw new BusinessRuleException(
                    MessageCodes.SpecificationLimitTypeUnsupported,
                    $"Unsupported specification limit type '{spec.LimitType}'.",
                    new Dictionary<string, string> { ["limitType"] = spec.LimitType.ToString() });
        }
    }
}
