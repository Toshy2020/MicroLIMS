using MicroLIMS.Application.Services.SystemSettings;
using MicroLIMS.Application.DTOs;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;

using MicroLIMS.Application.Services.SignatureRequests;

namespace MicroLIMS.Application.Services;

public class ElectronicSignatureService : IElectronicSignatureService
{
    // Signature failures deliberately never lock the account (see below),
    // so without a limit here every signature endpoint was an unlimited
    // password-guessing oracle for anyone holding a signed-in session.
    // After this many failures in the window, further attempts are refused
    // without the password being checked; the login account is untouched.
    public const int MaxFailedAttempts = 5;
    public static readonly TimeSpan FailedAttemptWindow = TimeSpan.FromMinutes(15);

    private const string AuditEntityName = "ElectronicSignature";
    private const string FailedAction = "SignatureFailed";
    private const string ThrottledAction = "SignatureThrottled";

    // A refused signature must still count towards the throttle when the
    // command it was signing is rolled back - see UnitOfWork.
    internal static bool IsRefusedAttemptRecord(AuditLog entry) =>
        entry.EntityName == AuditEntityName && (entry.Action == FailedAction || entry.Action == ThrottledAction);

    private readonly IMicroLimsDbContext _db;
    private readonly TimeProvider _time;
    private readonly ISystemSettingsReader? _settings;

    public ElectronicSignatureService(IMicroLimsDbContext db, TimeProvider? timeProvider = null, ISystemSettingsReader? settings = null)
    {
        _settings = settings;
        _time = timeProvider ?? TimeProvider.System;
        _db = db;
    }

    public async Task<ElectronicSignature> SignAsync(int userId, string password, SignatureMeaning meaning, string entityType, int entityId, string? comment, string? ipAddress, CancellationToken ct = default)
    {
        var user = await VerifyAsync(userId, password, meaning, entityType, entityId, ct);

        var signature = new ElectronicSignature
        {
            UserId = user.Id,
            UserFullNameSnapshot = user.FullName,
            UsernameSnapshot = user.Username,
            RoleSnapshot = user.Role?.Type.ToString() ?? "Unknown",
            RoleNameSnapshot = user.Role?.Name,
            MeaningOfSignature = meaning,
            EntityType = entityType,
            EntityId = entityId,
            SignedAt = _time.GetUtcNow().UtcDateTime,
            Comment = comment,
            IpAddress = ipAddress
        };
        _db.ElectronicSignatures.Add(signature);
        return signature;
    }

    public Task VerifyPasswordAsync(int userId, string password, SignatureMeaning meaning, string entityType, int entityId, CancellationToken ct = default) =>
        VerifyAsync(userId, password, meaning, entityType, entityId, ct);

    private async Task<User> VerifyAsync(int userId, string password, SignatureMeaning meaning, string entityType, int entityId, CancellationToken ct)
    {
        var maxFailedAttempts = await _settings.GetIntOrDefaultAsync(SystemSettingKeys.SignatureMaxFailedAttempts, ct);
        var failedAttemptWindow = TimeSpan.FromMinutes(await _settings.GetIntOrDefaultAsync(SystemSettingKeys.SignatureWindowMinutes, ct));
        var windowStart = _time.GetUtcNow().UtcDateTime - failedAttemptWindow;
        var recentFailures = await _db.AuditLogs.CountAsync(a =>
            a.EntityName == AuditEntityName && a.Action == FailedAction
            && a.UserId == userId && a.Timestamp >= windowStart, ct);
        if (recentFailures >= maxFailedAttempts)
        {
            _db.AuditLogs.Add(new AuditLog
            {
                EntityName = AuditEntityName,
                EntityId = $"{entityType}:{entityId}",
                Action = ThrottledAction,
                UserId = userId,
                NewValue = $"Signature attempt ({meaning}) for {entityType} #{entityId} refused: {recentFailures} failed attempts in the last {failedAttemptWindow.TotalMinutes:0} minutes.",
                TestOrderId = entityType == "TestOrder" ? entityId : null
            });
            await _db.SaveChangesAsync(ct);
            throw new SignatureVerificationException(
                $"Too many failed signature attempts. Wait {failedAttemptWindow.TotalMinutes:0} minutes, then try again. The signature was not applied.");
        }

        var user = await _db.Users.Include(u => u.Role).FirstOrDefaultAsync(u => u.Id == userId, ct);

        // Same generic failure for "no such user", "inactive", "locked",
        // and "wrong password" - a signature failure must not leak which
        // of those it was, same reasoning as the login endpoint.
        if (user is null || !user.IsActive || user.IsLockedAt(_time.GetUtcNow().UtcDateTime) || !BCrypt.Net.BCrypt.Verify(password, user.PasswordHash))
        {
            // Deliberately NOT touching FailedLoginAttempts/LockedUntil -
            // a mistyped signature must not lock someone out of the whole
            // system mid-workflow. Still audit the failed attempt on its
            // own, independent of whatever the caller was about to do.
            _db.AuditLogs.Add(new AuditLog
            {
                EntityName = AuditEntityName,
                EntityId = $"{entityType}:{entityId}",
                Action = FailedAction,
                UserId = userId,
                NewValue = $"Failed signature attempt ({meaning}) for {entityType} #{entityId}.",
                TestOrderId = entityType == "TestOrder" ? entityId : null
            });
            await _db.SaveChangesAsync(ct);
            throw new SignatureVerificationException("Password verification failed. The signature was not applied.");
        }

        return user;
    }

    // The signature trail for a record, oldest first. A trail shown to a user goes through
    // SignatureRequestService.GetRecordTrailAsync, which adds what that reader may see.
    public Task<List<SignatureDto>> GetTrailAsync(string entityType, int entityId) =>
        ReadTrailAsync(_db, entityType, entityId, null);

    internal static Task<List<SignatureDto>> ReadTrailAsync(
        IMicroLimsDbContext db, string entityType, int entityId, IQueryable<SignatureRequest>? readerRequests,
        CancellationToken ct = default) =>
        (entityType switch
        {
            ReviewEntityTypes.Sample => db.SignaturesOfSample(entityId, readerRequests),
            nameof(IdentificationAttempt) => db.SignaturesOfAttempt(entityId),
            nameof(MonitoringOccurrence) or nameof(MonitoringDeviation) =>
                db.SignaturesOfTarget(entityType, entityId, readerRequests),
            _ => db.ElectronicSignatures.Where(s => s.EntityType == entityType && s.EntityId == entityId)
        })
            .OrderBy(s => s.SignedAt)
            .Select(s => new SignatureDto(s.UserFullNameSnapshot, s.UsernameSnapshot, s.RoleNameSnapshot ?? s.RoleSnapshot, s.MeaningOfSignature.ToString(), s.SignedAt, s.Comment, s.EntityType))
            .ToListAsync(ct);
}
