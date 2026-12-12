namespace MicroLIMS.Application.Abstractions.Pdf;

public enum ReportTone { Positive, Danger, Warning, Neutral }

// A renderer-agnostic description of a controlled record. Sample, media
// lot and cryovial summaries all map into this, so one renderer produces
// all three and they cannot drift apart visually.
public class ReportDocument
{
    public bool Landscape { get; init; }
    public TimeZoneInfo? FooterTimeZone { get; init; }
    public DateTime? GeneratedAtUtc { get; init; }
    public string Kind { get; set; } = string.Empty;      // "SAMPLE SUMMARY REPORT"
    public string DocumentId { get; set; } = string.Empty; // "FP0826003"
    public string Subtitle { get; set; } = string.Empty;
    // Substring of Subtitle (typically the item/machine/point name) to
    // render bold instead of the rest of the line's regular weight.
    public string? SubtitleEmphasis { get; set; }
    public string BadgeText { get; set; } = string.Empty;
    public ReportTone BadgeTone { get; set; } = ReportTone.Neutral;
    public string HeaderNote { get; set; } = string.Empty;
    public List<ReportBlock> Blocks { get; set; } = new();
}

public abstract class ReportBlock { }

// Two side-by-side key/value cards - the identity + dates pairing.
public class TwoColumnBlock : ReportBlock
{
    public string LeftLabel { get; set; } = string.Empty;
    public List<(string Key, string Value)> Left { get; set; } = new();
    public string RightLabel { get; set; } = string.Empty;
    public List<(string Key, string Value)> Right { get; set; } = new();
}

// A single full-width card of evenly spaced label/value/sub items.
public class StripBlock : ReportBlock
{
    public string Label { get; set; } = string.Empty;
    public List<(string Label, string Value, string? Sub)> Items { get; set; } = new();
}

public class HeadingBlock : ReportBlock
{
    public string Text { get; set; } = string.Empty;
}

// A genuine multi-column table inside a CardBlock - used for the EM/After
// Cleaning per-location result breakdown, where a flat label/value Row
// can't show one location per line with several fields each.
public record TableColumn(string Header, double WidthFraction);

// A table with an optional caption. Cells wrap rather than truncate, and
// "\n" inside a cell forces a line break (a date over the person's name).
public class ReportTable
{
    public string? Caption { get; set; }
    public List<TableColumn> Columns { get; set; } = new();
    public List<List<string>> Rows { get; set; } = new();
    // Index into Columns whose cells render as a coloured status word.
    public int? StatusColumnIndex { get; set; }
    // Optional per-cell colour, same shape as Rows; a null entry (or a
    // missing row) is plain text. Used by the results matrix, where every
    // cell is its own conform/exception call.
    public List<List<ReportTone?>>? CellTones { get; set; }
}

// A full-width table outside any card - the results matrix and the
// analysis readings. Unlike a card it may break across pages, repeating
// its column header, since a 40-row readings table cannot be kept whole.
public class TableBlock : ReportBlock
{
    public string Label { get; set; } = string.Empty;
    public string? Summary { get; set; }
    public string? BadgeText { get; set; }
    public ReportTone BadgeTone { get; set; } = ReportTone.Positive;
    public ReportTable Table { get; set; } = new();
    public string? Legend { get; set; }
}

// The bordered record card: header with a right-aligned headline value,
// an optional detail strip, optional stat boxes, free rows, an optional
// table, and a footer.
public class CardBlock : ReportBlock
{
    public string Title { get; set; } = string.Empty;
    public string Subtitle { get; set; } = string.Empty;
    public string HeadlineValue { get; set; } = string.Empty;
    public string HeadlineUnit { get; set; } = string.Empty;
    public ReportTone Tone { get; set; } = ReportTone.Positive;
    public List<(string Label, string Value)> Details { get; set; } = new();
    public List<(string Label, string Value)> Stats { get; set; } = new();
    public List<string> MetaLines { get; set; } = new();
    public List<(string Left, string Right)> Rows { get; set; } = new();
    public List<TableColumn> TableColumns { get; set; } = new();
    public List<List<string>> TableRows { get; set; } = new();
    // Index into TableColumns whose cells should render as a colored
    // status word (WithinLimits/Detected/etc.) instead of plain text.
    public int? TableStatusColumnIndex { get; set; }
    // Further captioned tables, drawn after the main table - incubation
    // stages, analysis parameter results.
    public List<ReportTable> Tables { get; set; } = new();
    public string FooterLeft { get; set; } = string.Empty;
    public string FooterRight { get; set; } = string.Empty;
}

// A bordered list - lifecycle timeline, thaw history, step history.
public class ListBlock : ReportBlock
{
    public string Label { get; set; } = string.Empty;
    public List<(string Left, string Right)> Rows { get; set; } = new();
    public string EmptyText { get; set; } = "None recorded.";
}

public sealed class ParagraphBlock : ReportBlock
{
    public string Text { get; init; } = string.Empty;
}

public sealed record ReportTrendPoint(int Month, decimal Value);
public sealed record ReportTrendSeries(string Label, IReadOnlyList<ReportTrendPoint> Points, bool IsLimit = false);

public sealed class TrendBlock : ReportBlock
{
    public string Title { get; init; } = string.Empty;
    public string? Unit { get; init; }
    public IReadOnlyList<ReportTrendSeries> Series { get; init; } = [];
}

public class SignatureBlock : ReportBlock
{
    public List<SignatureEntry> Signatures { get; set; } = new();
}

public class SignatureEntry
{
    public string PrintedName { get; set; } = string.Empty;
    public string Username { get; set; } = string.Empty;
    public string Role { get; set; } = string.Empty;
    public string SignedAt { get; set; } = string.Empty;
    public string Meaning { get; set; } = string.Empty;
    public string? Comment { get; set; }
}

// A full-width picture (a chart) with an optional caption. The bytes are
// a PNG; renderers decode it, so the Application layer never touches
// pixels. Kept whole on one page and scaled to the content width.
public class ImageBlock : ReportBlock
{
    public byte[] Png { get; set; } = Array.Empty<byte>();
    public string? Caption { get; set; }
}

// Starts the next block on a fresh page (ignored at the top of a page) -
// e.g. one chart per page in a control chart report.
public class PageBreakBlock : ReportBlock { }
