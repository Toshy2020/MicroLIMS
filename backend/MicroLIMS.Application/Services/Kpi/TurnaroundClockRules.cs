using System.Linq.Expressions;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.Kpi;

/// <summary>
/// Shared per-sample / per-section turnaround clock, duration, half-to-even rounding,
/// and SLA target rules used by the turnaround KPIs and the <c>samples</c> report dataset.
/// </summary>
public static class TurnaroundClockRules
{
    public const int ReviewApprovalLimitHours = 24;
    public const decimal SecondsPerDay = 86400m;
    public static readonly TimeSpan StageLimit = TimeSpan.FromHours(ReviewApprovalLimitHours);

    /// <summary>
    /// Calendar days between <paramref name="from"/> and <paramref name="to"/>, rounded to 2 decimal places
    /// using <see cref="MidpointRounding.ToEven"/> (matching <see cref="KpiScope.Days"/>).
    /// </summary>
    public static decimal Days(DateTime from, DateTime to) =>
        RoundHalfToEven2((decimal)(to - from).TotalDays);

    public static decimal? DaysOrNull(DateTime? from, DateTime? to) =>
        from.HasValue && to.HasValue ? Days(from.Value, to.Value) : null;

    public static decimal SampleTatDays(DateTime receivedAt, DateTime approvedAt) =>
        Days(receivedAt, approvedAt);

    public static decimal TestingDays(DateTime preparedAt, DateTime submittedForReviewAt) =>
        Days(preparedAt, submittedForReviewAt);

    public static decimal IncubationDays(DateTime startedAt, DateTime completedAt) =>
        Days(startedAt, completedAt);

    public static decimal ReviewDays(DateTime submittedForReviewAt, DateTime reviewedAt) =>
        Days(submittedForReviewAt, reviewedAt);

    public static decimal ApprovalDays(DateTime reviewedAt, DateTime approvedAt) =>
        Days(reviewedAt, approvedAt);

    public static decimal RoundHalfToEven2(decimal value) =>
        Math.Round(value, 2, MidpointRounding.ToEven);

    public static bool IsSectionOnTime(
        DateTime preparedAt,
        DateTime submittedForReviewAt,
        DateTime? reviewedAt,
        DateTime? approvedAt,
        decimal targetAnalystDays) =>
        submittedForReviewAt <= preparedAt.AddDays((double)targetAnalystDays)
        && (reviewedAt is null || reviewedAt.Value - submittedForReviewAt <= StageLimit)
        && (reviewedAt is null || approvedAt is null || approvedAt.Value - reviewedAt.Value <= StageLimit);

    /// <summary>
    /// SQL-translatable half-to-even rounding to 2 decimal places on PostgreSQL <c>numeric</c>
    /// (PostgreSQL <c>ROUND</c> rounds half-away-from-zero, so ties are broken explicitly via floor/mod).
    /// </summary>
    public static readonly Expression<Func<decimal, decimal>> RoundHalfToEven2Expression = raw =>
        (raw < 0m ? -1m : 1m) *
        (
            ((raw < 0m ? -raw : raw) * 100m - Math.Floor((raw < 0m ? -raw : raw) * 100m)) > 0.5m
                ? Math.Floor((raw < 0m ? -raw : raw) * 100m) + 1m
                : ((raw < 0m ? -raw : raw) * 100m - Math.Floor((raw < 0m ? -raw : raw) * 100m)) < 0.5m
                    ? Math.Floor((raw < 0m ? -raw : raw) * 100m)
                    : Math.Floor((raw < 0m ? -raw : raw) * 100m) % 2m == 0m
                        ? Math.Floor((raw < 0m ? -raw : raw) * 100m)
                        : Math.Floor((raw < 0m ? -raw : raw) * 100m) + 1m
        ) * 0.01m;

    /// <summary>
    /// SQL-translatable calendar days between two UTC timestamps, rounded half-to-even to 2 decimals.
    /// </summary>
    public static readonly Expression<Func<DateTime, DateTime, decimal>> DaysExpression = (from, to) =>
        RoundHalfToEven2((decimal)(to - from).TotalSeconds / SecondsPerDay);

