using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.EmAnalytics;

public interface IEmDrawingImageReader
{
    (int Width, int Height)? ReadSize(byte[] bytes);
}

public sealed record EmAreaInput(string Name, int? SectionId);
public sealed record EmAreaDto(int Id, string Name, int? SectionId, bool ConfirmMarkers, uint Version);
public sealed record EmMarkerInput(int? RoomId, int? WaterSamplingPointId, decimal X, decimal Y, uint? Version);
public sealed record EmMarkerDto(int Id, int? RoomId, int? WaterSamplingPointId, decimal X, decimal Y, uint Version);
public sealed record EmDrawingDto(int VersionNo, string ContentType, int Width, int Height, string Sha256,
    int UploadedByUserId, DateTime UploadedAtUtc);
public sealed record EmTargetRoomDto(int Id, string Name, int? GradeId, string? GradeName, IReadOnlyList<int> SectionIds);
public sealed record EmTargetWaterPointDto(int Id, string Name, IReadOnlyList<int> SectionIds);
public sealed record EmTargetSectionDto(int Id, string Name, string Code);
public sealed record EmTargetsDto(IReadOnlyList<EmTargetRoomDto> Rooms,
    IReadOnlyList<EmTargetWaterPointDto> WaterPoints, IReadOnlyList<EmTargetSectionDto> Sections);

