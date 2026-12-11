using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.ReviewExceptions;

// Materials and equipment group: every lot, solution and instrument a current test used is judged at the recorded
// time it was used, against the expiry or calibration due date that was in force then (RecordedValueHistory reads
// it from the audit trail, so a later renewal cannot hide what was true). The source reads no "now": the only clock
// call is ILabClock.ToLabLocal, to turn the recorded time of use into the lab calendar date.
//
// Date rule (user decision 2026-12-11): a record is past its date only when the lab-local date of use is after the
// date part of the expiry or due date, so it is usable through the whole of that day (as Material.StatusAt does).
internal sealed class MaterialsEquipmentSource(IMicroLimsDbContext db, ILabClock clock) : IReviewExceptionSource
{
    private const string MediaRecord = "Media";
    private const string MaterialRecord = "Material";
    private const string PreparationRecord = "SolutionPreparation";
    private const string EquipmentRecord = "Equipment";
    private const string IncubationRecord = "Incubation";

    // One thing a test used. AtUtc is the recorded time of use; Missing is set when the use itself cannot be judged.
    private sealed record Use(int OrderId, string Type, int RecordId, DateTime? AtUtc, string Role, string? Missing = null);

    private sealed record Record(string Label, DateTime? Date);

    public async Task<IReadOnlyList<ReviewException>> GetAsync(ReviewExceptionContext context, CancellationToken ct)
    {
        var orderIds = context.CurrentOrderIds;
        if (orderIds.Count == 0) return Array.Empty<ReviewException>();

        var uses = new List<Use>();
        await AddIncubationUsesAsync(orderIds, uses, ct);
        await AddHplcUsesAsync(orderIds, uses, ct);
        await AddIcpUsesAsync(orderIds, uses, ct);
        await AddAnalysisUsesAsync(orderIds, uses, ct);
        if (uses.Count == 0) return Array.Empty<ReviewException>();

        var records = new Dictionary<(string Type, int Id), Record>();
        var histories = new Dictionary<string, RecordedValueHistory>();
        await LoadRecordsAsync(uses, records, histories, ct);
        var nearExpiryDays = await db.ReviewSectionSettings.AsNoTracking()
            .Where(s => s.SectionId == context.SectionId).Select(s => s.NearExpiryDays).FirstOrDefaultAsync(ct);

        var result = new List<ReviewException>();
        // The same record used the same way at the same time (a lot that is both the medium and a standard, two
        // samples of one run) is one finding with every role named.
        foreach (var group in uses.GroupBy(u => (u.OrderId, u.Type, u.RecordId, u.AtUtc, u.Missing)))
        {
            var use = group.First() with { Role = string.Join("; ", group.Select(u => u.Role).Distinct().Order(StringComparer.Ordinal)) };
            var judged = Judge(use, context, records, histories, nearExpiryDays);
            if (judged is not null) result.Add(judged);
        }
        return result.DistinctBy(e => e.Key).ToList();
    }

    // ---- what was used, and when -------------------------------------------------------------------------------

    private async Task AddIncubationUsesAsync(IReadOnlyList<int> orderIds, List<Use> uses, CancellationToken ct)
    {
        var rows = await db.Incubations.AsNoTracking()
            .Where(i => i.TestOrderId != null && orderIds.Contains(i.TestOrderId.Value))
            .Select(i => new
            {
                i.Id, OrderId = i.TestOrderId!.Value, i.StageNumber, i.StepName, i.MediaId, i.IncubatorEquipmentId,
                Start = i.IncubationStartUtc ?? i.StartedAt
            })
            .ToListAsync(ct);
        foreach (var r in rows)
        {
            // Stage 2 rows copy the parent's plate (the same lot), so only stage 1 names the medium.
            if (r.StageNumber == 1 && r.MediaId is int mediaId)
                uses.Add(new Use(r.OrderId, MediaRecord, mediaId, r.Start, $"medium lot of step \"{r.StepName}\""));
            // Every path that starts an incubation on a test requires an incubator, so none recorded means the
            // record is incomplete and cannot be judged.
            if (r.IncubatorEquipmentId is int incubatorId)
                uses.Add(new Use(r.OrderId, EquipmentRecord, incubatorId, r.Start, $"incubator of step \"{r.StepName}\" (stage {Fact(r.StageNumber)})"));
            else
                uses.Add(new Use(r.OrderId, IncubationRecord, r.Id, r.Start, $"incubator of step \"{r.StepName}\"", Missing: "incubator"));
        }
    }