    /// <summary>
    /// SQL-translatable section-level on-time evaluation matching <see cref="IsSectionOnTime"/>.
    /// </summary>
    public static readonly Expression<Func<DateTime, DateTime, DateTime?, DateTime?, decimal, bool>> IsSectionOnTimeExpression =
        (preparedAt, submittedForReviewAt, reviewedAt, approvedAt, targetAnalystDays) =>
            submittedForReviewAt <= preparedAt.AddDays((double)targetAnalystDays)
            && (reviewedAt == null || reviewedAt.Value <= submittedForReviewAt.AddHours(ReviewApprovalLimitHours))
            && (reviewedAt == null || approvedAt == null || approvedAt.Value <= reviewedAt.Value.AddHours(ReviewApprovalLimitHours));

    /// <summary>
    /// Resolves the longest <c>TargetAnalystDays</c> among non-superseded assigned test orders in one
    /// <c>(sampleId, sectionId)</c> at <paramref name="approvedAt"/>, falling back to
    /// <see cref="KpiConstants.DefaultTargetDays"/> (7 days) when no target is configured or no assigned orders exist.
    /// Mirrors <see cref="AnalystStageTarget.DaysFor"/> + <see cref="WorkflowProfileResolver.Resolve"/>.
    /// </summary>
    public static decimal TargetAnalystDaysForSection(
        IMicroLimsDbContext db, int sampleId, int sectionId, DateTime approvedAt) =>
        TargetAnalystDaysForSectionCore(db, sampleId, sectionId, approvedAt);

    private static decimal TargetAnalystDaysForSectionCore(
        IMicroLimsDbContext db, int sampleId, int sectionId, DateTime approvedAt)
    {
        var day = DateOnly.FromDateTime(approvedAt.Kind == DateTimeKind.Local ? approvedAt.ToUniversalTime() : approvedAt);
        return db.TestOrders
            .Where(t => t.SampleId == sampleId && t.SectionId == sectionId && !t.IsSuperseded && t.AssignedAnalystId != null)
            .Select(t => (decimal?)(
                !db.TestDefinitions.Any(td => td.Code == t.TestCode)
                    ? KpiConstants.DefaultTargetDays
                    : (db.WorkflowProfileVersions
                        .Where(v => v.Status == WorkflowProfileStatus.Effective
                            && v.TestCode == t.TestCode
                            && v.EffectiveFrom <= day
                            && v.TargetAnalystDays != null)
                        .OrderByDescending(v => v.EffectiveFrom)
                        .ThenByDescending(v => v.Id)
                        .Select(v => v.TargetAnalystDays)
                        .FirstOrDefault()
                    ?? db.WorkflowProfileVersions
                        .Where(v => v.Status == WorkflowProfileStatus.Effective
                            && v.TestCode == null
                            && v.WorkflowType == db.TestDefinitions
                                .Where(td => td.Code == t.TestCode)
                                .Select(td => td.WorkflowType)
                                .FirstOrDefault()
                            && v.EffectiveFrom <= day
                            && v.TargetAnalystDays != null)
                        .OrderByDescending(v => v.EffectiveFrom)
                        .ThenByDescending(v => v.Id)
                        .Select(v => v.TargetAnalystDays)
                        .FirstOrDefault())
                    ?? KpiConstants.DefaultTargetDays))
            .Max() ?? KpiConstants.DefaultTargetDays;
    }

    public static Expression<Func<T, TResult>> InlineSqlExpressions<T, TResult>(Expression<Func<T, TResult>> expression) =>
        (Expression<Func<T, TResult>>)new SqlInliner().Visit(expression);

    public static Expression<TDelegate> InlineSqlExpression<TDelegate>(Expression<TDelegate> expression)
        where TDelegate : Delegate =>
        (Expression<TDelegate>)new SqlInliner().Visit(expression);

