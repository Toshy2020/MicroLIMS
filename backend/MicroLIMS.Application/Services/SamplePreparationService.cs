using System.Globalization;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Services.Competency;
using MicroLIMS.Application.Workflows;

namespace MicroLIMS.Application.Services;

// Manual entry - used only when the Item has no preparation configuration
// yet. What the analyst enters here becomes the Item's standing config.
// DiluentChoice / NeutralizerChoice name the master (the server fills the
// Diluent / Neutralizer text from it); the lot ids are interpreted by that
// choice's source.
public record PrepareSampleRequest(
    int SampleId, decimal Amount, string Technique, decimal? FiltrationVolume, decimal? WashingVolume,
    string Diluent, string Neutralizer, int UserId, string Password,
    PreparationMaterialChoice? DiluentChoice = null, PreparationMaterialChoice? NeutralizerChoice = null,
    int? DiluentLotId = null, int? NeutralizerLotId = null);

// Confirm-only - the Item already has a configuration; the analyst signs
// off that those steps were the ones performed.
// ExpectedConfigurationId is set by the grouped path only: it pins the
// confirmation to the exact configuration row the analyst was shown, so a
// Section Head edit landing mid-batch skips the sample instead of signing
// it against steps nobody read.
// DiluentLotId / NeutralizerLotId are interpreted by the configuration's
// source: a Media, SolutionPreparation or Material id. Required when the
// configuration has a source (except ContainedInMedium), rejected when not.
public record ConfirmPreparationRequest(
    int SampleId, int UserId, string Password, int? ExpectedConfigurationId = null,
    int? DiluentLotId = null, int? NeutralizerLotId = null);

// Test Preparation - Product/RM/PM only, once per Sample. Must complete
// before any result can be entered for any of that sample's TestOrders.
public class SamplePreparationService
{
    private readonly IMicroLimsDbContext _db;
    private readonly PreparationParameterValidator _validator;
    private readonly IElectronicSignatureService _signatures;
    private readonly IUserSectionScopeService _scope;
    private readonly PreparationMaterialService _materials;
    private readonly ICompetencyGuard _competency;
    private readonly ISopRevisionCapture _sopCapture;
    private readonly TimeProvider _time;

    public SamplePreparationService(
        IMicroLimsDbContext db,
        PreparationParameterValidator validator,
        IElectronicSignatureService signatures,
        IUserSectionScopeService scope,
        PreparationMaterialService materials,
        ICompetencyGuard competency,
        ISopRevisionCapture sopCapture, TimeProvider? time = null)
    {
        _db = db;
        _validator = validator;
        _signatures = signatures;
        _scope = scope;
        _materials = materials;
        _competency = competency;
        _sopCapture = sopCapture;
        _time = time ?? TimeProvider.System;
    }

    // Manual fallback: writes the sample's preparation AND seeds the Item's
    // configuration (PendingReview) from the same values, in one transaction.
    public Task<SamplePreparationResponse> PrepareAsync(
        PrepareSampleRequest request, string? ipAddress = null, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, async () => SamplePreparationResponse.From(await PrepareCoreAsync(request, ipAddress, cancellationToken)));

