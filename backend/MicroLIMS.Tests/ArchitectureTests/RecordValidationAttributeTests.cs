using System.ComponentModel.DataAnnotations;
using System.Reflection;
using System.Text;
using MicroLIMS.API.Controllers;
using MicroLIMS.Application.DTOs;
using Xunit;

namespace MicroLIMS.Tests.ArchitectureTests;

// ASP.NET Core refuses positional record types that place validation attributes
// on the generated property ([property: Required]) instead of the constructor
// parameter ([Required]), answering 400 with "validation metadata must be
// associated with the constructor parameter".
public class RecordValidationAttributeTests
{
    private static readonly Assembly[] ScannedAssemblies =
    [
        typeof(StartAuditTrailReviewRequest).Assembly,
        typeof(AuditTrailReviewsController).Assembly
    ];

    [Fact]
    public void No_record_primary_constructor_property_carries_a_validation_attribute()
    {
        var offending = FindOffendingProperties(ScannedAssemblies);

        Assert.True(
            offending.Count == 0,
            "Move ValidationAttribute attributes from [property: ...] to the positional record constructor parameter:\n" +
            string.Join("\n", offending));
    }

    private static List<string> FindOffendingProperties(IEnumerable<Assembly> assemblies)
    {
        var offending = new List<string>();

        foreach (var assembly in assemblies)
        {
            foreach (var type in assembly.GetTypes().OrderBy(t => t.FullName, StringComparer.Ordinal))
            {
                if (!IsRecord(type))
                    continue;

                var ctorParams = PrimaryConstructorParameterSignatures(type);
                if (ctorParams.Count == 0)
                    continue;

                var properties = type
                    .GetProperties(BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.DeclaredOnly)
                    .OrderBy(p => p.Name, StringComparer.Ordinal);

                foreach (var property in properties)
                {
                    if (!ctorParams.Contains((property.Name, property.PropertyType)))
                        continue;

                    var validationAttributes = property
                        .GetCustomAttributes(typeof(ValidationAttribute), inherit: true)
                        .Select(a => a.GetType().Name)
                        .OrderBy(n => n, StringComparer.Ordinal)
                        .ToList();

                    if (validationAttributes.Count > 0)
                    {
                        offending.Add($"{type.FullName}.{property.Name} ({string.Join(", ", validationAttributes)})");
                    }
                }
            }
        }

        return offending;
    }

    private static bool IsRecord(Type type)
    {
        if (!type.IsClass && !type.IsValueType)
            return false;

        // Record classes synthesize EqualityContract and <Clone>$; record structs synthesize PrintMembers(StringBuilder).
        if (type.GetMethod("<Clone>$", BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly) is not null)
            return true;

        var printMembers = type.GetMethod(
            "PrintMembers",
            BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.DeclaredOnly,
            [typeof(StringBuilder)]);
        return printMembers is not null && printMembers.ReturnType == typeof(bool);
    }

    private static HashSet<(string Name, Type Type)> PrimaryConstructorParameterSignatures(Type type)
    {
        var signatures = new HashSet<(string Name, Type Type)>();
        var constructors = type.GetConstructors(BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.DeclaredOnly);

        foreach (var ctor in constructors)
        {
            var parameters = ctor.GetParameters();
            if (parameters.Length == 0)
                continue;

            // Skip the compiler-synthesized copy constructor T(T original).
            if (parameters.Length == 1 && parameters[0].ParameterType == type)
                continue;

            // Record positional parameters produce same-name, same-type properties on the declaring type.
            var allMatchDeclaredProperties = parameters.All(p =>
                p.Name is not null &&
                type.GetProperty(
                    p.Name,
                    BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.DeclaredOnly)
                    is { } prop &&
                prop.PropertyType == p.ParameterType);

            if (!allMatchDeclaredProperties)
                continue;

            foreach (var p in parameters)
            {
                signatures.Add((p.Name!, p.ParameterType));
            }
        }

        return signatures;
    }
}
