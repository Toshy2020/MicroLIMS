using MicroLIMS.Domain.Enums;
using MicroLIMS.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Abstractions.Pdf;
using MicroLIMS.Application.Abstractions.Word;
using MicroLIMS.Application.Abstractions.Persistence;

namespace MicroLIMS.Application.Services;

// Read model + exportable document for one Cryovial batch, mirroring
// SampleSummaryService/MediaSummaryService.
public class CryovialSummaryService
{
    private readonly IMicroLimsDbContext _db;
    private readonly IPdfGenerator _pdfGenerator;
    private readonly IWordGenerator _wordGenerator;
    private readonly ReviewGateService _reviewGate;
    private readonly TimeZoneInfo? _labZone;

    public CryovialSummaryService(IMicroLimsDbContext db, IPdfGenerator pdfGenerator, IWordGenerator wordGenerator, ReviewGateService reviewGate, Interfaces.ILabClock? labClock = null)
    {
        _db = db;
        _pdfGenerator = pdfGenerator;
        _wordGenerator = wordGenerator;
        _reviewGate = reviewGate;
        _labZone = labClock?.LabTimeZone;
    }

    public async Task<CryovialSummaryDto?> GetSummaryAsync(int cryovialId)
    {
        var cryovial = await _db.Cryovials
            .Include(c => c.Material)
            .Include(c => c.Organism)
            .Include(c => c.ReferenceOrganism)
            .Include(c => c.IdentityConfirmations).ThenInclude(i => i.Media)
            .Include(c => c.IdentityConfirmations).ThenInclude(i => i.IncubatorEquipment)
            .Include(c => c.ThawHistory).ThenInclude(t => t.UsedInChallenges).ThenInclude(ch => ch.MediaEvaluation!).ThenInclude(e => e.Media)
            .Include(c => c.ThawHistory).ThenInclude(t => t.DestructionItem!).ThenInclude(i => i.BiologicalWasteDestruction!).ThenInclude(d => d.AutoclaveEquipment)
            .FirstOrDefaultAsync(c => c.Id == cryovialId);
        if (cryovial is null) return null;

        var unthawedDestruction = await _db.BiologicalWasteDestructionItems
            .Include(i => i.BiologicalWasteDestruction!).ThenInclude(d => d.AutoclaveEquipment)
            .FirstOrDefaultAsync(i => i.CryovialId == cryovialId);

        var timeline = await _reviewGate.GetTimelineAsync(ReviewEntityTypes.Cryovial, cryovialId);

        var signatures = await _db.ElectronicSignatures
            .Where(s => s.EntityType == ReviewEntityTypes.Cryovial && s.EntityId == cryovialId)
            .OrderBy(s => s.SignedAt)
            .Select(s => new SignatureDto(s.UserFullNameSnapshot, s.UsernameSnapshot, s.RoleNameSnapshot ?? s.RoleSnapshot, s.MeaningOfSignature.ToString(), s.SignedAt, s.Comment, s.EntityType))
            .ToListAsync();

        var userIds = new HashSet<int> { cryovial.PreparedByUserId };
        if (cryovial.ApprovedByUserId is not null) userIds.Add(cryovial.ApprovedByUserId.Value);
        foreach (var t in cryovial.ThawHistory) userIds.Add(t.ThawedByUserId);

        var names = await _db.Users.Where(u => userIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.FullName);
        string NameOf(int id) => names.TryGetValue(id, out var n) ? n : "Unknown";

        return new CryovialSummaryDto
        {
            CryovialId = cryovial.Id,
            Code = cryovial.Code,
            OrganismName = cryovial.Organism?.ScientificName ?? cryovial.OrganismNameSnapshot,
            ReferenceOrganismCode = cryovial.ReferenceOrganism?.Code,
            CultureCollection = cryovial.ReferenceOrganism?.CultureCollection,
            StrainNumber = cryovial.ReferenceOrganism?.StrainNumber,
            ManufacturerName = cryovial.ManufacturerName,
            MaterialName = cryovial.Material?.MaterialName ?? string.Empty,
            MaterialBatchNumber = cryovial.Material?.BatchNumber ?? string.Empty,
            ExpiryDate = cryovial.ExpiryDate,
            NumberOfVialsPrepared = cryovial.NumberOfVialsPrepared,
            VialsRemaining = cryovial.VialsRemaining,
            StorageCondition = cryovial.StorageCondition,
            StorageEquipmentId = cryovial.StorageEquipmentId,
            PhysicalCheckConfirmed = cryovial.PhysicalCheckConfirmed,
            PhysicalCheckText = cryovial.PhysicalCheckText,
            OrganismDescription = cryovial.Organism?.Description,
            PreparedAt = cryovial.PreparedAt,
            // Legacy batches predate PreparedByUserId and carry 0.
            PreparedByName = cryovial.PreparedByUserId == 0 ? "Not recorded" : NameOf(cryovial.PreparedByUserId),
            ApprovalStatus = cryovial.ApprovalStatus.ToString(),
            ApprovedByName = cryovial.ApprovedByUserId is not null ? NameOf(cryovial.ApprovedByUserId.Value) : null,
            ApprovedAt = cryovial.ApprovedAt,
            IsDestroyed = cryovial.IsDestroyed,
            UnthawedVialsDestruction = unthawedDestruction is null ? null
                : $"{unthawedDestruction.Quantity:0} vials, {DestructionText(unthawedDestruction.BiologicalWasteDestruction!)}",
            IdentityConfirmations = cryovial.IdentityConfirmations.Select(i => new IdentityConfirmationSummaryDto
            {
                MediaLotNumber = i.Media?.LotNumber,
                IncubatorName = i.IncubatorEquipment?.Name,
                IncubationStart = i.IncubationStart,
                IncubationEnd = i.IncubationEnd,
                ObservationText = i.ObservationText
            }).ToList(),
            ThawHistory = cryovial.ThawHistory.OrderBy(t => t.ThawedAt).Select(t => new ThawEventSummaryDto
            {
                ThawedAt = t.ThawedAt,
                ThawedByName = NameOf(t.ThawedByUserId),
                Notes = t.Notes,
                UsedInMediaLots = t.UsedInChallenges
                    .Select(ch => ch.MediaEvaluation?.Media?.LotNumber)
                    .OfType<string>().Distinct().OrderBy(l => l).ToList(),
                Destruction = t.DestructionItem?.BiologicalWasteDestruction is { } d ? DestructionText(d) : null
            }).ToList(),
            Timeline = timeline.Select(e => new SampleWorkflowEventDto
            {
                EventType = e.EventType.ToString(),
                PerformedByName = e.PerformedByNameSnapshot,
                Timestamp = e.Timestamp,
                Comment = e.Comment,
                Decision = e.Decision?.ToString()
            }).ToList(),
            Signatures = signatures
        };
    }