    private async Task<SamplePreparation> PrepareCoreAsync(
        PrepareSampleRequest request, string? ipAddress, CancellationToken cancellationToken)
    {
        var sample = await LoadPreparableSampleAsync(request.SampleId, request.UserId, cancellationToken);
        var (recording, waitingOrders) = await RequirePreparationCompetencyAsync(sample.Id, request.UserId, cancellationToken);
        using var reason = recording;

        if (sample.ItemId is null)
            throw new BusinessRuleException(
                MessageCodes.SamplePreparationRequiresItem,
                "This sample has no Item and cannot use the preparation configuration flow.");

        // The text fields are the display names of the chosen masters.
        var diluent = await _materials.ResolveAsync(PreparationMaterialRole.Diluent, request.DiluentChoice);
        var neutralizer = await _materials.ResolveAsync(PreparationMaterialRole.Neutralizer, request.NeutralizerChoice);

        var parameters = new PreparationParameters(
            request.Amount, request.Technique, request.FiltrationVolume, request.WashingVolume,
            diluent.Name, neutralizer.Name);

        await _validator.ValidateAsync(parameters);

        var diluentLot = await _materials.RequireLotAsync(PreparationMaterialRole.Diluent, diluent.Choice, request.DiluentLotId, request.UserId);
        var neutralizerLot = await _materials.RequireLotAsync(PreparationMaterialRole.Neutralizer, neutralizer.Choice, request.NeutralizerLotId, request.UserId);

        // Seed the Item's standing configuration from this first manual entry.
        // Usable immediately by later samples; Section Head reviews after the
        // fact so this sample is never held up.
        // Deliberately NOT added to the change tracker here: a failed
        // signature calls SaveChanges to log the attempt, which would flush
        // anything already tracked. It reaches the context via
        // prep.SourceConfiguration below, which is only added after signing.
        var config = await _db.ItemPreparationConfigurations.FirstOrDefaultAsync(c => c.ItemId == sample.ItemId.Value);
        if (config is null)
        {
            config = new ItemPreparationConfiguration
            {
                ItemId = sample.ItemId.Value,
                Amount = request.Amount,
                Technique = request.Technique,
                FiltrationVolume = request.FiltrationVolume,
                WashingVolume = request.WashingVolume,
                ApprovalStatus = ApprovalGateStatus.PendingReview,
                CreatedByUserId = request.UserId
            };
            PreparationMaterialService.Apply(config, PreparationMaterialRole.Diluent, diluent);
            PreparationMaterialService.Apply(config, PreparationMaterialRole.Neutralizer, neutralizer);
        }

        var prep = new SamplePreparation
        {
            SampleId = request.SampleId,
            Amount = request.Amount,
            Technique = request.Technique,
            FiltrationVolume = request.FiltrationVolume,
            WashingVolume = request.WashingVolume,
            Diluent = diluent.Name,
            Neutralizer = neutralizer.Name,
            PreparedByUserId = request.UserId,
            SourceConfiguration = config,
            WasConfirmedFromConfig = false
        };
        PreparationMaterialService.Snapshot(prep, PreparationMaterialRole.Diluent, diluent.Choice, diluentLot);
        PreparationMaterialService.Snapshot(prep, PreparationMaterialRole.Neutralizer, neutralizer.Choice, neutralizerLot);

        return await CommitPreparationAsync(sample, prep, waitingOrders, request.UserId, request.Password, ipAddress, SignatureComment(prep), cancellationToken);
    }

    // Confirm-only: every value is copied from the Item's configuration, so
    // editing that config later cannot rewrite this sample's record.
    public Task<SamplePreparationResponse> ConfirmFromConfigurationAsync(
        ConfirmPreparationRequest request, string? ipAddress = null, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, async () => SamplePreparationResponse.From(await ConfirmFromConfigurationCoreAsync(request, ipAddress, cancellationToken)));

    private async Task<SamplePreparation> ConfirmFromConfigurationCoreAsync(
        ConfirmPreparationRequest request, string? ipAddress, CancellationToken cancellationToken)
    {
        var sample = await LoadPreparableSampleAsync(request.SampleId, request.UserId, cancellationToken);
        var (recording, waitingOrders) = await RequirePreparationCompetencyAsync(sample.Id, request.UserId, cancellationToken);
        using var reason = recording;

        if (sample.ItemId is null)
            throw new BusinessRuleException(
                MessageCodes.SamplePreparationRequiresItem,
                "This sample has no Item and cannot use the preparation configuration flow.");

        var config = await _db.ItemPreparationConfigurations.FirstOrDefaultAsync(c => c.ItemId == sample.ItemId.Value)
            ?? throw new BusinessRuleException(
                MessageCodes.SamplePreparationConfigMissingToConfirm,
                "This item has no preparation configuration to confirm.");

        if (request.ExpectedConfigurationId is int expectedConfigId && config.Id != expectedConfigId)
            throw new BusinessRuleException(
                MessageCodes.SamplePreparationConfigChanged,
                "This item's preparation configuration changed after the group was loaded. "
                + "Reload the grouped action and review the steps before confirming.");

        // Re-validate at confirmation time in case the config was left in an
        // invalid state (e.g. blank Diluent/Neutralizer from data predating
        // validation).
        await _validator.ValidateAsync(new PreparationParameters(
            config.Amount, config.Technique, config.FiltrationVolume, config.WashingVolume,
            config.Diluent, config.Neutralizer));

        // A configuration with a source needs the lot used; a legacy one (no source)
        // keeps working with no lot, and a lot sent for it is refused.
        var diluentChoice = PreparationMaterialService.ChoiceOf(config, PreparationMaterialRole.Diluent);
        var neutralizerChoice = PreparationMaterialService.ChoiceOf(config, PreparationMaterialRole.Neutralizer);
        var diluentLot = await _materials.RequireLotAsync(PreparationMaterialRole.Diluent, diluentChoice, request.DiluentLotId, request.UserId);
        var neutralizerLot = await _materials.RequireLotAsync(PreparationMaterialRole.Neutralizer, neutralizerChoice, request.NeutralizerLotId, request.UserId);

        var prep = new SamplePreparation
        {
            SampleId = request.SampleId,
            Amount = config.Amount,
            Technique = config.Technique,
            FiltrationVolume = config.FiltrationVolume,
            WashingVolume = config.WashingVolume,
            Diluent = config.Diluent,
            Neutralizer = config.Neutralizer,
            PreparedByUserId = request.UserId,
            SourceConfigurationId = config.Id,
            WasConfirmedFromConfig = true
        };
        PreparationMaterialService.Snapshot(prep, PreparationMaterialRole.Diluent, diluentChoice, diluentLot);
        PreparationMaterialService.Snapshot(prep, PreparationMaterialRole.Neutralizer, neutralizerChoice, neutralizerLot);

        return await CommitPreparationAsync(sample, prep, waitingOrders, request.UserId, request.Password, ipAddress, SignatureComment(prep), cancellationToken);
    }

