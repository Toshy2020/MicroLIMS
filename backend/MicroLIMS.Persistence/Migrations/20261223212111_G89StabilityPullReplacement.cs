using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class G89StabilityPullReplacement : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_StabilityPulls_PlacementId_TimePointId",
                table: "StabilityPulls");

            migrationBuilder.AddColumn<bool>(
                name: "ReplacedLate",
                table: "StabilityPulls",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<string>(
                name: "ReplacementReason",
                table: "StabilityPulls",
                type: "character varying(4000)",
                maxLength: 4000,
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "ReplacementSignatureId",
                table: "StabilityPulls",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "ReplacesPullId",
                table: "StabilityPulls",
                type: "integer",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_StabilityPulls_PlacementId_TimePointId",
                table: "StabilityPulls",
                columns: new[] { "PlacementId", "TimePointId" },
                unique: true,
                filter: "\"ReplacesPullId\" IS NULL");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityPulls_ReplacementSignatureId",
                table: "StabilityPulls",
                column: "ReplacementSignatureId");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityPulls_ReplacesPullId",
                table: "StabilityPulls",
                column: "ReplacesPullId",
                unique: true,
                filter: "\"ReplacesPullId\" IS NOT NULL");

            migrationBuilder.AddForeignKey(
                name: "FK_StabilityPulls_ElectronicSignatures_ReplacementSignatureId",
                table: "StabilityPulls",
                column: "ReplacementSignatureId",
                principalTable: "ElectronicSignatures",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "FK_StabilityPulls_StabilityPulls_ReplacesPullId",
                table: "StabilityPulls",
                column: "ReplacesPullId",
                principalTable: "StabilityPulls",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Rolling back would make the two rows of a replaced time point collide on the old unique index and would
            // lose which pull replaced which. Stop first, before any index or column change, and say why.
            migrationBuilder.Sql(
                "DO $$ BEGIN IF EXISTS (SELECT 1 FROM \"StabilityPulls\" WHERE \"ReplacesPullId\" IS NOT NULL) THEN " +
                "RAISE EXCEPTION 'Cannot roll back G89: stability pulls that replace a voided pull exist. Keep this migration.'; " +
                "END IF; END $$;");

            migrationBuilder.DropForeignKey(
                name: "FK_StabilityPulls_ElectronicSignatures_ReplacementSignatureId",
                table: "StabilityPulls");

            migrationBuilder.DropForeignKey(
                name: "FK_StabilityPulls_StabilityPulls_ReplacesPullId",
                table: "StabilityPulls");

            migrationBuilder.DropIndex(
                name: "IX_StabilityPulls_PlacementId_TimePointId",
                table: "StabilityPulls");

            migrationBuilder.DropIndex(
                name: "IX_StabilityPulls_ReplacementSignatureId",
                table: "StabilityPulls");

            migrationBuilder.DropIndex(
                name: "IX_StabilityPulls_ReplacesPullId",
                table: "StabilityPulls");

            migrationBuilder.DropColumn(
                name: "ReplacedLate",
                table: "StabilityPulls");

            migrationBuilder.DropColumn(
                name: "ReplacementReason",
                table: "StabilityPulls");

            migrationBuilder.DropColumn(
                name: "ReplacementSignatureId",
                table: "StabilityPulls");

            migrationBuilder.DropColumn(
                name: "ReplacesPullId",
                table: "StabilityPulls");

            migrationBuilder.CreateIndex(
                name: "IX_StabilityPulls_PlacementId_TimePointId",
                table: "StabilityPulls",
                columns: new[] { "PlacementId", "TimePointId" },
                unique: true);
        }
    }
}
