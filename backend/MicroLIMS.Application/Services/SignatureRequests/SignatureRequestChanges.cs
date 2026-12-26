using System.Text.Json;
using MicroLIMS.Application.Services.Identification;
using MicroLIMS.Application.Services.Monitoring;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.SignatureRequests;

// One line of "what will change". Field is the stable code, Label its English name. Values are stored names,
// codes and ISO dates; the screen formats them. Items holds a list value (tests, deviation numbers).
public sealed record SignatureRequestChange(
    string Field, string Label, string? OldValue, string? NewValue, IReadOnlyList<string>? Items = null);

// Turns the payload a request stored into typed lines, so no screen reads the stored JSON.
internal static class SignatureRequestChanges
{
    private sealed record VoidPayload(string? PreviousStatus, string? SampleReferenceNumber, int? TestOrderCount);

    private static readonly JsonSerializerOptions Options = new() { PropertyNameCaseInsensitive = true };

    private static T Read<T>(SignatureRequest request) =>
        JsonSerializer.Deserialize<T>(request.ProposedPayloadJson, Options)!;

    public static IReadOnlyList<SignatureRequestChange> For(SignatureRequest request, string? sectionName)
    {
        var lines = new List<SignatureRequestChange>();
        void Add(string field, string label, string? oldValue, string? newValue, IReadOnlyList<string>? items = null)
        {
            if (oldValue is not null || newValue is not null || items is { Count: > 0 })
                lines.Add(new(field, label, oldValue, newValue, items));
        }

        switch (request.Kind)
        {
            case SignatureRequestKind.IdentificationReplacement:
                var identity = Read<IdentificationReplacementPayload>(request);
                Add("isolate", "Isolate", null, identity.IsolateNumber);
                Add("section", "Laboratory", null, sectionName);
                Add("identity", "Identity", identity.OldIdentity, identity.NewIdentity);
                Add("comment", "Comment", null, string.IsNullOrWhiteSpace(identity.Comment) ? null : identity.Comment);
                break;
            case SignatureRequestKind.SampleVoid:
                var voided = Read<VoidPayload>(request);
                Add("sample", "Sample", null, voided.SampleReferenceNumber);
                Add("status", "Status", voided.PreviousStatus,
                    voided.PreviousStatus is null ? null : nameof(SampleStatus.Voided));
                Add("testOrders", "Test orders", null, voided.TestOrderCount?.ToString(System.Globalization.CultureInfo.InvariantCulture));
                break;
            case SignatureRequestKind.SampleCustomerChange:
                var customer = Read<SampleCustomerChangePayload>(request);
                Add("customer", "Customer", customer.OldCustomerLabel, customer.NewCustomerLabel);
                break;
            case SignatureRequestKind.SampleAddLaboratory:
                var laboratory = Read<AddLaboratoryPayload>(request);
                Add("laboratory", "Laboratory", null, laboratory.SectionName);
                Add("tests", "Tests to add", null, null, laboratory.TestCodes);
                break;
            case SignatureRequestKind.MonitoringWindowChange:
                var window = Read<MonitoringWindowChangePayload>(request);
                Add("target", "Target", null, window.Target);
                Add("period", "Period", null, window.PeriodKey);
                Add("windowStart", "Window start", null, Iso(window.WindowStart));
                Add("targetDate", "Target date", Iso(window.OldTargetDate), Iso(window.NewTargetDate));
                Add("windowEnd", "Window end", Iso(window.OldWindowEnd), Iso(window.NewWindowEnd));
                break;
            case SignatureRequestKind.MonitoringDeviationClose:
                var closure = Read<MonitoringDeviationClosurePayload>(request);
                Add("closure", "Closure", null, closure.Closure.ToString());
                Add("deviations", "Deviations", null, null, closure.Numbers);
                break;
        }
        return lines;
    }

    private static string? Iso(DateOnly? date) => date?.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
}