    private async Task<(IDisposable Recording, List<TestOrder> WaitingOrders)> RequirePreparationCompetencyAsync(
        int sampleId, int userId, CancellationToken ct)
    {
        var memberOf = await _scope.GetMemberSectionIdsAsync(userId, ct);
        var orders = await _db.TestOrders.Include(order => order.Section)
            .Where(order => order.SampleId == sampleId && memberOf.Contains(order.SectionId) && !order.IsSuperseded
                && (order.Status == ApprovalStatus.Pending || order.Status == ApprovalStatus.InProgress))
            .ToListAsync(ct);
        var waitingOrders = orders.Where(order => order.CurrentStep == WorkflowStep.Waiting && order.AssignedAnalystId == null).ToList();
        var covered = orders.Where(order => order.Section?.Code != PreparationRules.NoPreparationSectionCode)
            .Union(waitingOrders).ToList();
        var competency = await _competency.FilterAsync(userId, covered, ct);
        competency.ThrowIfRefused();
        var recording = AuditReasonScope.Append(_db, competency.RecordingAuditReason);
        try
        {
            // Preparing starts the testing of every order it covers: each stores the SOP revision in force now (ordered
            // by id so two preparations over the same orders take their row locks in the same order).
            foreach (var order in covered.OrderBy(order => order.Id))
                await _sopCapture.CaptureIfNeededAsync(order, ct);
        }
        catch
        {
            recording.Dispose();
            throw;
        }
        return (recording, waitingOrders);
    }

    private async Task<Sample> LoadPreparableSampleAsync(int sampleId, int userId, CancellationToken cancellationToken)
    {
        var sample = await _db.Samples.FirstOrDefaultAsync(s => s.Id == sampleId, cancellationToken)
            ?? throw new NotFoundException(
                MessageCodes.SampleNotFound,
                $"Sample {sampleId} not found.",
                new Dictionary<string, string> { ["sampleId"] = sampleId.ToString(CultureInfo.InvariantCulture) });

        ClosedSampleGuard.EnsureOpen(sample.Status);

        if (await _db.SamplePreparations.AnyAsync(p => p.SampleId == sampleId, cancellationToken))
            throw new BusinessRuleException(
                MessageCodes.SampleAlreadyPrepared,
                "This sample has already been prepared.");

        // Ownership Rule: once analysts are assigned to the sample's tests,
        // only one of them may prepare the sample unless reassigned.
        var assignedAnalystIds = await _db.TestOrders
            .Where(t => t.SampleId == sampleId && t.AssignedAnalystId != null && !t.IsSuperseded)
            .Select(t => t.AssignedAnalystId!.Value)
            .Distinct()
            .ToListAsync(cancellationToken);

        if (assignedAnalystIds.Count > 0 && !assignedAnalystIds.Contains(userId))
        {
            var assignedNames = await _db.Users
                .Where(u => assignedAnalystIds.Contains(u.Id))
                .OrderBy(u => u.FullName)
                .Select(u => u.FullName)
                .ToListAsync(cancellationToken);
            var assignedName = assignedNames.Count > 0 ? string.Join(", ", assignedNames) : $"User #{assignedAnalystIds[0]}";
            throw new BusinessRuleException(
                MessageCodes.SamplePreparationAssignedToAnother,
                $"This sample is assigned to {assignedName}. Only the assigned analyst may perform sample preparation, unless reassigned by an authorized Section Head.",
                new Dictionary<string, string> { ["assignedName"] = assignedName });
        }

        return sample;
    }

