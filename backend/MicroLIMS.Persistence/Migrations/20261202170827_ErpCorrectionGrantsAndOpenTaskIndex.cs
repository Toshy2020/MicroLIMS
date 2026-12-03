using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class ErpCorrectionGrantsAndOpenTaskIndex : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AlterColumn<string>(
                name: "Reason",
                table: "ErpManualCorrectionTasks",
                type: "text",
                nullable: false,
                oldClrType: typeof(string),
                oldType: "character varying(1000)",
                oldMaxLength: 1000);

            migrationBuilder.CreateIndex(
                name: "UX_ErpManualCorrectionTasks_OpenSample",
                table: "ErpManualCorrectionTasks",
                column: "SampleId",
                unique: true,
                filter: "\"ClosedAtUtc\" IS NULL");

            // AddIntegrationMessaging already created both permissions (not enforced) and granted them
            // to the existing system roles (Erp.Monitor: Section Head, QA, System Administrator;
            // Erp.ApproveCorrection: QA). A fresh database gets the same grants from DbSeeder.
            // E2 Task 5 starts enforcing both, so only the flag changes here.
            migrationBuilder.Sql("""
                UPDATE "Permissions" SET "IsEnforced" = TRUE
                WHERE "Code" IN ('Erp.Monitor', 'Erp.ApproveCorrection') AND NOT "IsEnforced";
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // The earlier ERP migration owns these roles' default ERP grants.
            migrationBuilder.Sql("""
                UPDATE "Permissions" SET "IsEnforced" = FALSE
                WHERE "Code" IN ('Erp.Monitor', 'Erp.ApproveCorrection') AND "IsEnforced";
                """);

            migrationBuilder.DropIndex(
                name: "UX_ErpManualCorrectionTasks_OpenSample",
                table: "ErpManualCorrectionTasks");

            migrationBuilder.AlterColumn<string>(
                name: "Reason",
                table: "ErpManualCorrectionTasks",
                type: "character varying(1000)",
                maxLength: 1000,
                nullable: false,
                oldClrType: typeof(string),
                oldType: "text");
        }
    }
}