    private async Task AddHplcUsesAsync(IReadOnlyList<int> orderIds, List<Use> uses, CancellationToken ct)
    {
        var samples = await db.HplcRunSamples.AsNoTracking()
            .Where(s => s.TestOrderId != null && orderIds.Contains(s.TestOrderId.Value) && s.RemovedAt == null)
            .Select(s => new { OrderId = s.TestOrderId!.Value, s.HplcRunId, s.HplcRun!.EquipmentId, s.HplcRun.StartedAt })
            .Distinct().ToListAsync(ct);
        if (samples.Count == 0) return;
        var runIds = samples.Select(s => s.HplcRunId).Distinct().ToList();

        var phases = await db.HplcRunMobilePhases.AsNoTracking().Where(p => runIds.Contains(p.HplcRunId))
            .Select(p => new { p.HplcRunId, p.SolutionPreparationId, p.Channel }).ToListAsync(ct);
        var standards = await db.HplcSstAnalytes.AsNoTracking()
            .Where(a => a.StandardMaterialId != null && runIds.Contains(a.HplcSstRecord!.HplcRunId))
            .Select(a => new { RunId = a.HplcSstRecord!.HplcRunId, MaterialId = a.StandardMaterialId!.Value, a.AnalyteName, a.HplcSstRecord.ConfirmedAt })
            .ToListAsync(ct);

        foreach (var s in samples)
        {
            uses.Add(new Use(s.OrderId, EquipmentRecord, s.EquipmentId, s.StartedAt, "instrument of the HPLC run"));
            foreach (var p in phases.Where(p => p.HplcRunId == s.HplcRunId))
                uses.Add(new Use(s.OrderId, PreparationRecord, p.SolutionPreparationId, s.StartedAt, $"mobile phase ({p.Channel}) of the HPLC run"));
            foreach (var a in standards.Where(a => a.RunId == s.HplcRunId))
                uses.Add(new Use(s.OrderId, MaterialRecord, a.MaterialId, a.ConfirmedAt, $"standard of the system suitability test ({a.AnalyteName})",
                    a.ConfirmedAt is null ? "timeOfUse" : null));
        }
    }

    private async Task AddIcpUsesAsync(IReadOnlyList<int> orderIds, List<Use> uses, CancellationToken ct)
    {
        var samples = await db.IcpRunSamples.AsNoTracking()
            .Where(s => orderIds.Contains(s.TestOrderId) && s.RemovedAt == null)
            .Select(s => new { s.TestOrderId, s.IcpRunId, s.IcpRun!.EquipmentId, s.IcpRun.StartedAt })
            .Distinct().ToListAsync(ct);
        if (samples.Count == 0) return;
        var runIds = samples.Select(s => s.IcpRunId).Distinct().ToList();

        var calibrations = await db.IcpCalibrations.AsNoTracking()
            .Where(c => c.CalibrationStandardMaterialId != null && runIds.Contains(c.IcpRunId))
            .Select(c => new { c.IcpRunId, MaterialId = c.CalibrationStandardMaterialId!.Value, c.ConfirmedAt })
            .ToListAsync(ct);

        foreach (var s in samples)
        {
            uses.Add(new Use(s.TestOrderId, EquipmentRecord, s.EquipmentId, s.StartedAt, "instrument of the ICP run"));
            foreach (var c in calibrations.Where(c => c.IcpRunId == s.IcpRunId))
                uses.Add(new Use(s.TestOrderId, MaterialRecord, c.MaterialId, c.ConfirmedAt, "calibration standard of the ICP run",
                    c.ConfirmedAt is null ? "timeOfUse" : null));
        }
    }

    private async Task AddAnalysisUsesAsync(IReadOnlyList<int> orderIds, List<Use> uses, CancellationToken ct)
    {
        var rows = await db.TestAnalyses.AsNoTracking()
            .Where(a => a.IsActive && a.EquipmentId != null && orderIds.Contains(a.TestOrderId))
            .Select(a => new { a.TestOrderId, EquipmentId = a.EquipmentId!.Value, a.AnalysedAt })
            .ToListAsync(ct);
        foreach (var r in rows)
            uses.Add(new Use(r.TestOrderId, EquipmentRecord, r.EquipmentId, r.AnalysedAt, "equipment of the analysis"));
    }

    // ---- the records used, and their history ------------------------------------------------------------------------

