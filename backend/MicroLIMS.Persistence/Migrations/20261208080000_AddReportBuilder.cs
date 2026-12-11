using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    public partial class AddReportBuilder : Migration
    {
        private const string Process = "Migration:AddReportBuilder";
        private static readonly string[] Codes = ["Reports.Build", "Reports.Share"];

        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "SavedReports",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false),
                    OwnerUserId = table.Column<int>(type: "integer", nullable: false),
                    Name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    Dataset = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    SpecJson = table.Column<string>(type: "jsonb", nullable: false),
                    CreatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    UpdatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_SavedReports", x => x.Id);
                    table.ForeignKey(
                        name: "FK_SavedReports_Users_OwnerUserId",
                        column: x => x.OwnerUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "ReportShares",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    ReportId = table.Column<int>(type: "integer", nullable: false),
                    SectionId = table.Column<int>(type: "integer", nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ReportShares", x => x.Id);
                    table.ForeignKey(
                        name: "FK_ReportShares_DocumentSections_SectionId",
                        column: x => x.SectionId,
                        principalTable: "DocumentSections",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ReportShares_SavedReports_ReportId",
                        column: x => x.ReportId,
                        principalTable: "SavedReports",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "ReportSchedules",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false),
                    ReportId = table.Column<int>(type: "integer", nullable: false),
                    Frequency = table.Column<int>(type: "integer", nullable: false),
                    Weekday = table.Column<int>(type: "integer", nullable: true),
                    DayOfMonth = table.Column<int>(type: "integer", nullable: true),
                    LocalTime = table.Column<TimeOnly>(type: "time without time zone", nullable: false),
                    IsActive = table.Column<bool>(type: "boolean", nullable: false),
                    ConsecutiveFailures = table.Column<int>(type: "integer", nullable: false),
                    PausedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    NextRunAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    LastRunAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    CreatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    UpdatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ReportSchedules", x => x.Id);
                    table.CheckConstraint("CK_ReportSchedules_DayOfMonth", "\"DayOfMonth\" IS NULL OR (\"DayOfMonth\" BETWEEN 1 AND 28)");
                    table.ForeignKey(
                        name: "FK_ReportSchedules_SavedReports_ReportId",
                        column: x => x.ReportId,
                        principalTable: "SavedReports",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "ReportScheduleRecipients",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    ScheduleId = table.Column<int>(type: "integer", nullable: false),
                    UserId = table.Column<int>(type: "integer", nullable: true),
                    SectionId = table.Column<int>(type: "integer", nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ReportScheduleRecipients", x => x.Id);
                    table.CheckConstraint("CK_ReportScheduleRecipients_OneTarget", "(\"UserId\" IS NOT NULL) <> (\"SectionId\" IS NOT NULL)");
                    table.ForeignKey(
                        name: "FK_ReportScheduleRecipients_DocumentSections_SectionId",
                        column: x => x.SectionId,
                        principalTable: "DocumentSections",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ReportScheduleRecipients_ReportSchedules_ScheduleId",
                        column: x => x.ScheduleId,
                        principalTable: "ReportSchedules",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_ReportScheduleRecipients_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "ScheduledReportSnapshots",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    ReportId = table.Column<int>(type: "integer", nullable: true),
                    ScheduleId = table.Column<int>(type: "integer", nullable: true),
                    ReportName = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    Dataset = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    OwnerUserId = table.Column<int>(type: "integer", nullable: false),
                    RecipientUserIds = table.Column<int[]>(type: "integer[]", nullable: false),
                    RecipientSectionIds = table.Column<int[]>(type: "integer[]", nullable: false),
                    RunAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    SpecJson = table.Column<string>(type: "jsonb", nullable: false),
                    RowsJson = table.Column<byte[]>(type: "bytea", nullable: false),
                    RowCount = table.Column<int>(type: "integer", nullable: false),
                    RowsSha256 = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ScheduledReportSnapshots", x => x.Id);
                    table.ForeignKey(
                        name: "FK_ScheduledReportSnapshots_ReportSchedules_ScheduleId",
                        column: x => x.ScheduleId,
                        principalTable: "ReportSchedules",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "FK_ScheduledReportSnapshots_SavedReports_ReportId",
                        column: x => x.ReportId,
                        principalTable: "SavedReports",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "FK_ScheduledReportSnapshots_Users_OwnerUserId",
                        column: x => x.OwnerUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_ReportScheduleRecipients_ScheduleId_SectionId",
                table: "ReportScheduleRecipients",
                columns: new[] { "ScheduleId", "SectionId" },
                unique: true,
                filter: "\"SectionId\" IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "IX_ReportScheduleRecipients_ScheduleId_UserId",
                table: "ReportScheduleRecipients",
                columns: new[] { "ScheduleId", "UserId" },
                unique: true,
                filter: "\"UserId\" IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "IX_ReportScheduleRecipients_SectionId",
                table: "ReportScheduleRecipients",
                column: "SectionId");

            migrationBuilder.CreateIndex(
                name: "IX_ReportScheduleRecipients_UserId",
                table: "ReportScheduleRecipients",
                column: "UserId");

            migrationBuilder.CreateIndex(
                name: "IX_ReportSchedules_IsActive_NextRunAtUtc",
                table: "ReportSchedules",
                columns: new[] { "IsActive", "NextRunAtUtc" });

            migrationBuilder.CreateIndex(
                name: "IX_ReportSchedules_ReportId",
                table: "ReportSchedules",
                column: "ReportId");

            migrationBuilder.CreateIndex(
                name: "IX_ReportShares_ReportId_Everyone",
                table: "ReportShares",
                column: "ReportId",
                unique: true,
                filter: "\"SectionId\" IS NULL");

            migrationBuilder.CreateIndex(
                name: "IX_ReportShares_ReportId_SectionId",
                table: "ReportShares",
                columns: new[] { "ReportId", "SectionId" },
                unique: true,
                filter: "\"SectionId\" IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "IX_ReportShares_SectionId",
                table: "ReportShares",
                column: "SectionId");

            migrationBuilder.CreateIndex(
                name: "IX_SavedReports_OwnerUserId_Name",
                table: "SavedReports",
                columns: new[] { "OwnerUserId", "Name" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_ScheduledReportSnapshots_OwnerUserId",
                table: "ScheduledReportSnapshots",
                column: "OwnerUserId");

            migrationBuilder.CreateIndex(
                name: "IX_ScheduledReportSnapshots_ReportId",
                table: "ScheduledReportSnapshots",
                column: "ReportId");

            migrationBuilder.CreateIndex(
                name: "IX_ScheduledReportSnapshots_RunAtUtc",
                table: "ScheduledReportSnapshots",
                column: "RunAtUtc");

            migrationBuilder.CreateIndex(
                name: "IX_ScheduledReportSnapshots_ScheduleId",
                table: "ScheduledReportSnapshots",
                column: "ScheduleId");

            migrationBuilder.Sql("""
                INSERT INTO "Permissions" ("Code", "Description", "IsEnforced")
                SELECT v.code, v.description, v.enforced
                FROM (VALUES
                    ('Reports.Build', 'Build and preview scoped reports.', TRUE),
                    ('Reports.Share', 'Share reports and schedule them for others.', TRUE)
                ) AS v(code, description, enforced)
                WHERE NOT EXISTS (SELECT 1 FROM "Permissions" p WHERE p."Code" = v.code);
                """);
            migrationBuilder.Sql(RoleGrantSql.Grant("""ro."Type" IN (1, 2, 3, 4, 5) AND ro."IsSystemRole" """,
                ["Reports.Build"], Process, "Report builder access"));
            migrationBuilder.Sql(RoleGrantSql.Grant("""ro."Type" IN (1, 4, 5) AND ro."IsSystemRole" """,
                ["Reports.Share"], Process, "Report sharing access"));
        }

        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DO $$
                BEGIN
                    LOCK TABLE "SavedReports", "ReportShares", "ReportSchedules", "ReportScheduleRecipients", "ScheduledReportSnapshots", "Roles", "Permissions", "RolePermissions" IN ACCESS EXCLUSIVE MODE;
                    IF EXISTS (SELECT 1 FROM "SavedReports") OR EXISTS (SELECT 1 FROM "ReportShares") THEN
                        RAISE EXCEPTION 'Cannot roll back report builder while saved reports or shares exist.';
                    END IF;
                    IF EXISTS (SELECT 1 FROM "ReportSchedules") OR EXISTS (SELECT 1 FROM "ReportScheduleRecipients") THEN
                        RAISE EXCEPTION 'Cannot roll back report builder while report schedules exist.';
                    END IF;
                    IF EXISTS (SELECT 1 FROM "ScheduledReportSnapshots") THEN
                        RAISE EXCEPTION 'Cannot roll back report builder while scheduled report snapshots exist.';
                    END IF;
                    IF EXISTS (
                        SELECT 1 FROM "RolePermissions" rp
                        JOIN "Permissions" p ON p."Id" = rp."PermissionId"
                        JOIN "Roles" ro ON ro."Id" = rp."RoleId"
                        WHERE (p."Code" = 'Reports.Build' AND ro."Type" NOT IN (1, 2, 3, 4, 5))
                           OR (p."Code" = 'Reports.Share' AND ro."Type" NOT IN (1, 4, 5))
                    ) THEN
                        RAISE EXCEPTION 'Cannot roll back report builder permissions while additional role grants exist.';
                    END IF;
                END $$;
                """);
            migrationBuilder.Sql(RoleGrantSql.Revoke(Codes, Process + " (Down)", "Report builder grants rolled back"));

            migrationBuilder.DropTable(
                name: "ScheduledReportSnapshots");

            migrationBuilder.DropTable(
                name: "ReportScheduleRecipients");

            migrationBuilder.DropTable(
                name: "ReportSchedules");

            migrationBuilder.DropTable(
                name: "ReportShares");

            migrationBuilder.DropTable(
                name: "SavedReports");
        }
    }
}
