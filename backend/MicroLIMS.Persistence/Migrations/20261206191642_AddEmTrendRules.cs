using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddEmTrendRules : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "EmSeasons",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    SectionId = table.Column<int>(type: "integer", nullable: false),
                    Name = table.Column<string>(type: "character varying(150)", maxLength: 150, nullable: false),
                    StartMonth = table.Column<int>(type: "integer", nullable: false),
                    EndMonth = table.Column<int>(type: "integer", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_EmSeasons", x => x.Id);
                    table.ForeignKey(
                        name: "FK_EmSeasons_DocumentSections_SectionId",
                        column: x => x.SectionId,
                        principalTable: "DocumentSections",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.CheckConstraint("CK_EmSeasons_Months", "\"StartMonth\" BETWEEN 1 AND 12 AND \"EndMonth\" BETWEEN 1 AND 12");
                });

            migrationBuilder.CreateTable(
                name: "EmTrendNotificationDeliveries",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    Attempts = table.Column<int>(type: "integer", nullable: false),
                    CreatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    DedupKey = table.Column<string>(type: "character varying(150)", maxLength: 150, nullable: false),
                    DeliveredAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    EventType = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    LastError = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    ReviewId = table.Column<int>(type: "integer", nullable: true),
                    SampleId = table.Column<int>(type: "integer", nullable: true),
                    SectionId = table.Column<int>(type: "integer", nullable: false),
                    TargetId = table.Column<int>(type: "integer", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_EmTrendNotificationDeliveries", x => x.Id);
                    table.ForeignKey(
                        name: "FK_EmTrendNotificationDeliveries_DocumentSections_SectionId",
                        column: x => x.SectionId,
                        principalTable: "DocumentSections",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_EmTrendNotificationDeliveries_DedupKey",
                table: "EmTrendNotificationDeliveries",
                column: "DedupKey",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_EmTrendNotificationDeliveries_SectionId",
                table: "EmTrendNotificationDeliveries",
                column: "SectionId");

            migrationBuilder.CreateIndex(
                name: "IX_EmTrendNotificationDeliveries_DeliveredAtUtc_Attempts_Id",
                table: "EmTrendNotificationDeliveries",
                columns: new[] { "DeliveredAtUtc", "Attempts", "Id" });

            migrationBuilder.CreateTable(
                name: "EmTrendEvaluationRequests",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    SampleId = table.Column<int>(type: "integer", nullable: false),
                    RequestedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    Attempts = table.Column<int>(type: "integer", nullable: false),
                    LastError = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    DoneAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_EmTrendEvaluationRequests", x => x.Id);
                    table.ForeignKey(
                        name: "FK_EmTrendEvaluationRequests_Samples_SampleId",
                        column: x => x.SampleId,
                        principalTable: "Samples",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "EmTrendRules",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    Type = table.Column<int>(type: "integer", nullable: false),
                    GradeId = table.Column<int>(type: "integer", nullable: false),
                    RoomId = table.Column<int>(type: "integer", nullable: true),
                    TestType = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    SectionId = table.Column<int>(type: "integer", nullable: false),
                    IsActive = table.Column<bool>(type: "boolean", nullable: false),
                    LatestVersionNo = table.Column<int>(type: "integer", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_EmTrendRules", x => x.Id);
                    table.ForeignKey(
                        name: "FK_EmTrendRules_DocumentSections_SectionId",
                        column: x => x.SectionId,
                        principalTable: "DocumentSections",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_EmTrendRules_EmGrades_GradeId",
                        column: x => x.GradeId,
                        principalTable: "EmGrades",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_EmTrendRules_Rooms_RoomId",
                        column: x => x.RoomId,
                        principalTable: "Rooms",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "EmTrendRuleVersions",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    RuleId = table.Column<int>(type: "integer", nullable: false),
                    VersionNo = table.Column<int>(type: "integer", nullable: false),
                    EffectiveFrom = table.Column<DateOnly>(type: "date", nullable: false),
                    ParametersJson = table.Column<string>(type: "text", nullable: false),
                    CreatedByUserId = table.Column<int>(type: "integer", nullable: false),
                    CreatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_EmTrendRuleVersions", x => x.Id);
                    table.ForeignKey(
                        name: "FK_EmTrendRuleVersions_EmTrendRules_RuleId",
                        column: x => x.RuleId,
                        principalTable: "EmTrendRules",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_EmTrendRuleVersions_Users_CreatedByUserId",
                        column: x => x.CreatedByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "EmTrendFirings",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    RuleVersionId = table.Column<int>(type: "integer", nullable: false),
                    RoomId = table.Column<int>(type: "integer", nullable: false),
                    TestType = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    PatternKey = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    FiredAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    ExcursionReviewId = table.Column<int>(type: "integer", nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_EmTrendFirings", x => x.Id);
                    table.ForeignKey(
                        name: "FK_EmTrendFirings_EmTrendRuleVersions_RuleVersionId",
                        column: x => x.RuleVersionId,
                        principalTable: "EmTrendRuleVersions",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_EmTrendFirings_OosInvestigations_ExcursionReviewId",
                        column: x => x.ExcursionReviewId,
                        principalTable: "OosInvestigations",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_EmTrendFirings_Rooms_RoomId",
                        column: x => x.RoomId,
                        principalTable: "Rooms",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "SampleLocationTrendFlags",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    SampleLocationId = table.Column<int>(type: "integer", nullable: false),
                    FiringId = table.Column<int>(type: "integer", nullable: false),
                    FlaggedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_SampleLocationTrendFlags", x => x.Id);
                    table.ForeignKey(
                        name: "FK_SampleLocationTrendFlags_EmTrendFirings_FiringId",
                        column: x => x.FiringId,
                        principalTable: "EmTrendFirings",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_SampleLocationTrendFlags_SampleLocations_SampleLocationId",
                        column: x => x.SampleLocationId,
                        principalTable: "SampleLocations",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_EmSeasons_SectionId_Name",
                table: "EmSeasons",
                columns: new[] { "SectionId", "Name" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_EmTrendEvaluationRequests_DoneAtUtc_Attempts_Id",
                table: "EmTrendEvaluationRequests",
                columns: new[] { "DoneAtUtc", "Attempts", "Id" });

            migrationBuilder.CreateIndex(
                name: "IX_EmTrendEvaluationRequests_SampleId",
                table: "EmTrendEvaluationRequests",
                column: "SampleId");

            migrationBuilder.CreateIndex(
                name: "IX_EmTrendFirings_ExcursionReviewId",
                table: "EmTrendFirings",
                column: "ExcursionReviewId");

            migrationBuilder.CreateIndex(
                name: "IX_EmTrendFirings_RoomId",
                table: "EmTrendFirings",
                column: "RoomId");

            migrationBuilder.CreateIndex(
                name: "IX_EmTrendFirings_RuleVersionId_RoomId_PatternKey",
                table: "EmTrendFirings",
                columns: new[] { "RuleVersionId", "RoomId", "PatternKey" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_EmTrendRules_GradeId",
                table: "EmTrendRules",
                column: "GradeId");

            migrationBuilder.CreateIndex(
                name: "IX_EmTrendRules_RoomId",
                table: "EmTrendRules",
                column: "RoomId");

            migrationBuilder.CreateIndex(
                name: "IX_EmTrendRules_SectionId",
                table: "EmTrendRules",
                column: "SectionId");

            migrationBuilder.CreateIndex(
                name: "IX_EmTrendRuleVersions_CreatedByUserId",
                table: "EmTrendRuleVersions",
                column: "CreatedByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_EmTrendRuleVersions_RuleId_EffectiveFrom",
                table: "EmTrendRuleVersions",
                columns: new[] { "RuleId", "EffectiveFrom" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_EmTrendRuleVersions_RuleId_VersionNo",
                table: "EmTrendRuleVersions",
                columns: new[] { "RuleId", "VersionNo" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_SampleLocationTrendFlags_FiringId",
                table: "SampleLocationTrendFlags",
                column: "FiringId");

            migrationBuilder.CreateIndex(
                name: "IX_SampleLocationTrendFlags_SampleLocationId_FiringId",
                table: "SampleLocationTrendFlags",
                columns: new[] { "SampleLocationId", "FiringId" },
                unique: true);
            migrationBuilder.Sql("""
                CREATE TRIGGER trg_emtrendruleversions_immutable
                BEFORE UPDATE OR DELETE ON "EmTrendRuleVersions"
                FOR EACH ROW EXECUTE FUNCTION prevent_audit_modification();

                CREATE TRIGGER trg_emtrendruleversions_no_truncate
                BEFORE TRUNCATE ON "EmTrendRuleVersions"
                FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();

                CREATE TRIGGER trg_emtrendfirings_immutable
                BEFORE UPDATE OR DELETE ON "EmTrendFirings"
                FOR EACH ROW EXECUTE FUNCTION prevent_audit_modification();

                CREATE TRIGGER trg_emtrendfirings_no_truncate
                BEFORE TRUNCATE ON "EmTrendFirings"
                FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();

                CREATE TRIGGER trg_samplelocationtrendflags_immutable
                BEFORE UPDATE OR DELETE ON "SampleLocationTrendFlags"
                FOR EACH ROW EXECUTE FUNCTION prevent_audit_modification();

                CREATE TRIGGER trg_samplelocationtrendflags_no_truncate
                BEFORE TRUNCATE ON "SampleLocationTrendFlags"
                FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DO $$
                BEGIN
                    LOCK TABLE "EmSeasons", "EmTrendNotificationDeliveries", "EmTrendEvaluationRequests", "EmTrendRules", "EmTrendRuleVersions", "EmTrendFirings", "SampleLocationTrendFlags" IN ACCESS EXCLUSIVE MODE;
                    IF EXISTS (SELECT 1 FROM "EmSeasons")
                        OR EXISTS (SELECT 1 FROM "EmTrendNotificationDeliveries")
                        OR EXISTS (SELECT 1 FROM "EmTrendEvaluationRequests")
                        OR EXISTS (SELECT 1 FROM "EmTrendRules")
                        OR EXISTS (SELECT 1 FROM "EmTrendRuleVersions")
                        OR EXISTS (SELECT 1 FROM "EmTrendFirings")
                        OR EXISTS (SELECT 1 FROM "SampleLocationTrendFlags") THEN
                        RAISE EXCEPTION 'Cannot downgrade AddEmTrendRules while EM trend data exists.';
                    END IF;
                END $$;
                """);

            migrationBuilder.DropTable(
                name: "EmTrendNotificationDeliveries");

            migrationBuilder.DropTable(
                name: "EmSeasons");

            migrationBuilder.DropTable(
                name: "EmTrendEvaluationRequests");

            migrationBuilder.DropTable(
                name: "SampleLocationTrendFlags");

            migrationBuilder.DropTable(
                name: "EmTrendFirings");

            migrationBuilder.DropTable(
                name: "EmTrendRuleVersions");

            migrationBuilder.DropTable(
                name: "EmTrendRules");
        }
    }
}
