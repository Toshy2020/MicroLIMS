using MicroLIMS.Domain.Entities;

namespace MicroLIMS.Application.Services.ReviewExceptions;

internal sealed record ReviewExceptionOrder(int Id, string TestCode);

// What every source reads from: the section's orders on the sample. Superseded orders are kept apart
// because they contribute only their return history. The step lists load once, on first use.
internal sealed class ReviewExceptionContext
{
    private readonly Func<CancellationToken, Task<IReadOnlyDictionary<string, IReadOnlyList<TestWorkflowStep>>>> _loadSteps;
    private readonly Dictionary<int, string> _testCodes;
    private Task<IReadOnlyDictionary<string, IReadOnlyList<TestWorkflowStep>>>? _steps;

    public ReviewExceptionContext(
        int sampleId, int sectionId,
        IReadOnlyList<ReviewExceptionOrder> currentOrders, IReadOnlyList<ReviewExceptionOrder> supersededOrders,
        Func<CancellationToken, Task<IReadOnlyDictionary<string, IReadOnlyList<TestWorkflowStep>>>> loadSteps)
    {
        SampleId = sampleId;
        SectionId = sectionId;
        CurrentOrders = currentOrders;
        SupersededOrders = supersededOrders;
        _loadSteps = loadSteps;
        _testCodes = currentOrders.Concat(supersededOrders).ToDictionary(o => o.Id, o => o.TestCode);
    }

    public int SampleId { get; }
    public int SectionId { get; }
    public IReadOnlyList<ReviewExceptionOrder> CurrentOrders { get; }
    public IReadOnlyList<ReviewExceptionOrder> SupersededOrders { get; }

    public IReadOnlyList<int> CurrentOrderIds => CurrentOrders.Select(o => o.Id).ToList();
    public IReadOnlyList<int> AllOrderIds => _testCodes.Keys.ToList();

    public string TestCodeOf(int testOrderId) => _testCodes[testOrderId];

    // The workflow steps (with media and incubation stages) of each test code, in step order.
    public Task<IReadOnlyDictionary<string, IReadOnlyList<TestWorkflowStep>>> GetStepsAsync(CancellationToken ct) =>
        _steps ??= _loadSteps(ct);
}

internal interface IReviewExceptionSource
{
    Task<IReadOnlyList<ReviewException>> GetAsync(ReviewExceptionContext context, CancellationToken ct);
}
