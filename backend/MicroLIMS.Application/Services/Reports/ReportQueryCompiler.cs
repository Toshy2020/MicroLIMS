using System.Globalization;
using System.Linq.Expressions;
using System.Reflection;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Reports;

public sealed record CompiledReport(IQueryable<object?[]> Query, IReadOnlyList<FieldDef> Columns);

public sealed class ReportQueryCompiler(IReportDataset dataset)
{
    public CompiledReport Compile<TRow>(
        IQueryable<TRow> query, ReportSpec spec, ILabClock clock)
    {
        ReportSpecValidator.Validate(spec, dataset, clock.LabTimeZone);
        var row = Expression.Parameter(typeof(TRow), "row");
        Expression Field(string key) => Expression.Property(row,
            ReportSpecValidator.Property(dataset, ReportSpecValidator.Field(dataset, key)));

        foreach (var filter in spec.Filters)
            query = query.Where(Expression.Lambda<Func<TRow, bool>>(Filter(Field(filter.Field), filter, clock), row));

        var history = spec.IncludeHistory ? dataset.HistoryFieldKey : null;
        if (spec.GroupBy.Length == 0)
        {
            var columns = WithHistory(spec.Columns, history).Select(key => ReportSpecValidator.Field(dataset, key)).ToArray();
            query = Order(query, row, spec.Sort, dataset.StableSortKeys, Field);
            return new CompiledReport(query.Select(Expression.Lambda<Func<TRow, object?[]>>(
                Cells(columns.Select(c => Field(c.Key))), row)), columns);
        }

        var first = Field(spec.GroupBy[0]);
        var second = spec.GroupBy.Length == 2 ? Field(spec.GroupBy[1]) : null;
        var args = second is null ? new[] { first } : new[] { first, second };
        var keyType = (second is null ? typeof(GroupKey<>) : typeof(GroupKey<,>)).MakeGenericType(args.Select(a => a.Type).ToArray());
        var constructor = keyType.GetConstructors().Single();
        var members = constructor.GetParameters().Select(p => keyType.GetProperty(p.Name ?? "")).OfType<MemberInfo>();
        var key = Expression.New(constructor, args, members);
        var compileGrouping = typeof(ReportQueryCompiler).GetMethod(nameof(Group), BindingFlags.NonPublic | BindingFlags.Static)
            ?? throw new MissingMethodException(nameof(ReportQueryCompiler), nameof(Group));
        return (CompiledReport)(compileGrouping.MakeGenericMethod(typeof(TRow), keyType)
            .Invoke(null, [query, spec, dataset, row, key, (Func<string, Expression>)Field, history])
            ?? throw new InvalidProgramException("Report grouping compiler returned no query."));
    }

    private sealed record GroupKey<TFirst>(TFirst First);
    private sealed record GroupKey<TFirst, TSecond>(TFirst First, TSecond Second);

    private static CompiledReport Group<TRow, TKey>(
        IQueryable<TRow> query, ReportSpec spec, IReportDataset dataset, ParameterExpression row,
        NewExpression key, Func<string, Expression> field, string? history)
    {
        var grouped = query.GroupBy(Expression.Lambda<Func<TRow, TKey>>(key, row));
        var group = Expression.Parameter(typeof(IGrouping<TKey, TRow>), "group");
        var groupKey = Expression.Property(group, nameof(IGrouping<TKey, TRow>.Key));
        var values = new Dictionary<string, Expression>();
        var columns = new List<FieldDef>();
        for (var i = 0; i < spec.GroupBy.Length; i++)
        {
            var fieldKey = spec.GroupBy[i];
            values.Add(fieldKey, Expression.MakeMemberAccess(groupKey, key.Members?[i]
                ?? throw new ArgumentException("Missing group field.", nameof(key))));
            columns.Add(ReportSpecValidator.Field(dataset, fieldKey));
        }

        foreach (var aggregate in spec.Aggregates)
        {
            var definition = ReportSpecValidator.Field(dataset, aggregate.Field);
            values.Add(aggregate.Key, Aggregate(group, row, field(aggregate.Field), aggregate.Fn));
            columns.Add(new FieldDef(aggregate.Key, $"{aggregate.Fn} of {definition.Label}",
                aggregate.Fn == ReportFunction.Count ? ReportFieldType.Number : definition.Type));
        }

        if (history is not null && !values.ContainsKey(history))
        {
            // A group can contain several states. Keep the requested grouping and label each represented state.
            var state = field(history);
            var names = Enum.GetNames(state.Type);
            var concat = typeof(string).GetMethod(nameof(string.Concat), [typeof(string), typeof(string)])
                ?? throw new MissingMethodException(nameof(String), nameof(string.Concat));
            Expression label = Expression.Constant("");
            foreach (var name in names)
            {
                var matches = Expression.Equal(state, Expression.Constant(Enum.Parse(state.Type, name), state.Type));
                var flag = Expression.Condition(matches, Expression.Constant(1), Expression.Constant(0));
                var present = Expression.GreaterThan(Aggregate(group, row, flag, ReportFunction.Max), Expression.Constant(0));
                var segment = Expression.Condition(present, Expression.Constant(name + " "), Expression.Constant(""));
                label = Expression.Add(label, segment, concat);
            }
            values.Add(history, Expression.Call(label, nameof(string.Trim), Type.EmptyTypes));
            columns.Add(new FieldDef(history, "History state", ReportFieldType.Text));
        }

        grouped = Order(grouped, group, spec.Sort, spec.GroupBy, keyName => values[keyName]);
        return new CompiledReport(grouped.Select(Expression.Lambda<Func<IGrouping<TKey, TRow>, object?[]>>(
            Cells(columns.Select(c => values[c.Key])), group)), columns);
    }