    private async Task LoadRecordsAsync(
        List<Use> uses, Dictionary<(string Type, int Id), Record> records, Dictionary<string, RecordedValueHistory> histories, CancellationToken ct)
    {
        List<int> IdsOf(string type) => uses.Where(u => u.Type == type).Select(u => u.RecordId).Distinct().ToList();

        var mediaIds = IdsOf(MediaRecord);
        if (mediaIds.Count > 0)
        {
            foreach (var m in await db.Media.AsNoTracking().Where(m => mediaIds.Contains(m.Id))
                         .Select(m => new { m.Id, m.LotNumber, m.ExpiryDate }).ToListAsync(ct))
                records[(MediaRecord, m.Id)] = new Record(m.LotNumber, m.ExpiryDate);
            histories[MediaRecord] = await RecordedValueHistory.LoadAsync(db, MediaRecord, mediaIds, "ExpiryDate", ct);
        }

        var materialIds = IdsOf(MaterialRecord);
        if (materialIds.Count > 0)
        {
            foreach (var m in await db.Materials.AsNoTracking().Where(m => materialIds.Contains(m.Id))
                         .Select(m => new { m.Id, m.Code, m.BatchNumber, m.MaterialType, m.ExpiryDate }).ToListAsync(ct))
            {
                // The label the stock screens use: a working standard by its code, any other lot by its batch number.
                var label = m.MaterialType == MaterialType.WorkingStandard && !string.IsNullOrWhiteSpace(m.Code) ? m.Code : m.BatchNumber;
                records[(MaterialRecord, m.Id)] = new Record(label, m.ExpiryDate);
            }
            histories[MaterialRecord] = await RecordedValueHistory.LoadAsync(db, MaterialRecord, materialIds, "ExpiryDate", ct);
        }

        var preparationIds = IdsOf(PreparationRecord);
        if (preparationIds.Count > 0)
        {
            foreach (var p in await db.SolutionPreparations.AsNoTracking().Where(p => preparationIds.Contains(p.Id))
                         .Select(p => new { p.Id, p.Code, p.ExpiresAt }).ToListAsync(ct))
                records[(PreparationRecord, p.Id)] = new Record(p.Code ?? $"preparation #{Fact(p.Id)}", p.ExpiresAt);
            histories[PreparationRecord] = await RecordedValueHistory.LoadAsync(db, PreparationRecord, preparationIds, "ExpiresAt", ct);
        }

        var equipmentIds = IdsOf(EquipmentRecord);
        if (equipmentIds.Count > 0)
        {
            foreach (var e in await db.Equipment.AsNoTracking().Where(e => equipmentIds.Contains(e.Id))
                         .Select(e => new { e.Id, e.Code, e.CalibrationDueDate }).ToListAsync(ct))
                records[(EquipmentRecord, e.Id)] = new Record(e.Code, e.CalibrationDueDate);
            histories[EquipmentRecord] = await RecordedValueHistory.LoadAsync(db, EquipmentRecord, equipmentIds, "CalibrationDueDate", ct);
        }
    }

    // ---- judging ------------------------------------------------------------------------------------------------

