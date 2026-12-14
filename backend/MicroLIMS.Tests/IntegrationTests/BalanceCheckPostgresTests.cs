using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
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
using MicroLIMS.Application.Interfaces;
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
public class BalanceCheckPostgresTests
{
    private const string JwtSigningKey =
        "MDEyMzQ1Njc4OUFCQ0RFRjAxMjM0NTY3ODlBQkNERUYwMTIzNDU2Nzg5QUJDREVGMDEyMzQ1Njc4OUFCQ0RFRg==";

    private readonly PostgresTestFixture _fixture;

    public BalanceCheckPostgresTests(PostgresTestFixture fixture) => _fixture = fixture;

    private sealed class MutableTimeProvider(DateTimeOffset utcNow) : TimeProvider
    {
        public DateTimeOffset CurrentUtc { get; set; } = utcNow;
        public override DateTimeOffset GetUtcNow() => CurrentUtc;
    }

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

    private static BalanceCheckService NewBalanceCheckService(
        MicroLimsDbContext db,
        TimeProvider? clock = null,
        TimeZoneInfo? timeZone = null)
    {
        var effectiveTime = clock ?? TimeProvider.System;
        var labClock = new LabClock(effectiveTime, timeZone ?? LabClock.Default.LabTimeZone);
        var publisher = new NotificationPublisher(db, effectiveTime, null, labClock);
        var recipients = new NotificationRecipients(db, new SegregationOfDutiesGuard(db));
        return new BalanceCheckService(
            db,
            new UserSectionScopeService(db),
            new ElectronicSignatureService(db, effectiveTime),
            new DatabaseSequenceHelper(db),
            new AuditEventService(db, new DatabaseSequenceHelper(db), effectiveTime),
            new CapturedValueService(db, labClock),
            publisher,
            recipients,
            labClock);
    }

    private static CapturedValueService NewCapturedValueService(
        MicroLimsDbContext db,
        TimeProvider? clock = null,
        TimeZoneInfo? timeZone = null)
    {
        var effectiveTime = clock ?? TimeProvider.System;
        var labClock = new LabClock(effectiveTime, timeZone ?? LabClock.Default.LabTimeZone);
        return new CapturedValueService(db, labClock);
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

    private async Task<(int DepartmentId, int SectionId)> SeedLabAsync()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        await using var arrangeDb = _fixture.CreateDbContext();
        var dept = new DocumentDepartment
        {
            Name = $"BC Dept {uid}",
            Code = $"BCD-{uid}".ToUpperInvariant(),
            IsActive = true
        };
        arrangeDb.DocumentDepartments.Add(dept);
        await arrangeDb.SaveChangesAsync();

        var section = new DocumentSection
        {
            Name = $"BC Lab {uid}",
            Code = $"BCL-{uid}".ToUpperInvariant(),
            DepartmentId = dept.Id,
            IsActive = true
        };
        arrangeDb.DocumentSections.Add(section);
        await arrangeDb.SaveChangesAsync();

        return (dept.Id, section.Id);
    }

    private async Task<(int UserId, string Token)> CreateUserInSectionAsync(
        WebApplication app,
        RoleType roleType,
        int departmentId,
        int sectionId,
        string password = "BalanceCheck1!")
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
                FullName = $"BC {roleType} {uid}",
                Username = $"bc_{roleType}_{uid}".ToLowerInvariant(),
                PasswordHash = TestPasswords.Hash(password),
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

    private async Task<int> SeedUserInLabAsync(
        RoleType roleType,
        int departmentId,
        int sectionId,
        string password = "BalanceCheck1!")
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
            FullName = $"BC {roleType} {uid}",
            Username = $"bcs_{roleType}_{uid}".ToLowerInvariant(),
            PasswordHash = TestPasswords.Hash(password),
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

    private async Task<int> SeedBalanceAsync(int sectionId, bool withFormat = true)
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        await using var arrangeDb = _fixture.CreateDbContext();