    private sealed class SqlInliner : ExpressionVisitor
    {
        protected override Expression VisitMethodCall(MethodCallExpression node)
        {
            if (node.Method.DeclaringType == typeof(TurnaroundClockRules))
            {
                if (node.Method.Name == nameof(Days))
                    return Visit(ReplaceParameters(DaysExpression, node.Arguments));
                if (node.Method.Name == nameof(SampleTatDays)
                    || node.Method.Name == nameof(TestingDays)
                    || node.Method.Name == nameof(IncubationDays)
                    || node.Method.Name == nameof(ReviewDays)
                    || node.Method.Name == nameof(ApprovalDays))
                    return Visit(ReplaceParameters(DaysExpression, node.Arguments));
                if (node.Method.Name == nameof(RoundHalfToEven2))
                    return Visit(ReplaceParameters(RoundHalfToEven2Expression, node.Arguments));
                if (node.Method.Name == nameof(IsSectionOnTime))
                    return Visit(ReplaceParameters(IsSectionOnTimeExpression, node.Arguments));
                if (node.Method.Name == nameof(TargetAnalystDaysForSection))
                {
                    var db = node.Arguments[0];
                    var sampleId = Visit(node.Arguments[1]);
                    var sectionId = Visit(node.Arguments[2]);
                    var approvedAt = Visit(node.Arguments[3]);
                    var dbExpr = Expression.Lambda<Func<IMicroLimsDbContext>>(db).Compile().Invoke();
                    // Npgsql translates DateOnly.FromDateTime(timestamptz) to CAST(col AT TIME ZONE 'UTC' AS date),
                    // matching WorkflowProfileResolver's UTC calendar date regardless of session TimeZone.
                    Expression<Func<int, int, DateTime, decimal>> targetExpr = (sid, secId, appAt) =>
                        dbExpr.TestOrders
                            .Where(t => t.SampleId == sid && t.SectionId == secId && !t.IsSuperseded && t.AssignedAnalystId != null)
                            .Select(t => (decimal?)(
                                !dbExpr.TestDefinitions.Any(td => td.Code == t.TestCode)
                                    ? KpiConstants.DefaultTargetDays
                                    : (dbExpr.WorkflowProfileVersions
                                        .Where(v => v.Status == WorkflowProfileStatus.Effective
                                            && v.TestCode == t.TestCode
                                            && v.EffectiveFrom <= DateOnly.FromDateTime(appAt)
                                            && v.TargetAnalystDays != null)
                                        .OrderByDescending(v => v.EffectiveFrom)
                                        .ThenByDescending(v => v.Id)
                                        .Select(v => v.TargetAnalystDays)
                                        .FirstOrDefault()
                                    ?? dbExpr.WorkflowProfileVersions
                                        .Where(v => v.Status == WorkflowProfileStatus.Effective
                                            && v.TestCode == null
                                            && v.WorkflowType == dbExpr.TestDefinitions
                                                .Where(td => td.Code == t.TestCode)
                                                .Select(td => td.WorkflowType)
                                                .FirstOrDefault()
                                            && v.EffectiveFrom <= DateOnly.FromDateTime(appAt)
                                            && v.TargetAnalystDays != null)
                                        .OrderByDescending(v => v.EffectiveFrom)
                                        .ThenByDescending(v => v.Id)
                                        .Select(v => v.TargetAnalystDays)
                                        .FirstOrDefault())
                                    ?? KpiConstants.DefaultTargetDays))
                            .Max() ?? KpiConstants.DefaultTargetDays;
                    return Visit(ReplaceParameters(targetExpr, [sampleId, sectionId, approvedAt]));
                }
            }
            return base.VisitMethodCall(node);
        }

        private static Expression ReplaceParameters(LambdaExpression lambda, IReadOnlyList<Expression> replacements)
        {
            var map = new Dictionary<ParameterExpression, Expression>(lambda.Parameters.Count);
            for (var i = 0; i < lambda.Parameters.Count; i++)
                map[lambda.Parameters[i]] = replacements[i];
            return new ParameterReplacer(map).Visit(lambda.Body);
        }

        private sealed class ParameterReplacer(IReadOnlyDictionary<ParameterExpression, Expression> map) : ExpressionVisitor
        {
            protected override Expression VisitParameter(ParameterExpression node) =>
                map.TryGetValue(node, out var replacement) ? replacement : base.VisitParameter(node);
        }
    }
}