    private ReviewException? Judge(
        Use use, ReviewExceptionContext context, Dictionary<(string Type, int Id), Record> records,
        Dictionary<string, RecordedValueHistory> histories, int? nearExpiryDays)
    {
        var code = context.TestCodeOf(use.OrderId);
        if (use.Missing is not null)
            return CouldNotBeChecked(use, code, label: null, use.Missing);
        if (!records.TryGetValue((use.Type, use.RecordId), out var record))
            return CouldNotBeChecked(use, code, label: null, "record");
        if (use.AtUtc is not DateTime at)
            return CouldNotBeChecked(use, code, record.Label, "timeOfUse");

        var recorded = histories[use.Type].At(use.RecordId, at);
        DateTime? value;
        string source;
        switch (recorded.State)
        {
            case RecordedValueState.InForce:
                value = recorded.Value;
                source = "audit trail";
                break;
            case RecordedValueState.NeverChanged:
                value = record.Date;
                source = "current record (never changed)";
                break;
            default:
                return CouldNotBeChecked(use, code, record.Label, "history");
        }

        var isEquipment = use.Type == EquipmentRecord;
        if (value is not DateTime date)
        {
            // Equipment with no due date counts as in calibration (CONF-003); a lot without an expiry has none, as on
            // the stock record. A preparation without an expiry was never completed, and a medium always has one.
            return isEquipment || use.Type == MaterialRecord ? null : CouldNotBeChecked(use, code, record.Label, "expiry");
        }

        var useDate = clock.ToLabLocal(at).Date;
        var daysOver = (useDate - date.Date).Days;
        var dateName = isEquipment ? "dueDate" : "expiryDate";
        ReviewExceptionKind kind;
        if (daysOver > 0)
            kind = isEquipment ? ReviewExceptionKind.CalibrationOverdueAtUse : ReviewExceptionKind.ExpiredAtUse;
        else if (!isEquipment && nearExpiryDays is int window && (date.Date - useDate).Days <= window)
            kind = ReviewExceptionKind.NearExpiryAtUse;
        else
            return null;

        var details = new Dictionary<string, string>
        {
            ["record"] = use.Type,
            ["recordId"] = Fact(use.RecordId),
            ["code"] = record.Label,
            ["usedAs"] = use.Role,
            ["usedAtUtc"] = ReviewExceptionKey.Iso(at),
            ["labDateOfUse"] = useDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            [dateName] = ReviewExceptionKey.Iso(date),
            ["valueSource"] = source
        };
        string summary;
        if (kind == ReviewExceptionKind.NearExpiryAtUse)
        {
            var daysToExpiry = -daysOver;
            details["daysToExpiry"] = Fact(daysToExpiry);
            details["nearExpiryDays"] = Fact(nearExpiryDays!.Value);
            summary = $"{Describe(use.Type)} {record.Label} ({use.Role}) was used {Fact(daysToExpiry)} day(s) before its expiry date " +
                      $"{D(date)} (lab date of use {details["labDateOfUse"]}, used {details["usedAtUtc"]}).";
        }
        else
        {
            details["daysOver"] = Fact(daysOver);
            summary = isEquipment
                ? $"{Describe(use.Type)} {record.Label} ({use.Role}) was past its calibration due date {D(date)} when used " +
                  $"({Fact(daysOver)} day(s) over; lab date of use {details["labDateOfUse"]}, used {details["usedAtUtc"]})."
                : $"{Describe(use.Type)} {record.Label} ({use.Role}) was expired when used: expiry date {D(date)}, " +
                  $"{Fact(daysOver)} day(s) over (lab date of use {details["labDateOfUse"]}, used {details["usedAtUtc"]}).";
        }

        return new ReviewException(
            ReviewExceptionKey.For(kind, use.OrderId,
                [use.Type, Fact(use.RecordId), ReviewExceptionKey.Iso(at), ReviewExceptionKey.Iso(date)]),
            ReviewExceptionGroup.MaterialsEquipment, kind, use.OrderId, code, summary, details, Evidence(use));
    }

    private static ReviewException CouldNotBeChecked(Use use, string code, string? label, string missing)
    {
        var what = missing switch
        {
            "record" => "the record is missing",
            "timeOfUse" => "the time of use was not recorded",
            "history" => "the history of its date could not be read",
            "expiry" => "no expiry date is recorded",
            "incubator" => "no incubator is recorded",
            _ => missing
        };
        var details = new Dictionary<string, string>
        {
            ["record"] = use.Type,
            ["recordId"] = Fact(use.RecordId),
            ["usedAs"] = use.Role,
            ["missing"] = missing
        };
        if (label is not null) details["code"] = label;
        if (use.AtUtc is DateTime at) details["usedAtUtc"] = ReviewExceptionKey.Iso(at);
        return new ReviewException(
            ReviewExceptionKey.For(ReviewExceptionKind.CouldNotBeChecked, use.OrderId, [use.Type, Fact(use.RecordId), missing]),
            ReviewExceptionGroup.MaterialsEquipment, ReviewExceptionKind.CouldNotBeChecked, use.OrderId, code,
            $"{Describe(use.Type)} {label ?? "#" + Fact(use.RecordId)} ({use.Role}) could not be checked: {what}.",
            details, Evidence(use));
    }

    private static string Describe(string type) => type switch
    {
        MediaRecord => "Medium lot",
        MaterialRecord => "Lot",
        PreparationRecord => "Solution",
        EquipmentRecord => "Equipment",
        _ => "Incubation"
    };

    private static string Evidence(Use use) => use.Type switch
    {
        MediaRecord => $"media:{Fact(use.RecordId)}",
        MaterialRecord => $"material:{Fact(use.RecordId)}",
        PreparationRecord => $"solutionPreparation:{Fact(use.RecordId)}",
        EquipmentRecord => $"equipment:{Fact(use.RecordId)}",
        _ => $"incubation:{Fact(use.RecordId)}"
    };

    private static string D(DateTime date) => date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    private static string Fact(int value) => ReviewExceptionKey.Fact(value);
}