    public async Task<(string fileNameStem, byte[] bytes)?> GenerateSummaryPdfAsync(int cryovialId)
    {
        var summary = await GetSummaryAsync(cryovialId);
        if (summary is null) return null;
        return (FileStemFor(summary), await _pdfGenerator.GenerateReportAsync(ReportDocumentMapper.ForCryovial(summary, _labZone)));
    }

    public async Task<(string fileNameStem, byte[] bytes)?> GenerateSummaryWordAsync(int cryovialId)
    {
        var summary = await GetSummaryAsync(cryovialId);
        if (summary is null) return null;
        return (FileStemFor(summary), await _wordGenerator.GenerateFromLinesAsync(TitleFor(summary), BuildReportLines(summary, _labZone)));
    }

    public async Task<ReportDocument?> BuildReportDocumentAsync(int cryovialId)
    {
        var summary = await GetSummaryAsync(cryovialId);
        return summary is null ? null : ReportDocumentMapper.ForCryovial(summary, _labZone);
    }

    private string DestructionText(BiologicalWasteDestruction d) =>
        $"{BiologicalWasteDestructionService.ReferenceOf(d.Id)} ({d.AutoclaveEquipment?.Name ?? "autoclave"}, cycle {d.CycleNumber}, {ReportDocumentMapper.Dt(d.CycleStartedAt, _labZone)})";

    // "ORG-001 (ATCC 8739)"; "-" on batches without a reference strain.
    public static string StrainText(CryovialSummaryDto s)
    {
        if (s.ReferenceOrganismCode is null) return "-";
        var collection = s.CultureCollection is null or CultureCollection.Other ? null : s.CultureCollection.ToString();
        var strain = string.Join(' ', new[] { collection, s.StrainNumber }.Where(p => !string.IsNullOrWhiteSpace(p)));
        return strain.Length == 0 ? s.ReferenceOrganismCode : $"{s.ReferenceOrganismCode} ({strain})";
    }

    // The destruction event is shown on screen only; the printed record keeps its content.
    internal static IEnumerable<SampleWorkflowEventDto> PrintedTimeline(CryovialSummaryDto s) =>
        s.Timeline.Where(e => e.EventType != nameof(ReviewWorkflowEventType.BatchDestroyed));

