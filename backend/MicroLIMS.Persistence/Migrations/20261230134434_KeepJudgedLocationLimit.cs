using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class KeepJudgedLocationLimit : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "JudgedExpectedResultText",
                table: "SampleLocations",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "JudgedLimitType",
                table: "SampleLocations",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "JudgedLowerInclusive",
                table: "SampleLocations",
                type: "boolean",
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "JudgedLowerLimit",
                table: "SampleLocations",
                type: "numeric",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "JudgedUnit",
                table: "SampleLocations",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "JudgedUpperInclusive",
                table: "SampleLocations",
                type: "boolean",
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "JudgedUpperLimit",
                table: "SampleLocations",
                type: "numeric",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "OriginLocationId",
                table: "SampleLocations",
                type: "integer",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_SampleLocations_OriginLocationId",
                table: "SampleLocations",
                column: "OriginLocationId");

            migrationBuilder.AddForeignKey(
                name: "FK_SampleLocations_SampleLocations_OriginLocationId",
                table: "SampleLocations",
                column: "OriginLocationId",
                principalTable: "SampleLocations",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_SampleLocations_SampleLocations_OriginLocationId",
                table: "SampleLocations");

            migrationBuilder.DropIndex(
                name: "IX_SampleLocations_OriginLocationId",
                table: "SampleLocations");

            migrationBuilder.DropColumn(
                name: "JudgedExpectedResultText",
                table: "SampleLocations");

            migrationBuilder.DropColumn(
                name: "JudgedLimitType",
                table: "SampleLocations");

            migrationBuilder.DropColumn(
                name: "JudgedLowerInclusive",
                table: "SampleLocations");

            migrationBuilder.DropColumn(
                name: "JudgedLowerLimit",
                table: "SampleLocations");

            migrationBuilder.DropColumn(
                name: "JudgedUnit",
                table: "SampleLocations");

            migrationBuilder.DropColumn(
                name: "JudgedUpperInclusive",
                table: "SampleLocations");

            migrationBuilder.DropColumn(
                name: "JudgedUpperLimit",
                table: "SampleLocations");

            migrationBuilder.DropColumn(
                name: "OriginLocationId",
                table: "SampleLocations");
        }
    }
}