    private static Expression Aggregate(Expression group, ParameterExpression row, Expression field, ReportFunction fn)
    {
        if (fn == ReportFunction.Count)
            return Expression.Call(typeof(Enumerable), nameof(Enumerable.Count), [row.Type], group);

        if (fn is ReportFunction.Sum or ReportFunction.Avg)
        {
            var numeric = Expression.Convert(field, typeof(decimal?));
            var operation = fn == ReportFunction.Sum ? nameof(Enumerable.Sum) : nameof(Enumerable.Average);
            return Expression.Call(typeof(Enumerable), operation, [row.Type], group, Expression.Lambda(numeric, row));
        }

        return Expression.Call(typeof(Enumerable), fn.ToString(), [row.Type, field.Type], group, Expression.Lambda(field, row));
    }

    private static IQueryable<T> Order<T>(
        IQueryable<T> query, ParameterExpression parameter, ReportSort[] sort, string[] tieBreakers, Func<string, Expression> value)
    {
        var order = sort.Concat(tieBreakers.Where(k => !sort.Any(s => s.Field == k)).Select(k => new ReportSort(k)));
        var first = true;
        foreach (var item in order)
        {
            var access = value(item.Field);
            var method = first
                ? (item.Descending ? nameof(Queryable.OrderByDescending) : nameof(Queryable.OrderBy))
                : (item.Descending ? nameof(Queryable.ThenByDescending) : nameof(Queryable.ThenBy));
            var expression = Expression.Call(typeof(Queryable), method, [typeof(T), access.Type],
                query.Expression, Expression.Quote(Expression.Lambda(access, parameter)));
            query = query.Provider.CreateQuery<T>(expression);
            first = false;
        }
        return query;
    }

    private static IEnumerable<string> WithHistory(string[] columns, string? history) =>
        history is not null && !columns.Contains(history) ? columns.Append(history) : columns;

    private static NewArrayExpression Cells(IEnumerable<Expression> values) =>
        Expression.NewArrayInit(typeof(object), values.Select(v => Expression.Convert(v, typeof(object))));

    private static Expression Filter(Expression field, ReportFilter filter, ILabClock clock)
    {
        var type = field.Type;
        if (filter.Op == ReportOperator.IsEmpty)
        {
            if (type == typeof(string))
                return Expression.Call(typeof(string), nameof(string.IsNullOrEmpty), Type.EmptyTypes, field);
            return Nullable.GetUnderlyingType(type) is null ? Expression.Constant(false) :
                Expression.Equal(field, Expression.Constant(null, type));
        }

        if (filter.Op == ReportOperator.RelativeDays)
        {
            var now = clock.UtcNow;
            var today = clock.LabToday;
            var days = int.Parse(filter.Values[0], CultureInfo.InvariantCulture);
            var start = today.AddDays(-Math.Min(days - 1, today.DayNumber));
            var scalar = Nullable.GetUnderlyingType(type) ?? type;
            if (scalar == typeof(DateOnly))
                return Between(field, Capture(type, start), Capture(type, today));

            var from = ReportSpecValidator.LabMidnightUtc(start, clock.LabTimeZone);
            if (scalar == typeof(DateTimeOffset))
                return Between(field, Capture(type, new DateTimeOffset(from)), Capture(type, now));
            return Between(field, Capture(type, from), Capture(type, now.UtcDateTime));
        }

        var parsed = filter.Values.Select(v => ReportSpecValidator.Parse(v, type, clock.LabTimeZone)).ToArray();
        if (filter.Op == ReportOperator.In)
        {
            var array = Array.CreateInstance(type, parsed.Length);
            for (var i = 0; i < parsed.Length; i++) array.SetValue(parsed[i], i);
            return Expression.Call(typeof(Enumerable), nameof(Enumerable.Contains), [type], Capture(array.GetType(), array), field);
        }

        if (filter.Op == ReportOperator.Contains && parsed[0] is string term)
        {
            var lower = Expression.Call(field, nameof(string.ToLower), Type.EmptyTypes);
            var contains = Expression.Call(lower, nameof(string.Contains), Type.EmptyTypes, Capture(type, term.ToLowerInvariant()));
            return Expression.AndAlso(Expression.NotEqual(field, Expression.Constant(null, type)), contains);
        }

        var first = Capture(type, parsed[0]);
        var scalarType = Nullable.GetUnderlyingType(type) ?? type;
        return filter.Op switch
        {
            ReportOperator.Eq => TryDateDayBounds(filter.Values[0], scalarType, clock.LabTimeZone, out var start, out var next)
                ? DateEq(field, type, start, next)
                : Expression.Equal(field, first),
            ReportOperator.Neq => TryDateDayBounds(filter.Values[0], scalarType, clock.LabTimeZone, out var start, out var next)
                ? DateNeq(field, type, start, next)
                : Expression.NotEqual(field, first),
            ReportOperator.Gt => TryDateDayBounds(filter.Values[0], scalarType, clock.LabTimeZone, out _, out var next)
                ? DateGt(field, type, scalarType, next)
                : Expression.GreaterThan(field, first),
            ReportOperator.Gte => Expression.GreaterThanOrEqual(field, first),
            ReportOperator.Lt => Expression.LessThan(field, first),
            ReportOperator.Lte => UpperBound(field, type, scalarType, filter.Values[0], parsed[0], clock.LabTimeZone),
            ReportOperator.Between => Expression.AndAlso(
                Expression.GreaterThanOrEqual(field, first),
                UpperBound(field, type, scalarType, filter.Values[1], parsed[1], clock.LabTimeZone)),
            _ => throw ReportSpecValidator.Refuse(MessageCodes.Reports.InvalidOperator, "The filter operator is unavailable for this field type.")
        };
    }