    private static string TitleFor(CryovialSummaryDto s) => $"Cryovial Batch Record - {s.Code}";
    private static string FileStemFor(CryovialSummaryDto s) =>
        $"CryovialBatch_{new string(s.Code.Select(ch => char.IsLetterOrDigit(ch) ? ch : '-').ToArray())}";

    internal static List<string> BuildReportLines(CryovialSummaryDto s, TimeZoneInfo? labZone)
    {
        var physicalCheckDisplay = s.PhysicalCheckConfirmed
            ? (string.IsNullOrWhiteSpace(s.PhysicalCheckText)
                ? "Confirmed against reference description"
                : $"Confirmed against reference description (Notes: {s.PhysicalCheckText})")
            : (string.IsNullOrWhiteSpace(s.PhysicalCheckText)
                ? "Not confirmed"
                : s.PhysicalCheckText);

        var lines = new List<string>
        {
            "BATCH IDENTITY",
            $"Code: {s.Code}",
            $"Organism: {s.OrganismName}",
            $"Reference strain: {StrainText(s)}",
            $"Manufacturer: {s.ManufacturerName}",
            $"Source Material: {s.MaterialName} (batch {s.MaterialBatchNumber})",
            $"Expiry Date: {s.ExpiryDate:dd-MMM-yyyy}",
            "",
            "PREPARATION",
            $"Vials Prepared: {s.NumberOfVialsPrepared}   Vials Remaining: {s.VialsRemaining}",
            $"Storage Condition: {s.StorageCondition}",
            $"Physical Check: {physicalCheckDisplay}",
            $"Prepared By: {s.PreparedByName} - {ReportDocumentMapper.Dt(s.PreparedAt, labZone)}",
            "",
            "APPROVAL STATUS",
            $"Status: {s.ApprovalStatus}{(s.IsDestroyed ? " (destroyed)" : "")}",
        };
        if (s.ApprovedByName is not null)
            lines.Add($"Decided By: {s.ApprovedByName} - {ReportDocumentMapper.Dt(s.ApprovedAt, labZone)}");
        lines.Add("");

        lines.Add("IDENTITY CONFIRMATION PANEL");
        foreach (var i in s.IdentityConfirmations)
        {
            lines.Add($"  Media Lot: {i.MediaLotNumber ?? "-"}   Incubator: {i.IncubatorName ?? "-"}");
            lines.Add($"    Incubated: {i.IncubationStart:dd-MMM-yyyy} to {i.IncubationEnd:dd-MMM-yyyy}");
            lines.Add($"    Observation: {i.ObservationText}");
        }
        if (s.IdentityConfirmations.Count == 0) lines.Add("(no panel rows)");
        lines.Add("");

        if (s.UnthawedVialsDestruction is not null)
        {
            lines.Add($"Unthawed vials destroyed: {s.UnthawedVialsDestruction}");
            lines.Add("");
        }

        if (s.ThawHistory.Count > 0)
        {
            lines.Add("THAW HISTORY");
            foreach (var t in s.ThawHistory)
            {
                var notes = string.IsNullOrWhiteSpace(t.Notes) ? "" : $" - {t.Notes}";
                lines.Add($"{ReportDocumentMapper.Dt(t.ThawedAt, labZone)} - {t.ThawedByName}{notes}");
                if (t.UsedInMediaLots.Count > 0)
                    lines.Add($"    Used in media lots: {string.Join(", ", t.UsedInMediaLots)}");
                lines.Add($"    Destroyed: {t.Destruction ?? "not yet"}");
            }
            lines.Add("");
        }

        lines.Add("TIMELINE");
        var printed = PrintedTimeline(s).ToList();
        foreach (var ev in printed)
        {
            var decision = ev.Decision is null ? "" : $" ({ev.Decision})";
            var comment = string.IsNullOrWhiteSpace(ev.Comment) ? "" : $" - \"{ev.Comment}\"";
            lines.Add($"{ev.EventType}{decision} - {ev.PerformedByName} - {ReportDocumentMapper.Dt(ev.Timestamp, labZone)}{comment}");
        }
        if (printed.Count == 0) lines.Add("(no lifecycle events)");
        lines.Add("");

        if (s.Signatures.Count > 0)
        {
            lines.Add("SIGNATURES");
            foreach (var sig in s.Signatures)
            {
                var comment = string.IsNullOrWhiteSpace(sig.Comment) ? "" : $" - \"{sig.Comment}\"";
                lines.Add($"{sig.PrintedName} (@{sig.Username}, {sig.Role}) - {sig.MeaningText} - {ReportDocumentMapper.Dt(sig.SignedAt, labZone)}{comment}");
            }
        }

        return lines;
    }
}
