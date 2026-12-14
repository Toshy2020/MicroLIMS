using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using MicroLIMS.API.Controllers;
using MicroLIMS.API.Extensions;
using MicroLIMS.API.Filters;
using MicroLIMS.API.Json;
using MicroLIMS.API.Middleware;
using MicroLIMS.Application.Abstractions.Security;
using MicroLIMS.Application.DTOs.Instruments;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Instruments;
using MicroLIMS.Application.Services.Instruments.FrameParsers;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Instruments;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Infrastructure.Authentication;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Persistence.Helpers;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Npgsql;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public class InstrumentReadingPostgresTests
{
    private const string JwtSigningKey =
        "MDEyMzQ1Njc4OUFCQ0RFRjAxMjM0NTY3ODlBQkNERUYwMTIzNDU2Nzg5QUJDREVGMDEyMzQ1Njc4OUFCQ0RFRg==";

    private readonly PostgresTestFixture _fixture;

    public InstrumentReadingPostgresTests(PostgresTestFixture fixture) => _fixture = fixture;

    private static IFrameParserRegistry CreateParserRegistry() =>
        new FrameParserRegistry(new IFrameParser[]
        {
            new MtSicsFrameParser(),
            new SbiFrameParser(),
            new PatternFrameParser()
        });

    private static InstrumentReadingService NewReadingService(MicroLimsDbContext db, TimeProvider? clock = null)
    {
        var effectiveTime = clock ?? TimeProvider.System;
        var labClock = new LabClock(effectiveTime, LabClock.Default.LabTimeZone);
        return new InstrumentReadingService(
            db,
            new UserSectionScopeService(db),
            CreateParserRegistry(),
            new AuditEventService(db, new DatabaseSequenceHelper(db), effectiveTime),
            labClock);
    }

    private static InstrumentFormatService NewFormatService(MicroLimsDbContext db, TimeProvider? clock = null)
    {
        var effectiveTime = clock ?? TimeProvider.System;
        var labClock = new LabClock(effectiveTime, LabClock.Default.LabTimeZone);
        var publisher = new NotificationPublisher(db, effectiveTime, null, labClock);
        var recipients = new NotificationRecipients(db, new SegregationOfDutiesGuard(db));
        var registry = CreateParserRegistry();
        return new InstrumentFormatService(
            db,
            new AuditEventService(db, new DatabaseSequenceHelper(db), effectiveTime),
            labClock,
            publisher,
            recipients,
            new FrameParserSampleTester(registry));
    }

    private async Task<(WebApplication App, HttpClient Client)> StartHostAsync()
    {
        var cs = _fixture.TestConnectionString;
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Jwt:Key"] = JwtSigningKey,
            ["Jwt:Issuer"] = "MicroLIMS",
            ["Jwt:Audience"] = "MicroLIMS.Client",
            ["ConnectionStrings:DefaultConnection"] = cs
        });

        var jwtSettings = JwtConfiguration.Resolve(builder.Configuration, builder.Environment);
        builder.Services.AddSingleton(jwtSettings);
        builder.Services.AddMicroLimsDbContext(opt => opt.UseNpgsql(cs));
        builder.Services.AddApplicationServices(builder.Configuration);
        builder.Services.AddMicroLimsJwtAuthentication(jwtSettings);
        builder.Services.AddMicroLimsAuthorization();
        builder.Services.AddMicroLimsRateLimiting(builder.Configuration);
        builder.Services.AddControllers(options =>
            {
                options.Filters.Add<ValidationFilter>();
                options.Filters.Add<MustChangePasswordFilter>();
            })
            .AddApplicationPart(typeof(AuthenticationController).Assembly)
            .AddJsonOptions(o => ApiJsonOptions.Configure(o.JsonSerializerOptions));

        var app = builder.Build();
        app.UseMiddleware<ExceptionMiddleware>();
        app.UseRouting();
        app.UseAuthentication();
        app.UseAuthorization();
        app.UseMicroLimsAuditPipeline();
        app.UseRateLimiter();
        app.MapControllers();

        await app.StartAsync();
        return (app, app.GetTestClient());
    }

    private async Task<(int UserId, string Token)> CreateUserInSectionAsync(
        WebApplication app,
        RoleType roleType,
        int sectionId,
        int departmentId)
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        int userId;
        int roleId;
        string roleName;
        int permVersion;

        await using (var arrangeDb = _fixture.CreateDbContext())
        {
            // Never attach users to the shared seeded QA system role (which holds AccessReview.Sign).
            var role = roleType == RoleType.Qa
                ? null
                : await arrangeDb.Roles.AsNoTracking()
                    .FirstOrDefaultAsync(r => r.Type == roleType && r.IsSystemRole)
                    ?? await arrangeDb.Roles.AsNoTracking().FirstOrDefaultAsync(r => r.Type == roleType);

            if (role is null)
            {
                role = new Role
                {
                    Name = roleType == RoleType.Qa ? $"QA-{uid}" : roleType.ToString(),
                    Type = roleType,
                    IsSystemRole = roleType != RoleType.Qa,
                    IsActive = true
                };
                arrangeDb.Roles.Add(role);
                await arrangeDb.SaveChangesAsync();

                if (roleType == RoleType.Qa)
                {
                    // Leave out AccessReview.Sign on the shared fixture so later AccessReviewPostgresTests stay isolated.
                    var qaPerms = await arrangeDb.Permissions
                        .Where(p => p.Code != PermissionConstants.AccessReviewSign
                                    && PermissionConstants.QaGrants.Contains(p.Code))
                        .Select(p => p.Id)
                        .ToListAsync();
                    foreach (var permId in qaPerms)
                        arrangeDb.RolePermissions.Add(new RolePermission { RoleId = role.Id, PermissionId = permId });
                    await arrangeDb.SaveChangesAsync();
                }
            }

            roleId = role.Id;
            roleName = role.Type.ToString();
            permVersion = role.PermissionVersion;

            var user = new User
            {
                FullName = $"Test {roleType} {uid}",
                Username = $"rd_{roleType}_{uid}".ToLowerInvariant(),
                PasswordHash = TestPasswords.Hash("ReadingTest1!"),
                RoleId = roleId,
                IsActive = true
            };
            arrangeDb.Users.Add(user);
            await arrangeDb.SaveChangesAsync();

            arrangeDb.UserOrgMemberships.Add(new UserOrgMembership
            {
                UserId = user.Id,
                DepartmentId = departmentId,
                SectionId = sectionId
            });
            await arrangeDb.SaveChangesAsync();
            userId = user.Id;
        }

        await using var scope = app.Services.CreateAsyncScope();
        var perms = await scope.ServiceProvider.GetRequiredService<PermissionService>().GetPermissionCodesForRoleAsync(roleId);
        var tokenService = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        var token = tokenService.IssueToken(userId.ToString(), roleName, perms, roleId, permVersion);
        return (userId, token);
    }

    private async Task<(int EquipmentId, int FormatId, int FormatVersionId)> SeedBalanceWithFormatAsync(
        string parserKey,
        string configJson = "{}",
        int? sectionId = null)
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        var targetSectionId = sectionId ?? _fixture.SeededSectionId;

        await using var arrangeDb = _fixture.CreateDbContext();
        var format = new InstrumentFormat
        {
            Name = $"Fmt-{parserKey}-{uid}",
            Kind = InstrumentFormatKind.Frame,
            IsActive = true,
            CreatedAtUtc = new DateTime(2026, 11, 20, 8, 0, 0, DateTimeKind.Utc),
            CreatedByUserId = _fixture.SeededUserId
        };
        var version = new InstrumentFormatVersion
        {
            VersionNo = 1,
            ParserKey = parserKey,
            ConfigJson = configJson,
            CreatedAtUtc = new DateTime(2026, 11, 20, 8, 0, 0, DateTimeKind.Utc),
            CreatedByUserId = _fixture.SeededUserId
        };
        format.Versions.Add(version);
        arrangeDb.InstrumentFormats.Add(format);
        await arrangeDb.SaveChangesAsync();

        var equipment = new Equipment
        {
            Name = $"Balance {uid}",
            Code = $"BAL-{uid}",
            Type = EquipmentType.Balance,
            SectionId = targetSectionId,
            InstrumentFormatId = format.Id
        };
        arrangeDb.Equipment.Add(equipment);
        await arrangeDb.SaveChangesAsync();

        return (equipment.Id, format.Id, version.Id);
    }

    private async Task<(int DepartmentId, int SectionId)> SeedOtherLabAsync()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        await using var arrangeDb = _fixture.CreateDbContext();
        var dept = new DocumentDepartment
        {
            Name = $"Other Dept {uid}",
            Code = $"OD-{uid}".ToUpperInvariant(),
            IsActive = true
        };
        arrangeDb.DocumentDepartments.Add(dept);
        await arrangeDb.SaveChangesAsync();

        var section = new DocumentSection
        {
            Name = $"Other Lab {uid}",
            Code = $"OL-{uid}".ToUpperInvariant(),
            DepartmentId = dept.Id,
            IsActive = true
        };
        arrangeDb.DocumentSections.Add(section);
        await arrangeDb.SaveChangesAsync();

        return (dept.Id, section.Id);
    }

    private async Task<int> SeedUserInLabAsync(RoleType roleType, int departmentId, int sectionId)
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        await using var arrangeDb = _fixture.CreateDbContext();
        var roleId = await arrangeDb.Roles.AsNoTracking()
            .Where(r => r.Type == roleType)
            .OrderBy(r => r.Id)
            .Select(r => r.Id)
            .FirstAsync();

        var user = new User
        {
            FullName = $"Lab User {uid}",
            Username = $"lu_{uid}",
            PasswordHash = TestPasswords.Hash("ReadingTest1!"),
            RoleId = roleId,
            IsActive = true
        };
        arrangeDb.Users.Add(user);
        await arrangeDb.SaveChangesAsync();

        arrangeDb.UserOrgMemberships.Add(new UserOrgMembership
        {
            UserId = user.Id,
            DepartmentId = departmentId,
            SectionId = sectionId
        });
        await arrangeDb.SaveChangesAsync();
        return user.Id;
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INS-018")]
    public async Task SubmitFrameAsync_stores_valid_mt_sics_and_sbi_frames_with_hash_precision_and_audit()
    {
        var clock = new FixedTimeProvider(new DateTimeOffset(2026, 11, 25, 10, 30, 0, TimeSpan.Zero));
        var (mtEqId, _, mtVersionId) = await SeedBalanceWithFormatAsync("mt-sics");
        var (sbiEqId, _, sbiVersionId) = await SeedBalanceWithFormatAsync("sbi");
        var analystId = await SeedUserInLabAsync(RoleType.Analyst, _fixture.SeededDepartmentId, _fixture.SeededSectionId);

        var mtBytes = Encoding.ASCII.GetBytes("S S   12.3456789012 g\r\n");
        var sbiBytes = Encoding.ASCII.GetBytes("N     + 123.4567 g  \r\n");
        var expectedMtSha = Convert.ToHexString(SHA256.HashData(mtBytes)).ToLowerInvariant();
        var expectedSbiSha = Convert.ToHexString(SHA256.HashData(sbiBytes)).ToLowerInvariant();

        InstrumentReadingDto mtDto;
        InstrumentReadingDto sbiDto;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewReadingService(actDb, clock);
            mtDto = await svc.SubmitFrameAsync(mtEqId, mtBytes, InstrumentRoute.Browser, analystId, agentId: null);
            sbiDto = await svc.SubmitFrameAsync(sbiEqId, sbiBytes, InstrumentRoute.Browser, analystId, agentId: null);
        }

        await using (var assertDb = _fixture.CreateDbContext())
        {
            var mtRow = await assertDb.InstrumentReadings.AsNoTracking().SingleAsync(r => r.Id == mtDto.Id);
            Assert.Equal(mtEqId, mtRow.EquipmentId);
            Assert.Equal(InstrumentReadingKind.Weight, mtRow.Kind);
            Assert.Equal(InstrumentRoute.Browser, mtRow.Route);
            Assert.Null(mtRow.AgentId);
            Assert.Equal(analystId, mtRow.SubmittedByUserId);
            Assert.Equal(mtBytes, mtRow.RawFrame);
            Assert.Equal(expectedMtSha, mtRow.RawSha256);
            Assert.Equal(mtVersionId, mtRow.FormatVersionId);
            Assert.Equal(InstrumentParseStatus.Ok, mtRow.ParseStatus);
            Assert.Equal("12.3456789012", mtRow.ValueText);
            Assert.Equal(12.3456789012m, mtRow.Value);
            Assert.Equal("g", mtRow.Unit);
            Assert.Equal(clock.GetUtcNow().UtcDateTime, mtRow.ReceivedAtUtc);

            var sbiRow = await assertDb.InstrumentReadings.AsNoTracking().SingleAsync(r => r.Id == sbiDto.Id);
            Assert.Equal(sbiEqId, sbiRow.EquipmentId);
            Assert.Equal(InstrumentRoute.Browser, sbiRow.Route);
            Assert.Equal(sbiVersionId, sbiRow.FormatVersionId);
            Assert.Equal(expectedSbiSha, sbiRow.RawSha256);
            Assert.Equal(InstrumentParseStatus.Ok, sbiRow.ParseStatus);
            Assert.Equal("+123.4567", sbiRow.ValueText);
            Assert.Equal(123.4567m, sbiRow.Value);
            Assert.Equal("g", sbiRow.Unit);

            var audits = await assertDb.AuditLogs.AsNoTracking()
                .Where(a => a.ActionCode == "INSTRUMENT_READING_SUBMITTED"
                            && (a.EntityId == mtDto.Id.ToString() || a.EntityId == sbiDto.Id.ToString()))
                .ToListAsync();
            Assert.Equal(2, audits.Count);
            Assert.All(audits, a =>
            {
                Assert.Equal(ActorType.User, a.ActorType);
                Assert.Equal(analystId, a.UserId);
                Assert.Equal(nameof(InstrumentReading), a.EntityName);
                Assert.Equal(clock.GetUtcNow().UtcDateTime, a.Timestamp);
            });
        }
    }

    [PostgresFact]
    public async Task SubmitFrameAsync_stores_unreadable_and_unstable_frames_with_raw_bytes_intact()
    {
        var (eqId, _, versionId) = await SeedBalanceWithFormatAsync("mt-sics");
        var analystId = await SeedUserInLabAsync(RoleType.Analyst, _fixture.SeededDepartmentId, _fixture.SeededSectionId);

        var unreadableBytes = new byte[] { 0x02, 0x47, 0x41, 0x52, 0x42, 0x41, 0x47, 0x45, 0x03 };
        var unstableBytes = Encoding.ASCII.GetBytes("S D   10.5000 g\r\n");

        InstrumentReadingDto unreadableDto;
        InstrumentReadingDto unstableDto;
        await using (var actDb = _fixture.CreateDbContext())
        {
            var svc = NewReadingService(actDb);
            unreadableDto = await svc.SubmitFrameAsync(eqId, unreadableBytes, InstrumentRoute.Browser, analystId, agentId: null);
            unstableDto = await svc.SubmitFrameAsync(eqId, unstableBytes, InstrumentRoute.Browser, analystId, agentId: null);
        }

        await using (var assertDb = _fixture.CreateDbContext())
        {
            var unreadableRow = await assertDb.InstrumentReadings.AsNoTracking().SingleAsync(r => r.Id == unreadableDto.Id);
            Assert.Equal(InstrumentParseStatus.Unreadable, unreadableRow.ParseStatus);
            Assert.Equal(unreadableBytes, unreadableRow.RawFrame);
            Assert.Equal(versionId, unreadableRow.FormatVersionId);
            Assert.Null(unreadableRow.Value);

            var unstableRow = await assertDb.InstrumentReadings.AsNoTracking().SingleAsync(r => r.Id == unstableDto.Id);
            Assert.Equal(InstrumentParseStatus.Unstable, unstableRow.ParseStatus);
            Assert.Equal(unstableBytes, unstableRow.RawFrame);
            Assert.Equal(10.5000m, unstableRow.Value);
        }
    }

    [PostgresFact]
    public async Task User_from_another_lab_is_refused_and_http_enforces_sod_for_qa_and_admin()
    {
        var (eqId, _, _) = await SeedBalanceWithFormatAsync("mt-sics");
        var (otherDeptId, otherSectionId) = await SeedOtherLabAsync();
        var otherLabAnalystId = await SeedUserInLabAsync(RoleType.Analyst, otherDeptId, otherSectionId);

        await using (var actDb = _fixture.CreateDbContext())
        {
            var svc = NewReadingService(actDb);
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
                svc.SubmitFrameAsync(eqId, Encoding.ASCII.GetBytes("S S 5.00 g\r\n"), InstrumentRoute.Browser, otherLabAnalystId, null));

            await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
                svc.ListRecentAsync(eqId, 20, otherLabAnalystId));
        }

        await using (var assertDb = _fixture.CreateDbContext())
        {
            Assert.False(await assertDb.InstrumentReadings.AsNoTracking().AnyAsync(r => r.EquipmentId == eqId));
        }

        var (app, client) = await StartHostAsync();
        await using var _ = app;

        var (_, seededAnalystToken) = await CreateUserInSectionAsync(app, RoleType.Analyst, _fixture.SeededSectionId, _fixture.SeededDepartmentId);
        var (_, qaToken) = await CreateUserInSectionAsync(app, RoleType.Qa, _fixture.SeededSectionId, _fixture.SeededDepartmentId);
        var (_, adminToken) = await CreateUserInSectionAsync(app, RoleType.SystemAdministrator, _fixture.SeededSectionId, _fixture.SeededDepartmentId);
        var (_, otherLabToken) = await CreateUserInSectionAsync(app, RoleType.Analyst, otherSectionId, otherDeptId);

        var payload = new SubmitInstrumentFrameRequest(eqId, FrameText: "S S 4.2500 g\r\n");

        foreach (var refusedToken in new[] { qaToken, adminToken, otherLabToken })
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, "/api/instrument-readings/frame")
            {
                Content = JsonContent.Create(payload)
            };
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", refusedToken);
            var resp = await client.SendAsync(req);
            Assert.Equal(HttpStatusCode.Forbidden, resp.StatusCode);
        }

        using (var listDenied = new HttpRequestMessage(HttpMethod.Get, $"/api/instrument-readings?equipmentId={eqId}&take=10"))
        {
            listDenied.Headers.Authorization = new AuthenticationHeaderValue("Bearer", otherLabToken);
            Assert.Equal(HttpStatusCode.Forbidden, (await client.SendAsync(listDenied)).StatusCode);
        }

        using (var postOk = new HttpRequestMessage(HttpMethod.Post, "/api/instrument-readings/frame")
               {
                   Content = JsonContent.Create(payload)
               })
        {
            postOk.Headers.Authorization = new AuthenticationHeaderValue("Bearer", seededAnalystToken);
            var postResp = await client.SendAsync(postOk);
            Assert.Equal(HttpStatusCode.OK, postResp.StatusCode);
        }

        using (var getOk = new HttpRequestMessage(HttpMethod.Get, $"/api/instrument-readings?equipmentId={eqId}&take=10"))
        {
            getOk.Headers.Authorization = new AuthenticationHeaderValue("Bearer", seededAnalystToken);
            var getResp = await client.SendAsync(getOk);
            Assert.Equal(HttpStatusCode.OK, getResp.StatusCode);
        }

        await using (var assertDb = _fixture.CreateDbContext())
        {
            var rows = await assertDb.InstrumentReadings.AsNoTracking().Where(r => r.EquipmentId == eqId).ToListAsync();
            Assert.Single(rows);
            Assert.Equal(4.2500m, rows[0].Value);
        }
    }

    [PostgresFact]
    public async Task ListRecentAsync_returns_newest_first_and_caps_at_20()
    {
        var (eqId, _, _) = await SeedBalanceWithFormatAsync("mt-sics");
        var analystId = await SeedUserInLabAsync(RoleType.Analyst, _fixture.SeededDepartmentId, _fixture.SeededSectionId);
        var baseTime = new DateTimeOffset(2026, 11, 25, 12, 0, 0, TimeSpan.Zero);

        var createdIds = new List<int>();
        for (var i = 1; i <= 25; i++)
        {
            var clock = new FixedTimeProvider(baseTime.AddSeconds(i));
            await using var actDb = _fixture.CreateDbContext(clock);
            var svc = NewReadingService(actDb, clock);
            var dto = await svc.SubmitFrameAsync(
                eqId,
                Encoding.ASCII.GetBytes($"S S {i:0.0000} g\r\n"),
                InstrumentRoute.Browser,
                analystId,
                agentId: null);
            createdIds.Add(dto.Id);
        }

        await using var assertDb = _fixture.CreateDbContext();
        var querySvc = NewReadingService(assertDb);
        var recent = await querySvc.ListRecentAsync(eqId, take: 50, analystId);

        Assert.Equal(20, recent.Count);
        var expectedIds = createdIds.AsEnumerable().Reverse().Take(20).ToList();
        Assert.Equal(expectedIds, recent.Select(r => r.Id).ToList());
        Assert.Equal(25.0000m, recent[0].Value);
        Assert.Equal(6.0000m, recent[^1].Value);
    }

    [PostgresFact]
    public async Task InstrumentReadings_and_InstrumentReadingUses_reject_update_delete_and_truncate_by_trigger()
    {
        var (eqId, _, _) = await SeedBalanceWithFormatAsync("mt-sics");
        var analystId = await SeedUserInLabAsync(RoleType.Analyst, _fixture.SeededDepartmentId, _fixture.SeededSectionId);

        int readingId;
        await using (var actDb = _fixture.CreateDbContext())
        {
            var svc = NewReadingService(actDb);
            var dto = await svc.SubmitFrameAsync(
                eqId,
                Encoding.ASCII.GetBytes("S S 2.5000 g\r\n"),
                InstrumentRoute.Browser,
                analystId,
                agentId: null);
            readingId = dto.Id;
        }

        int useId;
        await using (var useDb = _fixture.CreateDbContext())
        {
            var use = new InstrumentReadingUse
            {
                ReadingId = readingId,
                TargetEntity = "HplcSampleReplicate",
                TargetId = 999,
                FieldKey = "ActualWeightMg",
                UsedByUserId = analystId,
                UsedAtUtc = new DateTime(2026, 11, 25, 13, 0, 0, DateTimeKind.Utc)
            };
            useDb.InstrumentReadingUses.Add(use);
            await useDb.SaveChangesAsync();
            useId = use.Id;
        }

        await using var db = _fixture.CreateDbContext();

        var updReadingEx = await Assert.ThrowsAsync<PostgresException>(() =>
            db.Database.ExecuteSqlInterpolatedAsync($"UPDATE \"InstrumentReadings\" SET \"Unit\" = 'mg' WHERE \"Id\" = {readingId}"));
        Assert.Contains("append-only", updReadingEx.MessageText, StringComparison.OrdinalIgnoreCase);

        var delReadingEx = await Assert.ThrowsAsync<PostgresException>(() =>
            db.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM \"InstrumentReadings\" WHERE \"Id\" = {readingId}"));
        Assert.Contains("append-only", delReadingEx.MessageText, StringComparison.OrdinalIgnoreCase);

        var truncReadingEx = await Assert.ThrowsAsync<PostgresException>(() =>
            db.Database.ExecuteSqlRawAsync("TRUNCATE TABLE \"InstrumentReadings\""));
        Assert.Contains("TRUNCATE", truncReadingEx.MessageText, StringComparison.OrdinalIgnoreCase);

        var updUseEx = await Assert.ThrowsAsync<PostgresException>(() =>
            db.Database.ExecuteSqlInterpolatedAsync($"UPDATE \"InstrumentReadingUses\" SET \"FieldKey\" = 'Tampered' WHERE \"Id\" = {useId}"));
        Assert.Contains("append-only", updUseEx.MessageText, StringComparison.OrdinalIgnoreCase);

        var delUseEx = await Assert.ThrowsAsync<PostgresException>(() =>
            db.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM \"InstrumentReadingUses\" WHERE \"Id\" = {useId}"));
        Assert.Contains("append-only", delUseEx.MessageText, StringComparison.OrdinalIgnoreCase);

        var truncUseEx = await Assert.ThrowsAsync<PostgresException>(() =>
            db.Database.ExecuteSqlRawAsync("TRUNCATE TABLE \"InstrumentReadingUses\""));
        Assert.Contains("TRUNCATE", truncUseEx.MessageText, StringComparison.OrdinalIgnoreCase);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INS-018")]
    public async Task Reading_used_once_under_concurrency()
    {
        var (eqId, _, _) = await SeedBalanceWithFormatAsync("mt-sics");
        var analystId = await SeedUserInLabAsync(RoleType.Analyst, _fixture.SeededDepartmentId, _fixture.SeededSectionId);

        int readingId;
        await using (var arrangeDb = _fixture.CreateDbContext())
        {
            var svc = NewReadingService(arrangeDb);
            var dto = await svc.SubmitFrameAsync(
                eqId,
                Encoding.ASCII.GetBytes("S S 7.5000 g\r\n"),
                InstrumentRoute.Browser,
                analystId,
                agentId: null);
            readingId = dto.Id;
        }

        await using var dbA = _fixture.CreateDbContext();
        await using var dbB = _fixture.CreateDbContext();

        var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        async Task<bool> TryUseAsync(MicroLimsDbContext db, int targetId)
        {
            await gate.Task;
            db.CurrentUserId = analystId;
            db.InstrumentReadingUses.Add(new InstrumentReadingUse
            {
                ReadingId = readingId,
                TargetEntity = "HplcSampleReplicate",
                TargetId = targetId,
                FieldKey = "ActualWeightMg",
                UsedByUserId = analystId,
                UsedAtUtc = new DateTime(2026, 11, 25, 14, 0, 0, DateTimeKind.Utc)
            });

            try
            {
                await db.SaveChangesAsync();
                return true;
            }
            catch (DbUpdateException ex) when (ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
            {
                return false;
            }
        }

        var taskA = TryUseAsync(dbA, 101);
        var taskB = TryUseAsync(dbB, 102);
        gate.SetResult();
        var outcomes = await Task.WhenAll(taskA, taskB);

        Assert.Equal(1, outcomes.Count(o => o));
        Assert.Equal(1, outcomes.Count(o => !o));

        await using var assertDb = _fixture.CreateDbContext();
        var uses = await assertDb.InstrumentReadingUses.AsNoTracking()
            .Where(u => u.ReadingId == readingId)
            .ToListAsync();
        Assert.Single(uses);
    }

    [PostgresFact]
    public async Task InstrumentFormatService_TestAsync_delegates_frame_parsers_via_DI_registry()
    {
        var (app, _) = await StartHostAsync();
        await using var _ = app;

        await using var scope = app.Services.CreateAsyncScope();
        var formatSvc = scope.ServiceProvider.GetRequiredService<InstrumentFormatService>();

        var mtResults = await formatSvc.TestAsync(
            new FormatTestDraft(InstrumentFormatKind.Frame, "mt-sics", "{}"),
            [
                Encoding.ASCII.GetBytes("S S 12.3450 g\r\n"),
                Encoding.ASCII.GetBytes("S +\r\n"),
                Encoding.ASCII.GetBytes("ES\r\n")
            ]);
        Assert.Equal(3, mtResults.Count);
        Assert.True(mtResults[0].Succeeded);
        Assert.Equal(12.3450m, mtResults[0].Value);
        Assert.Equal("Overload", mtResults[1].Status);
        Assert.Equal("DeviceError", mtResults[2].Status);

        var sbiResults = await formatSvc.TestAsync(
            new FormatTestDraft(InstrumentFormatKind.Frame, "sbi", "{}"),
            [
                Encoding.ASCII.GetBytes("N     +  12.3456 g  \r\n"),
                Encoding.ASCII.GetBytes("      +  12.3456    \r\n")
            ]);
        Assert.Equal(2, sbiResults.Count);
        Assert.True(sbiResults[0].Succeeded);
        Assert.Equal(12.3456m, sbiResults[0].Value);
        Assert.False(sbiResults[1].Succeeded);
        Assert.Equal("Unstable", sbiResults[1].Status);

        var patternResults = await formatSvc.TestAsync(
            new FormatTestDraft(
                InstrumentFormatKind.Frame,
                "pattern",
                "{\"regex\":\"^PH:(?<value>\\\\d+\\\\.\\\\d+)\\\\s+(?<unit>pH)$\"}"),
            [Encoding.ASCII.GetBytes("PH:7.01 pH\r\n")]);
        Assert.Single(patternResults);
        Assert.True(patternResults[0].Succeeded);
        Assert.Equal(7.01m, patternResults[0].Value);
        Assert.Equal("pH", patternResults[0].Unit);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INS-018")]
    public async Task Agent_route_records_reading_with_system_audit_and_refuses_unlinked_equipment()
    {
        var clock = new FixedTimeProvider(new DateTimeOffset(2026, 11, 25, 15, 0, 0, TimeSpan.Zero));
        var (bal1Id, _, _) = await SeedBalanceWithFormatAsync("mt-sics");
        var (bal2Id, _, _) = await SeedBalanceWithFormatAsync("sbi");
        var (unlinkedId, _, _) = await SeedBalanceWithFormatAsync("mt-sics");

        int agentId;
        string agentCode;
        await using (var arrangeDb = _fixture.CreateDbContext())
        {
            var uid = Guid.NewGuid().ToString("N")[..8];
            var agent = new InstrumentAgent
            {
                Code = $"AGT-{uid}",
                Name = $"Agent {uid}",
                EquipmentId = bal1Id,
                SectionId = _fixture.SeededSectionId,
                TimeZoneId = "Africa/Cairo",
                KeyHash = $"hash-{uid}",
                KeyPrefix = uid[..4],
                IsActive = true,
                CreatedAt = clock.GetUtcNow().UtcDateTime,
                CreatedByUserId = _fixture.SeededUserId
            };
            arrangeDb.InstrumentAgents.Add(agent);
            await arrangeDb.SaveChangesAsync();

            arrangeDb.InstrumentAgentEquipments.Add(new InstrumentAgentEquipment
            {
                InstrumentAgentId = agent.Id,
                EquipmentId = bal2Id,
                AddedAtUtc = clock.GetUtcNow().UtcDateTime,
                AddedByUserId = _fixture.SeededUserId
            });
            await arrangeDb.SaveChangesAsync();

            agentId = agent.Id;
            agentCode = agent.Code;
        }

        InstrumentReadingDto dto;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewReadingService(actDb, clock);
            dto = await svc.SubmitFrameAsync(
                bal2Id,
                Encoding.ASCII.GetBytes("N     +   5.1234 g  \r\n"),
                InstrumentRoute.Agent,
                userId: null,
                agentId: agentId);

            var unlinkedEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.SubmitFrameAsync(
                    unlinkedId,
                    Encoding.ASCII.GetBytes("S S 1.00 g\r\n"),
                    InstrumentRoute.Agent,
                    userId: null,
                    agentId: agentId));
            Assert.Equal(MessageCodes.InstrumentReadingAgentEquipmentNotLinked, unlinkedEx.Code);
        }

        await using (var assertDb = _fixture.CreateDbContext())
        {
            var row = await assertDb.InstrumentReadings.AsNoTracking().SingleAsync(r => r.Id == dto.Id);
            Assert.Equal(InstrumentRoute.Agent, row.Route);
            Assert.Equal(agentId, row.AgentId);
            Assert.Null(row.SubmittedByUserId);
            Assert.Equal(5.1234m, row.Value);

            var audit = await assertDb.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.ActionCode == "INSTRUMENT_READING_SUBMITTED" && a.EntityId == dto.Id.ToString());
            Assert.Equal(ActorType.System, audit.ActorType);
            Assert.Equal($"InstrumentAgent:{agentCode}", audit.SystemProcessName);
            Assert.Null(audit.UserId);
        }
    }
}
