using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class ConfirmatoryIncubationLocations : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "IncubationLocations",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    IncubationId = table.Column<int>(type: "integer", nullable: false),
                    SampleLocationId = table.Column<int>(type: "integer", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_IncubationLocations", x => x.Id);
                    table.ForeignKey(
                        name: "FK_IncubationLocations_Incubations_IncubationId",
                        column: x => x.IncubationId,
                        principalTable: "Incubations",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_IncubationLocations_SampleLocations_SampleLocationId",
                        column: x => x.SampleLocationId,
                        principalTable: "SampleLocations",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "IncubationMedia",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    IncubationId = table.Column<int>(type: "integer", nullable: false),
                    MediumIndex = table.Column<int>(type: "integer", nullable: false),
                    MaterialId = table.Column<int>(type: "integer", nullable: false),
                    MediaId = table.Column<int>(type: "integer", nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_IncubationMedia", x => x.Id);
                    table.ForeignKey(
                        name: "FK_IncubationMedia_Incubations_IncubationId",
                        column: x => x.IncubationId,
                        principalTable: "Incubations",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_IncubationMedia_Materials_MaterialId",
                        column: x => x.MaterialId,
                        principalTable: "Materials",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_IncubationMedia_Media_MediaId",
                        column: x => x.MediaId,
                        principalTable: "Media",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_IncubationLocations_IncubationId_SampleLocationId",
                table: "IncubationLocations",
                columns: new[] { "IncubationId", "SampleLocationId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_IncubationLocations_SampleLocationId",
                table: "IncubationLocations",
                column: "SampleLocationId");

            migrationBuilder.CreateIndex(
                name: "IX_IncubationMedia_IncubationId_MediumIndex",
                table: "IncubationMedia",
                columns: new[] { "IncubationId", "MediumIndex" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_IncubationMedia_MaterialId",
                table: "IncubationMedia",
                column: "MaterialId");

            migrationBuilder.CreateIndex(
                name: "IX_IncubationMedia_MediaId",
                table: "IncubationMedia",
                column: "MediaId");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "IncubationLocations");

            migrationBuilder.DropTable(
                name: "IncubationMedia");
        }
    }
}