    private static bool TryDateDayBounds(
        string rawValue, Type scalar, TimeZoneInfo zone, out object dayStart, out object? nextDayStart)
    {
        if ((scalar == typeof(DateTime) || scalar == typeof(DateTimeOffset))
            && DateOnly.TryParseExact(rawValue, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var date))
        {
            dayStart = ToTypedTime(scalar, ReportSpecValidator.LabMidnightUtc(date, zone));
            nextDayStart = date < DateOnly.MaxValue && ReportSpecValidator.TryLabMidnightUtc(date.AddDays(1), zone, out var nextUtc)
                ? ToTypedTime(scalar, nextUtc)
                : null;
            return true;
        }

        dayStart = null!;
        nextDayStart = null;
        return false;
    }

    private static object ToTypedTime(Type scalar, DateTime utc) =>
        scalar == typeof(DateTimeOffset) ? (object)new DateTimeOffset(utc) : utc;

    private static object MaxTypedTime(Type scalar) =>
        scalar == typeof(DateTimeOffset) ? (object)DateTimeOffset.MaxValue : DateTime.MaxValue;

    private static Expression DateEq(Expression field, Type type, object dayStart, object? nextDayStart)
    {
        var start = Expression.GreaterThanOrEqual(field, Capture(type, dayStart));
        return nextDayStart is null
            ? start
            : Expression.AndAlso(start, Expression.LessThan(field, Capture(type, nextDayStart)));
    }

    private static Expression DateNeq(Expression field, Type type, object dayStart, object? nextDayStart)
    {
        var before = Expression.LessThan(field, Capture(type, dayStart));
        var outside = nextDayStart is null
            ? before
            : Expression.OrElse(before, Expression.GreaterThanOrEqual(field, Capture(type, nextDayStart)));
        return Nullable.GetUnderlyingType(type) is not null
            ? Expression.OrElse(Expression.Equal(field, Expression.Constant(null, type)), outside)
            : outside;
    }

    private static Expression DateGt(Expression field, Type type, Type scalar, object? nextDayStart) =>
        nextDayStart is null
            ? Expression.GreaterThan(field, Capture(type, MaxTypedTime(scalar)))
            : Expression.GreaterThanOrEqual(field, Capture(type, nextDayStart));

    private static Expression UpperBound(
        Expression field, Type type, Type scalar, string rawValue, object? parsed, TimeZoneInfo zone)
    {
        if (TryDateDayBounds(rawValue, scalar, zone, out _, out var nextDayStart))
        {
            return nextDayStart is null
                ? Expression.LessThanOrEqual(field, Capture(type, MaxTypedTime(scalar)))
                : Expression.LessThan(field, Capture(type, nextDayStart));
        }

        return Expression.LessThanOrEqual(field, Capture(type, parsed));
    }

    private static Expression Between(Expression field, Expression from, Expression to) =>
        Expression.AndAlso(Expression.GreaterThanOrEqual(field, from), Expression.LessThanOrEqual(field, to));

    private static Expression Capture(Type type, object? value)
    {
        var scalar = Nullable.GetUnderlyingType(type);
        if (scalar is not null)
            return Expression.Convert(Capture(scalar, value), type);

        var method = typeof(ReportQueryCompiler).GetMethod(nameof(CaptureTyped), BindingFlags.Static | BindingFlags.NonPublic)
            ?? throw new MissingMethodException(nameof(ReportQueryCompiler), nameof(CaptureTyped));
        return method.MakeGenericMethod(type).Invoke(null, [value]) as Expression
            ?? throw new InvalidProgramException("Report value could not be captured.");
    }

    private static Expression CaptureTyped<T>(T value)
    {
        Expression<Func<T>> parameter = () => value;
        return parameter.Body;
    }
}
