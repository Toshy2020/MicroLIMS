namespace MicroLIMS.Domain.Entities;

// One exception of a signed review's list, copied as it was when the reviewer signed, with the reviewer's tick
// (comment, time and tick id). Append-only (database trigger). Group and Kind are the names of the exception
// service's enums, stored as text.
public class ReviewExceptionRecord
{
    public int Id { get; set; }

    public int ReviewExceptionListId { get; set; }
    public ReviewExceptionList? List { get; set; }

    public string Key { get; set; } = string.Empty;
    public string Group { get; set; } = string.Empty;
    public string Kind { get; set; } = string.Empty;

    public int TestOrderId { get; set; }
    public TestOrder? TestOrder { get; set; }

    public string TestCode { get; set; } = string.Empty;
    public string Summary { get; set; } = string.Empty;
    public string DetailsJson { get; set; } = "{}";
    public string? EvidenceRef { get; set; }

    public string? Comment { get; set; }
    public DateTime TickedAtUtc { get; set; }

    public int ReviewExceptionTickId { get; set; }
    public ReviewExceptionTick? Tick { get; set; }
}