    // One transaction: the preparation snapshot, the signature that attests
    // to it, and the sample moving to Ready all land together or not at all.
    private async Task<SamplePreparation> CommitPreparationAsync(
        Sample sample, SamplePreparation prep, List<TestOrder> waitingOrders,
        int userId, string password, string? ipAddress, string? signatureComment, CancellationToken ct)
    {
        // Signs first - if password verification fails, nothing below is
        // written. Signed against the Sample rather than the SamplePreparation
        // because the latter has no Id until SaveChanges, and one
        // SaveChangesAsync is this codebase's atomicity boundary (same
        // ordering as SampleApprovalService.DecideAsync).
        await _signatures.SignAsync(
            userId, password, SignatureMeaning.PreparationConfirmed,
            ReviewEntityTypes.Sample, sample.Id, signatureComment, ipAddress, ct);

        sample.PreparationStatus = SamplePreparationStatus.Ready;
        _db.SamplePreparations.Add(prep);

        await _db.SaveChangesAsync(ct);

        // "Start Testing" - the person who completes preparation takes every
        // unassigned test on this sample that hasn't started yet, in the
        // laboratory sections they belong to. Tests already assigned, or past
        // Waiting, keep whoever's already on them.
        foreach (var order in waitingOrders)
            order.AssignedAnalystId = userId;
        if (waitingOrders.Count > 0)
        {
            await CompetencyOverrideLifecycle.EndAsync(_db, waitingOrders, _time.GetUtcNow().UtcDateTime,
                CompetencyOverrideEndReason.Reassigned, ct);
            await _db.SaveChangesAsync(ct);
        }

        return prep;
    }

    // What the analyst signs for, beside the audited snapshot columns: which diluent and
    // neutralizer (and which lots) the preparation used.
    private static string SignatureComment(SamplePreparation prep) =>
        PreparationMaterialService.Describe(PreparationMaterialRole.Diluent, prep.Diluent, prep.DiluentSource, prep.DiluentLotCode)
        + "; "
        + PreparationMaterialService.Describe(PreparationMaterialRole.Neutralizer, prep.Neutralizer, prep.NeutralizerSource, prep.NeutralizerLotCode);

    public async Task<bool> IsPreparedAsync(int sampleId) =>
        await _db.SamplePreparations.AnyAsync(p => p.SampleId == sampleId);

    // The lots the analyst may pick for the Item of this sample.
    public async Task<PreparationLotOptionsDto> GetLotOptionsForSampleAsync(int sampleId, int userId, CancellationToken ct = default)
    {
        var itemId = await _db.Samples.AsNoTracking().Where(s => s.Id == sampleId).Select(s => s.ItemId).FirstOrDefaultAsync(ct)
            ?? throw new BusinessRuleException(
                MessageCodes.SamplePreparationRequiresItem,
                "This sample has no Item and cannot use the preparation configuration flow.");
        var config = await _db.ItemPreparationConfigurations.AsNoTracking().FirstOrDefaultAsync(c => c.ItemId == itemId, ct)
            ?? throw new BusinessRuleException(
                MessageCodes.SamplePreparationConfigMissing,
                "This item has no preparation configuration yet.");
        return await _materials.GetLotOptionsAsync(config, userId, ct);
    }

    // The same, for the grouped path, which works from the configuration.
    public async Task<PreparationLotOptionsDto> GetLotOptionsForConfigurationAsync(int configurationId, int userId, CancellationToken ct = default)
    {
        var config = await _db.ItemPreparationConfigurations.AsNoTracking().FirstOrDefaultAsync(c => c.Id == configurationId, ct)
            ?? throw new NotFoundException(
                MessageCodes.SamplePreparationConfigNotFound,
                $"Preparation configuration {configurationId} not found.",
                new Dictionary<string, string> { ["configurationId"] = configurationId.ToString(CultureInfo.InvariantCulture) });
        return await _materials.GetLotOptionsAsync(config, userId, ct);
    }

    // ---- Grouped Test Preparation -------------------------------------
    // Only the confirm-only path groups. Manual first entry cannot: its
    // values are per-item and become that item's standing configuration,
    // so one shared form across several items would write the wrong
    // protocol. EM/After Cleaning/Water cannot either - each of those
    // samples is defined by its own room/machine/sampling-point set.