public sealed class EmAreaService(IMicroLimsDbContext db, IUserSectionScopeService scope,
    IFileStorageService storage, IEmDrawingImageReader images, TimeProvider time, ILogger<EmAreaService> logger)
{
    public const int MaxDrawingBytes = 20 * 1024 * 1024;

    public async Task<EmTargetsDto> GetTargetsAsync(int userId, CancellationToken ct = default)
    {
        var readable = await scope.GetReadableSectionIdsAsync(userId, ct);
        var sections = await db.DocumentSections.AsNoTracking()
            .Where(s => s.IsActive && (readable == null || readable.Contains(s.Id)))
            .OrderBy(s => s.Name).ThenBy(s => s.Id)
            .Select(s => new EmTargetSectionDto(s.Id, s.Name, s.Code))
            .ToListAsync(ct);

        var roomSections = await (from config in db.RoomTestConfigurations.AsNoTracking()
                join test in db.TestDefinitions.AsNoTracking() on config.TestCode equals test.Code
                where readable == null || readable.Contains(test.SectionId)
                select new { config.RoomId, test.SectionId })
            .Distinct()
            .ToListAsync(ct);
        var sectionsByRoom = roomSections.ToLookup(x => x.RoomId, x => x.SectionId);
        var visibleRoomIds = sectionsByRoom.Select(g => g.Key).ToArray();
        var rawRooms = await db.Rooms.AsNoTracking()
            .Where(r => readable == null || visibleRoomIds.Contains(r.Id))
            .OrderBy(r => r.Name).ThenBy(r => r.Id)
            .Select(r => new
            {
                r.Id, r.Name, r.GradeId,
                GradeName = r.Grade != null ? r.Grade.Name : null
            })
            .ToListAsync(ct);
        var rooms = rawRooms.Select(r => new EmTargetRoomDto(
            r.Id, r.Name, r.GradeId, r.GradeName,
            sectionsByRoom[r.Id].OrderBy(id => id).ToArray())).ToList();

        var pointSections = await db.WaterPointLabFrequencies.AsNoTracking()
            .Where(f => readable == null || readable.Contains(f.SectionId))
            .Select(f => new { f.WaterSamplingPointId, f.SectionId })
            .Distinct()
            .ToListAsync(ct);
        var sectionsByPoint = pointSections.ToLookup(x => x.WaterSamplingPointId, x => x.SectionId);
        var visiblePointIds = sectionsByPoint.Select(g => g.Key).ToArray();
        var rawPoints = await db.WaterSamplingPoints.AsNoTracking()
            .Where(p => readable == null || visiblePointIds.Contains(p.Id))
            .OrderBy(p => p.Code).ThenBy(p => p.Id)
            .Select(p => new { p.Id, p.Code, p.Location })
            .ToListAsync(ct);
        var waterPoints = rawPoints.Select(p => new EmTargetWaterPointDto(
            p.Id,
            string.IsNullOrWhiteSpace(p.Location) ? p.Code : $"{p.Code} — {p.Location}",
            sectionsByPoint[p.Id].OrderBy(id => id).ToArray())).ToList();

        return new EmTargetsDto(rooms, waterPoints, sections);
    }

    internal async Task<EmAreaDto> GetAreaAsync(int id, int userId, CancellationToken ct)
    {
        var area = await db.EmAreas.AsNoTracking().Where(a => a.Id == id)
            .Select(a => new EmAreaDto(a.Id, a.Name, a.SectionId, a.ConfirmMarkers, a.Version))
            .SingleOrDefaultAsync(ct) ?? throw AreaNotFound();
        var readable = await scope.GetReadableSectionIdsAsync(userId, ct);
        if (area.SectionId is int section && readable is not null && !readable.Contains(section))
            throw AccessDenied();
        return area;
    }

    public async Task<List<EmAreaDto>> ListAsync(int userId, int page, int size, CancellationToken ct = default)
    {
        var readable = await scope.GetReadableSectionIdsAsync(userId, ct);
        size = Math.Clamp(size, 1, 100);
        page = Math.Clamp(page, 1, int.MaxValue / size);
        return await db.EmAreas.AsNoTracking()
            .Where(a => a.SectionId == null || readable == null || readable.Contains(a.SectionId.Value))
            .OrderBy(a => a.Name).ThenBy(a => a.Id).Skip((page - 1) * size).Take(size)
            .Select(a => new EmAreaDto(a.Id, a.Name, a.SectionId, a.ConfirmMarkers, a.Version)).ToListAsync(ct);
    }

    public async Task<EmAreaDto> CreateAsync(EmAreaInput input, int userId, CancellationToken ct = default)
    {
        await EnsureWritableAsync(input.SectionId, userId, ct);
        var name = input.Name.Trim();
        if (name.Length is 0 or > 150)
            throw new BusinessRuleException(MessageCodes.EmAreaInvalid, "Provide an area name of 1 to 150 characters.");
        var area = new EmArea { Name = name, SectionId = input.SectionId };
        db.CurrentUserId = userId;
        db.EmAreas.Add(area);
        await db.SaveChangesAsync(ct);
        return new EmAreaDto(area.Id, area.Name, area.SectionId, area.ConfirmMarkers, area.Version);
    }

    public async Task<EmDrawingDto> UploadAsync(int areaId, byte[] bytes, int userId, CancellationToken ct = default)
    {
        string? writtenKey = null;
        try
        {
            return await UnitOfWork.RunAsync(db, async () =>
            {
                var area = await LockAreaAsync(areaId, userId, ct);
                if (bytes.Length is 0 or > MaxDrawingBytes)
                    throw new BusinessRuleException(MessageCodes.EmDrawingSize, "The drawing must be no larger than 20 MB.");

                var (contentType, extension) = DrawingType(bytes);
                var size = images.ReadSize(bytes) ??
                    throw new BusinessRuleException(MessageCodes.EmDrawingType, "The drawing must contain a valid PNG or JPEG image.");
                var next = 1 + (await db.EmAreaDrawings.AsNoTracking().Where(d => d.AreaId == areaId)
                    .Select(d => (int?)d.VersionNo).MaxAsync(ct) ?? 0);
                var sha256 = Convert.ToHexString(SHA256.HashData(bytes));
                ct.ThrowIfCancellationRequested();
                writtenKey = await storage.SaveAsync($"em-areas/{areaId}/{next}{extension}", bytes);
                var drawing = new EmAreaDrawing
                {
                    AreaId = areaId, VersionNo = next, StorageKey = writtenKey, ContentType = contentType,
                    Width = size.Width, Height = size.Height, Sha256 = sha256,
                    UploadedAtUtc = time.GetUtcNow().UtcDateTime, UploadedByUserId = userId
                };
                area.ConfirmMarkers = true;
                db.CurrentUserId = userId;
                db.EmAreaDrawings.Add(drawing);
                await db.SaveChangesAsync(ct);
                return ToDto(drawing);
            }, ct);
        }
        catch (Exception error) when (writtenKey is not null)
        {
            logger.LogError(error, "Drawing storage key {StorageKey} may have been orphaned for EM area {AreaId}",
                writtenKey, areaId);
            throw;
        }
    }

    public async Task<List<EmDrawingDto>> ListDrawingsAsync(int areaId, int userId, int page, int size, CancellationToken ct = default)
    {
        await GetAreaAsync(areaId, userId, ct);
        size = Math.Clamp(size, 1, 100);
        page = Math.Clamp(page, 1, int.MaxValue / size);
        return await db.EmAreaDrawings.AsNoTracking().Where(d => d.AreaId == areaId)
            .OrderByDescending(d => d.VersionNo).Skip((page - 1) * size).Take(size)
            .Select(d => new EmDrawingDto(d.VersionNo, d.ContentType, d.Width, d.Height, d.Sha256, d.UploadedByUserId, d.UploadedAtUtc))
            .ToListAsync(ct);
    }

    public async Task<(byte[] Bytes, string ContentType)> ReadDrawingAsync(int areaId, int version, int userId,
        CancellationToken ct = default)
    {
        await GetAreaAsync(areaId, userId, ct);
        var drawing = await db.EmAreaDrawings.AsNoTracking().Where(d => d.AreaId == areaId && d.VersionNo == version)
            .Select(d => new { d.StorageKey, d.ContentType }).SingleOrDefaultAsync(ct)
            ?? throw new NotFoundException(MessageCodes.EmDrawingNotFound, "Drawing version not found.");
        ct.ThrowIfCancellationRequested();
        return (await storage.ReadAsync(drawing.StorageKey), drawing.ContentType);
    }

    public Task<EmMarkerDto> SaveMarkerAsync(int areaId, int? markerId, EmMarkerInput input, int userId, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(db, async () =>
        {
            var area = await LockAreaAsync(areaId, userId, ct);
            if ((input.RoomId is null) == (input.WaterSamplingPointId is null) ||
                input.X is < 0 or > 1 || input.Y is < 0 or > 1)
                throw new BusinessRuleException(MessageCodes.EmMarkerInvalid, "Choose one marker target and coordinates from 0 to 1.");

            var marker = markerId is int id
                ? await db.EmMarkers.SingleOrDefaultAsync(m => m.Id == id && m.AreaId == areaId, ct)
                    ?? throw new NotFoundException(MessageCodes.EmMarkerNotFound, "Marker not found in this area.")
                : new EmMarker { AreaId = areaId };
            var members = await scope.GetMemberSectionIdsAsync(userId, ct);
            if (markerId is not null)
                await AuthorizeTargetAsync(marker.RoomId, marker.WaterSamplingPointId, area.SectionId, members, ct);
            await AuthorizeTargetAsync(input.RoomId, input.WaterSamplingPointId, area.SectionId, members, ct);
            if (await db.EmMarkers.AsNoTracking().AnyAsync(m => m.AreaId == areaId && m.Id != markerId &&
                ((input.RoomId != null && m.RoomId == input.RoomId) ||
                 (input.WaterSamplingPointId != null && m.WaterSamplingPointId == input.WaterSamplingPointId)), ct))
                throw new BusinessRuleException(MessageCodes.EmMarkerDuplicate, "The target already has a marker in this area.");

            if (markerId is null) db.EmMarkers.Add(marker);
            else if (marker.Version != input.Version)
                throw new DbUpdateConcurrencyException("The marker has been edited. Reload it and try again.");
            marker.RoomId = input.RoomId;
            marker.WaterSamplingPointId = input.WaterSamplingPointId;
            marker.X = input.X;
            marker.Y = input.Y;
            db.CurrentUserId = userId;
            await db.SaveChangesAsync(ct);
            return new EmMarkerDto(marker.Id, marker.RoomId, marker.WaterSamplingPointId, marker.X, marker.Y, marker.Version);
        }, ct);

    private async Task AuthorizeTargetAsync(int? roomTarget, int? waterTarget, int? sectionId,
        IReadOnlyList<int> members, CancellationToken ct)
    {
        if (roomTarget is int roomId)
        {
            if (!await db.Rooms.AsNoTracking().AnyAsync(r => r.Id == roomId, ct))
                throw new BusinessRuleException(MessageCodes.EmMarkerInvalid, "The marker room was not found.");
            var roomSections = from config in db.RoomTestConfigurations.AsNoTracking()
                               join test in db.TestDefinitions.AsNoTracking() on config.TestCode equals test.Code
                               where config.RoomId == roomId
                               select test.SectionId;
            if (!await roomSections.AnyAsync(section => members.Contains(section) &&
                (sectionId == null || section == sectionId), ct))
                throw AccessDenied();
        }
        if (waterTarget is int pointId)
        {
            if (!await db.WaterSamplingPoints.AsNoTracking().AnyAsync(p => p.Id == pointId, ct))
                throw new BusinessRuleException(MessageCodes.EmMarkerInvalid, "The marker water sampling point was not found.");
            if (!await db.WaterPointLabFrequencies.AsNoTracking().AnyAsync(f => f.WaterSamplingPointId == pointId &&
                members.Contains(f.SectionId) && (sectionId == null || f.SectionId == sectionId), ct))
                throw AccessDenied();
        }
    }

    public Task ConfirmMarkersAsync(int areaId, int drawingVersion, int userId, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(db, async () =>
        {
            var area = await LockAreaAsync(areaId, userId, ct);
            var latest = await db.EmAreaDrawings.AsNoTracking().Where(d => d.AreaId == areaId)
                .Select(d => (int?)d.VersionNo).MaxAsync(ct);
            if (latest != drawingVersion)
                throw new DbUpdateConcurrencyException("The area drawing has changed. Reload it and try again.");
            db.CurrentUserId = userId;
            area.ConfirmMarkers = false;
            await db.SaveChangesAsync(ct);
        }, ct);

    private async Task<EmArea> LockAreaAsync(int id, int userId, CancellationToken ct)
    {
        if (db.Database.IsRelational())
            await db.Database.ExecuteSqlInterpolatedAsync($"""SELECT 1 FROM "EmAreas" WHERE "Id" = {id} FOR UPDATE""", ct);
        var area = await db.EmAreas.SingleOrDefaultAsync(a => a.Id == id, ct) ?? throw AreaNotFound();
        await EnsureWritableAsync(area.SectionId, userId, ct);
        return area;
    }

    private async Task EnsureWritableAsync(int? sectionId, int userId, CancellationToken ct)
    {
        if (sectionId is int section && !(await scope.GetMemberSectionIdsAsync(userId, ct)).Contains(section))
            throw AccessDenied();
    }

    private static (string Type, string Extension) DrawingType(ReadOnlySpan<byte> bytes)
    {
        if (bytes.StartsWith("%PDF-"u8))
            throw new BusinessRuleException(MessageCodes.EmDrawingPdfUnsupported, "PDF drawings are unsupported. Upload PNG or JPEG.");
        if (bytes.StartsWith(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 })) return ("image/png", ".png");
        if (bytes.StartsWith(new byte[] { 255, 216, 255 })) return ("image/jpeg", ".jpg");
        throw new BusinessRuleException(MessageCodes.EmDrawingType, "Upload a PNG or JPEG drawing.");
    }

    private static EmDrawingDto ToDto(EmAreaDrawing d) =>
        new(d.VersionNo, d.ContentType, d.Width, d.Height, d.Sha256, d.UploadedByUserId, d.UploadedAtUtc);

    private static NotFoundException AreaNotFound() => new(MessageCodes.EmAreaNotFound, "EM area not found.");
    internal static CodedAccessDeniedException AccessDenied() => new(MessageCodes.EmAreaAccessDenied, "The record is outside your laboratory section.");
}
