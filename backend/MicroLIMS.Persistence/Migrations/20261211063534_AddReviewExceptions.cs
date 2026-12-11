using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddReviewExceptions : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "ReviewSectionSettings",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    SectionId = table.Column<int>(type: "integer", nullable: false),
                    NearExpiryDays = table.Column<int>(type: "integer", nullable: true),
                    UpdatedByUserId = table.Column<int>(type: "integer", nullable: false),
                    UpdatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ReviewSectionSettings", x => x.Id);
                    table.CheckConstraint("CK_ReviewSectionSettings_NearExpiryDays", "\"NearExpiryDays\" IS NULL OR (\"NearExpiryDays\" >= 1 AND \"NearExpiryDays\" <= 365)");
                    table.ForeignKey(
                        name: "FK_ReviewSectionSettings_DocumentSections_SectionId",
                        column: x => x.SectionId,
                        principalTable: "DocumentSections",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ReviewSectionSettings_Users_UpdatedByUserId",
                        column: x => x.UpdatedByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "ReviewExceptionTicks",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    SampleId = table.Column<int>(type: "integer", nullable: false),
                    SectionId = table.Column<int>(type: "integer", nullable: false),
                    Key = table.Column<string>(type: "character(64)", nullable: false),
                    ReviewerUserId = table.Column<int>(type: "integer", nullable: false),
                    Comment = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: true),
                    TickedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    UntickedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ReviewExceptionTicks", x => x.Id);
                    table.CheckConstraint("CK_ReviewExceptionTicks_Key", "\"Key\" ~ '^[0-9a-f]{64}$'");
                    table.ForeignKey(
                        name: "FK_ReviewExceptionTicks_DocumentSections_SectionId",
                        column: x => x.SectionId,
                        principalTable: "DocumentSections",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ReviewExceptionTicks_Samples_SampleId",
                        column: x => x.SampleId,
                        principalTable: "Samples",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ReviewExceptionTicks_Users_ReviewerUserId",
                        column: x => x.ReviewerUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "ReviewExceptionLists",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    ReviewSignatureId = table.Column<int>(type: "integer", nullable: false),
                    SampleId = table.Column<int>(type: "integer", nullable: false),
                    SectionId = table.Column<int>(type: "integer", nullable: false),
                    ReviewerUserId = table.Column<int>(type: "integer", nullable: false),
                    ExceptionCount = table.Column<int>(type: "integer", nullable: false),
                    ListSha256 = table.Column<string>(type: "character(64)", nullable: false),
                    RecordedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ReviewExceptionLists", x => x.Id);
                    table.CheckConstraint("CK_ReviewExceptionLists_ExceptionCount", "\"ExceptionCount\" >= 0");
                    table.CheckConstraint("CK_ReviewExceptionLists_ListSha256", "\"ListSha256\" ~ '^[0-9a-f]{64}$'");
                    table.ForeignKey(
                        name: "FK_ReviewExceptionLists_DocumentSections_SectionId",
                        column: x => x.SectionId,
                        principalTable: "DocumentSections",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ReviewExceptionLists_ElectronicSignatures_ReviewSignatureId",
                        column: x => x.ReviewSignatureId,
                        principalTable: "ElectronicSignatures",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ReviewExceptionLists_Samples_SampleId",
                        column: x => x.SampleId,
                        principalTable: "Samples",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ReviewExceptionLists_Users_ReviewerUserId",
                        column: x => x.ReviewerUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "ReviewExceptionRecords",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    ReviewExceptionListId = table.Column<int>(type: "integer", nullable: false),
                    Key = table.Column<string>(type: "character(64)", nullable: false),
                    Group = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                    Kind = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                    TestOrderId = table.Column<int>(type: "integer", nullable: false),
                    TestCode = table.Column<string>(type: "text", nullable: false),
                    Summary = table.Column<string>(type: "text", nullable: false),
                    DetailsJson = table.Column<string>(type: "text", nullable: false),
                    EvidenceRef = table.Column<string>(type: "text", nullable: true),
                    Comment = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: true),
                    TickedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    ReviewExceptionTickId = table.Column<int>(type: "integer", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ReviewExceptionRecords", x => x.Id);
                    table.CheckConstraint("CK_ReviewExceptionRecords_Key", "\"Key\" ~ '^[0-9a-f]{64}$'");
                    table.ForeignKey(
                        name: "FK_ReviewExceptionRecords_ReviewExceptionLists_ReviewException~",
                        column: x => x.ReviewExceptionListId,
                        principalTable: "ReviewExceptionLists",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ReviewExceptionRecords_ReviewExceptionTicks_ReviewException~",
                        column: x => x.ReviewExceptionTickId,
                        principalTable: "ReviewExceptionTicks",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ReviewExceptionRecords_TestOrders_TestOrderId",
                        column: x => x.TestOrderId,
                        principalTable: "TestOrders",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_ReviewExceptionTicks_ActiveTick",
                table: "ReviewExceptionTicks",
                columns: new[] { "SampleId", "SectionId", "Key", "ReviewerUserId" },
                unique: true,
                filter: "\"UntickedAtUtc\" IS NULL");

            migrationBuilder.CreateIndex(
                name: "IX_ReviewExceptionTicks_ReviewerUserId",
                table: "ReviewExceptionTicks",
                column: "ReviewerUserId");

            migrationBuilder.CreateIndex(
                name: "IX_ReviewExceptionTicks_SectionId",
                table: "ReviewExceptionTicks",
                column: "SectionId");

            migrationBuilder.CreateIndex(
                name: "IX_ReviewExceptionLists_ReviewerUserId",
                table: "ReviewExceptionLists",
                column: "ReviewerUserId");

            migrationBuilder.CreateIndex(
                name: "IX_ReviewExceptionLists_ReviewSignatureId",
                table: "ReviewExceptionLists",
                column: "ReviewSignatureId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_ReviewExceptionLists_SampleId_SectionId",
                table: "ReviewExceptionLists",
                columns: new[] { "SampleId", "SectionId" });

            migrationBuilder.CreateIndex(
                name: "IX_ReviewExceptionLists_SectionId",
                table: "ReviewExceptionLists",
                column: "SectionId");

            migrationBuilder.CreateIndex(
                name: "IX_ReviewExceptionRecords_ReviewExceptionListId_Key",
                table: "ReviewExceptionRecords",
                columns: new[] { "ReviewExceptionListId", "Key" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_ReviewExceptionRecords_ReviewExceptionTickId",
                table: "ReviewExceptionRecords",
                column: "ReviewExceptionTickId");

            migrationBuilder.CreateIndex(
                name: "IX_ReviewExceptionRecords_TestOrderId",
                table: "ReviewExceptionRecords",
                column: "TestOrderId");

            migrationBuilder.CreateIndex(
                name: "IX_AuditLogs_EntityName_EntityId",
                table: "AuditLogs",
                columns: new[] { "EntityName", "EntityId" });

            migrationBuilder.CreateIndex(
                name: "IX_AuditLogs_TestOrderId",
                table: "AuditLogs",
                column: "TestOrderId");

            migrationBuilder.CreateIndex(
                name: "IX_ReviewSectionSettings_SectionId",
                table: "ReviewSectionSettings",
                column: "SectionId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_ReviewSectionSettings_UpdatedByUserId",
                table: "ReviewSectionSettings",
                column: "UpdatedByUserId");

            // The signed exception list and its records are append-only, like the signature they are bound to:
            // no UPDATE or DELETE of a row (BEFORE ... FOR EACH ROW) and no TRUNCATE (same function as the audit tables).
            migrationBuilder.Sql("""
                CREATE FUNCTION protect_review_exception_lists()
                RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN
                    RAISE EXCEPTION 'ReviewExceptionLists records are append-only and cannot be modified or deleted.';
                END;
                $$;

                CREATE TRIGGER trg_reviewexceptionlists_immutable
                BEFORE UPDATE OR DELETE ON "ReviewExceptionLists"
                FOR EACH ROW EXECUTE FUNCTION protect_review_exception_lists();

                CREATE TRIGGER trg_reviewexceptionlists_no_truncate
                BEFORE TRUNCATE ON "ReviewExceptionLists"
                FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();

                CREATE FUNCTION protect_review_exception_records()
                RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN
                    RAISE EXCEPTION 'ReviewExceptionRecords records are append-only and cannot be modified or deleted.';
                END;
                $$;

                CREATE TRIGGER trg_reviewexceptionrecords_immutable
                BEFORE UPDATE OR DELETE ON "ReviewExceptionRecords"
                FOR EACH ROW EXECUTE FUNCTION protect_review_exception_records();

                CREATE TRIGGER trg_reviewexceptionrecords_no_truncate
                BEFORE TRUNCATE ON "ReviewExceptionRecords"
                FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Settings are configuration under audit: refuse to drop them while any exist (same pattern as AddReportBuilder).
            migrationBuilder.Sql("""
                DO $$
                BEGIN
                    LOCK TABLE "ReviewSectionSettings" IN ACCESS EXCLUSIVE MODE;
                    IF EXISTS (SELECT 1 FROM "ReviewSectionSettings") THEN
                        RAISE EXCEPTION 'Cannot roll back review exceptions while review section settings exist.';
                    END IF;
                END $$;
                """);

            // Signed exception lists are part of the signed review record: refuse to drop them while any exist.
            migrationBuilder.Sql("""
                DO $$
                BEGIN
                    LOCK TABLE "ReviewExceptionLists", "ReviewExceptionRecords" IN ACCESS EXCLUSIVE MODE;
                    IF EXISTS (SELECT 1 FROM "ReviewExceptionLists") OR EXISTS (SELECT 1 FROM "ReviewExceptionRecords") THEN
                        RAISE EXCEPTION 'Cannot roll back review exceptions while signed review exception lists exist.';
                    END IF;
                END $$;

                DROP TRIGGER IF EXISTS trg_reviewexceptionrecords_immutable ON "ReviewExceptionRecords";
                DROP TRIGGER IF EXISTS trg_reviewexceptionrecords_no_truncate ON "ReviewExceptionRecords";
                DROP FUNCTION IF EXISTS protect_review_exception_records();
                DROP TRIGGER IF EXISTS trg_reviewexceptionlists_immutable ON "ReviewExceptionLists";
                DROP TRIGGER IF EXISTS trg_reviewexceptionlists_no_truncate ON "ReviewExceptionLists";
                DROP FUNCTION IF EXISTS protect_review_exception_lists();
                """);

            migrationBuilder.DropTable(
                name: "ReviewExceptionRecords");

            migrationBuilder.DropTable(
                name: "ReviewExceptionLists");

            // Ticks are the reviewers' working record: refuse to drop them while any exist.
            migrationBuilder.Sql("""
                DO $$
                BEGIN
                    LOCK TABLE "ReviewExceptionTicks" IN ACCESS EXCLUSIVE MODE;
                    IF EXISTS (SELECT 1 FROM "ReviewExceptionTicks") THEN
                        RAISE EXCEPTION 'Cannot roll back review exceptions while review exception ticks exist.';
                    END IF;
                END $$;
                """);

            migrationBuilder.DropTable(
                name: "ReviewExceptionTicks");

            migrationBuilder.DropTable(
                name: "ReviewSectionSettings");

            migrationBuilder.DropIndex(
                name: "IX_AuditLogs_EntityName_EntityId",
                table: "AuditLogs");

            migrationBuilder.DropIndex(
                name: "IX_AuditLogs_TestOrderId",
                table: "AuditLogs");
        }
    }
}
