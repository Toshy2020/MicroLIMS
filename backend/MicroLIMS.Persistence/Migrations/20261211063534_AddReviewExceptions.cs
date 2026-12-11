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