        int? formatId = null;
        if (withFormat)
        {
            var format = new InstrumentFormat
            {
                Name = $"BC-Fmt-{uid}",
                Kind = InstrumentFormatKind.Frame,
                IsActive = true,
                CreatedAtUtc = new DateTime(2026, 11, 20, 8, 0, 0, DateTimeKind.Utc),
                CreatedByUserId = _fixture.SeededUserId
            };
            format.Versions.Add(new InstrumentFormatVersion
            {
                VersionNo = 1,
                ParserKey = "mt-sics",
                ConfigJson = "{}",
                CreatedAtUtc = new DateTime(2026, 11, 20, 8, 0, 0, DateTimeKind.Utc),
                CreatedByUserId = _fixture.SeededUserId
            });
            arrangeDb.InstrumentFormats.Add(format);
            await arrangeDb.SaveChangesAsync();
            formatId = format.Id;
        }

        var eq = new Equipment
        {
            Name = $"Balance {uid}",
            Code = $"BAL-{uid}",
            Type = EquipmentType.Balance,
            SectionId = sectionId,
            InstrumentFormatId = formatId
        };
        arrangeDb.Equipment.Add(eq);
        await arrangeDb.SaveChangesAsync();
        return eq.Id;
    }

    [PostgresFact]
    public async Task Config_crud_enforces_permissions_version_concurrency_and_audits()
    {
        var (app, client) = await StartHostAsync();
        await using var _ = app;

        var (deptId, sectionId) = await SeedLabAsync();
        var (otherDeptId, otherSectionId) = await SeedLabAsync();
        var (headId, headToken) = await CreateUserInSectionAsync(app, RoleType.SectionHead, deptId, sectionId);
        var (_, otherHeadToken) = await CreateUserInSectionAsync(app, RoleType.SectionHead, otherDeptId, otherSectionId);
        var (_, analystToken) = await CreateUserInSectionAsync(app, RoleType.Analyst, deptId, sectionId);
        var (_, qaToken) = await CreateUserInSectionAsync(app, RoleType.Qa, deptId, sectionId);
        var balanceId = await SeedBalanceAsync(sectionId);

        var saveReq = new SaveBalanceCheckConfigRequest(
            DailyCheckEnabled: true,
            MinimumWeight: 25m,
            MinimumWeightUnit: "mg",
            Weights:
            [
                new BalanceCheckWeightInput(100m, "g", BalanceCheckLimitType.Absolute, 0.005m, 1),
                new BalanceCheckWeightInput(10m, "g", BalanceCheckLimitType.Percent, 0.1m, 2)
            ]);

        // Analyst, QA, and other-section SectionHead are refused
        foreach (var deniedToken in new[] { analystToken, qaToken, otherHeadToken })
        {
            using var req = new HttpRequestMessage(HttpMethod.Put, $"/api/balance-checks/{balanceId}/config");
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", deniedToken);
            req.Content = JsonContent.Create(saveReq);
            var res = await client.SendAsync(req);
            Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
        }

        // SectionHead creates config
        uint v1;
        using (var createReq = new HttpRequestMessage(HttpMethod.Put, $"/api/balance-checks/{balanceId}/config"))
        {
            createReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", headToken);
            createReq.Content = JsonContent.Create(saveReq);
            var createRes = await client.SendAsync(createReq);
            Assert.Equal(HttpStatusCode.OK, createRes.StatusCode);

            var payload = await createRes.Content.ReadFromJsonAsync<JsonElement>();
            var data = payload.GetProperty("data");
            v1 = data.GetProperty("version").GetUInt32();
            Assert.True(v1 > 0);
            Assert.True(data.GetProperty("dailyCheckEnabled").GetBoolean());
            Assert.Equal(25m, data.GetProperty("minimumWeight").GetDecimal());
            Assert.Equal("mg", data.GetProperty("minimumWeightUnit").GetString());
            Assert.Equal(2, data.GetProperty("weights").GetArrayLength());
        }

        // SectionHead updates config with current If-Match version
        var updateReqPayload = saveReq with { MinimumWeight = 30m };
        using (var updateReq = new HttpRequestMessage(HttpMethod.Put, $"/api/balance-checks/{balanceId}/config"))
        {
            updateReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", headToken);
            updateReq.Headers.TryAddWithoutValidation("If-Match", v1.ToString());
            updateReq.Content = JsonContent.Create(updateReqPayload);
            var updateRes = await client.SendAsync(updateReq);
            Assert.Equal(HttpStatusCode.OK, updateRes.StatusCode);
        }

        // Stale If-Match (v1) is refused with 409 Conflict
        using (var staleReq = new HttpRequestMessage(HttpMethod.Put, $"/api/balance-checks/{balanceId}/config"))
        {
            staleReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", headToken);
            staleReq.Headers.TryAddWithoutValidation("If-Match", v1.ToString());
            staleReq.Content = JsonContent.Create(saveReq with { MinimumWeight = 999m });
            var staleRes = await client.SendAsync(staleReq);
            Assert.Equal(HttpStatusCode.Conflict, staleRes.StatusCode);
        }

        // Fresh Assert DbContext: state + AuditLogs
        await using var assertDb = _fixture.CreateDbContext();
        var eq = await assertDb.Equipment.AsNoTracking().SingleAsync(e => e.Id == balanceId);
        Assert.Equal(30m, eq.MinimumWeight);
        Assert.Equal("mg", eq.MinimumWeightUnit);

        var cfg = await assertDb.BalanceCheckConfigs.AsNoTracking()
            .Include(c => c.Weights)
            .SingleAsync(c => c.EquipmentId == balanceId);
        Assert.True(cfg.Version > v1);
        Assert.Equal(headId, cfg.UpdatedByUserId);
        Assert.Equal(2, cfg.Weights.Count(w => w.IsActive));

        var audits = await assertDb.AuditLogs.AsNoTracking()
            .Where(a => a.ActionCode == "BALANCE_CHECK_CONFIG_SAVED" && a.EntityId == cfg.Id.ToString())
            .ToListAsync();
        Assert.Equal(2, audits.Count);
        Assert.All(audits, a => Assert.Equal(headId, a.UserId));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INS-019")]
    public async Task RecordCheck_evaluates_absolute_and_percent_at_boundary_signs_and_audits()
    {
        const string password = "CheckPassword1!";
        var clock = new MutableTimeProvider(new DateTimeOffset(2026, 11, 25, 9, 0, 0, TimeSpan.Zero));
        var (deptId, sectionId) = await SeedLabAsync();
        var headId = await SeedUserInLabAsync(RoleType.SectionHead, deptId, sectionId, password);
        var analystId = await SeedUserInLabAsync(RoleType.Analyst, deptId, sectionId, password);
        var balanceId = await SeedBalanceAsync(sectionId);

        int wAbsId;
        int wPctId;
        int readingId;
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var checkSvc = NewBalanceCheckService(arrangeDb, clock);
            var cfg = await checkSvc.SaveConfigAsync(
                balanceId,
                new SaveBalanceCheckConfigRequest(
                    DailyCheckEnabled: true,
                    MinimumWeight: null,
                    MinimumWeightUnit: null,
                    Weights:
                    [
                        new BalanceCheckWeightInput(100m, "g", BalanceCheckLimitType.Absolute, 0.005m, 1),
                        new BalanceCheckWeightInput(10m, "g", BalanceCheckLimitType.Percent, 0.1m, 2) // 0.1% of 10 g = 0.01 g
                    ]),
                headId);
            wAbsId = cfg.Weights[0].Id;
            wPctId = cfg.Weights[1].Id;

            var readingSvc = NewReadingService(arrangeDb, clock);
            readingId = (await readingSvc.SubmitFrameAsync(
                balanceId,
                Encoding.ASCII.GetBytes("S S 100005.0 mg\r\n"), // 100.005 g -> exact boundary of 100 +/- 0.005
                InstrumentRoute.Browser,
                analystId,
                null)).Id;
        }

        // Negative: missing weight refused
        await using (var negDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewBalanceCheckService(negDb, clock);
            var mismatchEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.RecordCheckAsync(
                    balanceId,
                    new RecordBalanceCheckRequest(
                        [new RecordBalanceCheckWeightInput(wAbsId, new CapturedValueInput(100m, "g", null, balanceId, "Missing second weight"))],
                        password),
                    analystId,
                    "127.0.0.1"));
            Assert.Equal(MessageCodes.InstrumentBalanceCheckWeightsMismatch, mismatchEx.Code);

            // Wrong signature password refused and leaves no record or reading use
            await Assert.ThrowsAsync<SignatureVerificationException>(() =>
                svc.RecordCheckAsync(
                    balanceId,
                    new RecordBalanceCheckRequest(
                        [
                            new RecordBalanceCheckWeightInput(wAbsId, new CapturedValueInput(null, null, readingId, null, null)),
                            new RecordBalanceCheckWeightInput(wPctId, new CapturedValueInput(9990m, "mg", null, balanceId, "Typed second check weight"))
                        ],
                        "WrongPassword!"),
                    analystId,
                    "127.0.0.1"));
        }

        await using (var verifyRollbackDb = _fixture.CreateDbContext())
        {
            Assert.Empty(await verifyRollbackDb.BalanceCheckRecords.AsNoTracking().Where(r => r.EquipmentId == balanceId).ToListAsync());
            Assert.False(await verifyRollbackDb.InstrumentReadingUses.AsNoTracking().AnyAsync(u => u.ReadingId == readingId));
        }

        // Act 1: Exact boundary pass (100005 mg = 100.005 g, 9990 mg = 9.990 g)
        BalanceCheckRecordDto passedDto;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewBalanceCheckService(actDb, clock);
            passedDto = await svc.RecordCheckAsync(
                balanceId,
                new RecordBalanceCheckRequest(
                    [
                        new RecordBalanceCheckWeightInput(wAbsId, new CapturedValueInput(null, null, readingId, null, null)),
                        new RecordBalanceCheckWeightInput(wPctId, new CapturedValueInput(9990m, "mg", null, balanceId, "Typed second check weight"))
                    ],
                    password),
                analystId,
                "10.0.0.5");
        }

        Assert.True(passedDto.Passed);
        Assert.Equal(2, passedDto.Results.Count);
        Assert.Equal(100.005m, passedDto.Results[0].Value);
        Assert.Equal("g", passedDto.Results[0].Unit);
        Assert.True(passedDto.Results[0].Passed);
        Assert.Equal(ValueSource.Instrument, passedDto.Results[0].Provenance.Source);
        Assert.Equal(readingId, passedDto.Results[0].Provenance.ReadingId);
        Assert.Equal(9.990m, passedDto.Results[1].Value);
        Assert.True(passedDto.Results[1].Passed);
        Assert.Equal(ValueSource.Manual, passedDto.Results[1].Provenance.Source);

        // Act 2: Just outside boundary (100.0051 g -> diff 0.0051 > 0.005) fails
        BalanceCheckRecordDto failedDto;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewBalanceCheckService(actDb, clock);
            failedDto = await svc.RecordCheckAsync(
                balanceId,
                new RecordBalanceCheckRequest(
                    [
                        new RecordBalanceCheckWeightInput(wAbsId, new CapturedValueInput(100.0051m, "g", null, balanceId, "Typed just over absolute limit")),
                        new RecordBalanceCheckWeightInput(wPctId, new CapturedValueInput(10.000m, "g", null, balanceId, "Typed nominal percent weight"))
                    ],
                    password),
                analystId,
                "10.0.0.5");
        }

        Assert.False(failedDto.Passed);
        Assert.False(failedDto.Results[0].Passed);
        Assert.True(failedDto.Results[1].Passed);

        // Assert persisted records, signature, reading use, and audit logs
        await using var assertDb = _fixture.CreateDbContext();
        var rec = await assertDb.BalanceCheckRecords.AsNoTracking()
            .Include(r => r.Results)
            .Include(r => r.Signature)
            .SingleAsync(r => r.Id == passedDto.Id);
        Assert.True(rec.Passed);
        Assert.NotNull(rec.Signature);
        Assert.Equal(SignatureMeaning.ResultRecorded, rec.Signature!.MeaningOfSignature);
        Assert.Equal(nameof(BalanceCheckRecord), rec.Signature.EntityType);
        Assert.Equal(rec.Id, rec.Signature.EntityId);
        Assert.Equal(analystId, rec.Signature.UserId);
        Assert.True(await assertDb.InstrumentReadingUses.AsNoTracking().AnyAsync(u => u.ReadingId == readingId));

        var audit = await assertDb.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.ActionCode == "BALANCE_CHECK_RECORDED" && a.EntityId == rec.Id.ToString());
        Assert.Equal(analystId, audit.UserId);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INS-019")]
    public async Task Failed_check_notifies_section_head_and_keeps_balance_blocked_until_passed()
    {
        const string password = "CheckPassword1!";
        var clock = new FixedTimeProvider(new DateTimeOffset(2026, 11, 25, 10, 0, 0, TimeSpan.Zero));
        var (deptId, sectionId) = await SeedLabAsync();
        var (otherDeptId, otherSectionId) = await SeedLabAsync();
        var headId = await SeedUserInLabAsync(RoleType.SectionHead, deptId, sectionId, password);
        var otherHeadId = await SeedUserInLabAsync(RoleType.SectionHead, otherDeptId, otherSectionId, password);
        var analystId = await SeedUserInLabAsync(RoleType.Analyst, deptId, sectionId, password);
        var balanceId = await SeedBalanceAsync(sectionId);

        int weightId;
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var cfg = await NewBalanceCheckService(arrangeDb, clock).SaveConfigAsync(
                balanceId,
                new SaveBalanceCheckConfigRequest(
                    DailyCheckEnabled: true,
                    MinimumWeight: null,
                    MinimumWeightUnit: null,
                    Weights: [new BalanceCheckWeightInput(100m, "g", BalanceCheckLimitType.Absolute, 0.01m, 1)]),
                headId);
            weightId = cfg.Weights[0].Id;
        }

        // Record failing check
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewBalanceCheckService(actDb, clock);
            var failed = await svc.RecordCheckAsync(
                balanceId,
                new RecordBalanceCheckRequest(
                    [new RecordBalanceCheckWeightInput(weightId, new CapturedValueInput(100.05m, "g", null, balanceId, "Out of tolerance check"))],
                    password),
                analystId,
                null);
            Assert.False(failed.Passed);

            // Balance MUST remain blocked
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.EnsureBalanceUsableAsync(balanceId, 50m, "mg"));
            Assert.Equal(MessageCodes.InstrumentBalanceNotCheckedToday, ex.Code);
        }

        // Assert Section Head notified (and NOT analyst or other section head)
        await using (var assertDb = _fixture.CreateDbContext())
        {
            var notifications = await assertDb.NotificationLogs.AsNoTracking()
                .Where(n => n.Type == "BalanceCheckFailed" && n.TargetId == balanceId)
                .ToListAsync();
            Assert.Single(notifications);
            Assert.Equal(headId, notifications[0].UserId);
            Assert.DoesNotContain(notifications, n => n.UserId == analystId || n.UserId == otherHeadId);
        }

        // Now record a passing check; balance becomes usable
        await using (var actDb2 = _fixture.CreateDbContext(clock))
        {
            var svc = NewBalanceCheckService(actDb2, clock);
            var passed = await svc.RecordCheckAsync(
                balanceId,
                new RecordBalanceCheckRequest(
                    [new RecordBalanceCheckWeightInput(weightId, new CapturedValueInput(100.00m, "g", null, balanceId, "Re-weighed after adjustment"))],
                    password),
                analystId,
                null);
            Assert.True(passed.Passed);

            await svc.EnsureBalanceUsableAsync(balanceId, 50m, "mg");
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INS-019")]
    public async Task Daily_check_uses_lab_date()
    {
        const string password = "CheckPassword1!";
        // Africa/Cairo is UTC+2 in late November (after DST ends in late October).
        var cairoTz = TimeZoneInfo.FindSystemTimeZoneById("Africa/Cairo");
        var beforeLabMidnightUtc = new DateTimeOffset(2026, 11, 25, 21, 30, 0, TimeSpan.Zero); // 2026-11-25 23:30 Cairo
        var afterLabMidnightUtc = new DateTimeOffset(2026, 11, 25, 22, 30, 0, TimeSpan.Zero);  // 2026-11-26 00:30 Cairo (still 2026-11-25 UTC!)

        Assert.Equal(TimeSpan.FromHours(2), cairoTz.GetUtcOffset(beforeLabMidnightUtc));
        Assert.Equal(TimeSpan.FromHours(2), cairoTz.GetUtcOffset(afterLabMidnightUtc));

        var clock = new MutableTimeProvider(beforeLabMidnightUtc);
        var (deptId, sectionId) = await SeedLabAsync();
        var headId = await SeedUserInLabAsync(RoleType.SectionHead, deptId, sectionId, password);
        var analystId = await SeedUserInLabAsync(RoleType.Analyst, deptId, sectionId, password);
        var balanceId = await SeedBalanceAsync(sectionId);

        int weightId;
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var cfg = await NewBalanceCheckService(arrangeDb, clock, cairoTz).SaveConfigAsync(
                balanceId,
                new SaveBalanceCheckConfigRequest(
                    DailyCheckEnabled: true,
                    MinimumWeight: null,
                    MinimumWeightUnit: null,
                    Weights: [new BalanceCheckWeightInput(100m, "g", BalanceCheckLimitType.Absolute, 0.01m, 1)]),
                headId);
            weightId = cfg.Weights[0].Id;
        }

        // 1. Record passed check at 21:30 UTC (23:30 Cairo -> LabDate 2026-11-25)
        BalanceCheckRecordDto day1Record;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewBalanceCheckService(actDb, clock, cairoTz);
            day1Record = await svc.RecordCheckAsync(
                balanceId,
                new RecordBalanceCheckRequest(
                    [new RecordBalanceCheckWeightInput(weightId, new CapturedValueInput(100.00m, "g", null, balanceId, "Evening shift daily check"))],
                    password),
                analystId,
                null);
            Assert.Equal(new DateOnly(2026, 11, 25), day1Record.LabDate);
            await svc.EnsureBalanceUsableAsync(balanceId, 10m, "mg");
        }

        // 2. Advance to 22:30 UTC (still 2026-11-25 UTC, but 00:30 on 2026-11-26 in Africa/Cairo!)
        clock.CurrentUtc = afterLabMidnightUtc;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewBalanceCheckService(actDb, clock, cairoTz);
            var blocked = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.EnsureBalanceUsableAsync(balanceId, 10m, "mg"));
            Assert.Equal(MessageCodes.InstrumentBalanceNotCheckedToday, blocked.Code);

            // Also verify CapturedValueService refuses a typed weight at 22:30 UTC
            var capturedSvc = NewCapturedValueService(actDb, clock, cairoTz);
            var typedBlocked = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                capturedSvc.ResolveAsync(
                    new CapturedValueInput(10m, "mg", null, balanceId, "After lab midnight manual entry"),
                    new CapturedFieldSpec(InstrumentReadingKind.Weight, "mg", sectionId),
                    "HplcReplicate", 90, "ActualWeightMg", analystId));
            Assert.Equal(MessageCodes.InstrumentBalanceNotCheckedToday, typedBlocked.Code);
        }

        // 3. Record a check at 22:30 UTC (00:30 Cairo -> LabDate 2026-11-26); satisfies the new lab day
        BalanceCheckRecordDto day2Record;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewBalanceCheckService(actDb, clock, cairoTz);
            day2Record = await svc.RecordCheckAsync(
                balanceId,
                new RecordBalanceCheckRequest(
                    [new RecordBalanceCheckWeightInput(weightId, new CapturedValueInput(100.00m, "g", null, balanceId, "Night shift post-midnight check"))],
                    password),
                analystId,
                null);
            Assert.Equal(new DateOnly(2026, 11, 26), day2Record.LabDate);
            await svc.EnsureBalanceUsableAsync(balanceId, 10m, "mg");
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INS-019")]
    public async Task Minimum_weight_refuses_both_captured_reading_and_typed_weight_with_unit_scaling()
    {
        var clock = new FixedTimeProvider(new DateTimeOffset(2026, 11, 25, 13, 0, 0, TimeSpan.Zero));
        var (deptId, sectionId) = await SeedLabAsync();
        var headId = await SeedUserInLabAsync(RoleType.SectionHead, deptId, sectionId);
        var analystId = await SeedUserInLabAsync(RoleType.Analyst, deptId, sectionId);
        var balanceId = await SeedBalanceAsync(sectionId);

        int belowReadingId;
        int atMinReadingId;
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            await NewBalanceCheckService(arrangeDb, clock).SaveConfigAsync(
                balanceId,
                new SaveBalanceCheckConfigRequest(
                    DailyCheckEnabled: false,
                    MinimumWeight: 20m,
                    MinimumWeightUnit: "mg",
                    Weights: []),
                headId);

            var readingSvc = NewReadingService(arrangeDb, clock);
            belowReadingId = (await readingSvc.SubmitFrameAsync(
                balanceId, Encoding.ASCII.GetBytes("S S 0.0150 g\r\n"), InstrumentRoute.Browser, analystId, null)).Id; // 15 mg < 20 mg
            atMinReadingId = (await readingSvc.SubmitFrameAsync(
                balanceId, Encoding.ASCII.GetBytes("S S 0.0200 g\r\n"), InstrumentRoute.Browser, analystId, null)).Id; // 20 mg == 20 mg
        }

        var spec = new CapturedFieldSpec(InstrumentReadingKind.Weight, "mg", sectionId);

        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewCapturedValueService(actDb, clock);

            // Captured reading below minimum weight refused
            var readingEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.ResolveAsync(
                    new CapturedValueInput(null, null, belowReadingId, null, null),
                    spec, "HplcReplicate", 1, "ActualWeightMg", analystId));
            Assert.Equal(MessageCodes.InstrumentBalanceBelowMinimumWeight, readingEx.Code);
            Assert.Contains("below the minimum weight", readingEx.Message);

            // Typed weight below minimum weight refused
            var typedEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.ResolveAsync(
                    new CapturedValueInput(19.9999m, "mg", null, balanceId, "Manual weight below minimum"),
                    spec, "HplcReplicate", 2, "ActualWeightMg", analystId));
            Assert.Equal(MessageCodes.InstrumentBalanceBelowMinimumWeight, typedEx.Code);

            // Boundary: exact minimum weight via reading (0.0200 g == 20 mg) accepted
            var okReading = await svc.ResolveAsync(
                new CapturedValueInput(null, null, atMinReadingId, null, null),
                spec, "HplcReplicate", 3, "ActualWeightMg", analystId);
            Assert.Equal(20m, okReading.Value);

            // Boundary: exact minimum weight via typed input accepted
            var okTyped = await svc.ResolveAsync(
                new CapturedValueInput(20m, "mg", null, balanceId, "Manual weight at exact minimum"),
                spec, "HplcReplicate", 4, "ActualWeightMg", analystId);
            Assert.Equal(20m, okTyped.Value);
        }

        // Refused reading must NOT be marked used
        await using var assertDb = _fixture.CreateDbContext();
        Assert.False(await assertDb.InstrumentReadingUses.AsNoTracking().AnyAsync(u => u.ReadingId == belowReadingId));
        Assert.True(await assertDb.InstrumentReadingUses.AsNoTracking().AnyAsync(u => u.ReadingId == atMinReadingId));
    }

    [PostgresFact]
    public async Task AppendOnly_triggers_reject_update_delete_and_truncate_on_balance_check_records_and_results()
    {
        const string password = "TriggerPassword1!";
        var clock = new FixedTimeProvider(new DateTimeOffset(2026, 11, 25, 16, 0, 0, TimeSpan.Zero));
        var (deptId, sectionId) = await SeedLabAsync();
        var headId = await SeedUserInLabAsync(RoleType.SectionHead, deptId, sectionId, password);
        var analystId = await SeedUserInLabAsync(RoleType.Analyst, deptId, sectionId, password);
        var balanceId = await SeedBalanceAsync(sectionId);

        BalanceCheckRecordDto dto;
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewBalanceCheckService(arrangeDb, clock);
            var cfg = await svc.SaveConfigAsync(
                balanceId,
                new SaveBalanceCheckConfigRequest(
                    DailyCheckEnabled: true,
                    MinimumWeight: null,
                    MinimumWeightUnit: null,
                    Weights: [new BalanceCheckWeightInput(100m, "g", BalanceCheckLimitType.Absolute, 0.01m, 1)]),
                headId);

            dto = await svc.RecordCheckAsync(
                balanceId,
                new RecordBalanceCheckRequest(
                    [new RecordBalanceCheckWeightInput(cfg.Weights[0].Id, new CapturedValueInput(100.00m, "g", null, balanceId, "Daily check before trigger test"))],
                    password),
                analystId,
                null);
        }

        var recordId = dto.Id;
        var resultId = dto.Results[0].Id;

        await using var db = _fixture.CreateDbContext();
        var conn = db.Database.GetDbConnection();
        await conn.OpenAsync();

        async Task AssertRejectedAsync(string sql)
        {
            await using var cmd = conn.CreateCommand();
            cmd.CommandText = sql;
            var ex = await Assert.ThrowsAsync<PostgresException>(() => cmd.ExecuteNonQueryAsync());
            Assert.Contains("append-only", ex.Message, StringComparison.OrdinalIgnoreCase);
        }

        await AssertRejectedAsync($"UPDATE \"BalanceCheckRecords\" SET \"Passed\" = FALSE WHERE \"Id\" = {recordId}");
        await AssertRejectedAsync($"DELETE FROM \"BalanceCheckRecords\" WHERE \"Id\" = {recordId}");
        await AssertRejectedAsync("TRUNCATE TABLE \"BalanceCheckRecords\" RESTART IDENTITY CASCADE");

        await AssertRejectedAsync($"UPDATE \"BalanceCheckResults\" SET \"Passed\" = FALSE WHERE \"Id\" = {resultId}");
        await AssertRejectedAsync($"DELETE FROM \"BalanceCheckResults\" WHERE \"Id\" = {resultId}");
        await AssertRejectedAsync("TRUNCATE TABLE \"BalanceCheckResults\" RESTART IDENTITY CASCADE");
    }

    [PostgresFact]
    public async Task Endpoints_list_records_and_refuse_qa_record_submission()
    {
        const string password = "ApiCheckPassword1!";
        var (app, client) = await StartHostAsync();
        await using var _ = app;

        var (deptId, sectionId) = await SeedLabAsync();
        var (_, headToken) = await CreateUserInSectionAsync(app, RoleType.SectionHead, deptId, sectionId, password);
        var (_, analystToken) = await CreateUserInSectionAsync(app, RoleType.Analyst, deptId, sectionId, password);
        var (_, qaToken) = await CreateUserInSectionAsync(app, RoleType.Qa, deptId, sectionId, password);
        var balanceId = await SeedBalanceAsync(sectionId);

        // Configure check via PUT
        BalanceCheckConfigDto configDto;
        using (var putReq = new HttpRequestMessage(HttpMethod.Put, $"/api/balance-checks/{balanceId}/config"))
        {
            putReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", headToken);
            putReq.Content = JsonContent.Create(new SaveBalanceCheckConfigRequest(
                DailyCheckEnabled: true,
                MinimumWeight: 10m,
                MinimumWeightUnit: "mg",
                Weights: [new BalanceCheckWeightInput(50m, "g", BalanceCheckLimitType.Absolute, 0.005m, 1)]));
            var putRes = await client.SendAsync(putReq);
            Assert.Equal(HttpStatusCode.OK, putRes.StatusCode);
            var json = await putRes.Content.ReadFromJsonAsync<JsonElement>();
            var jsonOpts = new JsonSerializerOptions(JsonSerializerDefaults.Web);
            ApiJsonOptions.Configure(jsonOpts);
            configDto = JsonSerializer.Deserialize<BalanceCheckConfigDto>(
                json.GetProperty("data").GetRawText(),
                jsonOpts)!;
        }

        // QA refused POST /records
        using (var qaReq = new HttpRequestMessage(HttpMethod.Post, $"/api/balance-checks/{balanceId}/records"))
        {
            qaReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", qaToken);
            qaReq.Content = JsonContent.Create(new RecordBalanceCheckRequest(
                [new RecordBalanceCheckWeightInput(configDto.Weights[0].Id, new CapturedValueInput(50m, "g", null, balanceId, "QA should not submit"))],
                password));
            var qaRes = await client.SendAsync(qaReq);
            Assert.Equal(HttpStatusCode.Forbidden, qaRes.StatusCode);
        }

        // Analyst posts record and lists via GET
        using (var postReq = new HttpRequestMessage(HttpMethod.Post, $"/api/balance-checks/{balanceId}/records"))
        {
            postReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", analystToken);
            postReq.Content = JsonContent.Create(new RecordBalanceCheckRequest(
                [new RecordBalanceCheckWeightInput(configDto.Weights[0].Id, new CapturedValueInput(50.002m, "g", null, balanceId, "Analyst typed weight for check"))],
                password));
            var postRes = await client.SendAsync(postReq);
            Assert.Equal(HttpStatusCode.OK, postRes.StatusCode);
        }

        using (var getReq = new HttpRequestMessage(HttpMethod.Get, $"/api/balance-checks/{balanceId}/records?take=10"))
        {
            getReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", qaToken);
            var getRes = await client.SendAsync(getReq);
            Assert.Equal(HttpStatusCode.OK, getRes.StatusCode);
            var json = await getRes.Content.ReadFromJsonAsync<JsonElement>();
            var records = json.GetProperty("data");
            Assert.Equal(1, records.GetArrayLength());
            Assert.True(records[0].GetProperty("passed").GetBoolean());
        }
    }
}