    private static readonly SampleCategory[] GroupablePreparationCategories =
    {
        SampleCategory.FinishedProduct, SampleCategory.RawMaterial, SampleCategory.PackagingMaterial
    };

    public async Task<GroupedPreparationResponse> GetGroupedPreparationAsync(
        List<int> sampleIds, int userId, CancellationToken ct = default)
    {
        var ids = (sampleIds ?? new List<int>()).Distinct().ToList();
        if (ids.Count == 0)
            return new GroupedPreparationResponse(new(), 0, new());

        var samples = await _db.Samples
            .Include(s => s.Item)
            .Where(s => ids.Contains(s.Id))
            .ToListAsync(ct);

        var preparedSampleIds = (await _db.SamplePreparations
            .Where(p => ids.Contains(p.SampleId))
            .Select(p => p.SampleId)
            .ToListAsync(ct)).ToHashSet();

        // One query for the whole selection - LoadPreparableSampleAsync does
        // this per sample, which is fine for a single confirmation but not
        // for a panel that reloads on every checkbox change.
        var assignments = await _db.TestOrders
            .Where(t => ids.Contains(t.SampleId) && t.AssignedAnalystId != null && !t.IsSuperseded)
            .Select(t => new { t.SampleId, AnalystId = t.AssignedAnalystId!.Value })
            .Distinct()
            .ToListAsync(ct);

        var assignedBySample = assignments
            .GroupBy(a => a.SampleId)
            .ToDictionary(g => g.Key, g => g.Select(a => a.AnalystId).ToList());

        var assignedAnalystIds = assignments.Select(a => a.AnalystId).Distinct().ToList();
        var analystNames = await _db.Users
            .Where(u => assignedAnalystIds.Contains(u.Id))
            .ToDictionaryAsync(u => u.Id, u => u.FullName ?? u.Username, ct);

        var itemIds = samples.Where(s => s.ItemId != null).Select(s => s.ItemId!.Value).Distinct().ToList();
        var configsByItem = await _db.ItemPreparationConfigurations
            .Where(c => itemIds.Contains(c.ItemId))
            .ToDictionaryAsync(c => c.ItemId, ct);

        var excluded = new List<ExcludedPreparationSampleDto>();
        var eligible = new List<(Sample Sample, ItemPreparationConfiguration Config, int? AnalystId, string? AnalystName)>();

        foreach (var sample in samples.OrderBy(s => s.Id))
        {
            var displayName = sample.Item?.Name ?? sample.ReferenceNumber;

            void Exclude(string reason) =>
                excluded.Add(new ExcludedPreparationSampleDto(sample.Id, sample.ReferenceNumber, displayName, reason));

            if (sample.PreparationStatus != SamplePreparationStatus.NeedsPreparation || preparedSampleIds.Contains(sample.Id))
            {
                Exclude("Already prepared.");
                continue;
            }

            if (!GroupablePreparationCategories.Contains(sample.Category))
            {
                Exclude($"{sample.Category} samples are prepared individually - their locations or sampling points are selected per sample.");
                continue;
            }

            if (sample.ItemId is null)
            {
                Exclude("This sample has no Item and cannot use the preparation configuration flow.");
                continue;
            }

            if (!configsByItem.TryGetValue(sample.ItemId.Value, out var config))
            {
                Exclude("This item has no preparation configuration yet - prepare one sample individually to record it first.");
                continue;
            }

            // Any of the sample's assigned analysts may prepare it.
            var hasAssignment = assignedBySample.TryGetValue(sample.Id, out var assignedIds);
            string NameOf(int id) => analystNames.TryGetValue(id, out var an) ? an : "User #" + id;

            if (hasAssignment && !assignedIds!.Contains(userId))
            {
                Exclude($"Assigned to {string.Join(", ", assignedIds!.Select(NameOf))} - only an assigned analyst may prepare this sample.");
                continue;
            }

            var assignedId = hasAssignment ? userId : 0;
            var assignedName = hasAssignment ? NameOf(userId) : null;

            eligible.Add((sample, config, hasAssignment ? assignedId : null, assignedName));
        }

        var groups = eligible
            .GroupBy(e => e.Config.Id)
            .Select(g =>
            {
                var config = g.First().Config;
                var item = g.First().Sample.Item;
                return new GroupedPreparationDto(
                    GroupKey: $"PREPARE|{config.Id}",
                    ConfigurationId: config.Id,
                    ItemId: config.ItemId,
                    ItemName: item?.Name ?? ("Item #" + config.ItemId),
                    ApprovalStatus: config.ApprovalStatus.ToString(),
                    Amount: config.Amount,
                    Technique: config.Technique,
                    FiltrationVolume: config.FiltrationVolume,
                    WashingVolume: config.WashingVolume,
                    Diluent: config.Diluent,
                    Neutralizer: config.Neutralizer,
                    DiluentSource: config.DiluentSource,
                    NeutralizerSource: config.NeutralizerSource,
                    NeedsMaterialMapping: PreparationMaterialService.NeedsMapping(config),
                    SampleCount: g.Count(),
                    Samples: g.Select(e => new GroupedPreparationSampleDto(
                        e.Sample.Id,
                        e.Sample.ReferenceNumber,
                        e.Sample.Item?.Name ?? e.Sample.ReferenceNumber,
                        e.Sample.BatchNumber,
                        e.Sample.Category.ToString(),
                        e.AnalystId,
                        e.AnalystName
                    )).ToList()
                );
            })
            .OrderByDescending(g => g.SampleCount)
            .ThenBy(g => g.ItemName)
            .ToList();

        return new GroupedPreparationResponse(groups, excluded.Count, excluded);
    }

