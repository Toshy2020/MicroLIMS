using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AllowStabilityRetestSamples : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_Samples_StabilityPullId",
                table: "Samples");

            migrationBuilder.CreateIndex(
                name: "IX_Samples_StabilityPullId",
                table: "Samples",
                column: "StabilityPullId");

            migrationBuilder.CreateIndex(
                name: "IX_Samples_OriginalStabilityPull",
                table: "Samples",
                column: "StabilityPullId",
                unique: true,
                filter: " \"OriginSampleId\" IS NULL AND \"StabilityPullId\" IS NOT NULL ");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                LOCK TABLE "Samples" IN ACCESS EXCLUSIVE MODE;
                DO $$
                BEGIN
                    IF EXISTS (SELECT 1 FROM "Samples" WHERE "StabilityPullId" IS NOT NULL
                        GROUP BY "StabilityPullId" HAVING COUNT(*) > 1) THEN
                        RAISE EXCEPTION 'Cannot restore one sample per stability pull while retest samples share a pull';
                    END IF;
                END $$;
                """);
            migrationBuilder.DropIndex(
                name: "IX_Samples_StabilityPullId",
                table: "Samples");

            migrationBuilder.DropIndex(
                name: "IX_Samples_OriginalStabilityPull",
                table: "Samples");

            migrationBuilder.CreateIndex(
                name: "IX_Samples_StabilityPullId",
                table: "Samples",
                column: "StabilityPullId",
                unique: true);
        }
    }
}
