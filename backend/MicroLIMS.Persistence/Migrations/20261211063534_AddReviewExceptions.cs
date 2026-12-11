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