    // One password entry, one ElectronicSignature per sample: each sample's
    // audit trail still points at its own signature, and each sample's
    // snapshot + status change + signature still commit inside the single
    // SaveChangesAsync that CommitPreparationAsync owns. A sample that fails
    // its own rule is skipped and reported rather than rolling back the ones
    // that succeeded - the same partial-success contract grouped incubation
    // setup already uses.
    public async Task<BatchConfirmPreparationResponse> ConfirmBatchFromConfigurationAsync(
        BatchConfirmPreparationRequest request, int userId, string? ipAddress = null, CancellationToken ct = default)
    {
        var ids = (request.SampleIds ?? new List<int>()).Distinct().ToList();
        if (ids.Count == 0)
            throw new BusinessRuleException(
                MessageCodes.SampleGroupedPreparationNoSamples,
                "No samples were selected for grouped preparation.");

        var config = await _db.ItemPreparationConfigurations.AsNoTracking().FirstOrDefaultAsync(c => c.Id == request.ConfigurationId, ct)
            ?? throw new BusinessRuleException(
                MessageCodes.SampleGroupedPreparationConfigMissing,
                "The preparation configuration for this group no longer exists.");

        // One diluent lot and one neutralizer lot for the whole group (D10): check them once
        // up front, so a bad pick fails the run before any signature instead of skipping every sample.
        await _materials.RequireLotAsync(PreparationMaterialRole.Diluent,
            PreparationMaterialService.ChoiceOf(config, PreparationMaterialRole.Diluent), request.DiluentLotId, userId, ct);
        await _materials.RequireLotAsync(PreparationMaterialRole.Neutralizer,
            PreparationMaterialService.ChoiceOf(config, PreparationMaterialRole.Neutralizer), request.NeutralizerLotId, userId, ct);

        var references = await _db.Samples
            .Where(s => ids.Contains(s.Id))
            .ToDictionaryAsync(s => s.Id, s => s.ReferenceNumber, ct);

        var succeeded = new List<BatchPreparationSuccessItem>();
        var skipped = new List<BatchPreparationSkippedItem>();
        var anySigned = false;

        foreach (var sampleId in ids)
        {
            var reference = references.TryGetValue(sampleId, out var r) ? r : ("Sample-" + sampleId);

            try
            {
                var prep = await ConfirmFromConfigurationAsync(
                    new ConfirmPreparationRequest(
                        sampleId, userId, request.Password, request.ConfigurationId, request.DiluentLotId, request.NeutralizerLotId),
                    ipAddress, ct);

                anySigned = true;
                succeeded.Add(new BatchPreparationSuccessItem(
                    sampleId, reference, prep.Id, "Preparation confirmed and signed."));
            }
            // A wrong password can only surface on the first sample that
            // reaches the signature - nothing is written yet, so fail the
            // whole run rather than leaving one failed-attempt audit row per
            // selected sample behind.
            catch (SignatureVerificationException) when (!anySigned)
            {
                throw;
            }
            catch (InvalidOperationException ex)
            {
                skipped.Add(new BatchPreparationSkippedItem(sampleId, reference, ex.Message, (ex as ICodedMessage)?.Code));
            }
        }

        return new BatchConfirmPreparationResponse(
            ids.Count, succeeded.Count, skipped.Count, succeeded, skipped);
    }
}
