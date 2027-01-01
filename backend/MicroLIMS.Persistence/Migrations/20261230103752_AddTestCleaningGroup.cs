using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddTestCleaningGroup : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "CleaningGroup",
                table: "TestDefinitions",
                type: "integer",
                nullable: true);

            // Every physicochemical test that is not an HPLC (12) or ICP (14) method assay was
            // treated as a UV scan (0) until now; storing that keeps existing tests unchanged.
            migrationBuilder.Sql("""
                UPDATE "TestDefinitions" SET "CleaningGroup" = 0
                WHERE "WorkflowType" NOT IN (12, 14)
                  AND "SectionId" IN (SELECT "Id" FROM "DocumentSections" WHERE "Code" = 'FP');
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "CleaningGroup",
                table: "TestDefinitions");
        }
    }
}
