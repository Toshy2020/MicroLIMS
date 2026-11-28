using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddCapturedValueProvenance : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "MeasuredPhProvenance_EquipmentId",
                table: "SolutionPreparations",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "MeasuredPhProvenance_ManualReason",
                table: "SolutionPreparations",
                type: "character varying(1000)",
                maxLength: 1000,
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "MeasuredPhProvenance_ReadingId",
                table: "SolutionPreparations",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "MeasuredPhProvenance_Route",
                table: "SolutionPreparations",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "MeasuredPhProvenance_Source",
                table: "SolutionPreparations",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "PhProvenance_EquipmentId",
                table: "Media",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "PhProvenance_ManualReason",
                table: "Media",
                type: "character varying(1000)",
                maxLength: 1000,
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "PhProvenance_ReadingId",
                table: "Media",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "PhProvenance_Route",
                table: "Media",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "PhProvenance_Source",
                table: "Media",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "TotalWeightProvenance_EquipmentId",
                table: "Media",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "TotalWeightProvenance_ManualReason",
                table: "Media",
                type: "character varying(1000)",
                maxLength: 1000,
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "TotalWeightProvenance_ReadingId",
                table: "Media",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "TotalWeightProvenance_Route",
                table: "Media",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "TotalWeightProvenance_Source",
                table: "Media",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "WeightProvenance_EquipmentId",
                table: "IcpRunSamples",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "WeightProvenance_ManualReason",
                table: "IcpRunSamples",
                type: "character varying(1000)",
                maxLength: 1000,
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "WeightProvenance_ReadingId",
                table: "IcpRunSamples",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "WeightProvenance_Route",
                table: "IcpRunSamples",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "WeightProvenance_Source",
                table: "IcpRunSamples",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "StandardWeightProvenance_EquipmentId",
                table: "HplcSstAnalytes",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "StandardWeightProvenance_ManualReason",
                table: "HplcSstAnalytes",
                type: "character varying(1000)",
                maxLength: 1000,
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "StandardWeightProvenance_ReadingId",
                table: "HplcSstAnalytes",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "StandardWeightProvenance_Route",
                table: "HplcSstAnalytes",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "StandardWeightProvenance_Source",
                table: "HplcSstAnalytes",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "WeightProvenance_EquipmentId",
                table: "HplcSampleReplicates",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "WeightProvenance_ManualReason",
                table: "HplcSampleReplicates",
                type: "character varying(1000)",
                maxLength: 1000,
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "WeightProvenance_ReadingId",
                table: "HplcSampleReplicates",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "WeightProvenance_Route",
                table: "HplcSampleReplicates",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "WeightProvenance_Source",
                table: "HplcSampleReplicates",
                type: "integer",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "MeasuredPhProvenance_EquipmentId",
                table: "SolutionPreparations");

            migrationBuilder.DropColumn(
                name: "MeasuredPhProvenance_ManualReason",
                table: "SolutionPreparations");

            migrationBuilder.DropColumn(
                name: "MeasuredPhProvenance_ReadingId",
                table: "SolutionPreparations");

            migrationBuilder.DropColumn(
                name: "MeasuredPhProvenance_Route",
                table: "SolutionPreparations");

            migrationBuilder.DropColumn(
                name: "MeasuredPhProvenance_Source",
                table: "SolutionPreparations");

            migrationBuilder.DropColumn(
                name: "PhProvenance_EquipmentId",
                table: "Media");

            migrationBuilder.DropColumn(
                name: "PhProvenance_ManualReason",
                table: "Media");

            migrationBuilder.DropColumn(
                name: "PhProvenance_ReadingId",
                table: "Media");

            migrationBuilder.DropColumn(
                name: "PhProvenance_Route",
                table: "Media");

            migrationBuilder.DropColumn(
                name: "PhProvenance_Source",
                table: "Media");

            migrationBuilder.DropColumn(
                name: "TotalWeightProvenance_EquipmentId",
                table: "Media");

            migrationBuilder.DropColumn(
                name: "TotalWeightProvenance_ManualReason",
                table: "Media");

            migrationBuilder.DropColumn(
                name: "TotalWeightProvenance_ReadingId",
                table: "Media");

            migrationBuilder.DropColumn(
                name: "TotalWeightProvenance_Route",
                table: "Media");

            migrationBuilder.DropColumn(
                name: "TotalWeightProvenance_Source",
                table: "Media");

            migrationBuilder.DropColumn(
                name: "WeightProvenance_EquipmentId",
                table: "IcpRunSamples");

            migrationBuilder.DropColumn(
                name: "WeightProvenance_ManualReason",
                table: "IcpRunSamples");

            migrationBuilder.DropColumn(
                name: "WeightProvenance_ReadingId",
                table: "IcpRunSamples");

            migrationBuilder.DropColumn(
                name: "WeightProvenance_Route",
                table: "IcpRunSamples");

            migrationBuilder.DropColumn(
                name: "WeightProvenance_Source",
                table: "IcpRunSamples");

            migrationBuilder.DropColumn(
                name: "StandardWeightProvenance_EquipmentId",
                table: "HplcSstAnalytes");

            migrationBuilder.DropColumn(
                name: "StandardWeightProvenance_ManualReason",
                table: "HplcSstAnalytes");

            migrationBuilder.DropColumn(
                name: "StandardWeightProvenance_ReadingId",
                table: "HplcSstAnalytes");

            migrationBuilder.DropColumn(
                name: "StandardWeightProvenance_Route",
                table: "HplcSstAnalytes");

            migrationBuilder.DropColumn(
                name: "StandardWeightProvenance_Source",
                table: "HplcSstAnalytes");

            migrationBuilder.DropColumn(
                name: "WeightProvenance_EquipmentId",
                table: "HplcSampleReplicates");

            migrationBuilder.DropColumn(
                name: "WeightProvenance_ManualReason",
                table: "HplcSampleReplicates");

            migrationBuilder.DropColumn(
                name: "WeightProvenance_ReadingId",
                table: "HplcSampleReplicates");

            migrationBuilder.DropColumn(
                name: "WeightProvenance_Route",
                table: "HplcSampleReplicates");

            migrationBuilder.DropColumn(
                name: "WeightProvenance_Source",
                table: "HplcSampleReplicates");
        }
    }
}
