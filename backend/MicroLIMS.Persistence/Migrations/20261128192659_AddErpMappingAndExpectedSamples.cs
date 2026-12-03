using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddErpMappingAndExpectedSamples : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "ExpectedSampleId",
                table: "Samples",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "InspectionLotNumber",
                table: "Samples",
                type: "character varying(100)",
                maxLength: 100,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "ExternalCode",
                table: "Items",
                type: "character varying(100)",
                maxLength: 100,
                nullable: true);

            migrationBuilder.CreateTable(
                name: "ErpCategoryMappings",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false),
                    SapCategory = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                    SampleCategory = table.Column<int>(type: "integer", nullable: false),
                    IsActive = table.Column<bool>(type: "boolean", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ErpCategoryMappings", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "ErpCharacteristicMappings",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false),
                    TestCode = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                    ParameterName = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    Characteristic = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    IsActive = table.Column<bool>(type: "boolean", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ErpCharacteristicMappings", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "ErpDecisionMappings",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false),
                    Decision = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                    SapCode = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                    IsActive = table.Column<bool>(type: "boolean", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ErpDecisionMappings", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "ErpManualCorrectionTasks",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false),
                    SampleId = table.Column<int>(type: "integer", nullable: false),
                    InspectionLotNumber = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    CreatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    CreatedByUserId = table.Column<int>(type: "integer", nullable: false),
                    Reason = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: false),
                    ClosedByUserId = table.Column<int>(type: "integer", nullable: true),
                    ClosedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    ClosedComment = table.Column<string>(type: "character varying(2000)", maxLength: 2000, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ErpManualCorrectionTasks", x => x.Id);
                    table.ForeignKey(
                        name: "FK_ErpManualCorrectionTasks_Samples_SampleId",
                        column: x => x.SampleId,
                        principalTable: "Samples",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ErpManualCorrectionTasks_Users_ClosedByUserId",
                        column: x => x.ClosedByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ErpManualCorrectionTasks_Users_CreatedByUserId",
                        column: x => x.CreatedByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "ErpPlantMappings",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false),
                    Plant = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                    SectionId = table.Column<int>(type: "integer", nullable: false),
                    IsActive = table.Column<bool>(type: "boolean", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ErpPlantMappings", x => x.Id);
                    table.ForeignKey(
                        name: "FK_ErpPlantMappings_DocumentSections_SectionId",
                        column: x => x.SectionId,
                        principalTable: "DocumentSections",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "ExpectedSamples",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false),
                    InspectionLotNumber = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    Origin = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                    ItemId = table.Column<int>(type: "integer", nullable: false),
                    BatchNumber = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    ControlNumber = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    Plant = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                    Quantity = table.Column<decimal>(type: "numeric(28,10)", precision: 28, scale: 10, nullable: true),
                    Unit = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: true),
                    Supplier = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    SupplierBatch = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    MfgDate = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    ExpDate = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    SectionIdsJson = table.Column<string>(type: "jsonb", nullable: false),
                    Status = table.Column<int>(type: "integer", nullable: false),
                    SampleId = table.Column<int>(type: "integer", nullable: true),
                    CreatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    ReceivedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    CancelledAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    CancelReason = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ExpectedSamples", x => x.Id);
                    table.ForeignKey(
                        name: "FK_ExpectedSamples_Items_ItemId",
                        column: x => x.ItemId,
                        principalTable: "Items",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ExpectedSamples_Samples_SampleId",
                        column: x => x.SampleId,
                        principalTable: "Samples",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_Samples_ExpectedSampleId",
                table: "Samples",
                column: "ExpectedSampleId");

            migrationBuilder.CreateIndex(
                name: "IX_Samples_InspectionLotNumber",
                table: "Samples",
                column: "InspectionLotNumber");

            migrationBuilder.CreateIndex(
                name: "IX_Items_ExternalCode",
                table: "Items",
                column: "ExternalCode",
                unique: true,
                filter: "\"ExternalCode\" IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "IX_ErpCategoryMappings_SapCategory",
                table: "ErpCategoryMappings",
                column: "SapCategory",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_ErpCharacteristicMappings_TestCode_NullParam",
                table: "ErpCharacteristicMappings",
                column: "TestCode",
                unique: true,
                filter: "\"ParameterName\" IS NULL");

            migrationBuilder.CreateIndex(
                name: "IX_ErpCharacteristicMappings_TestCode_ParameterName",
                table: "ErpCharacteristicMappings",
                columns: new[] { "TestCode", "ParameterName" },
                unique: true,
                filter: "\"ParameterName\" IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "IX_ErpDecisionMappings_Decision",
                table: "ErpDecisionMappings",
                column: "Decision",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_ErpManualCorrectionTasks_ClosedByUserId",
                table: "ErpManualCorrectionTasks",
                column: "ClosedByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_ErpManualCorrectionTasks_CreatedByUserId",
                table: "ErpManualCorrectionTasks",
                column: "CreatedByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_ErpManualCorrectionTasks_InspectionLotNumber",
                table: "ErpManualCorrectionTasks",
                column: "InspectionLotNumber");

            migrationBuilder.CreateIndex(
                name: "IX_ErpManualCorrectionTasks_SampleId",
                table: "ErpManualCorrectionTasks",
                column: "SampleId");

            migrationBuilder.CreateIndex(
                name: "IX_ErpPlantMappings_Plant_SectionId",
                table: "ErpPlantMappings",
                columns: new[] { "Plant", "SectionId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_ErpPlantMappings_SectionId",
                table: "ErpPlantMappings",
                column: "SectionId");

            migrationBuilder.CreateIndex(
                name: "IX_ExpectedSamples_InspectionLotNumber",
                table: "ExpectedSamples",
                column: "InspectionLotNumber",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_ExpectedSamples_ItemId",
                table: "ExpectedSamples",
                column: "ItemId");

            migrationBuilder.CreateIndex(
                name: "IX_ExpectedSamples_SampleId",
                table: "ExpectedSamples",
                column: "SampleId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_ExpectedSamples_Status",
                table: "ExpectedSamples",
                column: "Status");

            migrationBuilder.AddForeignKey(
                name: "FK_Samples_ExpectedSamples_ExpectedSampleId",
                table: "Samples",
                column: "ExpectedSampleId",
                principalTable: "ExpectedSamples",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_Samples_ExpectedSamples_ExpectedSampleId",
                table: "Samples");

            migrationBuilder.DropTable(
                name: "ErpCategoryMappings");

            migrationBuilder.DropTable(
                name: "ErpCharacteristicMappings");

            migrationBuilder.DropTable(
                name: "ErpDecisionMappings");

            migrationBuilder.DropTable(
                name: "ErpManualCorrectionTasks");

            migrationBuilder.DropTable(
                name: "ErpPlantMappings");

            migrationBuilder.DropTable(
                name: "ExpectedSamples");

            migrationBuilder.DropIndex(
                name: "IX_Samples_ExpectedSampleId",
                table: "Samples");

            migrationBuilder.DropIndex(
                name: "IX_Samples_InspectionLotNumber",
                table: "Samples");

            migrationBuilder.DropIndex(
                name: "IX_Items_ExternalCode",
                table: "Items");

            migrationBuilder.DropColumn(
                name: "ExpectedSampleId",
                table: "Samples");

            migrationBuilder.DropColumn(
                name: "InspectionLotNumber",
                table: "Samples");

            migrationBuilder.DropColumn(
                name: "ExternalCode",
                table: "Items");
        }
    }
}
